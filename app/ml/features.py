"""Live extraction of the 48 features used by the base paper's dataset.

The paper trains on the "Phishing Dataset for Machine Learning" (Tan, 2018;
Kaggle mirror cited as [28] in the paper). Its 48 features fall into three
groups, and this module recomputes each one from a URL and its HTML so the
trained model can score websites in real time:

* URL features   - lexical properties of the address itself
* HTML features  - structure of the fetched page (links, forms, scripts)
* RT features    - rule-based ternary (-1 / 0 / 1) versions of some features

The RT thresholds were checked against the dataset itself (see README,
"Feature extraction notes"). The original dataset was extracted with
Selenium; here static HTML is used (or the live DOM supplied by the Chrome
extension), so values for script-generated content can differ.
"""
from __future__ import annotations

import ipaddress
import math
import re
from collections import Counter
from dataclasses import dataclass
from functools import lru_cache
from typing import Optional
from urllib.parse import parse_qsl, urljoin, urlsplit

import tldextract
from bs4 import BeautifulSoup

SENSITIVE_WORDS = ("secure", "account", "webscr", "login", "ebayisapi", "signin", "banking", "confirm")
NULL_LINKS = {"#", "#skip", "#content", "javascript:void(0)", "javascript:void(0);", "javascript::void(0)", ""}
ABNORMAL_FORM_ACTIONS = {"#", "about:blank", "", "javascript:true", "javascript:void(0)", "javascript:void(0);"}


@dataclass(frozen=True)
class FeatureInfo:
    name: str
    group: str  # url | html | rt
    label: str
    phishing_reason: str
    safe_reason: str


def _f(name, group, label, phishing_reason, safe_reason):
    return FeatureInfo(name, group, label, phishing_reason, safe_reason)


FEATURES: tuple[FeatureInfo, ...] = (
    _f("NumDots", "url", "Dots in URL", "Unusually many dots in the address", "Normal number of dots in the address"),
    _f("SubdomainLevel", "url", "Subdomain depth", "Deeply nested subdomains, often used to hide the real domain", "Shallow, ordinary subdomain structure"),
    _f("PathLevel", "url", "Path depth", "Unusually deep URL path", "Ordinary URL path depth"),
    _f("UrlLength", "url", "URL length", "Long URL that can hide the true destination", "URL length is typical"),
    _f("NumDash", "url", "Dashes in URL", "Many dashes, common in look-alike addresses", "Few dashes in the URL"),
    _f("NumDashInHostname", "url", "Dashes in hostname", "Dashes in the hostname (e.g. brand-secure-login)", "No suspicious dashes in the hostname"),
    _f("AtSymbol", "url", "'@' symbol", "'@' in URL makes browsers ignore everything before it", "No '@' redirection trick"),
    _f("TildeSymbol", "url", "'~' symbol", "'~' in URL, typical of user-hosted pages", "No '~' in URL"),
    _f("NumUnderscore", "url", "Underscores", "Many underscores in the URL", "Few underscores"),
    _f("NumPercent", "url", "Percent-encoding", "Heavy percent-encoding can obfuscate the URL", "Little or no URL encoding"),
    _f("NumQueryComponents", "url", "Query parameters", "Many query parameters", "Few query parameters"),
    _f("NumAmpersand", "url", "Ampersands", "Many '&' separators in the query", "Few '&' separators"),
    _f("NumHash", "url", "'#' fragments", "Fragment identifier present", "No fragment trickery"),
    _f("NumNumericChars", "url", "Digits in URL", "Many digits in the URL", "Few digits in the URL"),
    _f("NoHttps", "url", "HTTPS", "Site does not use HTTPS", "Site uses HTTPS"),
    _f("RandomString", "url", "Random-looking string", "Random-looking token in the URL", "No random-looking tokens"),
    _f("IpAddress", "url", "IP address host", "Raw IP address used instead of a domain name", "Uses a domain name, not a raw IP"),
    _f("DomainInSubdomains", "url", "TLD inside subdomain", "A TLD such as '.com' appears in the subdomain (e.g. paypal.com.evil.net)", "No TLD hidden in subdomains"),
    _f("DomainInPaths", "url", "TLD inside path", "A TLD such as '.com' appears in the path", "No TLD hidden in the path"),
    _f("HttpsInHostname", "url", "'https' in hostname", "'https' written inside the hostname to look secure", "No fake 'https' in hostname"),
    _f("HostnameLength", "url", "Hostname length", "Unusually long hostname", "Hostname length is typical"),
    _f("PathLength", "url", "Path length", "Long URL path", "Path length is typical"),
    _f("QueryLength", "url", "Query length", "Long query string", "Query length is typical"),
    _f("DoubleSlashInPath", "url", "'//' in path", "'//' inside the path can redirect elsewhere", "No '//' redirection in path"),
    _f("NumSensitiveWords", "url", "Sensitive words", "Contains words like 'login', 'secure', 'account', 'confirm'", "No credential-bait words in URL"),
    _f("EmbeddedBrandName", "html", "Embedded brand name", "A brand name from the page appears in the subdomain or path, not the domain", "No borrowed brand name in URL"),
    _f("PctExtHyperlinks", "html", "External links %", "Most links point to other domains", "Most links stay on this site"),
    _f("PctExtResourceUrls", "html", "External resources %", "Most images/scripts load from other domains", "Resources mostly load from this site"),
    _f("ExtFavicon", "html", "External favicon", "Favicon is loaded from another domain", "Favicon is hosted locally"),
    _f("InsecureForms", "html", "Insecure forms", "A form submits data without HTTPS", "Forms submit over HTTPS"),
    _f("RelativeFormAction", "html", "Relative form action", "Form posts to a relative address", "No relative form actions"),
    _f("ExtFormAction", "html", "External form action", "Form sends data to a different domain", "Forms submit to this site"),
    _f("AbnormalFormAction", "html", "Abnormal form action", "Form action is empty, '#' or about:blank", "Form actions look normal"),
    _f("PctNullSelfRedirectHyperlinks", "html", "Null/self links %", "Many links go nowhere ('#', javascript:void)", "Links lead to real pages"),
    _f("FrequentDomainNameMismatch", "html", "Domain mismatch", "Most linked domain differs from the site's own domain", "Most links match the site's domain"),
    _f("FakeLinkInStatusBar", "html", "Fake status-bar link", "Script rewrites the status bar to fake the link target", "No status-bar spoofing"),
    _f("RightClickDisabled", "html", "Right-click disabled", "Right-click is disabled to block inspection", "Right-click works normally"),
    _f("PopUpWindow", "html", "Pop-up windows", "Page opens pop-up windows", "No pop-up windows"),
    _f("SubmitInfoToEmail", "html", "Submits to email", "Form data is sent to an email address (mailto:)", "No mailto form submission"),
    _f("IframeOrFrame", "html", "Iframes/frames", "Page uses iframes or frames", "No hidden frames"),
    _f("MissingTitle", "html", "Missing title", "Page has no title", "Page has a title"),
    _f("ImagesOnlyInForm", "html", "Image-only form", "Form contains only images (no text), common in cloned pages", "Forms contain real text"),
    _f("SubdomainLevelRT", "rt", "Subdomain rule", "Subdomain depth rule flags this URL", "Subdomain depth rule passes"),
    _f("UrlLengthRT", "rt", "URL length rule", "URL length rule flags this URL", "URL length rule passes"),
    _f("PctExtResourceUrlsRT", "rt", "Resource rule", "External-resource rule flags this page", "External-resource rule passes"),
    _f("AbnormalExtFormActionR", "rt", "Form action rule", "Form-action rule flags this page", "Form-action rule passes"),
    _f("ExtMetaScriptLinkRT", "rt", "Meta/script/link rule", "Most meta/script/link tags load externally", "Meta/script/link tags mostly local"),
    _f("PctExtNullSelfRedirectHyperlinksRT", "rt", "Anchor rule", "Anchor rule flags many external or null links", "Anchor rule passes"),
)

FEATURE_NAMES: tuple[str, ...] = tuple(f.name for f in FEATURES)
FEATURE_INFO: dict[str, FeatureInfo] = {f.name: f for f in FEATURES}
URL_FEATURES = tuple(f.name for f in FEATURES if f.group == "url")
HTML_FEATURES = tuple(f.name for f in FEATURES if f.group == "html")
RT_FEATURES = tuple(f.name for f in FEATURES if f.group == "rt")
URL_DERIVED_RT = ("SubdomainLevelRT", "UrlLengthRT")
HTML_DERIVED_RT = tuple(n for n in RT_FEATURES if n not in URL_DERIVED_RT)


@lru_cache(maxsize=1)
def _extractor() -> tldextract.TLDExtract:
    # Use the bundled public-suffix snapshot; never fetch it over the network.
    return tldextract.TLDExtract(suffix_list_urls=())


def split_domain(hostname: str):
    return _extractor()(hostname)


def registered_domain(hostname: str) -> str:
    ext = split_domain(hostname)
    domain = getattr(ext, "top_domain_under_public_suffix", None)
    if domain is None:
        domain = ext.registered_domain
    return domain or hostname


def _is_ip(host: str) -> bool:
    host = host.strip("[]")
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        pass
    # Hex / decimal encoded IPv4 such as 0x7f000001 or 3232235777
    return bool(re.fullmatch(r"(0x[0-9a-f]+|\d{8,10})", host, re.I))


def _entropy(token: str) -> float:
    counts = Counter(token)
    return -sum(c / len(token) * math.log2(c / len(token)) for c in counts.values())


def _looks_random(token: str) -> bool:
    if len(token) < 8 or token.isdigit():
        return False
    vowels = sum(ch in "aeiou" for ch in token.lower())
    has_digit = any(ch.isdigit() for ch in token)
    has_alpha = any(ch.isalpha() for ch in token)
    vowel_ratio = vowels / len(token)
    if has_digit and has_alpha and _entropy(token) > 3.0:
        return True
    return has_alpha and vowel_ratio < 0.15 and _entropy(token) > 2.8


def _known_suffixes() -> set[str]:
    return {"com", "net", "org", "info", "biz", "edu", "gov", "co", "io", "uk", "in", "us", "de", "ru", "cn", "br", "au", "fr", "jp"}


def extract_url_features(url: str) -> dict[str, float]:
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    path = parts.path or ""
    query = parts.query or ""
    ext = split_domain(host)
    subdomain = ext.subdomain if not _is_ip(host) else ""
    sub_labels = [s for s in subdomain.split(".") if s]
    suffixes = _known_suffixes()
    lowered = url.lower()

    tokens = [t for t in re.split(r"[^A-Za-z0-9]", host + path + query) if t]

    feats = {
        "NumDots": url.count("."),
        "SubdomainLevel": len(sub_labels),
        "PathLevel": len([p for p in path.split("/") if p]),
        "UrlLength": len(url),
        "NumDash": url.count("-"),
        "NumDashInHostname": host.count("-"),
        "AtSymbol": int("@" in url),
        "TildeSymbol": int("~" in url),
        "NumUnderscore": url.count("_"),
        "NumPercent": url.count("%"),
        "NumQueryComponents": len(parse_qsl(query, keep_blank_values=True)),
        "NumAmpersand": url.count("&"),
        "NumHash": int("#" in url),
        "NumNumericChars": sum(ch.isdigit() for ch in url),
        "NoHttps": int(parts.scheme.lower() != "https"),
        "RandomString": int(any(_looks_random(t) for t in tokens)),
        "IpAddress": int(_is_ip(host)),
        "DomainInSubdomains": int(any(label in suffixes for label in sub_labels)),
        "DomainInPaths": int(any(f".{s}" in path.lower() for s in suffixes)),
        "HttpsInHostname": int("https" in host),
        "HostnameLength": len(host),
        "PathLength": len(path),
        "QueryLength": len(query),
        "DoubleSlashInPath": int("//" in path),
        "NumSensitiveWords": sum(w in lowered for w in SENSITIVE_WORDS),
    }
    feats["SubdomainLevelRT"] = 1 if feats["SubdomainLevel"] <= 1 else (0 if feats["SubdomainLevel"] == 2 else -1)
    feats["UrlLengthRT"] = 1 if feats["UrlLength"] < 54 else (0 if feats["UrlLength"] <= 75 else -1)
    return feats


def _ternary(pct: float, low: float, high: float) -> int:
    if pct < low:
        return 1
    return 0 if pct <= high else -1


def extract_html_features(url: str, html: str) -> dict[str, float]:
    """Compute page-content features. ``url`` should be the final URL after redirects."""
    soup = BeautifulSoup(html, "html.parser")
    base_host = (urlsplit(url).hostname or "").lower()
    base_domain = registered_domain(base_host)

    def domain_of(href: str) -> Optional[str]:
        host = urlsplit(urljoin(url, href)).hostname
        return registered_domain(host.lower()) if host else None

    def is_external(href: str) -> bool:
        if not href or href.startswith(("#", "javascript:", "mailto:", "tel:", "data:")):
            return False
        d = domain_of(href)
        return bool(d) and d != base_domain

    anchors = [a.get("href", "").strip() for a in soup.find_all("a")]
    anchors_total = len(anchors)
    ext_links = sum(is_external(h) for h in anchors)
    null_links = sum(h.lower() in NULL_LINKS or urljoin(url, h).rstrip("/") == url.rstrip("/") for h in anchors)

    resources = []
    for tag, attr in (("img", "src"), ("script", "src"), ("link", "href"), ("audio", "src"), ("video", "src"),
                      ("embed", "src"), ("source", "src"), ("iframe", "src")):
        resources += [t.get(attr, "").strip() for t in soup.find_all(tag) if t.get(attr)]
    ext_resources = sum(is_external(r) for r in resources)

    meta_script_link = [t.get("src") or t.get("href") or t.get("content") or ""
                        for t in soup.find_all(["meta", "script", "link"])]
    meta_script_link = [v for v in meta_script_link if v.startswith(("http", "//", "/"))]
    ext_msl = sum(is_external(v) for v in meta_script_link)

    linked_domains = [d for d in (domain_of(h) for h in anchors if h and not h.startswith(("#", "javascript:", "mailto:"))) if d]
    most_common = Counter(linked_domains).most_common(1)
    frequent_domain = most_common[0][0] if most_common else base_domain

    icon = soup.find("link", rel=lambda v: v and "icon" in " ".join(v if isinstance(v, list) else [v]).lower())
    forms = soup.find_all("form")
    actions = [(f.get("action") or "").strip() for f in forms]

    def form_is_insecure(action: str) -> bool:
        target = urljoin(url, action) if action else url
        return urlsplit(target).scheme.lower() != "https"

    scripts_text = " ".join(s.get_text(" ", strip=True) for s in soup.find_all("script")).lower()
    raw_lower = html.lower()

    images_only = 0
    for form in forms:
        if form.find("img") and not form.get_text(strip=True):
            images_only = 1
            break

    brand = frequent_domain.split(".")[0] if frequent_domain else ""
    url_parts = urlsplit(url)
    sub_and_path = (split_domain(base_host).subdomain + url_parts.path).lower()
    embedded_brand = int(bool(brand) and len(brand) > 3 and frequent_domain != base_domain and brand in sub_and_path)

    pct_ext_links = ext_links / anchors_total if anchors_total else 0.0
    pct_null = null_links / anchors_total if anchors_total else 0.0
    pct_ext_res = ext_resources / len(resources) if resources else 0.0
    pct_ext_msl = ext_msl / len(meta_script_link) if meta_script_link else 0.0

    abnormal = int(any(a.lower() in ABNORMAL_FORM_ACTIONS for a in actions))
    ext_action = int(any(a and is_external(a) for a in actions))

    feats = {
        "EmbeddedBrandName": embedded_brand,
        "PctExtHyperlinks": round(pct_ext_links, 6),
        "PctExtResourceUrls": round(pct_ext_res, 6),
        "ExtFavicon": int(bool(icon and icon.get("href") and is_external(icon.get("href")))),
        "InsecureForms": int(any(form_is_insecure(a) for a in actions)),
        "RelativeFormAction": int(any(a and not urlsplit(a).scheme and not a.startswith("//") and a.lower() not in ABNORMAL_FORM_ACTIONS for a in actions)),
        "ExtFormAction": ext_action,
        "AbnormalFormAction": abnormal,
        "PctNullSelfRedirectHyperlinks": round(pct_null, 6),
        "FrequentDomainNameMismatch": int(frequent_domain != base_domain),
        "FakeLinkInStatusBar": int("window.status" in raw_lower and "onmouseover" in raw_lower),
        "RightClickDisabled": int("event.button==2" in raw_lower.replace(" ", "") or "contextmenu" in raw_lower and "return false" in raw_lower),
        "PopUpWindow": int("window.open(" in scripts_text or "window.open(" in raw_lower),
        "SubmitInfoToEmail": int(any(a.lower().startswith("mailto:") for a in actions) or "mailto:" in raw_lower and bool(forms)),
        "IframeOrFrame": int(bool(soup.find(["iframe", "frame"]))),
        "MissingTitle": int(not (soup.title and soup.title.get_text(strip=True))),
        "ImagesOnlyInForm": images_only,
        "PctExtResourceUrlsRT": _ternary(pct_ext_res, 0.22, 0.61),
        "AbnormalExtFormActionR": -1 if abnormal else (0 if ext_action else 1),
        "ExtMetaScriptLinkRT": _ternary(pct_ext_msl, 0.17, 0.81),
        "PctExtNullSelfRedirectHyperlinksRT": _ternary(max(pct_ext_links, pct_null), 0.31, 0.67),
    }
    return feats


def extract_features(url: str, html: Optional[str], final_url: Optional[str] = None) -> dict[str, Optional[float]]:
    """Return all 48 features in canonical order.

    URL features describe the address the user visited; HTML features are
    computed relative to ``final_url`` (after redirects). HTML features are
    None when no page content is available.
    """
    feats: dict[str, Optional[float]] = dict(extract_url_features(url))
    if html:
        feats.update(extract_html_features(final_url or url, html))
    else:
        feats.update({name: None for name in HTML_FEATURES + HTML_DERIVED_RT})
    return {name: feats[name] for name in FEATURE_NAMES}
