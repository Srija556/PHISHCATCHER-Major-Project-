from app.models import User

from conftest import login, make_user


def test_register_creates_user_and_logs_in(client, app):
    r = client.post("/register", data={"name": "Ana Lee", "email": "Ana@Example.com",
                                       "password": "goodpass1", "confirm": "goodpass1"})
    assert r.status_code == 302 and r.headers["Location"].endswith("/scan")
    with app.app_context():
        user = User.query.filter_by(email="ana@example.com").first()
        assert user and user.password_hash != "goodpass1"
    assert client.get("/dashboard").status_code == 200


def test_register_validation_and_duplicates(client, user):
    r = client.post("/register", data={"name": "X", "email": "bad", "password": "short", "confirm": "nope"})
    assert r.status_code == 200 and b"Enter a valid email" in r.data
    r = client.post("/register", data={"name": "Dup", "email": "user@example.com", "password": "goodpass1", "confirm": "goodpass1"})
    assert b"already exists" in r.data


def test_login_logout(client, user):
    assert login(client, password="wrong").status_code == 200
    assert client.get("/dashboard").status_code == 302
    assert login(client).status_code == 302
    assert client.get("/dashboard").status_code == 200
    client.post("/logout")
    assert client.get("/dashboard").status_code == 302


def test_open_redirect_blocked(client, user):
    r = client.post("/login?next=https://evil.com/", data={"email": "user@example.com", "password": "secret123"})
    assert r.headers["Location"].endswith("/dashboard")


def test_deactivated_user_cannot_login(client, app):
    u = make_user("off@example.com")
    u.is_active_flag = False
    from app.extensions import db
    db.session.commit()
    r = login(client, "off@example.com")
    assert r.status_code == 200 and b"deactivated" in r.data


def test_login_rate_limit(client, app, user):
    app.config["LOGIN_RATE_LIMIT"] = 3
    for _ in range(3):
        login(client, password="wrong")
    assert login(client, password="wrong").status_code == 429


def test_admin_pages_forbidden_for_users(auth_client):
    assert auth_client.get("/admin/").status_code == 403
    assert auth_client.post("/admin/api/models/train", json={}).status_code == 403


def test_password_change(auth_client):
    r = auth_client.post("/settings/password", data={"current": "wrong", "password": "newpass12", "confirm": "newpass12"})
    assert r.status_code == 400
    r = auth_client.post("/settings/password", data={"current": "secret123", "password": "newpass12", "confirm": "newpass12"})
    assert r.status_code == 302


def test_security_headers(client):
    r = client.get("/")
    assert r.headers["X-Frame-Options"] == "DENY"
    assert "script-src 'self'" in r.headers["Content-Security-Policy"]
