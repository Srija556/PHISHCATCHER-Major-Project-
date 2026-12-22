from typing import Optional

from sqlalchemy import JSON, Boolean, Float, ForeignKey, Integer, String, Text, CheckConstraint, Index
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..extensions import db
from .base import TimestampMixin

RISK_LEVELS = ("safe", "suspicious", "high", "critical")
RISK_LABELS = {"safe": "Safe", "suspicious": "Suspicious", "high": "High Risk", "critical": "Critical"}
SCAN_SOURCES = ("web", "extension", "batch", "api")


class Scan(TimestampMixin, db.Model):
    __tablename__ = "scans"
    __table_args__ = (
        CheckConstraint("risk_level IN ('safe','suspicious','high','critical')", name="ck_scans_risk"),
        CheckConstraint("risk_score >= 0 AND risk_score <= 100", name="ck_scans_score"),
        Index("ix_scans_user_created", "user_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    batch_id: Mapped[Optional[int]] = mapped_column(ForeignKey("batch_jobs.id", ondelete="SET NULL"), index=True)
    model_version_id: Mapped[Optional[int]] = mapped_column(ForeignKey("model_versions.id", ondelete="SET NULL"))

    url: Mapped[str] = mapped_column(Text, nullable=False)
    domain: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), default="web", nullable=False)

    risk_level: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    risk_score: Mapped[float] = mapped_column(Float, nullable=False)
    phishing_probability: Mapped[float] = mapped_column(Float, nullable=False)
    confidence: Mapped[float] = mapped_column(Float, nullable=False)
    page_fetched: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    features: Mapped[dict] = mapped_column(JSON, default=dict)
    explanations: Mapped[list] = mapped_column(JSON, default=list)
    reputation: Mapped[dict] = mapped_column(JSON, default=dict)
    enrichment: Mapped[dict] = mapped_column(JSON, default=dict)
    notes: Mapped[list] = mapped_column(JSON, default=list)

    user = relationship("User", back_populates="scans")
    model_version = relationship("ModelVersion")
    batch = relationship("BatchJob", back_populates="scans")
    feedback = relationship("Feedback", back_populates="scan", cascade="all, delete-orphan", lazy="dynamic")

    @property
    def risk_label(self) -> str:
        return RISK_LABELS.get(self.risk_level, self.risk_level)

    def to_dict(self, detail: bool = False) -> dict:
        data = {
            "id": self.id,
            "url": self.url,
            "domain": self.domain,
            "source": self.source,
            "risk_level": self.risk_level,
            "risk_label": self.risk_label,
            "risk_score": round(self.risk_score, 1),
            "phishing_probability": round(self.phishing_probability, 4),
            "confidence": round(self.confidence, 4),
            "page_fetched": self.page_fetched,
            "latency_ms": self.latency_ms,
            "created_at": self.created_at.isoformat() + "Z",
            "model_version": self.model_version.version if self.model_version else None,
        }
        if detail:
            data.update(
                features=self.features,
                explanations=self.explanations,
                reputation=self.reputation,
                enrichment=self.enrichment,
                notes=self.notes,
            )
        return data


class BatchJob(TimestampMixin, db.Model):
    __tablename__ = "batch_jobs"
    __table_args__ = (
        CheckConstraint("status IN ('queued','running','completed','failed')", name="ck_batch_status"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    total: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    completed: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    failed: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="queued", nullable=False)
    error: Mapped[Optional[str]] = mapped_column(Text)
    urls: Mapped[list] = mapped_column(JSON, default=list)

    scans = relationship("Scan", back_populates="batch", lazy="dynamic")

    @property
    def progress(self) -> float:
        return 0.0 if not self.total else round((self.completed + self.failed) / self.total * 100, 1)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "filename": self.filename,
            "total": self.total,
            "completed": self.completed,
            "failed": self.failed,
            "status": self.status,
            "progress": self.progress,
            "error": self.error,
            "created_at": self.created_at.isoformat() + "Z",
        }
