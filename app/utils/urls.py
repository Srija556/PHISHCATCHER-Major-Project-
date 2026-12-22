import re
from urllib.parse import urlsplit, urlunsplit

MAX_URL_LENGTH = 2048
_CONTROL = re.compile(r"[\x00-\x1f\x7f\s]")


class InvalidURL(ValueError):
    pass


def normalize_url(raw: str) -> str:
    """Validate a user-supplied URL and return it in canonical form.

    A missing scheme is assumed to be https://, matching modern browsers.
    """
    if raw is None:
        raise InvalidURL("Enter a URL to scan.")
    url = raw.strip()
    if not url:
        raise InvalidURL("Enter a URL to scan.")
    if len(url) > MAX_URL_LENGTH:
        raise InvalidURL(f"URL is too long (maximum {MAX_URL_LENGTH} characters).")
    if _CONTROL.search(url):
        raise InvalidURL("URL must not contain spaces or control characters.")
    if "://" not in url:
        url = "https://" + url
    parts = urlsplit(url)
    if parts.scheme.lower() not in ("http", "https"):
        raise InvalidURL("Only http:// and https:// URLs can be scanned.")
    try:
        host = parts.hostname
        parts.port  # noqa: B018 - raises ValueError on an invalid port
    except ValueError as exc:
        raise InvalidURL("URL has an invalid host or port.") from exc
    if not host or "." not in host and host != "localhost" and not host.startswith("["):
        raise InvalidURL("URL must include a valid domain name, e.g. example.com.")
    return urlunsplit((parts.scheme.lower(), parts.netloc, parts.path, parts.query, parts.fragment))


def hostname_of(url: str) -> str:
    return (urlsplit(url).hostname or "").lower()
