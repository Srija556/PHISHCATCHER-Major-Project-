"""Model training jobs: run in a background thread from the admin UI, or inline from the CLI."""
from __future__ import annotations

import logging
import threading
import traceback
from datetime import datetime
from pathlib import Path
from typing import Optional

import pandas as pd
from flask import Flask, current_app

from ..extensions import db
from ..ml.dataset import LABEL, load_dataframe, summarize
from ..ml.features import FEATURE_NAMES
from ..ml.registry import registry
from ..ml.training import TrainingOptions, save_artifact, train
from ..models import ModelVersion, TrainingDataset, VerifiedSample
from ..models.base import utcnow
from .activity import log, notify

logger = logging.getLogger(__name__)


class TrainingInProgress(RuntimeError):
    pass


def builtin_dataset(app: Flask) -> TrainingDataset:
    """Register the paper's dataset (shipped in data/raw) on first use."""
    ds = TrainingDataset.query.filter_by(is_builtin=True).first()
    if ds is None:
        path = Path(app.config["DATASET_PATH"])
        summary = summarize(load_dataframe(path))
        ds = TrainingDataset(name="Phishing Dataset for Machine Learning (Tan, 2018) - paper ref. [28]",
                             stored_path=str(path), rows=summary["rows"], phishing=summary["phishing"],
                             legitimate=summary["legitimate"], is_builtin=True)
        db.session.add(ds)
        db.session.commit()
    return ds


def next_version() -> str:
    count = ModelVersion.query.count() + 1
    return f"v{count}.{datetime.now():%Y%m%d}"


def create_job(user_id: Optional[int], dataset: TrainingDataset, include_verified: bool, options: TrainingOptions) -> ModelVersion:
    if ModelVersion.query.filter_by(status="training").first():
        raise TrainingInProgress("A model is already being trained. Wait for it to finish.")
    version = ModelVersion(
        version=next_version(),
        status="training",
        trained_by_id=user_id,
        dataset_name=dataset.name,
        progress_message="Queued",
        params={
            "dataset_id": dataset.id,
            "include_verified": include_verified,
            "backend_requested": options.backend,
            "epochs": options.epochs,
            "batch_size": options.batch_size,
            "stacking_cv": options.cv,
            "test_size": options.test_size,
            "cv10": options.cross_validate_10,
            "random_state": options.random_state,
        },
    )
    db.session.add(version)
    db.session.commit()
    return version


def _verified_frame(samples: list[VerifiedSample]) -> pd.DataFrame:
    rows = [{**{f: s.features.get(f) for f in FEATURE_NAMES}, LABEL: s.label} for s in samples]
    return pd.DataFrame(rows, columns=list(FEATURE_NAMES) + [LABEL])


def run_job(version_id: int, options: TrainingOptions) -> None:
    """Execute a training job. Must be called inside an application context."""
    version = db.session.get(ModelVersion, version_id)

    def progress(message: str) -> None:
        logger.info("[%s] %s", version.version, message)
        version.progress_message = message[:255]
        db.session.commit()

    try:
        dataset = db.session.get(TrainingDataset, version.params["dataset_id"])
        progress("Loading dataset")
        df = load_dataframe(dataset.stored_path)
        samples: list[VerifiedSample] = []
        if version.params.get("include_verified"):
            samples = VerifiedSample.query.all()
            if samples:
                df = pd.concat([df, _verified_frame(samples)], ignore_index=True)
        artifact, metrics = train(df, options, progress)
        path = Path(current_app.config["MODEL_DIR"]) / f"{version.version}.joblib"
        progress("Saving model artifact")
        save_artifact(artifact, path)

        version.artifact_path = str(path)
        version.metrics = metrics
        version.ann_backend = artifact["backend"]
        version.dataset_rows = int(len(df))
        version.verified_samples_used = len(samples)
        version.status = "ready"
        version.finished_at = utcnow()
        version.progress_message = "Completed"
        for sample in samples:
            sample.used_in_version_id = version.id
        if not ModelVersion.query.filter_by(is_active=True).first():
            version.is_active = True
            registry.invalidate()
        db.session.commit()
        acc = metrics["models"]["stacked"]["accuracy"]
        log("model_trained", f"{version.version} - test accuracy {acc:.2%}", version.trained_by_id)
        if version.trained_by_id:
            notify(version.trained_by_id, f"Model {version.version} is ready",
                   f"Stacked ensemble test accuracy: {acc:.2%}.", "/admin/models", "success")
    except Exception as exc:  # noqa: BLE001 - any failure must be recorded on the job
        db.session.rollback()
        logger.error("Training %s failed: %s", version.version, traceback.format_exc())
        version.status = "failed"
        version.error = str(exc)[:2000]
        version.finished_at = utcnow()
        version.progress_message = "Failed"
        db.session.commit()
        if version.trained_by_id:
            notify(version.trained_by_id, f"Training {version.version} failed", str(exc)[:300], "/admin/models", "error")


def start_background(app: Flask, version_id: int, options: TrainingOptions) -> None:
    def target():
        with app.app_context():
            run_job(version_id, options)

    threading.Thread(target=target, name=f"train-{version_id}", daemon=True).start()


def options_from_config(app: Flask, **overrides) -> TrainingOptions:
    cfg = app.config
    opts = TrainingOptions(backend=cfg["ANN_BACKEND"], epochs=cfg["ANN_EPOCHS"], batch_size=cfg["ANN_BATCH_SIZE"],
                           cv=cfg["STACKING_CV"], random_state=cfg["RANDOM_STATE"])
    for key, value in overrides.items():
        setattr(opts, key, value)
    return opts


def activate(version: ModelVersion) -> None:
    if version.status != "ready":
        raise ValueError("Only successfully trained models can be activated.")
    ModelVersion.query.filter(ModelVersion.id != version.id).update({"is_active": False})
    version.is_active = True
    db.session.commit()
    registry.invalidate()


def fail_interrupted_jobs() -> None:
    """Jobs left in 'training' after a restart can never finish; mark them failed."""
    stale = ModelVersion.query.filter_by(status="training").all()
    for job in stale:
        job.status = "failed"
        job.error = "Interrupted by a server restart."
        job.progress_message = "Failed"
        job.finished_at = utcnow()
    if stale:
        db.session.commit()
