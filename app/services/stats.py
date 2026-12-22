"""Aggregates for the dashboard."""
from __future__ import annotations

from datetime import timedelta
from typing import Optional

from sqlalchemy import func

from ..extensions import db
from ..models import ActivityLog, Feedback, Scan, User
from ..models.base import utcnow
from ..models.scan import RISK_LEVELS


def _scoped(query, user: Optional[User]):
    return query.filter(Scan.user_id == user.id) if user else query


def dashboard(user: Optional[User], days: int = 30) -> dict:
    """``user=None`` aggregates across all users (admin view)."""
    since = utcnow() - timedelta(days=days)
    base = _scoped(db.session.query(Scan), user)

    total = base.count()
    window = base.filter(Scan.created_at >= since)
    by_level = dict(_scoped(db.session.query(Scan.risk_level, func.count(Scan.id)), user)
                    .filter(Scan.created_at >= since).group_by(Scan.risk_level).all())
    in_window = sum(by_level.values())
    threats = by_level.get("high", 0) + by_level.get("critical", 0)

    daily_rows = (_scoped(db.session.query(func.date(Scan.created_at), Scan.risk_level, func.count(Scan.id)), user)
                  .filter(Scan.created_at >= since)
                  .group_by(func.date(Scan.created_at), Scan.risk_level).all())
    today = utcnow().date()  # timestamps are stored in UTC
    days_list = [(today - timedelta(days=i)).isoformat() for i in range(days - 1, -1, -1)]
    series = {d: {lvl: 0 for lvl in RISK_LEVELS} for d in days_list}
    for day, level, count in daily_rows:
        key = str(day)
        if key in series:
            series[key][level] = count

    avg_latency = window.with_entities(func.avg(Scan.latency_ms)).scalar()
    top_domains = (_scoped(db.session.query(Scan.domain, func.count(Scan.id), func.max(Scan.risk_score)), user)
                   .filter(Scan.risk_level.in_(("high", "critical")))
                   .group_by(Scan.domain).order_by(func.count(Scan.id).desc()).limit(5).all())
    by_source = dict(_scoped(db.session.query(Scan.source, func.count(Scan.id)), user)
                     .filter(Scan.created_at >= since).group_by(Scan.source).all())

    return {
        "total": total,
        "window_days": days,
        "in_window": in_window,
        "threats": threats,
        "threat_rate": round(threats / in_window, 4) if in_window else 0,
        "by_level": {lvl: by_level.get(lvl, 0) for lvl in RISK_LEVELS},
        "by_source": by_source,
        "daily": [{"date": d, **series[d]} for d in days_list],
        "avg_latency_ms": round(avg_latency) if avg_latency else None,
        "top_domains": [{"domain": d, "count": c, "max_score": round(s, 1)} for d, c, s in top_domains],
        "recent": [s.to_dict() for s in base.order_by(Scan.created_at.desc()).limit(6)],
    }


def activity_feed(user: Optional[User], limit: int = 8) -> list[dict]:
    q = ActivityLog.query
    if user:
        q = q.filter(ActivityLog.user_id == user.id)
    return [{"action": a.action, "detail": a.detail, "user": a.user.name if a.user else "System",
             "created_at": a.created_at.isoformat() + "Z"}
            for a in q.order_by(ActivityLog.created_at.desc()).limit(limit)]


def admin_counts() -> dict:
    return {
        "users": User.query.count(),
        "pending_feedback": Feedback.query.filter_by(status="pending").count(),
        "scans": Scan.query.count(),
    }
