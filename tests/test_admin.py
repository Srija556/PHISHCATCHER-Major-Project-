import io

from app.extensions import db
from app.ml.features import FEATURE_NAMES
from app.models import Feedback, ModelVersion, Notification, ReputationEntry, TrainingDataset, User, VerifiedSample


def test_admin_pages_render(admin_client):
    for path in ["/admin/", "/admin/models", "/admin/feedback", "/admin/samples", "/admin/reputation",
                 "/admin/users", "/admin/adversarial", "/dashboard?scope=all"]:
        assert admin_client.get(path).status_code == 200, path


def test_feedback_approval_creates_verified_sample(admin_client, fake_fetch, user):
    scan_id = admin_client.post("/api/scans", json={"url": "http://login.evil.ru/x"}).json["scan"]["id"]
    db.session.add(Feedback(scan_id=scan_id, user_id=user.id, verdict="phishing"))
    db.session.commit()
    fb = Feedback.query.first()
    assert admin_client.patch(f"/admin/api/feedback/{fb.id}", json={"status": "approved"}).status_code == 200
    assert VerifiedSample.query.count() == 1 and VerifiedSample.query.first().label == 1
    assert Notification.query.filter_by(user_id=user.id).count() == 1
    assert admin_client.patch(f"/admin/api/feedback/{fb.id}", json={"status": "rejected"}).status_code == 409


def test_samples_crud(admin_client, fake_fetch):
    r = admin_client.post("/admin/api/samples", json={"url": "https://example.com", "label": "legitimate"})
    assert r.status_code == 201
    assert admin_client.post("/admin/api/samples", json={"url": "bad url", "label": "phishing"}).status_code == 422
    sid = VerifiedSample.query.first().id
    assert admin_client.delete(f"/admin/api/samples/{sid}").status_code == 200


def test_reputation_crud(admin_client):
    r = admin_client.post("/admin/api/reputation", json={"domain": "https://Evil.com/x", "list_type": "block"})
    assert r.status_code == 201 and r.json["entry"]["domain"] == "evil.com"
    assert admin_client.post("/admin/api/reputation", json={"domain": "evil.com", "list_type": "allow"}).status_code == 409
    eid = r.json["entry"]["id"]
    assert admin_client.patch(f"/admin/api/reputation/{eid}", json={"list_type": "allow"}).json["entry"]["list_type"] == "allow"
    assert admin_client.delete(f"/admin/api/reputation/{eid}").status_code == 200
    assert ReputationEntry.query.count() == 0


def test_user_management(admin_client, admin, user):
    assert admin_client.patch(f"/admin/api/users/{admin.id}", json={"role": "user"}).status_code == 409
    assert admin_client.patch(f"/admin/api/users/{user.id}", json={"role": "admin", "is_active": False}).status_code == 200
    db.session.refresh(user)
    assert user.role == "admin" and not user.is_active_flag
    assert admin_client.delete(f"/admin/api/users/{user.id}").status_code == 200
    assert db.session.get(User, user.id) is None


def test_dataset_upload_validation(admin_client):
    bad = admin_client.post("/admin/api/datasets", data={"file": (io.BytesIO(b"a,b\n1,2\n"), "x.csv")},
                            content_type="multipart/form-data")
    assert bad.status_code == 422 and "missing" in bad.json["error"].lower()
    header = ",".join(FEATURE_NAMES) + ",CLASS_LABEL\n"
    rows = "".join(",".join(["0"] * 48) + f",{i % 2}\n" for i in range(60))
    good = admin_client.post("/admin/api/datasets", data={"file": (io.BytesIO((header + rows).encode()), "mini.csv"), "name": "Mini"},
                             content_type="multipart/form-data")
    assert good.status_code == 201 and good.json["summary"]["rows"] == 60
    ds = TrainingDataset.query.filter_by(name="Mini").first()
    assert admin_client.delete(f"/admin/api/datasets/{ds.id}").status_code == 200


def test_training_job_and_activation(admin_client, app, monkeypatch):
    from app.services import training_jobs as jobs
    monkeypatch.setattr(jobs, "start_background", lambda _app, vid, opts: jobs.run_job(vid, opts))
    monkeypatch.setattr(jobs, "load_dataframe", lambda p: __import__("app.ml.dataset", fromlist=["x"]).load_dataframe(p).sample(600, random_state=1))
    r = admin_client.post("/admin/api/models/train", json={"backend": "sklearn", "epochs": 3})
    assert r.status_code == 202, r.json
    vid = r.json["version"]["id"]
    status = admin_client.get(f"/admin/api/models/{vid}").json["version"]
    assert status["status"] == "ready", status["error"]
    assert "stacked" in status["metrics"]["models"] and "svm" in status["metrics"]["models"]
    assert admin_client.post(f"/admin/api/models/{vid}/activate").status_code == 200
    assert ModelVersion.query.filter_by(is_active=True).one().id == vid
    assert admin_client.delete(f"/admin/api/models/{vid}").status_code == 409  # active
    assert admin_client.get(f"/admin/models/{vid}/metrics.csv").data.startswith(b"model,accuracy")
    assert admin_client.post("/admin/api/models/train", json={"epochs": 9999}).status_code == 422


def test_adversarial_run(admin_client, fake_fetch):
    r = admin_client.post("/admin/api/adversarial", json={"url": "https://www.paypal.com/signin"})
    assert r.status_code == 201
    run = r.json["run"]
    assert len(run["results"]) == 10 and 0 <= run["detection_rate"] <= 1
    assert admin_client.get("/admin/adversarial").status_code == 200
