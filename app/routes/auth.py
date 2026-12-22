from urllib.parse import urlsplit

from flask import Blueprint, flash, redirect, render_template, request, url_for
from flask_login import current_user, login_required, login_user, logout_user

from ..extensions import db
from ..forms import LoginForm, RegisterForm
from ..models import User
from ..models.base import utcnow
from ..services.activity import log
from ..utils.security import rate_limited

bp = Blueprint("auth", __name__)


def _safe_next(target: str | None) -> str:
    if target and not urlsplit(target).netloc and target.startswith("/") and not target.startswith("//"):
        return target
    return url_for("scans.dashboard")


@bp.route("/login", methods=["GET", "POST"])
@rate_limited("LOGIN_RATE_LIMIT", "login")
def login():
    if current_user.is_authenticated:
        return redirect(url_for("scans.dashboard"))
    form = LoginForm()
    if form.validate_on_submit():
        user = User.query.filter_by(email=form.email.data.strip().lower()).first()
        if user is None or not user.check_password(form.password.data):
            form.password.errors.append("Incorrect email or password.")
        elif not user.is_active:
            form.email.errors.append("This account has been deactivated. Contact an administrator.")
        else:
            login_user(user, remember=form.remember.data)
            user.last_login_at = utcnow()
            db.session.commit()
            log("login", None, user.id)
            return redirect(_safe_next(request.args.get("next")))
    return render_template("pages/auth/login.html", form=form)


@bp.route("/register", methods=["GET", "POST"])
@rate_limited("LOGIN_RATE_LIMIT", "register")
def register():
    if current_user.is_authenticated:
        return redirect(url_for("scans.dashboard"))
    form = RegisterForm()
    if form.validate_on_submit():
        email = form.email.data.strip().lower()
        if User.query.filter_by(email=email).first():
            form.email.errors.append("An account with this email already exists.")
        else:
            user = User(email=email, name=form.name.data.strip())
            user.set_password(form.password.data)
            db.session.add(user)
            db.session.commit()
            log("register", None, user.id)
            login_user(user)
            flash("Welcome to PhishCatcher. Scan your first URL below.", "success")
            return redirect(url_for("scans.scan_page"))
    return render_template("pages/auth/register.html", form=form)


@bp.route("/logout", methods=["POST"])
@login_required
def logout():
    logout_user()
    flash("You have been signed out.", "info")
    return redirect(url_for("main.index"))
