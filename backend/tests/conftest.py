import os
import shutil
import tempfile
from pathlib import Path

import pandas as pd
import pytest

_TMP = Path(tempfile.mkdtemp(prefix="signallab-test-"))
os.environ["SIGNALLAB_STORAGE_DIR"] = str(_TMP)
os.environ["SIGNALLAB_DATABASE_URL"] = f"sqlite:///{(_TMP / 'test.db').as_posix()}"
os.environ["MLFLOW_DISABLE_AGENT_HINT"] = "1"

CSRF = {"X-SignalLab-Request": "1"}
SAMPLE = Path(__file__).resolve().parents[1] / "data" / "sample" / "telco_customer_churn.csv"


class InlineExecutor:
    """Runs background jobs synchronously so tests are deterministic."""

    def submit(self, fn, *args, **kwargs):
        fn(*args, **kwargs)


@pytest.fixture(scope="session")
def client():
    from fastapi.testclient import TestClient

    from app.main import app
    from app.services import predictions, training_jobs

    training_jobs._executor = InlineExecutor()
    predictions._executor = InlineExecutor()
    with TestClient(app, headers=CSRF) as c:
        r = c.post("/api/v1/auth/signup", json={"email": "analyst-a@example.com", "password": "correct horse battery", "display_name": "Analyst A"})
        assert r.status_code == 201, r.text
        yield c
    shutil.rmtree(_TMP, ignore_errors=True)


@pytest.fixture
def new_client(client):
    """A second, independent browser (its own cookie jar). Depends on `client` so the app is started."""
    from fastapi.testclient import TestClient

    from app.main import app
    from app.services.auth import limiter

    limiter.reset()
    clients = []

    def make(email: str | None = None, password: str = "another strong pass"):
        c = TestClient(app, headers=CSRF)
        if email:
            r = c.post("/api/v1/auth/signup", json={"email": email, "password": password})
            assert r.status_code == 201, r.text
        clients.append(c)
        return c

    yield make
    limiter.reset()


@pytest.fixture(scope="session")
def telco_small(tmp_path_factory) -> Path:
    df = pd.read_csv(SAMPLE, dtype=str, keep_default_na=False)
    # Stratified-ish subsample that keeps the blank TotalCharges rows.
    blanks = df[df["TotalCharges"].str.strip() == ""]
    rest = df.drop(blanks.index).sample(1200, random_state=1)
    out = tmp_path_factory.mktemp("data") / "telco_small.csv"
    pd.concat([blanks, rest]).to_csv(out, index=False)
    return out
