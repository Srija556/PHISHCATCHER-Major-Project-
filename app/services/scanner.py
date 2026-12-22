"""End-to-end scan pipeline.

URL -> validation -> page fetch (or live DOM from the extension) -> 48-feature
extraction -> stacked ensemble -> risk & reputation analysis -> explanation
-> stored Scan record.
"""
from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from typing import Optional

from flask import current_app

from ..extensions import db
from ..ml.features import extract_features
from ..ml.registry import registry
from ..models import BatchJob, Scan, User
from ..utils.urls import hostname_of, normalize_url
from . import enrichment as enrichment_service
from . import reputation as reputation_service
from .activity import log
from .explain import explain
from .fetcher import fetch
from .risk import assess


def thresholds() -> dict:
    cfg = current_app.config
    return {"suspicious": cfg["RISK_SUSPICIOUS"], "high": cfg["RISK_HIGH"], "critical": cfg["RISK_CRITICAL"]}


def model_features(features: dict) -> dict:
    """Features as fed to the model, after the optional HTTPS drift correction."""
    if current_app.config["HTTPS_DRIFT_CORRECTION"]:
        return {**features, "NoHttps": 1}
    return features


def scan_url(raw_url: str, user: User, *, source: str = "web", html: Optional[str] = None,
             final_url: Optional[str] = None, batch: Optional[BatchJob] = None) -> Scan:
    cfg = current_app.config
    url = normalize_url(raw_url)
    host = hostname_of(url)
    model = registry.get()
    started = time.perf_counter()
    notes: list[str] = []

    with ThreadPoolExecutor(max_workers=2) as pool:
        enrichment_future = pool.submit(
            enrichment_service.gather, url, host,
            enabled=cfg["ENRICHMENT_ENABLED"],
            safe_browsing_key=cfg["SAFE_BROWSING_API_KEY"],
            allow_private=cfg["ALLOW_PRIVATE_FETCH"],
        )
        if html is not None:
            # Live DOM captured by the browser extension: no server-side fetch needed.
            html = html[: cfg["EXTENSION_HTML_MAX_BYTES"]]
            final_url = normalize_url(final_url) if final_url else url
            page_fetched = True
        else:
            result = fetch(url, timeout=cfg["FETCH_TIMEOUT"], max_bytes=cfg["FETCH_MAX_BYTES"],
                           allow_private=cfg["ALLOW_PRIVATE_FETCH"])
            html, final_url, page_fetched = result.html, result.final_url, result.ok
            if result.error:
                notes.append(result.error)
            if result.redirects:
                notes.append(f"Followed {len(result.redirects)} redirect(s) to {result.final_url}.")
        enrichment = enrichment_future.result()

    features = extract_features(url, html, final_url)
    model_input = model_features(features)
    probability = float(model.predict_proba([model_input])[0])
    reputation = reputation_service.lookup(host)
    risk = assess(probability, url=url, page_fetched=page_fetched, enrichment=enrichment,
                  reputation=reputation, thresholds=thresholds(), url_only_cap=cfg["URL_ONLY_CAP"])
    explanations = explain(model, model_input, probability)
    if model_input["NoHttps"] != features["NoHttps"]:
        notes.append("HTTPS was not used as a model input: the training data predates widespread HTTPS "
                     "adoption. TLS is assessed in the reputation layer instead.")
    latency = int((time.perf_counter() - started) * 1000)

    scan = Scan(
        user_id=user.id,
        batch_id=batch.id if batch else None,
        model_version_id=model.version_id,
        url=url,
        domain=host,
        source=source,
        risk_level=risk.level,
        risk_score=risk.score,
        phishing_probability=probability,
        confidence=risk.confidence,
        page_fetched=page_fetched,
        latency_ms=latency,
        features=features,
        explanations=explanations,
        reputation={"entry": reputation, "adjustments": risk.adjustments},
        enrichment=enrichment,
        notes=notes + risk.notes,
    )
    db.session.add(scan)
    db.session.commit()
    if risk.level in ("high", "critical"):
        log("threat_detected", f"{scan.risk_label} ({risk.score:.0f}) - {host}", user.id)
    return scan
