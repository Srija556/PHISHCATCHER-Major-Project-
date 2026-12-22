"""Administration: model training/versions, datasets, feedback review, verified samples,
reputation lists, users and adversarial testing."""
import uuid
from pathlib import Path

from flask import Blueprint, Response, abort, current_app, jsonify, render_template, request
from flask_login import current_user
from sqlalchemy.exc import IntegrityError

from ..extensions import db
from ..ml.dataset import DatasetError, load_dataframe, summarize
from ..ml.estimators import resolve_backend, tensorflow_available
from ..ml.features import extract_features
from ..ml.registry import ModelNotReady
from ..models import (AdversarialRun, Feedback, ModelVersion, ReputationEntry, Scan, TrainingDataset, User,
                      VerifiedSample)
from ..models.base import utcnow
from ..services import adversarial, reports, stats
from ..services import training_jobs as jobs
from ..services.activity import log, notify
from ..services.fetcher import fetch
from ..services.reputation import normalize_domain
from ..utils.security import admin_required, api_error
from ..utils.urls import InvalidURL, normalize_url

bp = Blueprint("admin", __name__, url_prefix="/admin")


@bp.before_request
@admin_required
def guard():
    """Every admin route requires an administrator."""


def _json() -> dict:
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def _get_or_404(model, ident):
    obj = db.session.get(model, ident)
    if obj is None:
        abort(404)
    return obj


# ---------------------------------------------------------------- pages
@bp.route("/")
def overview():
    return render_template("pages/admin/overview.html", counts=stats.admin_counts(),
                           stats=stats.dashboard(None), feed=stats.activity_feed(None, 10),
                           models=ModelVersion.query.order_by(ModelVersion.created_at.desc()).limit(3).all())


@bp.route("/models")
def models():
    jobs.builtin_dataset(current_app)
    versions = ModelVersion.query.order_by(ModelVersion.created_at.desc()).all()
    datasets = TrainingDataset.query.order_by(TrainingDataset.is_builtin.desc(), TrainingDataset.created_at.desc()).all()
    active = next((v for v in versions if v.is_active), None)
    selected_id = request.args.get("v", type=int)
    selected = next((v for v in versions if v.id == selected_id), None) or active or next(
        (v for v in versions if v.status == "ready"), None)
    from .main import PAPER_REPORTED

    return render_template("pages/admin/models.html", versions=versions, datasets=datasets, selected=selected,
                           verified_count=VerifiedSample.query.count(), paper=PAPER_REPORTED,
                           tf_available=tensorflow_available())


@bp.route("/feedback")
def feedback():
    status = request.args.get("status", "pending")
    query = Feedback.query
    if status in ("pending", "approved", "rejected"):
        query = query.filter_by(status=status)
    items = query.order_by(Feedback.created_at.desc()).limit(200).all()
    return render_template("pages/admin/feedback.html", items=items, status=status)


@bp.route("/samples")
def samples():
    items = VerifiedSample.query.order_by(VerifiedSample.created_at.desc()).limit(500).all()
    return render_template("pages/admin/samples.html", items=items)


@bp.route("/reputation")
def reputation():
    items = ReputationEntry.query.order_by(ReputationEntry.created_at.desc()).all()
    return render_template("pages/admin/reputation.html", items=items)


@bp.route("/users")
def users():
    q = (request.args.get("q") or "").strip()
    query = User.query
    if q:
        query = query.filter(db.or_(User.email.ilike(f"%{q}%"), User.name.ilike(f"%{q}%")))
    items = query.order_by(User.created_at.desc()).all()
    counts = dict(db.session.query(Scan.user_id, db.func.count(Scan.id)).group_by(Scan.user_id).all())
    return render_template("pages/admin/users.html", items=items, scan_counts=counts, q=q)


@bp.route("/adversarial")
def adversarial_page():
    runs = AdversarialRun.query.order_by(AdversarialRun.created_at.desc()).limit(20).all()
    return render_template("pages/admin/adversarial.html", runs=runs)


@bp.route("/models/<int:version_id>/metrics.csv")
def model_metrics_csv(version_id: int):
    version = _get_or_404(ModelVersion, version_id)
    return Response(reports.model_metrics_csv(version), mimetype="text/csv", headers={
        "Content-Disposition": f'attachment; filename="phishcatcher-{version.version}-metrics.csv"'})


# ---------------------------------------------------------------- models API
@bp.post("/api/models/train")
def train_model():
    data = _json()
    dataset = db.session.get(TrainingDataset, data.get("dataset_id") or 0) or jobs.builtin_dataset(current_app)
    backend = data.get("backend", current_app.config["ANN_BACKEND"])
    if backend not in ("auto", "keras", "sklearn"):
        return api_error("Unknown ANN backend.", 422, field="backend")
    try:
        epochs = int(data.get("epochs") or current_app.config["ANN_EPOCHS"])
    except (TypeError, ValueError):
        return api_error("Epochs must be a number.", 422, field="epochs")
    if not 1 <= epochs <= 500:
        return api_error("Epochs must be between 1 and 500.", 422, field="epochs")
    options = jobs.options_from_config(current_app, backend=backend, epochs=epochs,
                                       cross_validate_10=bool(data.get("cv10")))
    try:
        resolve_backend(backend)
        version = jobs.create_job(current_user.id, dataset, bool(data.get("include_verified", True)), options)
    except jobs.TrainingInProgress as exc:
        return api_error(str(exc), 409)
    except RuntimeError as exc:
        return api_error(str(exc), 422, field="backend")
    jobs.start_background(current_app._get_current_object(), version.id, options)
    log("training_started", f"{version.version} on {dataset.name}", current_user.id)
    return jsonify({"ok": True, "version": version.to_dict()}), 202


@bp.get("/api/models/<int:version_id>")
def model_status(version_id: int):
    return jsonify({"ok": True, "version": _get_or_404(ModelVersion, version_id).to_dict()})


@bp.post("/api/models/<int:version_id>/activate")
def activate_model(version_id: int):
    version = _get_or_404(ModelVersion, version_id)
    try:
        jobs.activate(version)
    except ValueError as exc:
        return api_error(str(exc), 409)
    log("model_activated", version.version, current_user.id)
    return jsonify({"ok": True})


@bp.delete("/api/models/<int:version_id>")
def delete_model(version_id: int):
    version = _get_or_404(ModelVersion, version_id)
    if version.is_active:
        return api_error("The active model cannot be deleted. Activate another version first.", 409)
    if version.status == "training":
        return api_error("A model cannot be deleted while it is training.", 409)
    if version.artifact_path:
        Path(version.artifact_path).unlink(missing_ok=True)
    VerifiedSample.query.filter_by(used_in_version_id=version.id).update({"used_in_version_id": None})
    db.session.delete(version)
    db.session.commit()
    log("model_deleted", version.version, current_user.id)
    return jsonify({"ok": True})


# ---------------------------------------------------------------- datasets API
@bp.post("/api/datasets")
def upload_dataset():
    file = request.files.get("file")
    if file is None or not file.filename:
        return api_error("Choose a .csv or .arff dataset file.", 422, field="file")
    suffix = Path(file.filename).suffix.lower()
    if suffix not in (".csv", ".arff"):
        return api_error("Only .csv and .arff files are supported.", 422, field="file")
    dest_dir = Path(current_app.config["UPLOAD_DIR"]) / "datasets"
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / f"{uuid.uuid4().hex}{suffix}"
    file.save(dest)
    try:
        summary = summarize(load_dataframe(dest))
    except (DatasetError, ValueError, UnicodeDecodeError) as exc:
        dest.unlink(missing_ok=True)
        return api_error(f"Dataset rejected: {exc}", 422, field="file")
    name = (request.form.get("name") or Path(file.filename).stem).strip()[:255] or "Uploaded dataset"
    ds = TrainingDataset(name=name, stored_path=str(dest), rows=summary["rows"], phishing=summary["phishing"],
                         legitimate=summary["legitimate"], uploaded_by_id=current_user.id)
    db.session.add(ds)
    db.session.commit()
    log("dataset_uploaded", f"{name} ({summary['rows']} rows)", current_user.id)
    return jsonify({"ok": True, "dataset": ds.to_dict(), "summary": summary}), 201


@bp.delete("/api/datasets/<int:dataset_id>")
def delete_dataset(dataset_id: int):
    ds = _get_or_404(TrainingDataset, dataset_id)
    if ds.is_builtin:
        return api_error("The built-in paper dataset cannot be deleted.", 409)
    Path(ds.stored_path).unlink(missing_ok=True)
    db.session.delete(ds)
    db.session.commit()
    return jsonify({"ok": True})


# ---------------------------------------------------------------- feedback & samples API
def _add_sample(url: str, label: int, features: dict, source: str, feedback_id=None) -> VerifiedSample:
    sample = VerifiedSample.query.filter_by(url=url).first()
    if sample:
        sample.label, sample.features, sample.source = label, features, source
        sample.used_in_version_id = None
    else:
        sample = VerifiedSample(url=url, label=label, features=features, source=source,
                                feedback_id=feedback_id, added_by_id=current_user.id)
        db.session.add(sample)
    return sample


@bp.patch("/api/feedback/<int:feedback_id>")
def review_feedback(feedback_id: int):
    item = _get_or_404(Feedback, feedback_id)
    status = _json().get("status")
    if status not in ("approved", "rejected"):
        return api_error("Status must be 'approved' or 'rejected'.", 422)
    if item.status != "pending":
        return api_error("This feedback has already been reviewed.", 409)
    item.status, item.reviewed_by_id, item.reviewed_at = status, current_user.id, utcnow()
    if status == "approved":
        label = 1 if item.verdict == "phishing" else 0
        _add_sample(item.scan.url, label, item.scan.features, "feedback", item.id)
    db.session.commit()
    notify(item.user_id, f"Your report was {status}",
           f"{item.scan.domain}: {'added to the verified training samples' if status == 'approved' else 'not accepted'}.",
           f"/scans/{item.scan_id}", "success" if status == "approved" else "info")
    log("feedback_reviewed", f"{item.scan.domain} {status}", current_user.id)
    return jsonify({"ok": True, "feedback": item.to_dict()})


@bp.post("/api/samples")
def add_sample():
    data = _json()
    try:
        url = normalize_url(data.get("url", ""))
    except InvalidURL as exc:
        return api_error(str(exc), 422, field="url")
    if data.get("label") not in ("phishing", "legitimate"):
        return api_error("Choose a label.", 422, field="label")
    cfg = current_app.config
    page = fetch(url, timeout=cfg["FETCH_TIMEOUT"], max_bytes=cfg["FETCH_MAX_BYTES"],
                 allow_private=cfg["ALLOW_PRIVATE_FETCH"])
    sample = _add_sample(url, 1 if data["label"] == "phishing" else 0,
                         extract_features(url, page.html, page.final_url), "manual")
    db.session.commit()
    log("sample_added", f"{url} as {data['label']}", current_user.id)
    return jsonify({"ok": True, "sample": sample.to_dict(), "page_fetched": page.ok}), 201


@bp.delete("/api/samples/<int:sample_id>")
def delete_sample(sample_id: int):
    db.session.delete(_get_or_404(VerifiedSample, sample_id))
    db.session.commit()
    return jsonify({"ok": True})


# ---------------------------------------------------------------- reputation API
@bp.post("/api/reputation")
def add_reputation():
    data = _json()
    try:
        domain = normalize_domain(data.get("domain", ""))
    except ValueError as exc:
        return api_error(str(exc), 422, field="domain")
    if data.get("list_type") not in ("allow", "block"):
        return api_error("Choose allowlist or blocklist.", 422, field="list_type")
    entry = ReputationEntry(domain=domain, list_type=data["list_type"],
                            reason=(data.get("reason") or "").strip()[:500] or None, added_by_id=current_user.id)
    db.session.add(entry)
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        return api_error(f"{domain} is already on a list.", 409, field="domain")
    log("reputation_added", f"{domain} -> {data['list_type']}list", current_user.id)
    return jsonify({"ok": True, "entry": entry.to_dict()}), 201


@bp.patch("/api/reputation/<int:entry_id>")
def update_reputation(entry_id: int):
    entry = _get_or_404(ReputationEntry, entry_id)
    data = _json()
    if "list_type" in data:
        if data["list_type"] not in ("allow", "block"):
            return api_error("Choose allowlist or blocklist.", 422)
        entry.list_type = data["list_type"]
    if "reason" in data:
        entry.reason = (data.get("reason") or "").strip()[:500] or None
    db.session.commit()
    return jsonify({"ok": True, "entry": entry.to_dict()})


@bp.delete("/api/reputation/<int:entry_id>")
def delete_reputation(entry_id: int):
    entry = _get_or_404(ReputationEntry, entry_id)
    db.session.delete(entry)
    db.session.commit()
    log("reputation_removed", entry.domain, current_user.id)
    return jsonify({"ok": True})


# ---------------------------------------------------------------- users API
@bp.patch("/api/users/<int:user_id>")
def update_user(user_id: int):
    user = _get_or_404(User, user_id)
    data = _json()
    if user.id == current_user.id:
        return api_error("You cannot change your own role or status.", 409)
    if "role" in data:
        if data["role"] not in ("user", "admin"):
            return api_error("Unknown role.", 422)
        user.role = data["role"]
    if "is_active" in data:
        user.is_active_flag = bool(data["is_active"])
    db.session.commit()
    log("user_updated", f"{user.email}: role={user.role}, active={user.is_active_flag}", current_user.id)
    return jsonify({"ok": True, "user": user.to_dict()})


@bp.delete("/api/users/<int:user_id>")
def delete_user(user_id: int):
    user = _get_or_404(User, user_id)
    if user.id == current_user.id:
        return api_error("You cannot delete your own account.", 409)
    db.session.delete(user)
    db.session.commit()
    log("user_deleted", user.email, current_user.id)
    return jsonify({"ok": True})


# ---------------------------------------------------------------- adversarial API
@bp.post("/api/adversarial")
def run_adversarial():
    try:
        run = adversarial.run(current_user, _json().get("url", ""))
    except InvalidURL as exc:
        return api_error(str(exc), 422, field="url")
    except ModelNotReady as exc:
        return api_error(str(exc), 503)
    log("adversarial_test", f"{run.base_url} - {run.detection_rate:.0%} detected", current_user.id)
    return jsonify({"ok": True, "run": run.to_dict()}), 201


@bp.delete("/api/adversarial/<int:run_id>")
def delete_adversarial(run_id: int):
    db.session.delete(_get_or_404(AdversarialRun, run_id))
    db.session.commit()
    return jsonify({"ok": True})
