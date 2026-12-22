"""Model definitions from the base paper (Naseeb et al., IEEE Access 2025).

* ANN            - Dense 512 -> 256 -> 128 -> 128 -> 1 (sigmoid), ReLU, batch
                   normalisation after each dense layer, 30% dropout, Adam,
                   binary cross-entropy, up to 150 epochs, batch size 64.
* Bagging KNN    - 10 bootstrap KNN estimators, K = 7, Euclidean distance.
* Meta-learner   - Logistic Regression over the base learners' probabilities.
* Baselines      - Logistic Regression and linear SVM (C = 1.0).

The ANN uses Keras when TensorFlow is installed. Otherwise it falls back to
scikit-learn's MLPClassifier with the same layer sizes (no batch-norm or
dropout available there; L2 regularisation is used instead). The backend
actually used is stored with every trained model version.
"""
from __future__ import annotations

import importlib.util
import os
import tempfile

import numpy as np
from imblearn.over_sampling import SMOTE
from imblearn.pipeline import Pipeline
from sklearn.base import BaseEstimator, ClassifierMixin
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import BaggingClassifier, StackingClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
from sklearn.neighbors import KNeighborsClassifier
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVC

ANN_LAYERS = (512, 256, 128, 128)


def tensorflow_available() -> bool:
    return importlib.util.find_spec("tensorflow") is not None


def resolve_backend(requested: str) -> str:
    if requested == "keras" and not tensorflow_available():
        raise RuntimeError("ANN_BACKEND=keras but TensorFlow is not installed (pip install tensorflow-cpu).")
    if requested in ("keras", "sklearn"):
        return requested
    return "keras" if tensorflow_available() else "sklearn"


class KerasANNClassifier(ClassifierMixin, BaseEstimator):
    """scikit-learn compatible wrapper around the paper's Keras ANN."""

    def __init__(self, layers=ANN_LAYERS, dropout=0.3, epochs=150, batch_size=64, learning_rate=1e-3,
                 patience=15, validation_split=0.1, random_state=42, verbose=0):
        self.layers = layers
        self.dropout = dropout
        self.epochs = epochs
        self.batch_size = batch_size
        self.learning_rate = learning_rate
        self.patience = patience
        self.validation_split = validation_split
        self.random_state = random_state
        self.verbose = verbose

    def _build(self, n_features: int):
        os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
        import keras
        from keras import layers

        keras.utils.set_random_seed(self.random_state)
        model = keras.Sequential([keras.Input(shape=(n_features,))])
        for units in self.layers:
            model.add(layers.Dense(units))
            model.add(layers.BatchNormalization())
            model.add(layers.Activation("relu"))
            model.add(layers.Dropout(self.dropout))
        model.add(layers.Dense(1, activation="sigmoid"))
        model.compile(
            optimizer=keras.optimizers.Adam(learning_rate=self.learning_rate),
            loss="binary_crossentropy",
            metrics=["accuracy"],
        )
        return model

    def fit(self, X, y):
        import keras

        X = np.asarray(X, dtype="float32")
        y = np.asarray(y, dtype="float32")
        self.classes_ = np.array([0, 1])
        self.n_features_in_ = X.shape[1]
        self.model_ = self._build(X.shape[1])
        callbacks = []
        if self.patience:
            callbacks.append(keras.callbacks.EarlyStopping(
                monitor="val_loss", patience=self.patience, restore_best_weights=True))
        history = self.model_.fit(
            X, y,
            epochs=self.epochs,
            batch_size=self.batch_size,
            validation_split=self.validation_split,
            callbacks=callbacks,
            verbose=self.verbose,
            shuffle=True,
        )
        self.history_ = {k: [float(v) for v in vals] for k, vals in history.history.items()}
        return self

    def predict_proba(self, X):
        X = np.asarray(X, dtype="float32")
        p = self.model_(X, training=False).numpy().ravel()
        return np.column_stack([1.0 - p, p])

    def predict(self, X):
        return (self.predict_proba(X)[:, 1] >= 0.5).astype(int)

    # Keras models are not picklable by joblib directly; serialise via the .keras format.
    def __getstate__(self):
        state = self.__dict__.copy()
        model = state.pop("model_", None)
        if model is not None:
            with tempfile.TemporaryDirectory() as tmp:
                path = os.path.join(tmp, "ann.keras")
                model.save(path)
                with open(path, "rb") as fh:
                    state["_model_bytes"] = fh.read()
        return state

    def __setstate__(self, state):
        model_bytes = state.pop("_model_bytes", None)
        self.__dict__.update(state)
        if model_bytes is not None:
            os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
            import keras

            with tempfile.TemporaryDirectory() as tmp:
                path = os.path.join(tmp, "ann.keras")
                with open(path, "wb") as fh:
                    fh.write(model_bytes)
                self.model_ = keras.models.load_model(path)


def build_ann(backend: str, epochs: int, batch_size: int, random_state: int):
    if backend == "keras":
        return KerasANNClassifier(epochs=epochs, batch_size=batch_size, random_state=random_state)
    return MLPClassifier(
        hidden_layer_sizes=ANN_LAYERS,
        activation="relu",
        solver="adam",
        alpha=1e-3,
        batch_size=batch_size,
        max_iter=epochs,
        early_stopping=True,
        n_iter_no_change=15,
        random_state=random_state,
    )


def build_bagging_knn(random_state: int) -> BaggingClassifier:
    return BaggingClassifier(
        estimator=KNeighborsClassifier(n_neighbors=7, metric="euclidean"),
        n_estimators=10,
        random_state=random_state,
        n_jobs=-1,
    )


def _wrap(clf, random_state: int) -> Pipeline:
    """Preprocessing from the paper: imputation, standardisation and SMOTE."""
    return Pipeline([
        ("impute", SimpleImputer(strategy="median")),
        ("scale", StandardScaler()),
        ("smote", SMOTE(random_state=random_state)),
        ("clf", clf),
    ])


def build_stacked(backend: str, epochs: int, batch_size: int, cv: int, random_state: int) -> Pipeline:
    stack = StackingClassifier(
        estimators=[
            ("ann", build_ann(backend, epochs, batch_size, random_state)),
            ("bagging_knn", build_bagging_knn(random_state)),
        ],
        final_estimator=LogisticRegression(max_iter=1000),
        cv=StratifiedKFold(n_splits=cv, shuffle=True, random_state=random_state),
        stack_method="predict_proba",
    )
    return _wrap(stack, random_state)


def build_baselines(random_state: int) -> dict[str, Pipeline]:
    return {
        "logistic_regression": _wrap(LogisticRegression(max_iter=1000), random_state),
        # Platt-scaled linear SVM so its AUC can be compared with the other models.
        "svm": _wrap(CalibratedClassifierCV(SVC(kernel="linear", C=1.0), ensemble=False), random_state),
    }
