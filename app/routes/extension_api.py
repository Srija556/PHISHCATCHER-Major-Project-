"""Versioned API for the Chrome extension (API-key auth, CSRF-exempt)."""
from flask import Blueprint, g, jsonify, request, url_for

from ..ml.registry import ModelNotReady, registry
from ..services.scanner import scan_url
from ..utils.security import api_error, api_key_required, rate_limited
from ..utils.urls import InvalidURL

bp = Blueprint("extension_api", __name__, url_prefix="/api/v1")


@bp.get("/ping")
@api_key_required
def ping():
    try:
        version = registry.get().version
    except ModelNotReady:
        version = None
    return jsonify({"ok": True, "user": g.api_user.name, "model_version": version})


@bp.post("/scan")
@api_key_required
@rate_limited("SCAN_RATE_LIMIT", "scan")
def scan():
    data = request.get_json(silent=True) or {}
    html = data.get("html")
    if html is not None and not isinstance(html, str):
        return api_error("'html' must be a string.", 422)
    try:
        result = scan_url(data.get("url", ""), g.api_user, source="extension", html=html,
                          final_url=data.get("final_url") or None)
    except InvalidURL as exc:
        return api_error(str(exc), 422)
    except ModelNotReady as exc:
        return api_error(str(exc), 503)
    payload = result.to_dict()
    payload["explanations"] = [e for e in result.explanations if e["direction"] == "phishing"][:5]
    payload["adjustments"] = (result.reputation or {}).get("adjustments", [])
    payload["report_url"] = url_for("scans.detail", scan_id=result.id, _external=True)
    return jsonify({"ok": True, "scan": payload})
