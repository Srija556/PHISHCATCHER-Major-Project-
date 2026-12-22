from app.services.risk import assess, level_for

LIMITS = {"suspicious": 35, "high": 60, "critical": 85}
NO_ENRICHMENT = {"enabled": False}


def test_levels():
    assert [level_for(s, LIMITS) for s in (0, 35, 60, 85)] == ["safe", "suspicious", "high", "critical"]


def test_url_only_verdict_is_capped_below_high():
    r = assess(0.99, url="https://x.com", page_fetched=False, enrichment=NO_ENRICHMENT, reputation=None, thresholds=LIMITS)
    assert r.level == "suspicious" and any("Unverified" in a["reason"] for a in r.adjustments)
    r = assess(0.99, url="https://x.com", page_fetched=False, enrichment=NO_ENRICHMENT, reputation=None,
               thresholds=LIMITS, url_only_cap=False)
    assert r.level == "critical"


def test_blocklist_overrides_cap_and_allowlist_caps_score():
    block = {"list_type": "block", "domain": "x.com"}
    assert assess(0.1, url="https://x.com", page_fetched=False, enrichment=NO_ENRICHMENT, reputation=block, thresholds=LIMITS).level == "critical"
    allow = {"list_type": "allow", "domain": "x.com"}
    assert assess(0.99, url="https://x.com", page_fetched=True, enrichment=NO_ENRICHMENT, reputation=allow, thresholds=LIMITS).level == "safe"


def test_plain_http_and_young_domain_raise_score():
    enr = {"enabled": True, "domain_age": {"known": True, "age_days": 3}, "ssl": {}, "dns": {"resolves": True}}
    r = assess(0.2, url="http://x.com", page_fetched=True, enrichment=enr, reputation=None, thresholds=LIMITS)
    assert r.score == 40.0  # 20 + 8 (no HTTPS) + 12 (3-day-old domain)


def test_shapley_contributions_sum_to_score_difference(app):
    from app.ml.features import extract_features
    from app.ml.registry import registry
    from app.services.explain import shapley
    from conftest import PHISH_HTML

    model = registry.get()
    feats = extract_features("http://paypal.com.secure-login.example.ru/webscr/confirm", PHISH_HTML)
    p = float(model.predict_proba([feats])[0])
    values, p_base = shapley(model, feats)
    assert abs(sum(values.values()) - (p - p_base)) < 1e-6
    assert shapley(model, feats)[0] == values  # deterministic for the same input


def test_https_drift_correction_applied(app):
    from app.services.scanner import model_features
    assert model_features({"NoHttps": 0})["NoHttps"] == 1
    app.config["HTTPS_DRIFT_CORRECTION"] = False
    assert model_features({"NoHttps": 0})["NoHttps"] == 0
