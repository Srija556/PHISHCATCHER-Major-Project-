from typing import Optional

from sqlalchemy import CheckConstraint, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..extensions import db
from .base import TimestampMixin


class ReputationEntry(TimestampMixin, db.Model):
    """Locally maintained allow/block list consulted as a reputation layer."""

    __tablename__ = "reputation_entries"
    __table_args__ = (CheckConstraint("list_type IN ('allow','block')", name="ck_reputation_type"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    domain: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    list_type: Mapped[str] = mapped_column(String(8), nullable=False)
    reason: Mapped[Optional[str]] = mapped_column(Text)
    added_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    added_by = relationship("User")

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "domain": self.domain,
            "list_type": self.list_type,
            "reason": self.reason,
            "added_by": self.added_by.name if self.added_by else None,
            "created_at": self.created_at.isoformat() + "Z",
        }
