"""Batch scanning of uploaded URL lists (.txt or .csv)."""
from __future__ import annotations

import csv
import io
import logging
import threading

from flask import Flask

from ..extensions import db
from ..models import BatchJob, User
from ..utils.urls import InvalidURL, normalize_url
from .scanner import scan_url

logger = logging.getLogger(__name__)
ALLOWED_EXTENSIONS = {".txt", ".csv"}


class BatchError(ValueError):
    pass


def parse_urls(filename: str, raw: bytes, limit: int) -> tuple[list[str], int]:
    """Return (unique valid URLs, number of rejected lines)."""
    ext = "." + filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in ALLOWED_EXTENSIONS:
        raise BatchError("Upload a .txt or .csv file with one URL per line.")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise BatchError("File must be UTF-8 encoded text.") from exc

    if ext == ".csv":
        reader = csv.reader(io.StringIO(text))
        rows = list(reader)
        if rows and any(h.strip().lower() in ("url", "urls", "link") for h in rows[0]):
            col = next(i for i, h in enumerate(rows[0]) if h.strip().lower() in ("url", "urls", "link"))
            candidates = [r[col] for r in rows[1:] if len(r) > col]
        else:
            candidates = [r[0] for r in rows if r]
    else:
        candidates = text.splitlines()

    urls, rejected, seen = [], 0, set()
    for item in candidates:
        item = item.strip()
        if not item or item.startswith("#"):
            continue
        try:
            url = normalize_url(item)
        except InvalidURL:
            rejected += 1
            continue
        if url not in seen:
            seen.add(url)
            urls.append(url)
    if not urls:
        raise BatchError("No valid URLs were found in the file.")
    if len(urls) > limit:
        raise BatchError(f"Too many URLs ({len(urls)}). The limit per batch is {limit}.")
    return urls, rejected


def create(user: User, filename: str, urls: list[str]) -> BatchJob:
    job = BatchJob(user_id=user.id, filename=filename[:255], total=len(urls), urls=urls, status="queued")
    db.session.add(job)
    db.session.commit()
    return job


def run(job_id: int) -> None:
    job = db.session.get(BatchJob, job_id)
    user = db.session.get(User, job.user_id)
    job.status = "running"
    db.session.commit()
    try:
        for url in job.urls:
            try:
                scan_url(url, user, source="batch", batch=job)
                job.completed += 1
            except Exception as exc:  # noqa: BLE001 - one bad URL must not stop the batch
                db.session.rollback()
                logger.warning("Batch %s: %s failed: %s", job.id, url, exc)
                job.failed += 1
            db.session.commit()
        job.status = "completed"
    except Exception as exc:  # noqa: BLE001
        db.session.rollback()
        job.status = "failed"
        job.error = str(exc)[:1000]
    db.session.commit()


def start_background(app: Flask, job_id: int) -> None:
    def target():
        with app.app_context():
            run(job_id)

    threading.Thread(target=target, name=f"batch-{job_id}", daemon=True).start()
