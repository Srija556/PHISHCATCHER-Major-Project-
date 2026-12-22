"""JSON API used by the web front-end (session auth + CSRF header)."""
from flask import Blueprint, current_app, jsonify, request
from flask_login import current_user, login_required

from ..extensions import db
from ..ml.registry import ModelNotReady
from ..models import ApiKey, BatchJob, Feedback, Notification, Scan
from ..models.base import utcnow
from ..services import batch as batch_service
from ..services import stats
from ..services.activity import log, notify_admins
from ..services.scanner import scan_url
from ..utils.filters import scan_query
from ..utils.security import api_error, rate_limited
from ..utils.urls import InvalidURL

bp = Blueprint("api", __name__, url_prefix="/api")


def _json() -> dict:
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def _owned_scan(scan_id: int):
    scan = db.session.get(Scan, scan_id)
    if scan is None or (scan.user_id != current_user.id and not current_user.is_admin):
        return None
    return scan


@bp.post("/scans")
@login_required
@rate_limited("SCAN_RATE_LIMIT", "scan")
def create_scan():
    try:
        scan = scan_url(_json().get("url", ""), current_user, source="web")
    except InvalidURL as exc:
        return api_error(str(exc), 422, field="url")
    except ModelNotReady as exc:
        return api_error(str(exc), 503)
    return jsonify({"ok": True, "scan": scan.to_dict(detail=True)}), 201


@bp.get("/scans")
@login_required
def list_scans():
    page = max(request.args.get("page", 1, type=int), 1)
    per_page = min(max(request.args.get("per_page", 15, type=int), 5), 100)
    pagination = scan_query(current_user, request.args, allow_all=current_user.is_admin).paginate(
        page=page, per_page=per_page, error_out=False)
    return jsonify({
        "ok": True,
        "items": [s.to_dict() for s in pagination.items],
        "page": pagination.page,
        "pages": pagination.pages,
        "total": pagination.total,
        "per_page": per_page,
    })


@bp.get("/scans/<int:scan_id>")
@login_required
def get_scan(scan_id: int):
    scan = _owned_scan(scan_id)
    if scan is None:
        return api_error("Scan not found.", 404)
    return jsonify({"ok": True, "scan": scan.to_dict(detail=True)})


@bp.delete("/scans/<int:scan_id>")
@login_required
def delete_scan(scan_id: int):
    scan = _owned_scan(scan_id)
    if scan is None:
        return api_error("Scan not found.", 404)
    db.session.delete(scan)
    db.session.commit()
    return jsonify({"ok": True})


@bp.post("/scans/<int:scan_id>/feedback")
@login_required
def submit_feedback(scan_id: int):
    scan = _owned_scan(scan_id)
    if scan is None:
        return api_error("Scan not found.", 404)
    data = _json()
    verdict = data.get("verdict")
    if verdict not in ("phishing", "legitimate"):
        return api_error("Choose whether the site is phishing or legitimate.", 422, field="verdict")
    comment = (data.get("comment") or "").strip()[:1000] or None
    existing = Feedback.query.filter_by(scan_id=scan.id, user_id=current_user.id).first()
    if existing and existing.status != "pending":
        return api_error("Your feedback on this scan was already reviewed.", 409)
    if existing:
        existing.verdict, existing.comment = verdict, comment
    else:
        db.session.add(Feedback(scan_id=scan.id, user_id=current_user.id, verdict=verdict, comment=comment))
    db.session.commit()
    if not existing:
        log("feedback_submitted", f"{scan.domain} reported as {verdict}", current_user.id)
        notify_admins("New feedback to review", f"{scan.domain} reported as {verdict}.", "/admin/feedback")
    return jsonify({"ok": True, "message": "Thanks - an administrator will review your report."})


@bp.post("/batches")
@login_required
@rate_limited("SCAN_RATE_LIMIT", "batch")
def create_batch():
    file = request.files.get("file")
    if file is None or not file.filename:
        return api_error("Choose a .txt or .csv file to upload.", 422, field="file")
    try:
        urls, rejected = batch_service.parse_urls(file.filename, file.read(), current_app.config["BATCH_MAX_URLS"])
    except batch_service.BatchError as exc:
        return api_error(str(exc), 422, field="file")
    try:
        from ..ml.registry import registry

        registry.get()
    except ModelNotReady as exc:
        return api_error(str(exc), 503)
    job = batch_service.create(current_user, file.filename, urls)
    batch_service.start_background(current_app._get_current_object(), job.id)
    log("batch_started", f"{len(urls)} URLs from {file.filename}", current_user.id)
    return jsonify({"ok": True, "job": job.to_dict(), "rejected": rejected}), 202


@bp.get("/batches/<int:job_id>")
@login_required
def get_batch(job_id: int):
    job = db.session.get(BatchJob, job_id)
    if job is None or job.user_id != current_user.id:
        return api_error("Batch not found.", 404)
    return jsonify({"ok": True, "job": job.to_dict()})


@bp.get("/stats/dashboard")
@login_required
def dashboard_stats():
    scope_all = current_user.is_admin and request.args.get("scope") == "all"
    days = min(max(request.args.get("days", 30, type=int), 7), 90)
    return jsonify({"ok": True, "stats": stats.dashboard(None if scope_all else current_user, days)})


@bp.get("/notifications")
@login_required
def notifications():
    items = (Notification.query.filter_by(user_id=current_user.id)
             .order_by(Notification.created_at.desc()).limit(15).all())
    unread = Notification.query.filter_by(user_id=current_user.id, read_at=None).count()
    return jsonify({"ok": True, "items": [n.to_dict() for n in items], "unread": unread})


@bp.post("/notifications/read")
@login_required
def mark_notifications_read():
    Notification.query.filter_by(user_id=current_user.id, read_at=None).update({"read_at": utcnow()})
    db.session.commit()
    return jsonify({"ok": True})


@bp.post("/keys")
@login_required
def create_key():
    name = (_json().get("name") or "").strip()
    if not 2 <= len(name) <= 80:
        return api_error("Give the key a name between 2 and 80 characters.", 422, field="name")
    if current_user.api_keys.filter_by(revoked_at=None).count() >= 10:
        return api_error("You can have at most 10 active keys. Revoke one first.", 409)
    if current_user.api_keys.filter_by(name=name, revoked_at=None).first():
        return api_error("You already have an active key with this name.", 409, field="name")
    key, raw = ApiKey.generate(current_user, name)
    db.session.add(key)
    db.session.commit()
    log("api_key_created", name, current_user.id)
    return jsonify({"ok": True, "key": raw, "id": key.id, "prefix": key.prefix, "name": key.name}), 201


@bp.delete("/keys/<int:key_id>")
@login_required
def revoke_key(key_id: int):
    key = db.session.get(ApiKey, key_id)
    if key is None or key.user_id != current_user.id:
        return api_error("Key not found.", 404)
    if key.is_revoked:
        return api_error("Key is already revoked.", 409)
    key.revoke()
    db.session.commit()
    log("api_key_revoked", key.name, current_user.id)
    return jsonify({"ok": True})
