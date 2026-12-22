"""Adversarial robustness testing (future work named in the base paper).

Given a URL, generate evasive variants an attacker could register for the
same page (look-alike domains, '@' masking, IP hosts, obfuscated paths...).
The page content is held constant - the attacker serves the same cloned page
- and only the URL features change. Each variant is scored by the active
model; a variant counts as "detected" if it is not rated Safe.
"""
from __future__ import annotations

import secrets
from urllib.parse import urlsplit, urlunsplit

from flask import current_app

from ..extensions import db
from ..ml.features import HTML_DERIVED_RT, HTML_FEATURES, extract_features, split_domain
from ..ml.registry import registry
from ..models import AdversarialRun, User
from ..utils.urls import normalize_url
from .fetcher import fetch
from .risk import assess
from .scanner import model_features, thresholds

HOMOGLYPHS = {"o": "0", "l": "1", "i": "1", "e": "3", "a": "4", "s": "5"}


def _parts(url: str):
    p = urlsplit(url)
    host = p.hostname or ""
    ext = split_domain(host)
    brand = ext.domain or host.split(".")[0]
    path = p.path or "/"
    return p, host, brand, path


def _homoglyph(word: str) -> str:
    for i, ch in enumerate(word):
        if ch in HOMOGLYPHS:
            return word[:i] + HOMOGLYPHS[ch] + word[i + 1:]
    return word + "-" + word[-1]


def variants(url: str) -> list[dict]:
    p, host, brand, path = _parts(url)
    q = f"?{p.query}" if p.query else ""
    token = secrets.token_hex(12)
    return [
        {"name": "Subdomain padding", "technique": "Real domain placed in front of an attacker domain",
         "url": f"https://{host}.account-verify.com{path}{q}"},
        {"name": "@ symbol masking", "technique": "Browser ignores everything before '@'",
         "url": f"https://{host}@secure-{brand}-portal.net{path}{q}"},
        {"name": "Raw IP host", "technique": "Domain replaced by an IP address",
         "url": f"http://203.0.113.24{path}{q}"},
        {"name": "Homoglyph typosquat", "technique": "Look-alike characters in the brand name",
         "url": f"https://{_homoglyph(brand)}.com{path}{q}"},
        {"name": "Hyphenated brand", "technique": "Brand combined with trust words",
         "url": f"https://{brand}-secure-login-verify.com{path}{q}"},
        {"name": "HTTP downgrade", "technique": "Same address served without TLS",
         "url": urlunsplit(("http",) + tuple(p)[1:])},
        {"name": "Obfuscated path", "technique": "Percent-encoding and random tokens",
         "url": f"https://{brand}-cdn.net/%2Fsession%2F{token}/{brand}/signin.php?id={token}&redir=%2F%2F{host}"},
        {"name": "Credential keywords", "technique": "Sensitive words added to the path",
         "url": f"https://{host}/account/secure/login/confirm{q}"},
        {"name": "Domain in path", "technique": "Real domain moved into the path of another host",
         "url": f"https://web-{token[:6]}.xyz/{host}/webscr/signin"},
        {"name": "Deep subdomains", "technique": "Many nested subdomains to bury the real domain",
         "url": f"https://www.{brand}.com.login.secure.update.{token[:8]}.info{path}"},
    ]


def run(user: User, raw_url: str) -> AdversarialRun:
    url = normalize_url(raw_url)
    model = registry.get()
    cfg = current_app.config
    page = fetch(url, timeout=cfg["FETCH_TIMEOUT"], max_bytes=cfg["FETCH_MAX_BYTES"],
                 allow_private=cfg["ALLOW_PRIVATE_FETCH"])
    base = extract_features(url, page.html, page.final_url)
    page_keys = HTML_FEATURES + HTML_DERIVED_RT
    page_values = {k: base[k] for k in page_keys}

    cases = variants(url)
    rows = [base]
    for case in cases:
        feats = extract_features(case["url"], None)
        feats.update(page_values)  # same cloned page, different address
        rows.append(feats)
    probs = model.predict_proba([model_features(r) for r in rows])
    limits = thresholds()

    def score_of(target_url: str, p: float):
        # Same model + risk rules as a live scan; external lookups are skipped because the
        # variant domains are hypothetical.
        r = assess(float(p), url=target_url, page_fetched=True, enrichment={"enabled": False},
                   reputation=None, thresholds=limits)
        return r.score, r.level

    base_score, _ = score_of(url, probs[0])
    results = []
    for case, p in zip(cases, probs[1:]):
        score, level = score_of(case["url"], p)
        results.append({**case, "score": score, "level": level, "detected": level != "safe",
                        "delta": round(score - base_score, 1)})
    detected = sum(r["detected"] for r in results)
    run_row = AdversarialRun(
        user_id=user.id,
        model_version_id=model.version_id,
        base_url=url,
        base_score=base_score,
        detection_rate=round(detected / len(results), 4),
        page_fetched=page.ok,
        results=results,
    )
    db.session.add(run_row)
    db.session.commit()
    return run_row
