import pytest

from app.services import fetcher


@pytest.mark.parametrize("ip", ["127.0.0.1", "10.0.0.5", "192.168.1.1", "169.254.169.254", "::1", "0.0.0.0"])
def test_private_addresses_are_not_public(ip):
    assert fetcher.is_public_ip(ip) is False


def test_fetch_blocks_private_hosts():
    result = fetcher.fetch("http://127.0.0.1:9/", allow_private=False)
    assert result.html is None and "private" in result.error.lower()


def test_fetch_blocks_metadata_endpoint():
    result = fetcher.fetch("http://169.254.169.254/latest/meta-data/", allow_private=False)
    assert result.html is None


def test_csrf_enforced_when_enabled(app, client, user):
    app.config["WTF_CSRF_ENABLED"] = True
    r = client.post("/login", data={"email": "user@example.com", "password": "secret123"})
    assert r.status_code == 400
    r = client.post("/api/scans", json={"url": "https://example.com"})
    assert r.status_code in (400, 401, 302)


def test_xss_in_url_is_escaped(auth_client, fake_fetch):
    sid = auth_client.post("/api/scans", json={"url": "https://example.com/<script>alert(1)</script>"}).json["scan"]["id"]
    page = auth_client.get(f"/scans/{sid}").data
    assert b"<script>alert(1)</script>" not in page
