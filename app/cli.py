"""Flask CLI commands: ``flask --app run <command>``."""
from __future__ import annotations

import hashlib
from pathlib import Path

import click
import requests
from flask import Flask, current_app

from .extensions import db

DATASET_URL = ("https://data.mendeley.com/public-files/datasets/h3cgnj8hft/files/"
               "84a399ef-c57e-4ee6-9207-7bffb5ace261/file_downloaded")
DATASET_SHA256 = "052df52c43ce9900cc78f76d54e0e0296697b2c9c57f3ac0fcfa2990852467a9"


def register_cli(app: Flask) -> None:
    @app.cli.command("init-db")
    def init_db():
        """Create all database tables."""
        db.create_all()
        click.secho("Database ready.", fg="green")

    @app.cli.command("create-admin")
    @click.option("--email", prompt=True)
    @click.option("--name", prompt=True)
    @click.password_option()
    def create_admin(email, name, password):
        """Create an administrator account (or promote an existing user)."""
        from .models import User

        if len(password) < 8:
            raise click.ClickException("Password must be at least 8 characters.")
        email = email.strip().lower()
        user = User.query.filter_by(email=email).first()
        if user:
            user.role = "admin"
            click.echo(f"Promoted existing user {email} to admin.")
        else:
            user = User(email=email, name=name.strip(), role="admin")
            user.set_password(password)
            db.session.add(user)
            click.echo(f"Created admin {email}.")
        db.session.commit()

    @app.cli.command("fetch-dataset")
    def fetch_dataset():
        """Download the paper's dataset from Mendeley Data and verify its checksum."""
        path = Path(current_app.config["DATASET_PATH"])
        path.parent.mkdir(parents=True, exist_ok=True)
        click.echo(f"Downloading to {path} ...")
        resp = requests.get(DATASET_URL, timeout=120)
        resp.raise_for_status()
        digest = hashlib.sha256(resp.content).hexdigest()
        if digest != DATASET_SHA256:
            raise click.ClickException(f"Checksum mismatch ({digest}); file not saved.")
        path.write_bytes(resp.content)
        click.secho("Dataset downloaded and verified.", fg="green")

    @app.cli.command("train")
    @click.option("--epochs", type=int, default=None, help="Max ANN epochs (paper: 150).")
    @click.option("--backend", type=click.Choice(["auto", "keras", "sklearn"]), default=None)
    @click.option("--cv10", is_flag=True, help="Also run 10-fold cross-validation (slow).")
    @click.option("--no-verified", is_flag=True, help="Ignore admin-verified samples.")
    def train_cmd(epochs, backend, cv10, no_verified):
        """Train the stacked ensemble on the built-in dataset and register it."""
        from .services import training_jobs as jobs

        overrides = {"cross_validate_10": cv10}
        if epochs:
            overrides["epochs"] = epochs
        if backend:
            overrides["backend"] = backend
        options = jobs.options_from_config(current_app, **overrides)
        dataset = jobs.builtin_dataset(current_app)
        version = jobs.create_job(None, dataset, include_verified=not no_verified, options=options)
        click.echo(f"Training {version.version} (backend={options.backend}, epochs={options.epochs}) ...")
        jobs.run_job(version.id, options)
        db.session.refresh(version)
        if version.status != "ready":
            raise click.ClickException(f"Training failed: {version.error}")
        for name, m in version.metrics["models"].items():
            click.echo(f"  {name:<20} acc={m['accuracy']:.4f} prec={m['precision']:.4f} "
                       f"rec={m['recall']:.4f} f1={m['f1']:.4f} auc={m['auc']:.4f}")
        click.secho(f"Model {version.version} ready{' and active' if version.is_active else ''}.", fg="green")
