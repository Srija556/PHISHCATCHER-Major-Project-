from datetime import datetime
from typing import Optional

from sqlalchemy import JSON, CheckConstraint, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..extensions import db
from .base import TimestampMixin


class Feedback(TimestampMixin, db.Model):
    """A user's report that a scan verdict was wrong (or right)."""

    __tablename__ = "feedback"
    __table_args__ = (
        CheckConstraint("verdict IN ('phishing','legitimate')", name="ck_feedback_verdict"),
        CheckConstraint("status IN ('pending','approved','rejected')", name="ck_feedback_status"),
        UniqueConstraint("scan_id", "user_id", name="uq_feedback_scan_user"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scans.id", ondelete="CASCADE"), index=True, nullable=False)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    verdict: Mapped[str] = mapped_column(String(16), nullable=False)
    comment: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True, nullable=False)
    reviewed_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime)

    scan = relationship("Scan", back_populates="feedback")
    user = relationship("User", foreign_keys=[user_id])
    reviewed_by = relationship("User", foreign_keys=[reviewed_by_id])

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "scan_id": self.scan_id,
            "url": self.scan.url if self.scan else None,
            "user": self.user.name if self.user else None,
            "verdict": self.verdict,
            "comment": self.comment,
            "status": self.status,
            "created_at": self.created_at.isoformat() + "Z",
        }


class VerifiedSample(TimestampMixin, db.Model):
    """Admin-verified labelled URL; merged into the training set on retraining."""

    __tablename__ = "verified_samples"
    __table_args__ = (CheckConstraint("label IN (0, 1)", name="ck_sample_label"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    url: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    label: Mapped[int] = mapped_column(Integer, nullable=False)  # 1 = phishing, 0 = legitimate
    features: Mapped[dict] = mapped_column(JSON, nullable=False)
    source: Mapped[str] = mapped_column(String(16), default="manual", nullable=False)
    feedback_id: Mapped[Optional[int]] = mapped_column(ForeignKey("feedback.id", ondelete="SET NULL"))
    added_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    used_in_version_id: Mapped[Optional[int]] = mapped_column(ForeignKey("model_versions.id", ondelete="SET NULL"))

    added_by = relationship("User")
    used_in_version = relationship("ModelVersion")

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "url": self.url,
            "label": "phishing" if self.label else "legitimate",
            "source": self.source,
            "added_by": self.added_by.name if self.added_by else None,
            "used_in_version": self.used_in_version.version if self.used_in_version else None,
            "created_at": self.created_at.isoformat() + "Z",
        }
