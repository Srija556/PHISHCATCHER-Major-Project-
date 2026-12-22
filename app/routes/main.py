"""Public pages: landing, research and Chrome extension download."""
import io
import zipfile
from pathlib import Path

from flask import Blueprint, abort, current_app, render_template, send_file
from flask_login import current_user

from ..models import ModelVersion, Scan

bp = Blueprint("main", __name__)

# Figures reported by the base paper (Naseeb et al., IEEE Access 2025, Tables 15 & 16).
# Displayed only with explicit attribution, never as PhishCatcher's own results.
PAPER_REPORTED = {
    "stacked": {"accuracy": 0.972, "precision": 0.97, "recall": 0.97},
    "ann": {"accuracy": 0.9672},
    "bagging_knn": {"accuracy": 0.9541},
    "svm": {"accuracy": 0.9488},
    "logistic_regression": {"accuracy": 0.92},
}


@bp.route("/")
def index():
    model = ModelVersion.query.filter_by(is_active=True).first()
    return render_template("pages/landing.html", model=model, total_scans=Scan.query.count())


@bp.route("/research")
def research():
    model = ModelVersion.query.filter_by(is_active=True).first()
    return render_template("pages/research.html", model=model, paper=PAPER_REPORTED)


@bp.route("/extension")
def extension():
    return render_template("pages/extension.html", has_keys=current_user.is_authenticated
                           and current_user.api_keys.filter_by(revoked_at=None).count() > 0)


@bp.route("/extension/download")
def extension_download():
    root = Path(current_app.root_path).parent / "extension"
    if not root.is_dir():
        abort(404)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for file in sorted(root.rglob("*")):
            if file.is_file():
                zf.write(file, Path("phishcatcher-extension") / file.relative_to(root))
    buf.seek(0)
    return send_file(buf, mimetype="application/zip", as_attachment=True,
                     download_name="phishcatcher-extension.zip")
