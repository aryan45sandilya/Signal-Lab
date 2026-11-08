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
    with TestClient(app) as c:
        yield c
    shutil.rmtree(_TMP, ignore_errors=True)


@pytest.fixture(scope="session")
def telco_small(tmp_path_factory) -> Path:
    df = pd.read_csv(SAMPLE, dtype=str, keep_default_na=False)
    # Stratified-ish subsample that keeps the blank TotalCharges rows.
    blanks = df[df["TotalCharges"].str.strip() == ""]
    rest = df.drop(blanks.index).sample(1200, random_state=1)
    out = tmp_path_factory.mktemp("data") / "telco_small.csv"
    pd.concat([blanks, rest]).to_csv(out, index=False)
    return out
