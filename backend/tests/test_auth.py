"""Accounts, sessions, data isolation between users, CSRF, quotas and the job worker.

Runs after test_api.py (alphabetical), so user A already owns a dataset, models and predictions.
"""

import io

from app.core.config import get_settings


def _a_resources(client):
    ds = client.get("/api/v1/datasets").json()[0]
    model = client.get("/api/v1/models", params={"status": "completed"}).json()[0]
    exp = client.get("/api/v1/models/experiments").json()[0]
    batch = client.get("/api/v1/predictions").json()[0]
    cust = client.get("/api/v1/customers", params={"page_size": 5}).json()["items"][0]["customer_id"]
    return ds, model, exp, batch, cust


def test_anonymous_requests_are_rejected(new_client):
    anon = new_client()
    for path in ["/api/v1/workspace", "/api/v1/datasets", "/api/v1/overview", "/api/v1/customers", "/api/v1/auth/me"]:
        r = anon.get(path)
        assert r.status_code == 401, path
        assert r.json()["error"]["code"] == "not_authenticated"
    assert anon.get("/api/v1/health").status_code == 200


def test_signup_validation(new_client):
    c = new_client()
    assert c.post("/api/v1/auth/signup", json={"email": "not-an-email", "password": "long enough password"}).json()["error"]["code"] == "invalid_email"
    assert c.post("/api/v1/auth/signup", json={"email": "x@example.com", "password": "short"}).json()["error"]["code"] == "weak_password"
    r = c.post("/api/v1/auth/signup", json={"email": "Analyst-A@Example.com", "password": "some other password"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "email_taken"


def test_login_logout_and_password_storage(client, new_client):
    from sqlalchemy import select

    from app.db.models import AuthSession, User
    from app.db.session import SessionLocal

    c = new_client()
    assert c.post("/api/v1/auth/login", json={"email": "analyst-a@example.com", "password": "wrong password!!"}).status_code == 401
    r = c.post("/api/v1/auth/login", json={"email": "ANALYST-A@example.com", "password": "correct horse battery"})
    assert r.status_code == 200 and r.json()["display_name"] == "Analyst A"
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie
    assert c.get("/api/v1/auth/me").status_code == 200
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == "analyst-a@example.com"))
        assert user.password_hash.startswith("scrypt$") and "correct horse" not in user.password_hash
        token = c.cookies.get(get_settings().session_cookie)
        assert token and db.scalar(select(AuthSession.id).where(AuthSession.token_hash == token)) is None  # only a hash is stored
    assert c.post("/api/v1/auth/logout").status_code == 200
    assert c.get("/api/v1/auth/me").status_code == 401


def test_users_cannot_see_each_others_data(client, new_client):
    ds, model, exp, batch, cust = _a_resources(client)
    b = new_client("analyst-b@example.com")
    assert b.get("/api/v1/datasets").json() == []
    assert b.get("/api/v1/models").json() == []
    assert b.get("/api/v1/predictions").json() == []
    assert b.get("/api/v1/overview").json()["state"]["has_dataset"] is False
    blocked = [
        b.get(f"/api/v1/datasets/{ds['id']}"),
        b.get(f"/api/v1/datasets/{ds['id']}/profile"),
        b.get(f"/api/v1/datasets/{ds['id']}/preview"),
        b.put(f"/api/v1/datasets/{ds['id']}/config", json={"target_column": "Churn"}),
        b.delete(f"/api/v1/datasets/{ds['id']}"),
        b.get(f"/api/v1/models/{model['id']}/metrics"),
        b.post(f"/api/v1/models/{model['id']}/activate"),
        b.get(f"/api/v1/models/experiments/{exp['id']}"),
        b.post(f"/api/v1/models/experiments/{exp['id']}/cancel"),
        b.get(f"/api/v1/predictions/{batch['id']}"),
        b.get(f"/api/v1/customers/{cust}", params={"batch_id": batch["id"]}),
        b.get(f"/api/v1/customers/{cust}/explanation", params={"batch_id": batch["id"]}),
        b.get("/api/v1/explainability/global", params={"model_id": model["id"]}),
        b.get("/api/v1/monitoring/overview", params={"batch_id": batch["id"]}),
        b.post("/api/v1/predictions", json={"dataset_id": ds["id"], "model_version_id": model["id"]}),
        b.post("/api/v1/models/train", json={"dataset_id": ds["id"], "algorithms": ["logistic_regression"]}),
    ]
    assert all(r.status_code == 404 for r in blocked), [(r.request.url.path, r.status_code) for r in blocked]
    assert b.get("/api/v1/search", params={"q": cust[:4]}).json()["customers"] == []
    # A's data is untouched
    assert client.get(f"/api/v1/datasets/{ds['id']}").status_code == 200


def test_csrf_header_required(client):
    from fastapi.testclient import TestClient

    from app.main import app

    bare = TestClient(app)
    bare.cookies = client.cookies
    r = bare.post("/api/v1/workspace/currency", json={"currency": "EUR"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_failed"


def test_login_rate_limit(new_client):
    c = new_client()
    codes = [c.post("/api/v1/auth/login", json={"email": "victim@example.com", "password": f"guess-{i}-xxxxxx"}).status_code for i in range(10)]
    assert codes[:8] == [401] * 8 and codes[-1] == 429


def test_upload_limits(new_client, telco_small, monkeypatch):
    c = new_client("limits@example.com")
    s = get_settings()
    monkeypatch.setattr(s, "max_rows", 100)
    with open(telco_small, "rb") as f:
        r = c.post("/api/v1/datasets/upload", files={"file": ("t.csv", f, "text/csv")})
    assert r.status_code == 422 and r.json()["error"]["code"] == "too_many_rows"
    monkeypatch.setattr(s, "max_upload_mb", 0)
    r = c.post("/api/v1/datasets/upload", files={"file": ("t.csv", io.BytesIO(b"a,b\n1,2\n"), "text/csv")})
    assert r.status_code == 422 and r.json()["error"]["code"] == "file_too_large"
    monkeypatch.setattr(s, "max_upload_mb", 50)
    monkeypatch.setattr(s, "max_rows", 250_000)
    monkeypatch.setattr(s, "max_datasets_per_user", 1)
    assert c.post("/api/v1/datasets/sample").status_code == 201
    r = c.post("/api/v1/datasets/upload", files={"file": ("t.csv", io.BytesIO(b"a,b\n1,2\n3,4\n"), "text/csv")})
    assert r.status_code == 422 and r.json()["error"]["code"] == "quota_exceeded"


def test_worker_runs_queued_jobs(client, monkeypatch):
    from app import worker

    ds = next(d for d in client.get("/api/v1/datasets").json() if d["name"] == "Telco test")
    monkeypatch.setattr(get_settings(), "inline_jobs", False)
    r = client.post("/api/v1/predictions", json={"dataset_id": ds["id"]})
    assert r.status_code == 202
    batch_id = r.json()["id"]
    assert client.get(f"/api/v1/predictions/{batch_id}").json()["status"] == "queued"
    # A second scoring job for the same user is refused while one is pending.
    assert client.post("/api/v1/predictions", json={"dataset_id": ds["id"]}).status_code == 409
    assert worker.process_next() is True
    assert client.get(f"/api/v1/predictions/{batch_id}").json()["status"] == "completed"
    assert worker.process_next() is False


def test_delete_account_removes_everything(new_client):
    c = new_client("leaving@example.com", password="goodbye password 1")
    assert c.post("/api/v1/datasets/sample").status_code == 201
    assert c.post("/api/v1/auth/delete-account", json={"password": "wrong"}).status_code == 401
    assert c.post("/api/v1/auth/delete-account", json={"password": "goodbye password 1"}).status_code == 200
    assert c.get("/api/v1/auth/me").status_code == 401
    other = new_client()
    assert other.post("/api/v1/auth/login", json={"email": "leaving@example.com", "password": "goodbye password 1"}).status_code == 401
