"""Training and evaluation of the stacked ensemble and its baselines.

Every number this module produces is measured on the held-out test split of
the data it is given. Nothing is copied from the paper.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import joblib
import numpy as np
import pandas as pd
from sklearn.inspection import permutation_importance
from sklearn.metrics import (accuracy_score, confusion_matrix, f1_score, precision_score, recall_score,
                             roc_auc_score, roc_curve)
from sklearn.model_selection import StratifiedKFold, cross_validate, train_test_split

from .dataset import LABEL
from .estimators import build_baselines, build_stacked, resolve_backend
from .features import FEATURE_NAMES

ARTIFACT_FORMAT = 1


@dataclass
class TrainingOptions:
    backend: str = "auto"
    epochs: int = 150
    batch_size: int = 64
    cv: int = 5
    random_state: int = 42
    test_size: float = 0.2
    cross_validate_10: bool = False
    importance_rows: int = 1000
    baselines: bool = True
    extra: dict = field(default_factory=dict)


def _scores(y_true, y_prob) -> dict:
    y_pred = (y_prob >= 0.5).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    return {
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "confusion": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
    }


def _latency_ms(model, X: pd.DataFrame, samples: int = 40) -> float:
    rows = X.iloc[:samples]
    start = time.perf_counter()
    for i in range(len(rows)):
        model.predict_proba(rows.iloc[[i]])
    return round((time.perf_counter() - start) / max(len(rows), 1) * 1000, 2)


def _roc_points(y_true, y_prob, max_points: int = 60) -> list[list[float]]:
    fpr, tpr, _ = roc_curve(y_true, y_prob)
    idx = np.unique(np.linspace(0, len(fpr) - 1, min(max_points, len(fpr))).astype(int))
    return [[round(float(fpr[i]), 4), round(float(tpr[i]), 4)] for i in idx]


def train(df: pd.DataFrame, options: TrainingOptions, progress: Callable[[str], None] = lambda m: None) -> tuple[dict, dict]:
    """Train the stacked model plus baselines. Returns (artifact, metrics)."""
    backend = resolve_backend(options.backend)
    X = df[list(FEATURE_NAMES)].astype(float)
    y = df[LABEL].astype(int)
    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=options.test_size, stratify=y, random_state=options.random_state)

    results: dict[str, dict] = {}

    progress(f"Training stacked ensemble (ANN + Bagging KNN -> LR, backend: {backend})")
    stacked = build_stacked(backend, options.epochs, options.batch_size, options.cv, options.random_state)
    t0 = time.perf_counter()
    stacked.fit(X_train, y_train)
    stacked_train_s = time.perf_counter() - t0
    prob = stacked.predict_proba(X_test)[:, 1]
    results["stacked"] = _scores(y_test, prob) | {
        "train_time_s": round(stacked_train_s, 1),
        "latency_ms": _latency_ms(stacked, X_test),
    }
    roc = _roc_points(y_test, prob)

    # Ablation: the base learners refit on the full training split inside the stack.
    progress("Evaluating base learners (ablation)")
    preprocess = stacked[:-2]  # impute + scale (SMOTE only applies during fit)
    X_test_t = preprocess.transform(X_test)
    stack = stacked.named_steps["clf"]
    for name in ("ann", "bagging_knn"):
        est = stack.named_estimators_[name]
        results[name] = _scores(y_test, est.predict_proba(X_test_t)[:, 1])
    ann = stack.named_estimators_["ann"]
    history = getattr(ann, "history_", None)
    if history is None and hasattr(ann, "loss_curve_"):
        history = {"loss": [float(v) for v in ann.loss_curve_],
                   "val_accuracy": [float(v) for v in getattr(ann, "validation_scores_", []) or []]}
    meta = stack.final_estimator_
    # For binary tasks the stack passes one probability column per base learner.
    meta_weights = {
        "ann": round(float(meta.coef_[0][0]), 4),
        "bagging_knn": round(float(meta.coef_[0][1]), 4),
        "intercept": round(float(meta.intercept_[0]), 4),
    }

    if options.baselines:
        for name, model in build_baselines(options.random_state).items():
            progress(f"Training baseline: {name.replace('_', ' ')}")
            t0 = time.perf_counter()
            model.fit(X_train, y_train)
            elapsed = time.perf_counter() - t0
            results[name] = _scores(y_test, model.predict_proba(X_test)[:, 1]) | {"train_time_s": round(elapsed, 1)}

    progress("Computing permutation feature importance")
    sample = X_test.sample(min(options.importance_rows, len(X_test)), random_state=options.random_state)
    imp = permutation_importance(stacked, sample, y_test.loc[sample.index], n_repeats=3,
                                 random_state=options.random_state, scoring="accuracy")
    importance = sorted(
        ({"feature": f, "importance": round(float(m), 5)} for f, m in zip(FEATURE_NAMES, imp.importances_mean)),
        key=lambda r: r["importance"], reverse=True)

    cv_summary = None
    if options.cross_validate_10:
        progress("Running 10-fold cross-validation")
        folds = StratifiedKFold(n_splits=10, shuffle=True, random_state=options.random_state)
        cv = cross_validate(build_stacked(backend, options.epochs, options.batch_size, options.cv, options.random_state),
                            X, y, cv=folds, scoring=("accuracy", "precision", "recall", "f1"))
        cv_summary = {}
        for metric in ("accuracy", "precision", "recall", "f1"):
            vals = cv[f"test_{metric}"]
            half = 1.96 * vals.std(ddof=1) / np.sqrt(len(vals))
            cv_summary[metric] = {"mean": round(float(vals.mean()), 4), "std": round(float(vals.std(ddof=1)), 4),
                                  "ci95": [round(float(vals.mean() - half), 4), round(float(vals.mean() + half), 4)]}

    legit = X_train[y_train == 0]
    reference = legit.median().to_dict()
    metrics = {
        "models": results,
        "roc": roc,
        "importance": importance,
        "ann_history": history,
        "meta_weights": meta_weights,
        "cv10": cv_summary,
        "split": {"train": int(len(X_train)), "test": int(len(X_test))},
        "class_balance": {"phishing": int(y.sum()), "legitimate": int((1 - y).sum())},
    }
    artifact = {
        "format": ARTIFACT_FORMAT,
        "pipeline": stacked,
        "feature_names": list(FEATURE_NAMES),
        "reference": {k: float(v) for k, v in reference.items()},
        "backend": backend,
    }
    return artifact, metrics


def save_artifact(artifact: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(artifact, path, compress=3)


def load_artifact(path: Path) -> dict:
    artifact = joblib.load(path)
    if artifact.get("format") != ARTIFACT_FORMAT:
        raise ValueError("Unsupported model artifact format.")
    return artifact
