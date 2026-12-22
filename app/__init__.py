"""PhishCatcher application factory."""
from __future__ import annotations

import logging
import os
from logging.handlers import RotatingFileHandler
from pathlib import Path

from flask import Flask, jsonify, render_template, request
from flask_wtf.csrf import CSRFError
from sqlalchemy import event
from sqlalchemy.engine import Engine
from werkzeug.exceptions import HTTPException

from config import CONFIGS
from .extensions import csrf, db, login_manager

CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src 'self' https://fonts.gstatic.com; "
    "img-src 'self' data: https://www.google.com; "
    "connect-src 'self'; "
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
)


@event.listens_for(Engine, "connect")
def _sqlite_pragmas(dbapi_conn, _record):
    if dbapi_conn.__class__.__module__.startswith("sqlite3"):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.execute("PRAGMA journal_mode=WAL")
        cur.execute("PRAGMA busy_timeout=15000")
        cur.close()


def create_app(config_name: str | None = None) -> Flask:
    config_name = config_name or os.getenv("FLASK_ENV_NAME", "development")
    app = Flask(__name__, instance_relative_config=True)
    app.config.from_object(CONFIGS[config_name])
    if not app.config.get("SECRET_KEY"):
        raise RuntimeError("SECRET_KEY is not set. Copy .env.example to .env and set a random SECRET_KEY.")

    for directory in (Path(app.instance_path), app.config["UPLOAD_DIR"], app.config["MODEL_DIR"]):
        Path(directory).mkdir(parents=True, exist_ok=True)

    _configure_logging(app)
    db.init_app(app)
    login_manager.init_app(app)
    csrf.init_app(app)

    from .models import User

    @login_manager.user_loader
    def load_user(user_id: str):
        user = db.session.get(User, int(user_id))
        return user if user and user.is_active else None

    from .routes import register_blueprints

    register_blueprints(app)
    _register_template_helpers(app)
    _register_error_handlers(app)
    _register_security_headers(app)

    from .cli import register_cli

    register_cli(app)

    with app.app_context():
        db.create_all()
        if not app.testing:
            from .services.training_jobs import fail_interrupted_jobs

            fail_interrupted_jobs()
    return app


def _configure_logging(app: Flask) -> None:
    level = getattr(logging, app.config["LOG_LEVEL"].upper(), logging.INFO)
    app.logger.setLevel(level)
    if app.testing:
        return
    log_dir = Path(app.instance_path) / "logs"
    log_dir.mkdir(exist_ok=True)
    handler = RotatingFileHandler(log_dir / "phishcatcher.log", maxBytes=2_000_000, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s [%(name)s] %(message)s"))
    handler.setLevel(level)
    root = logging.getLogger()
    root.setLevel(level)
    if not any(isinstance(h, RotatingFileHandler) for h in root.handlers):
        root.addHandler(handler)
    console = logging.StreamHandler()
    console.setFormatter(logging.Formatter("%(levelname)s [%(name)s] %(message)s"))
    console.setLevel(level)
    if not any(type(h) is logging.StreamHandler for h in root.handlers):
        root.addHandler(console)


def _register_template_helpers(app: Flask) -> None:
    from flask_login import current_user

    from .ml.features import FEATURE_INFO
    from .models import ModelVersion, Notification
    from .models.scan import RISK_LABELS

    feature_labels = {name: info.label for name, info in FEATURE_INFO.items()}
    group_names = {"url": "URL", "html": "Page", "rt": "Rule"}
    feature_groups = {name: group_names[info.group] for name, info in FEATURE_INFO.items()}

    @app.context_processor
    def inject_globals():
        ctx = {"RISK_LABELS": RISK_LABELS, "feature_labels": feature_labels, "feature_groups": feature_groups,
               "unread_notifications": 0, "pending_feedback": 0}
        if current_user.is_authenticated:
            ctx["unread_notifications"] = Notification.query.filter_by(user_id=current_user.id, read_at=None).count()
            if current_user.is_admin:
                from .models import Feedback

                ctx["pending_feedback"] = Feedback.query.filter_by(status="pending").count()
        ctx["active_model"] = ModelVersion.query.filter_by(is_active=True).first()
        return ctx

    @app.template_filter("pct")
    def pct(value, digits=1):
        return "-" if value is None else f"{value * 100:.{digits}f}%"

    @app.template_filter("dt")
    def dt(value, fmt="%d %b %Y, %H:%M"):
        return value.strftime(fmt) if value else "-"


def _wants_json() -> bool:
    return request.path.startswith(("/api/", "/admin/api/")) or request.is_json


def _register_error_handlers(app: Flask) -> None:
    messages = {
        400: ("Bad request", "The request could not be understood."),
        403: ("Access denied", "You don't have permission to view this page."),
        404: ("Page not found", "The page you're looking for doesn't exist or was moved."),
        405: ("Method not allowed", "That action isn't supported here."),
        413: ("File too large", "The uploaded file exceeds the size limit."),
        429: ("Slow down", "Too many requests. Please wait a moment and try again."),
        500: ("Something went wrong", "An unexpected error occurred. It has been logged."),
    }

    @app.errorhandler(CSRFError)
    def csrf_error(err):
        if _wants_json():
            return jsonify({"ok": False, "error": "Your session expired. Refresh the page and try again."}), 400
        return render_template("pages/error.html", code=400, title="Session expired",
                               message="Your form expired. Go back, refresh the page and try again."), 400

    @app.errorhandler(HTTPException)
    def http_error(err):
        title, message = messages.get(err.code, (err.name, err.description))
        if _wants_json():
            return jsonify({"ok": False, "error": message}), err.code
        return render_template("pages/error.html", code=err.code, title=title, message=message), err.code

    @app.errorhandler(Exception)
    def unhandled(err):
        app.logger.exception("Unhandled error: %s", err)
        db.session.rollback()
        title, message = messages[500]
        if _wants_json():
            return jsonify({"ok": False, "error": message}), 500
        return render_template("pages/error.html", code=500, title=title, message=message), 500


def _register_security_headers(app: Flask) -> None:
    @app.after_request
    def headers(resp):
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        resp.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if resp.mimetype == "text/html":
            resp.headers.setdefault("Content-Security-Policy", CSP)
        return resp
