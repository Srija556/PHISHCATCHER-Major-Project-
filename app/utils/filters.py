"""Shared scan-history filtering used by the history page, the JSON API and CSV export."""
from datetime import datetime, timedelta

from sqlalchemy import or_

from ..models import Scan
from ..models.scan import RISK_LEVELS, SCAN_SOURCES

SORTS = {
    "newest": Scan.created_at.desc(),
    "oldest": Scan.created_at.asc(),
    "risk": Scan.risk_score.desc(),
    "safest": Scan.risk_score.asc(),
}


def _date(value: str | None):
    try:
        return datetime.strptime(value, "%Y-%m-%d") if value else None
    except ValueError:
        return None


def scan_query(user, args, allow_all: bool = False):
    """Build a filtered query from request args: q, level, source, from, to, sort, scope."""
    query = Scan.query
    if not (allow_all and args.get("scope") == "all"):
        query = query.filter(Scan.user_id == user.id)

    q = (args.get("q") or "").strip()[:200]
    if q:
        like = f"%{q.replace('%', '').replace('_', '')}%"
        query = query.filter(or_(Scan.url.ilike(like), Scan.domain.ilike(like)))
    levels = [lvl for lvl in args.getlist("level") if lvl in RISK_LEVELS] if hasattr(args, "getlist") else []
    if levels:
        query = query.filter(Scan.risk_level.in_(levels))
    source = args.get("source")
    if source in SCAN_SOURCES:
        query = query.filter(Scan.source == source)
    start, end = _date(args.get("from")), _date(args.get("to"))
    if start:
        query = query.filter(Scan.created_at >= start)
    if end:
        query = query.filter(Scan.created_at < end + timedelta(days=1))
    return query.order_by(SORTS.get(args.get("sort"), SORTS["newest"]))
