import io

from app.extensions import db
from app.models import ApiKey, BatchJob, Feedback, ReputationEntry, Scan


def test_scan_end_to_end(auth_client, fake_fetch):
    r = auth_client.post("/api/scans", json={"url": "http://paypal.com.secure-login.example.ru/webscr/confirm"})
    assert r.status_code == 201, r.json
    scan = r.json["scan"]
    assert scan["risk_level"] in ("safe", "suspicious", "high", "critical")
    assert 0 <= scan["risk_score"] <= 100
    assert len(scan["features"]) == 48
    assert scan["page_fetched"] is True
    assert isinstance(scan["explanations"], list)
    # detail page, partial, PDF
    assert auth_client.get(f"/scans/{scan['id']}").status_code == 200
    partial = auth_client.get(f"/scans/{scan['id']}?partial=1")
    assert b"data-scan-result" in partial.data and b"<html" not in partial.data
    pdf = auth_client.get(f"/scans/{scan['id']}/report.pdf")
    assert pdf.status_code == 200 and pdf.data.startswith(b"%PDF")


def test_phishing_scores_higher_than_safe(auth_client, fake_fetch):
    bad = auth_client.post("/api/scans", json={"url": "http://paypal.com.secure-login.example.ru/webscr/confirm?id=88a9f7d&x=1"}).json["scan"]
    good = auth_client.post("/api/scans", json={"url": "https://example.com/"}).json["scan"]
    assert bad["phishing_probability"] > good["phishing_probability"]


def test_scan_validation(auth_client):
    r = auth_client.post("/api/scans", json={"url": "ftp://nope"})
    assert r.status_code == 422 and r.json["field"] == "url"
    assert auth_client.post("/api/scans", json={}).status_code == 422


def test_scan_requires_login(client):
    r = client.post("/api/scans", json={"url": "https://example.com"})
    assert r.status_code in (302, 401)


def test_blocklist_forces_critical(auth_client, fake_fetch, app):
    db.session.add(ReputationEntry(domain="example.com", list_type="block"))
    db.session.commit()
    scan = auth_client.post("/api/scans", json={"url": "https://docs.example.com/"}).json["scan"]
    assert scan["risk_level"] == "critical" and scan["risk_score"] >= 97


def test_history_search_filter_pagination_and_delete(auth_client, fake_fetch):
    for u in ["https://example.com/a", "https://example.com/b", "http://login.evil.ru/x"]:
        auth_client.post("/api/scans", json={"url": u})
    data = auth_client.get("/api/scans?q=evil").json
    assert data["total"] == 1 and "evil" in data["items"][0]["url"]
    data = auth_client.get("/api/scans?per_page=5&page=1&sort=risk").json
    assert data["total"] == 3
    level = data["items"][0]["risk_level"]
    assert all(i["risk_level"] == level for i in auth_client.get(f"/api/scans?level={level}").json["items"])
    csv = auth_client.get("/scans/export.csv?q=example")
    assert csv.status_code == 200 and csv.data.count(b"\n") == 3  # header + 2 rows
    sid = data["items"][0]["id"]
    assert auth_client.delete(f"/api/scans/{sid}").status_code == 200
    assert auth_client.get(f"/api/scans/{sid}").status_code == 404


def test_cannot_access_other_users_scans(client, fake_fetch, app):
    from conftest import login, make_user
    make_user("a@example.com"); make_user("b@example.com")
    login(client, "a@example.com")
    sid = client.post("/api/scans", json={"url": "https://example.com"}).json["scan"]["id"]
    client.post("/logout")
    login(client, "b@example.com")
    assert client.get(f"/scans/{sid}").status_code == 404
    assert client.delete(f"/api/scans/{sid}").status_code == 404


def test_feedback_flow(auth_client, fake_fetch):
    sid = auth_client.post("/api/scans", json={"url": "https://example.com"}).json["scan"]["id"]
    assert auth_client.post(f"/api/scans/{sid}/feedback", json={"verdict": "maybe"}).status_code == 422
    assert auth_client.post(f"/api/scans/{sid}/feedback", json={"verdict": "phishing", "comment": "clone"}).status_code == 200
    assert auth_client.post(f"/api/scans/{sid}/feedback", json={"verdict": "legitimate"}).status_code == 200  # update
    assert Feedback.query.count() == 1 and Feedback.query.first().verdict == "legitimate"


def test_batch_upload(auth_client, fake_fetch, app, monkeypatch):
    from app.services import batch as batch_service
    monkeypatch.setattr(batch_service, "start_background", lambda _app, job_id: batch_service.run(job_id))
    body = b"url\nhttps://example.com\nhttp://login.evil.ru\nnot a url\nhttps://example.com\n"
    r = auth_client.post("/api/batches", data={"file": (io.BytesIO(body), "urls.csv")}, content_type="multipart/form-data")
    assert r.status_code == 202, r.json
    assert r.json["rejected"] == 1 and r.json["job"]["total"] == 2
    job = auth_client.get(f"/api/batches/{r.json['job']['id']}").json["job"]
    assert job["status"] == "completed" and job["completed"] == 2
    assert auth_client.get(f"/batch/{job['id']}").status_code == 200
    bad = auth_client.post("/api/batches", data={"file": (io.BytesIO(b"x"), "urls.exe")}, content_type="multipart/form-data")
    assert bad.status_code == 422


def test_api_keys_and_extension_endpoint(auth_client, client, fake_fetch):
    r = auth_client.post("/api/keys", json={"name": "Laptop"})
    assert r.status_code == 201
    raw = r.json["key"]
    assert ApiKey.query.first().key_hash != raw  # only the hash is stored
    assert client.post("/api/v1/scan", json={"url": "https://example.com"}).status_code == 401
    assert client.get("/api/v1/ping", headers={"X-API-Key": raw}).json["ok"] is True
    res = client.post("/api/v1/scan", json={"url": "https://example.com", "html": "<html><title>x</title></html>"},
                      headers={"X-API-Key": raw})
    assert res.status_code == 200 and res.json["scan"]["report_url"].endswith(f"/scans/{res.json['scan']['id']}")
    assert Scan.query.filter_by(source="extension").count() == 1
    assert auth_client.delete(f"/api/keys/{r.json['id']}").status_code == 200
    assert client.get("/api/v1/ping", headers={"X-API-Key": raw}).status_code == 401


def test_dashboard_and_stats(auth_client, fake_fetch):
    auth_client.post("/api/scans", json={"url": "https://example.com"})
    assert auth_client.get("/dashboard").status_code == 200
    s = auth_client.get("/api/stats/dashboard?days=7").json["stats"]
    assert s["total"] == 1 and len(s["daily"]) == 7


def test_all_pages_render(auth_client):
    for path in ["/", "/research", "/extension", "/dashboard", "/scan", "/scans", "/batch", "/settings"]:
        assert auth_client.get(path).status_code == 200, path
    z = auth_client.get("/extension/download")
    assert z.status_code == 200 and z.data[:2] == b"PK"


def test_notifications(auth_client):
    assert auth_client.get("/api/notifications").json["unread"] == 0
    assert auth_client.post("/api/notifications/read").status_code == 200
