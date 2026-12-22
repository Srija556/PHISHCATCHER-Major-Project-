"""Loads the active model version once and serves predictions thread-safely."""
from __future__ import annotations

import threading
from pathlib import Path
from typing import Optional

import numpy as np
import pandas as pd

from .features import FEATURE_NAMES
from .training import load_artifact


class ModelNotReady(RuntimeError):
    pass


class LoadedModel:
    def __init__(self, version_id: int, version: str, artifact: dict):
        self.version_id = version_id
        self.version = version
        self.pipeline = artifact["pipeline"]
        self.reference: dict[str, float] = artifact["reference"]
        self.backend: str = artifact["backend"]
        self._lock = threading.Lock()

    def predict_proba(self, rows: list[dict]) -> np.ndarray:
        frame = pd.DataFrame(rows, columns=list(FEATURE_NAMES)).astype(float)
        with self._lock:  # Keras/TensorFlow inference is not guaranteed re-entrant
            return self.pipeline.predict_proba(frame)[:, 1]


class ModelRegistry:
    def __init__(self):
        self._loaded: Optional[LoadedModel] = None
        self._lock = threading.Lock()

    def invalidate(self) -> None:
        with self._lock:
            self._loaded = None

    def get(self) -> LoadedModel:
        from ..models import ModelVersion  # local import avoids a circular dependency

        active = ModelVersion.query.filter_by(is_active=True, status="ready").first()
        if active is None or not active.artifact_path:
            raise ModelNotReady("No trained model is active yet. An administrator needs to train or activate one.")
        with self._lock:
            if self._loaded is None or self._loaded.version_id != active.id:
                path = Path(active.artifact_path)
                if not path.exists():
                    raise ModelNotReady(f"Model file for version {active.version} is missing.")
                self._loaded = LoadedModel(active.id, active.version, load_artifact(path))
            return self._loaded


registry = ModelRegistry()
