"""Loading and validating training data (ARFF or CSV)."""
from __future__ import annotations

import io
from pathlib import Path

import pandas as pd

from .features import FEATURE_NAMES

LABEL = "CLASS_LABEL"
LABEL_ALIASES = ("CLASS_LABEL", "label", "Label", "class", "Class", "phishing", "status")


class DatasetError(ValueError):
    pass


def read_arff(text: str) -> pd.DataFrame:
    lines = text.splitlines()
    columns, data_start = [], None
    for idx, line in enumerate(lines):
        stripped = line.strip()
        if stripped.lower().startswith("@attribute"):
            columns.append(stripped.split()[1].strip("'\""))
        elif stripped.lower() == "@data":
            data_start = idx + 1
            break
    if data_start is None or not columns:
        raise DatasetError("Not a valid ARFF file: missing @attribute or @data section.")
    body = "\n".join(l for l in lines[data_start:] if l.strip() and not l.startswith("%"))
    return pd.read_csv(io.StringIO(body), header=None, names=columns)


def load_dataframe(path: Path | str) -> pd.DataFrame:
    path = Path(path)
    if not path.exists():
        raise DatasetError(f"Dataset not found: {path}")
    if path.suffix.lower() == ".arff":
        df = read_arff(path.read_text(encoding="utf-8", errors="replace"))
    elif path.suffix.lower() == ".csv":
        df = pd.read_csv(path)
    else:
        raise DatasetError("Unsupported dataset format. Use .csv or .arff.")
    return validate(df)


def validate(df: pd.DataFrame) -> pd.DataFrame:
    """Ensure the dataset has the 48 expected features and a binary label (1 = phishing)."""
    label_col = next((c for c in LABEL_ALIASES if c in df.columns), None)
    if label_col is None:
        raise DatasetError(f"Missing label column. Expected one of: {', '.join(LABEL_ALIASES)}.")
    missing = [f for f in FEATURE_NAMES if f not in df.columns]
    if missing:
        preview = ", ".join(missing[:6]) + ("..." if len(missing) > 6 else "")
        raise DatasetError(f"Dataset is missing {len(missing)} required feature column(s): {preview}")

    out = df[list(FEATURE_NAMES)].apply(pd.to_numeric, errors="coerce")
    labels = df[label_col]
    if labels.dtype == object:
        labels = labels.astype(str).str.strip().str.lower().map(
            {"1": 1, "0": 0, "phishing": 1, "legitimate": 0, "-1": 0})
    labels = pd.to_numeric(labels, errors="coerce")
    if labels.isna().any() or not set(labels.unique()) <= {0, 1}:
        raise DatasetError("Label column must contain only 0 (legitimate) and 1 (phishing).")
    out[LABEL] = labels.astype(int)
    if len(out) < 50:
        raise DatasetError("Dataset is too small to train on (minimum 50 rows).")
    if out[LABEL].nunique() < 2:
        raise DatasetError("Dataset must contain both phishing and legitimate examples.")
    return out.reset_index(drop=True)


def summarize(df: pd.DataFrame) -> dict:
    counts = df[LABEL].value_counts().to_dict()
    return {
        "rows": int(len(df)),
        "features": len(FEATURE_NAMES),
        "phishing": int(counts.get(1, 0)),
        "legitimate": int(counts.get(0, 0)),
        "missing_values": int(df[list(FEATURE_NAMES)].isna().sum().sum()),
    }
