from datetime import datetime
from typing import Optional

from sqlalchemy import JSON, Boolean, CheckConstraint, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..extensions import db
from .base import TimestampMixin


class ModelVersion(TimestampMixin, db.Model):
    """One training run of the stacked ensemble and everything measured about it."""

    __tablename__ = "model_versions"
    __table_args__ = (
        CheckConstraint("status IN ('training','ready','failed')", name="ck_model_status"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    version: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="training", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=False, index=True, nullable=False)
    ann_backend: Mapped[Optional[str]] = mapped_column(String(16))
    params: Mapped[dict] = mapped_column(JSON, default=dict)
    metrics: Mapped[dict] = mapped_column(JSON, default=dict)
    dataset_name: Mapped[Optional[str]] = mapped_column(String(255))
    dataset_rows: Mapped[int] = mapped_column(Integer, default=0)
    verified_samples_used: Mapped[int] = mapped_column(Integer, default=0)
    artifact_path: Mapped[Optional[str]] = mapped_column(String(500))
    progress_message: Mapped[Optional[str]] = mapped_column(String(255))
    error: Mapped[Optional[str]] = mapped_column(Text)
    trained_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime)

    trained_by = relationship("User")

    @property
    def accuracy(self) -> Optional[float]:
        return (self.metrics or {}).get("models", {}).get("stacked", {}).get("accuracy")

    @property
    def duration_s(self) -> Optional[float]:
        if not self.finished_at:
            return None
        return round((self.finished_at - self.created_at).total_seconds(), 1)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "version": self.version,
            "status": self.status,
            "is_active": self.is_active,
            "ann_backend": self.ann_backend,
            "params": self.params,
            "metrics": self.metrics,
            "dataset_name": self.dataset_name,
            "dataset_rows": self.dataset_rows,
            "verified_samples_used": self.verified_samples_used,
            "progress_message": self.progress_message,
            "error": self.error,
            "created_at": self.created_at.isoformat() + "Z",
            "finished_at": self.finished_at.isoformat() + "Z" if self.finished_at else None,
            "duration_s": self.duration_s,
        }


class TrainingDataset(TimestampMixin, db.Model):
    """A validated training dataset uploaded by an administrator."""

    __tablename__ = "training_datasets"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    stored_path: Mapped[str] = mapped_column(String(500), nullable=False)
    rows: Mapped[int] = mapped_column(Integer, nullable=False)
    phishing: Mapped[int] = mapped_column(Integer, nullable=False)
    legitimate: Mapped[int] = mapped_column(Integer, nullable=False)
    is_builtin: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    uploaded_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    uploaded_by = relationship("User")

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "rows": self.rows,
            "phishing": self.phishing,
            "legitimate": self.legitimate,
            "is_builtin": self.is_builtin,
            "uploaded_by": self.uploaded_by.name if self.uploaded_by else None,
            "created_at": self.created_at.isoformat() + "Z",
        }


class AdversarialRun(TimestampMixin, db.Model):
    """Robustness test: score evasive variants of a URL against a model version."""

    __tablename__ = "adversarial_runs"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    model_version_id: Mapped[Optional[int]] = mapped_column(ForeignKey("model_versions.id", ondelete="SET NULL"))
    base_url: Mapped[str] = mapped_column(Text, nullable=False)
    base_score: Mapped[float] = mapped_column(Float, nullable=False)
    detection_rate: Mapped[float] = mapped_column(Float, nullable=False)
    page_fetched: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    results: Mapped[list] = mapped_column(JSON, default=list)

    user = relationship("User")
    model_version = relationship("ModelVersion")

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "base_url": self.base_url,
            "base_score": self.base_score,
            "detection_rate": self.detection_rate,
            "page_fetched": self.page_fetched,
            "results": self.results,
            "model_version": self.model_version.version if self.model_version else None,
            "created_at": self.created_at.isoformat() + "Z",
        }
