"""Domain, SSL/DNS and reputation signals gathered alongside the ML prediction.

These signals are not features of the training dataset, so they do not feed
the model. They form the separate "risk & reputation analysis" layer described
in the project's proposed system flow.
"""
from __future__ import annotations

import socket
import ssl
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Optional

import requests

from ..ml.features import registered_domain

RDAP_URL = "https://rdap.org/domain/{domain}"
SAFE_BROWSING_URL = "https://safebrowsing.googleapis.com/v4/threatMatches:find?key={key}"


def dns_info(host: str) -> dict:
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
        ips = sorted({i[4][0] for i in infos})
        return {"resolves": True, "addresses": ips[:6]}
    except socket.gaierror:
        return {"resolves": False, "addresses": []}


def ssl_info(host: str, timeout: float = 4.0) -> dict:
    ctx = ssl.create_default_context()
    try:
        with socket.create_connection((host, 443), timeout=timeout) as sock:
            with ctx.wrap_socket(sock, server_hostname=host) as tls:
                cert = tls.getpeercert()
        not_after = datetime.strptime(cert["notAfter"], "%b %d %H:%M:%S %Y %Z").replace(tzinfo=timezone.utc)
        issuer = dict(x[0] for x in cert.get("issuer", ()))
        return {
            "valid": True,
            "issuer": issuer.get("organizationName") or issuer.get("commonName"),
            "expires": not_after.date().isoformat(),
            "days_remaining": (not_after - datetime.now(timezone.utc)).days,
        }
    except ssl.SSLCertVerificationError as exc:
        return {"valid": False, "error": f"Certificate not trusted ({exc.verify_message})."}
    except (OSError, ssl.SSLError, ValueError, KeyError):
        return {"valid": None, "error": "No HTTPS service reachable."}


def domain_age(domain: str, timeout: float = 4.0) -> dict:
    """Registration date via RDAP (public, keyless WHOIS successor)."""
    try:
        resp = requests.get(RDAP_URL.format(domain=domain), timeout=timeout,
                            headers={"Accept": "application/rdap+json"})
        if resp.status_code != 200:
            return {"known": False}
        for event in resp.json().get("events", []):
            if event.get("eventAction") == "registration":
                created = datetime.fromisoformat(event["eventDate"].replace("Z", "+00:00"))
                return {"known": True, "registered": created.date().isoformat(),
                        "age_days": (datetime.now(timezone.utc) - created).days}
        return {"known": False}
    except (requests.RequestException, ValueError, KeyError):
        return {"known": False}


def safe_browsing(url: str, api_key: str, timeout: float = 4.0) -> Optional[dict]:
    if not api_key:
        return None
    body = {
        "client": {"clientId": "phishcatcher", "clientVersion": "1.0"},
        "threatInfo": {
            "threatTypes": ["MALWARE", "SOCIAL_ENGINEERING", "UNWANTED_SOFTWARE", "POTENTIALLY_HARMFUL_APPLICATION"],
            "platformTypes": ["ANY_PLATFORM"],
            "threatEntryTypes": ["URL"],
            "threatEntries": [{"url": url}],
        },
    }
    try:
        resp = requests.post(SAFE_BROWSING_URL.format(key=api_key), json=body, timeout=timeout)
        resp.raise_for_status()
        matches = resp.json().get("matches", [])
        return {"checked": True, "flagged": bool(matches),
                "threats": sorted({m.get("threatType") for m in matches})}
    except requests.RequestException:
        return {"checked": False, "error": "Safe Browsing lookup failed."}


def gather(url: str, host: str, *, enabled: bool, safe_browsing_key: str, allow_private: bool = False) -> dict:
    if not enabled:
        return {"enabled": False}
    from .fetcher import is_public_ip

    domain = registered_domain(host)
    dns = dns_info(host)
    # Never open TLS connections to private/internal addresses (SSRF guard).
    reachable = dns["resolves"] and (allow_private or all(is_public_ip(ip) for ip in dns["addresses"]))
    with ThreadPoolExecutor(max_workers=3) as pool:
        f_ssl = pool.submit(ssl_info, host) if reachable else None
        f_age = pool.submit(domain_age, domain)
        f_sb = pool.submit(safe_browsing, url, safe_browsing_key)
        return {
            "enabled": True,
            "registered_domain": domain,
            "dns": dns,
            "ssl": f_ssl.result() if f_ssl else {"valid": None, "error": "Host not reachable for TLS check."},
            "domain_age": f_age.result(),
            "safe_browsing": f_sb.result(),
        }
