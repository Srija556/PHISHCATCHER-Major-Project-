"""Export the active PhishCatcher stacked ensemble model and metrics for the browser extension.

Produces:
  - extension/model/model-meta.json  (feature metadata, preprocessing params, layer shapes,
                                      LR meta-learner weights, model metrics & research stats)
  - extension/model/model-weights.bin (compact Float32 / Uint16 / Uint8 binary buffer with
                                      folded Keras ANN weights + deduplicated Bagging KNN data)
"""
from __future__ import annotations

import json
import sqlite3
import struct
import sys
from pathlib import Path

import joblib
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.ml.features import FEATURES, FEATURE_NAMES  # noqa: E402


def fold_ann_layers(keras_model):
    """Fold Dense + BatchNormalization pairs into effective (W, b) Float32 pairs."""
    folded = []
    layers = keras_model.layers
    i = 0
    while i < len(layers):
        layer = layers[i]
        cls = layer.__class__.__name__
        if cls == "Dense":
            W, b = layer.get_weights()
            W = np.asarray(W, dtype=np.float32)
            b = np.asarray(b, dtype=np.float32)
            activation = layer.activation.__name__
            if i + 1 < len(layers) and layers[i + 1].__class__.__name__ == "BatchNormalization":
                bn = layers[i + 1]
                gamma, beta, mean, var = [np.asarray(x, dtype=np.float32) for x in bn.get_weights()]
                scale = gamma / np.sqrt(var + np.float32(bn.epsilon))
                W = W * scale[None, :]
                b = (b - mean) * scale + beta
                i += 2
                # Skip Activation / Dropout layers right after BN
                while i < len(layers) and layers[i].__class__.__name__ in ("Activation", "Dropout"):
                    if layers[i].__class__.__name__ == "Activation":
                        activation = layers[i].activation.__name__
                    i += 1
            else:
                i += 1
            folded.append({
                "in": int(W.shape[0]),
                "out": int(W.shape[1]),
                "activation": activation,
                "W": np.ascontiguousarray(W.T, dtype=np.float32),  # (out, in) row-major for fast dot product
                "b": np.ascontiguousarray(b, dtype=np.float32),
            })
        else:
            i += 1
    return folded


def deduplicate_bknn(bknn):
    """Deduplicate bootstrap samples across all Bagging KNN estimators."""
    row_map: dict[bytes, int] = {}
    unique_rows: list[np.ndarray] = []
    unique_labels: list[int] = []
    est_indices: list[np.ndarray] = []

    for est in bknn.estimators_:
        X_est = np.asarray(est._fit_X, dtype=np.float32)
        y_est = np.asarray(est._y, dtype=np.uint8)
        idx_arr = np.empty(X_est.shape[0], dtype=np.uint16)
        for r_i in range(X_est.shape[0]):
            row = X_est[r_i]
            label = int(y_est[r_i])
            key = row.tobytes() + bytes([label])
            uid = row_map.get(key)
            if uid is None:
                uid = len(unique_rows)
                row_map[key] = uid
                unique_rows.append(row.copy())
                unique_labels.append(label)
            idx_arr[r_i] = uid
        est_indices.append(idx_arr)

    X_uniq = np.ascontiguousarray(np.vstack(unique_rows), dtype=np.float32)
    y_uniq = np.ascontiguousarray(np.array(unique_labels, dtype=np.uint8))
    indices_mat = np.ascontiguousarray(np.vstack(est_indices), dtype=np.uint16)
    return X_uniq, y_uniq, indices_mat


def load_db_model_info():
    db_path = ROOT / "instance" / "phishcatcher.db"
    if not db_path.exists():
        return None, []
    conn = sqlite3.connect(db_path)
    rows = conn.execute(
        "SELECT version, status, is_active, ann_backend, params, metrics, dataset_name, "
        "dataset_rows, verified_samples_used, artifact_path, created_at "
        "FROM model_versions ORDER BY id DESC"
    ).fetchall()
    conn.close()
    versions = []
    active = None
    for r in rows:
        item = {
            "version": r[0],
            "status": r[1],
            "is_active": bool(r[2]),
            "ann_backend": r[3],
            "params": json.loads(r[4]) if r[4] else {},
            "metrics": json.loads(r[5]) if r[5] else {},
            "dataset_name": r[6],
            "dataset_rows": r[7],
            "verified_samples_used": r[8],
            "artifact_path": r[9],
            "created_at": r[10],
        }
        versions.append(item)
        if item["is_active"]:
            active = item
    return active, versions


def main():
    active_info, all_versions = load_db_model_info()
    artifact_path = ROOT / (active_info["artifact_path"] if active_info and active_info.get("artifact_path")
                            else "instance/models/v2.20261007.joblib")
    if not artifact_path.exists():
        artifact_path = ROOT / "instance/models/v2.20261007.joblib"

    print(f"Loading {artifact_path}...")
    artifact = joblib.load(artifact_path)
    pipeline = artifact["pipeline"]
    imputer = pipeline.named_steps["impute"]
    scaler = pipeline.named_steps["scale"]
    clf = pipeline.named_steps["clf"]
    ann = clf.estimators_[0]
    bknn = clf.estimators_[1]
    meta_lr = clf.final_estimator_

    folded_layers = fold_ann_layers(ann.model_)
    X_uniq, y_uniq, indices_mat = deduplicate_bknn(bknn)
    print(f"Folded ANN into {len(folded_layers)} layers; KNN unique rows: {X_uniq.shape}")

    out_dir = ROOT / "extension" / "model"
    out_dir.mkdir(parents=True, exist_ok=True)
    bin_path = out_dir / "model-weights.bin"
    meta_path = out_dir / "model-meta.json"

    # Pack binary buffer (all Float32 segments aligned to 4 bytes, then Uint16/Uint8)
    buf = bytearray()

    def append_array(arr: np.ndarray) -> dict:
        # Align to 4-byte boundary
        while len(buf) % 4 != 0:
            buf.append(0)
        offset = len(buf)
        raw = arr.tobytes()
        buf.extend(raw)
        return {"offset": offset, "length": int(arr.size), "shape": list(arr.shape), "dtype": str(arr.dtype)}

    ann_meta = []
    for lyr in folded_layers:
        ann_meta.append({
            "in": lyr["in"],
            "out": lyr["out"],
            "activation": lyr["activation"],
            "W": append_array(lyr["W"]),
            "b": append_array(lyr["b"]),
        })

    knn_meta = {
        "n_estimators": int(indices_mat.shape[0]),
        "sample_size": int(indices_mat.shape[1]),
        "n_neighbors": int(bknn.estimators_[0].n_neighbors),
        "n_unique": int(X_uniq.shape[0]),
        "n_features": int(X_uniq.shape[1]),
        "X": append_array(X_uniq),
        "indices": append_array(indices_mat),
        "y": append_array(y_uniq),
    }

    bin_path.write_bytes(buf)

    # Verify numerical parity in Python using exact same math as JS
    rng = np.random.default_rng(123)
    test_X = rng.normal(0, 1, size=(50, len(FEATURE_NAMES)))
    # Inject some NaNs to verify imputation parity
    test_X[0, 25:] = np.nan
    test_X[1, [0, 3, 14, 30]] = np.nan

    import pandas as pd
    df_test = pd.DataFrame(test_X, columns=list(FEATURE_NAMES))
    py_probs = pipeline.predict_proba(df_test)[:, 1]

    medians = np.asarray(imputer.statistics_, dtype=np.float64)
    means = np.asarray(scaler.mean_, dtype=np.float64)
    scales = np.asarray(scaler.scale_, dtype=np.float64)
    lr_w = [float(meta_lr.coef_[0][0]), float(meta_lr.coef_[0][1])]
    lr_b = float(meta_lr.intercept_[0])

    js_probs = []
    for row in test_X:
        x = np.where(np.isnan(row), medians, row)
        x = ((x - means) / scales).astype(np.float32)

        # ANN forward
        a = x
        for lyr in folded_layers:
            z = lyr["W"] @ a + lyr["b"]
            if lyr["activation"] == "relu":
                a = np.maximum(0.0, z)
            else:
                a = 1.0 / (1.0 + np.exp(-np.clip(z, -60, 60)))
        p_ann = float(a[0])

        # KNN forward
        diffs = X_uniq - x[None, :]
        dists = np.sum(diffs * diffs, axis=1)
        p_knn_sum = 0.0
        for e_idx in range(indices_mat.shape[0]):
            idxs = indices_mat[e_idx]
            d_est = dists[idxs]
            top_k = np.argpartition(d_est, 7)[:7]
            p_knn_sum += float(np.mean(y_uniq[idxs[top_k]]))
        p_knn = p_knn_sum / indices_mat.shape[0]

        logit = lr_w[0] * p_ann + lr_w[1] * p_knn + lr_b
        p_meta = 1.0 / (1.0 + np.exp(-logit))
        js_probs.append(p_meta)

    max_diff = float(np.max(np.abs(py_probs - np.array(js_probs))))
    print(f"Max probability difference across 50 test inputs: {max_diff:.8f}")
    assert max_diff < 1e-4, f"Parity check failed: {max_diff}"

    meta = {
        "version": active_info["version"] if active_info else "v2.20261007",
        "ann_backend": artifact["backend"],
        "feature_names": list(FEATURE_NAMES),
        "features": [
            {
                "name": f.name,
                "group": f.group,
                "label": f.label,
                "phishing_reason": f.phishing_reason,
                "safe_reason": f.safe_reason,
            }
            for f in FEATURES
        ],
        "reference": {k: float(v) for k, v in artifact["reference"].items()},
        "preprocessing": {
            "medians": [float(v) for v in medians],
            "means": [float(v) for v in means],
            "scales": [float(v) for v in scales],
        },
        "ann": ann_meta,
        "bknn": knn_meta,
        "meta_learner": {"weights": lr_w, "intercept": lr_b},
        "defaults": {
            "https_drift_correction": True,
            "url_only_cap": True,
            "thresholds": {"suspicious": 35, "high": 65, "critical": 85},
        },
        "metrics": active_info["metrics"] if active_info else {},
        "params": active_info["params"] if active_info else {},
        "dataset_name": active_info["dataset_name"] if active_info else "Phishing_Legitimate_full.arff",
        "dataset_rows": active_info["dataset_rows"] if active_info else 10000,
        "versions": [
            {k: v for k, v in ver.items() if k != "artifact_path"}
            for ver in all_versions
        ],
    }
    meta_path.write_text(json.dumps(meta), encoding="utf-8")
    print(f"Wrote {bin_path} ({bin_path.stat().st_size / 1024:.1f} KB) and {meta_path} ({meta_path.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
