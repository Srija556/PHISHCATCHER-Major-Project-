"""Signed-in pages: dashboard, scanner, history, scan detail, batch, settings."""
from flask import Blueprint, Response, abort, flash, redirect, render_template, request, stream_with_context, url_for
from flask_login import current_user, login_required

from ..extensions import db
from ..forms import PasswordForm, ProfileForm
from ..models import BatchJob, Scan
from ..services import reports, stats
from ..services.activity import log
from ..utils.filters import scan_query

bp = Blueprint("scans", __name__)


def _owned_scan(scan_id: int) -> Scan:
    scan = db.session.get(Scan, scan_id)
    if scan is None or (scan.user_id != current_user.id and not current_user.is_admin):
        abort(404)
    return scan


@bp.route("/dashboard")
@login_required
def dashboard():
    scope_all = current_user.is_admin and request.args.get("scope") == "all"
    data = stats.dashboard(None if scope_all else current_user)
    feed = stats.activity_feed(None if scope_all else current_user)
    return render_template("pages/dashboard.html", stats=data, feed=feed, scope_all=scope_all)


@bp.route("/scan")
@login_required
def scan_page():
    recent = current_user.scans.order_by(Scan.created_at.desc()).limit(5).all()
    return render_template("pages/scan.html", recent=recent, prefill=request.args.get("url", "")[:2048])


@bp.route("/scans")
@login_required
def history():
    return render_template("pages/history.html")


@bp.route("/scans/<int:scan_id>")
@login_required
def detail(scan_id: int):
    scan = _owned_scan(scan_id)
    my_feedback = scan.feedback.filter_by(user_id=current_user.id).first()
    # The scanner page injects just the result partial after an async scan.
    template = "components/scan_result.html" if request.args.get("partial") else "pages/scan_detail.html"
    return render_template(template, scan=scan, my_feedback=my_feedback)


@bp.route("/scans/<int:scan_id>/report.pdf")
@login_required
def report_pdf(scan_id: int):
    scan = _owned_scan(scan_id)
    pdf = reports.scan_pdf(scan)
    return Response(pdf, mimetype="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="phishcatcher-scan-{scan.id}.pdf"'})


@bp.route("/scans/export.csv")
@login_required
def export_csv():
    query = scan_query(current_user, request.args, allow_all=current_user.is_admin)
    log("export_csv", f"{query.count()} scans", current_user.id)
    return Response(stream_with_context(reports.scans_csv(query.yield_per(200))), mimetype="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="phishcatcher-scans.csv"'})


@bp.route("/batch")
@login_required
def batch():
    jobs = BatchJob.query.filter_by(user_id=current_user.id).order_by(BatchJob.created_at.desc()).limit(10).all()
    return render_template("pages/batch.html", jobs=jobs)


@bp.route("/batch/<int:job_id>")
@login_required
def batch_detail(job_id: int):
    job = db.session.get(BatchJob, job_id)
    if job is None or job.user_id != current_user.id:
        abort(404)
    scans = job.scans.order_by(Scan.risk_score.desc()).all()
    return render_template("pages/batch_detail.html", job=job, scans=scans)


@bp.route("/settings", methods=["GET"])
@login_required
def settings():
    keys = current_user.api_keys.order_by(db.text("created_at desc")).all()
    return render_template("pages/settings.html", profile_form=ProfileForm(name=current_user.name),
                           password_form=PasswordForm(), keys=keys)


@bp.route("/settings/profile", methods=["POST"])
@login_required
def update_profile():
    form = ProfileForm()
    if form.validate_on_submit():
        current_user.name = form.name.data.strip()
        db.session.commit()
        flash("Profile updated.", "success")
        return redirect(url_for("scans.settings"))
    keys = current_user.api_keys.order_by(db.text("created_at desc")).all()
    return render_template("pages/settings.html", profile_form=form, password_form=PasswordForm(), keys=keys), 400


@bp.route("/settings/password", methods=["POST"])
@login_required
def update_password():
    form = PasswordForm()
    if form.validate_on_submit():
        if not current_user.check_password(form.current.data):
            form.current.errors.append("Current password is incorrect.")
        else:
            current_user.set_password(form.password.data)
            db.session.commit()
            log("password_changed", None, current_user.id)
            flash("Password changed.", "success")
            return redirect(url_for("scans.settings"))
    keys = current_user.api_keys.order_by(db.text("created_at desc")).all()
    return render_template("pages/settings.html", profile_form=ProfileForm(name=current_user.name),
                           password_form=form, keys=keys, open_tab="security"), 400
