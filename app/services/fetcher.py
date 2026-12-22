"""SSRF-safe page fetching.

The scanner downloads arbitrary user-supplied URLs, so every hop (including
redirects) is resolved and rejected if it points at a private, loopback,
link-local or otherwise non-public address, unless ALLOW_PRIVATE_FETCH is set.
"""
from __future__ import annotations

import ipaddress
import socket
import time
from dataclasses import dataclass, field
from typing import Optional
from urllib.parse import urljoin, urlsplit

import requests

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/126.0 Safari/537.36 PhishCatcher/1.0"
)
MAX_REDIRECTS = 5


class BlockedAddress(Exception):
    pass


@dataclass
class FetchResult:
    url: str
    final_url: str
    html: Optional[str] = None
    status: Optional[int] = None
    content_type: Optional[str] = None
    redirects: list[str] = field(default_factory=list)
    error: Optional[str] = None
    elapsed_ms: int = 0

    @property
    def ok(self) -> bool:
        return self.html is not None


def is_public_ip(ip: str) -> bool:
    addr = ipaddress.ip_address(ip)
    return not (addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_multicast
                or addr.is_reserved or addr.is_unspecified)


def assert_public_host(host: str, allow_private: bool) -> list[str]:
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise BlockedAddress(f"Domain does not resolve ({host}).") from exc
    ips = sorted({info[4][0] for info in infos})
    if not allow_private and not all(is_public_ip(ip) for ip in ips):
        raise BlockedAddress("URL resolves to a private or reserved network address; refusing to fetch.")
    return ips


def fetch(url: str, timeout: float = 6.0, max_bytes: int = 2 * 1024 * 1024, allow_private: bool = False) -> FetchResult:
    start = time.perf_counter()
    result = FetchResult(url=url, final_url=url)
    current = url
    session = requests.Session()
    session.headers.update({"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"})
    try:
        for _ in range(MAX_REDIRECTS + 1):
            parts = urlsplit(current)
            if parts.scheme not in ("http", "https") or not parts.hostname:
                raise BlockedAddress("Redirected to an unsupported URL.")
            assert_public_host(parts.hostname, allow_private)
            resp = session.get(current, timeout=timeout, allow_redirects=False, stream=True)
            if resp.is_redirect or resp.is_permanent_redirect:
                location = resp.headers.get("Location")
                resp.close()
                if not location:
                    break
                current = urljoin(current, location)
                result.redirects.append(current)
                continue
            result.status = resp.status_code
            result.final_url = current
            result.content_type = resp.headers.get("Content-Type", "")
            if "html" not in result.content_type.lower() and "xml" not in result.content_type.lower():
                result.error = f"Response is not an HTML page ({result.content_type or 'unknown type'})."
                resp.close()
                break
            chunks, size = [], 0
            for chunk in resp.iter_content(chunk_size=65536):
                size += len(chunk)
                if size > max_bytes:
                    break
                chunks.append(chunk)
            resp.close()
            encoding = resp.encoding or resp.apparent_encoding or "utf-8"
            result.html = b"".join(chunks).decode(encoding, errors="replace")
            break
        else:
            result.error = "Too many redirects."
    except BlockedAddress as exc:
        result.error = str(exc)
    except requests.exceptions.SSLError:
        result.error = "TLS/SSL handshake failed."
    except requests.exceptions.Timeout:
        result.error = "The site took too long to respond."
    except requests.exceptions.RequestException as exc:
        result.error = f"Could not connect to the site ({exc.__class__.__name__})."
    finally:
        session.close()
        result.elapsed_ms = int((time.perf_counter() - start) * 1000)
    return result
