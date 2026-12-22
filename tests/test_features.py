from app.ml.dataset import DatasetError, validate
from app.ml.features import FEATURE_NAMES, extract_features, extract_url_features
from app.services.reputation import candidate_domains, normalize_domain
from app.utils.urls import InvalidURL, normalize_url

import pandas as pd
import pytest

from conftest import PHISH_HTML, SAFE_HTML


def test_feature_vector_has_all_48_in_order():
    feats = extract_features("https://example.com/", SAFE_HTML)
    assert list(feats) == list(FEATURE_NAMES)
    assert len(feats) == 48
    assert all(v is not None for v in feats.values())


def test_url_features_detect_tricks():
    f = extract_url_features("http://paypal.com.secure-login.example.ru/webscr/confirm?id=1&x=2")
    assert f["NoHttps"] == 1
    assert f["DomainInSubdomains"] == 1
    assert f["NumSensitiveWords"] >= 3
    assert f["NumQueryComponents"] == 2
    assert f["SubdomainLevelRT"] == -1
    ip = extract_url_features("http://192.168.10.5/login")
    assert ip["IpAddress"] == 1
    assert extract_url_features("https://a@b.com/")["AtSymbol"] == 1


def test_url_length_rule_thresholds_match_dataset():
    assert extract_url_features("https://a.com/" + "x" * 20)["UrlLengthRT"] == 1
    assert extract_url_features("https://a.com/" + "x" * 50)["UrlLengthRT"] == 0
    assert extract_url_features("https://a.com/" + "x" * 80)["UrlLengthRT"] == -1


def test_html_features_flag_cloned_page():
    f = extract_features("http://login.evil-site.ru/", PHISH_HTML)
    assert f["MissingTitle"] == 1
    assert f["ExtFormAction"] == 1
    assert f["InsecureForms"] == 1
    assert f["IframeOrFrame"] == 1
    assert f["PopUpWindow"] == 1
    assert f["FrequentDomainNameMismatch"] == 1
    safe = extract_features("https://example.com/", SAFE_HTML)
    assert safe["MissingTitle"] == 0 and safe["ExtFormAction"] == 0 and safe["PctExtHyperlinks"] == 0


def test_missing_html_leaves_page_features_empty():
    f = extract_features("https://example.com/", None)
    assert f["MissingTitle"] is None and f["PctExtResourceUrlsRT"] is None
    assert f["UrlLength"] is not None and f["UrlLengthRT"] is not None


@pytest.mark.parametrize("raw,expected", [
    ("example.com", "https://example.com"),
    ("HTTP://Example.com/a?b=1", "http://Example.com/a?b=1"),
])
def test_normalize_url(raw, expected):
    assert normalize_url(raw) == expected


@pytest.mark.parametrize("raw", ["", "   ", "ftp://x.com", "javascript:alert(1)", "http://exa mple.com", "https://nodot", "x" * 3000])
def test_normalize_url_rejects(raw):
    with pytest.raises(InvalidURL):
        normalize_url(raw)


def test_reputation_domain_helpers():
    assert candidate_domains("a.b.example.com") == ["a.b.example.com", "b.example.com", "example.com"]
    assert normalize_domain("https://Evil.com/path") == "evil.com"
    with pytest.raises(ValueError):
        normalize_domain("not a domain")


def test_dataset_validation_rejects_bad_files():
    with pytest.raises(DatasetError):
        validate(pd.DataFrame({"a": [1, 2]}))
    good = pd.DataFrame({name: [0] * 60 for name in FEATURE_NAMES})
    good["CLASS_LABEL"] = [0, 1] * 30
    assert len(validate(good)) == 60
    good["CLASS_LABEL"] = 5
    with pytest.raises(DatasetError):
        validate(good)
