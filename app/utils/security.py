"""Authorization helpers: admin guard, API-key auth and a small rate limiter."""
from __future__ import annotations

import threading
import time
from collections import defaultdict, deque
from functools import wraps

from flask import abort, current_app, g, jsonify, request
from flask_login import current_user

from ..extensions import db
from ..models import ApiKey
from ..models.base import utcnow


def admin_required(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        if not current_user.is_authenticated:
            return current_app.login_manager.unauthorized()
        if not current_user.is_admin:
            abort(403)
        return view(*args, **kwargs)

    return wrapper


def api_error(message: str, status: int, **extra):
    return jsonify({"ok": False, "error": message, **extra}), status


def api_key_required(view):
    """Authenticate requests from the Chrome extension via ``X-API-Key`` or a Bearer token."""

    @wraps(view)
    def wrapper(*args, **kwargs):
        raw = request.headers.get("X-API-Key", "")
        auth = request.headers.get("Authorization", "")
        if not raw and auth.lower().startswith("bearer "):
            raw = auth[7:].strip()
        if not raw:
            return api_error("Missing API key. Create one under Settings > API keys.", 401)
        key = ApiKey.query.filter_by(key_hash=ApiKey.hash_key(raw)).first()
        if key is None or key.is_revoked or not key.user.is_active:
            return api_error("Invalid or revoked API key.", 401)
        key.last_used_at = utcnow()
        db.session.commit()
        g.api_user = key.user
        return view(*args, **kwargs)

    return wrapper


class RateLimiter:
    """In-memory sliding-window limiter (per process). Adequate for a single-instance deployment."""

    def __init__(self):
        self._hits: dict[str, deque] = defaultdict(deque)
        self._lock = threading.Lock()

    def hit(self, key: str, limit: int, window: float = 60.0) -> tuple[bool, int]:
        now = time.monotonic()
        with self._lock:
            hits = self._hits[key]
            while hits and now - hits[0] > window:
                hits.popleft()
            if len(hits) >= limit:
                return False, int(window - (now - hits[0])) + 1
            hits.append(now)
            return True, 0

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()


def rate_limited(config_key: str, scope: str):
    """Limit requests per user (or per IP when anonymous) using the limit in ``config_key``."""

    def decorator(view):
        @wraps(view)
        def wrapper(*args, **kwargs):
            if request.method in ("GET", "HEAD", "OPTIONS"):
                return view(*args, **kwargs)  # only state-changing requests count
            if getattr(g, "api_user", None) is not None:
                ident = f"user:{g.api_user.id}"
            elif current_user.is_authenticated:
                ident = f"user:{current_user.id}"
            else:
                ident = f"ip:{request.remote_addr}"
            ok, retry = limiter.hit(f"{scope}:{ident}", current_app.config[config_key])
            if not ok:
                if request.is_json or request.path.startswith("/api/"):
                    resp, status = api_error(f"Too many requests. Try again in {retry}s.", 429)
                    resp.headers["Retry-After"] = str(retry)
                    return resp, status
                abort(429)
            return view(*args, **kwargs)

        return wrapper

    return decorator
