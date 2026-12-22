"""Turn the model's phishing probability plus reputation signals into a risk result.

The weights below are engineering choices for this project (not values from
the base paper). They are kept small so the trained model stays the primary
signal, and every adjustment is recorded as a human-readable note.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

YOUNG_DOMAIN_DAYS = 30
NEW_DOMAIN_DAYS = 180


@dataclass
class RiskResult:
    score: float
    level: str
    confidence: float
    adjustments: list[dict] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)


def level_for(score: float, thresholds: dict) -> str:
    if score >= thresholds["critical"]:
        return "critical"
    if score >= thresholds["high"]:
        return "high"
    if score >= thresholds["suspicious"]:
        return "suspicious"
    return "safe"


def assess(probability: float, *, url: str, page_fetched: bool, enrichment: dict,
           reputation: Optional[dict], thresholds: dict, url_only_cap: bool = True) -> RiskResult:
    score = probability * 100
    adjustments: list[dict] = []
    notes: list[str] = []

    def adjust(delta: float, reason: str):
        nonlocal score
        adjustments.append({"delta": delta, "reason": reason})
        score += delta

    if not page_fetched and url_only_cap and score >= thresholds["high"]:
        capped = thresholds["high"] - 1
        adjustments.append({"delta": round(capped - score, 1),
                            "reason": "Unverified: page content unavailable, so the model alone cannot rate above Suspicious"})
        score = capped

    if url.lower().startswith("http://"):
        adjust(8, "Site does not use HTTPS (no encryption)")

    if enrichment.get("enabled"):
        age = enrichment.get("domain_age") or {}
        if age.get("known"):
            if age["age_days"] < YOUNG_DOMAIN_DAYS:
                adjust(12, f"Domain registered only {age['age_days']} days ago")
            elif age["age_days"] < NEW_DOMAIN_DAYS:
                adjust(5, f"Domain is less than six months old ({age['age_days']} days)")
        tls = enrichment.get("ssl") or {}
        if url.lower().startswith("https://") and tls.get("valid") is False:
            adjust(10, "HTTPS certificate is not trusted")
        if not (enrichment.get("dns") or {}).get("resolves", True):
            adjust(5, "Domain does not resolve in DNS")

    sb = (enrichment.get("safe_browsing") or {}) if enrichment.get("enabled") else {}
    if sb.get("flagged"):
        score = max(score, 95)
        adjustments.append({"delta": None, "reason": "Flagged by Google Safe Browsing: " + ", ".join(sb["threats"])})

    if reputation:
        if reputation["list_type"] == "block":
            score = max(score, 97)
            adjustments.append({"delta": None, "reason": f"Domain is on the PhishCatcher blocklist ({reputation['domain']})"})
        elif reputation["list_type"] == "allow":
            score = min(score, 10)
            adjustments.append({"delta": None, "reason": f"Domain is on the verified allowlist ({reputation['domain']})"})

    if not page_fetched:
        notes.append("Page content could not be analysed; the verdict relies on URL features "
                     "(page features were filled with dataset medians).")

    score = max(0.0, min(100.0, score))
    confidence = max(probability, 1 - probability)
    return RiskResult(score=round(score, 1), level=level_for(score, thresholds), confidence=round(confidence, 4),
                      adjustments=adjustments, notes=notes)
