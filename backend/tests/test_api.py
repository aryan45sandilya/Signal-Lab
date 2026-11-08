"""End-to-end API flow: upload → profile → train → activate → predict → explain → insights → monitoring."""

import io

import pytest

FAST = {"random_forest": {"n_estimators": 60}, "xgboost": {"n_estimators": 60}}
state: dict = {}


def test_health_and_empty_overview(client):
    assert client.get("/api/v1/health").json() == {"status": "ok"}
    ov = client.get("/api/v1/overview").json()
    assert ov["state"]["has_dataset"] is False and "kpis" not in ov


def test_customers_before_predictions_is_404(client):
    r = client.get("/api/v1/customers")
    assert r.status_code == 404 and r.json()["error"]["code"] == "no_predictions"


def test_upload_rejects_non_csv_and_empty(client):
    r = client.post("/api/v1/datasets/upload", files={"file": ("x.txt", b"a,b\n1,2\n", "text/plain")})
    assert r.status_code == 422 and r.json()["error"]["code"] == "unsupported_file"
    r = client.post("/api/v1/datasets/upload", files={"file": ("x.csv", b"", "text/csv")})
    assert r.status_code == 422 and r.json()["error"]["code"] == "empty_dataset"


def test_upload_and_profile(client, telco_small):
    with open(telco_small, "rb") as f:
        r = client.post("/api/v1/datasets/upload", files={"file": ("telco_small.csv", f, "text/csv")}, data={"name": "Telco test"})
    assert r.status_code == 201, r.text
    ds = r.json()
    assert ds["latest"]["target_column"] == "Churn" and ds["latest"]["id_column"] == "customerID"
    state["dataset_id"] = ds["id"]
    prof = client.get(f"/api/v1/datasets/{ds['id']}/profile").json()["profile"]
    assert prof["overview"]["n_rows"] == ds["latest"]["n_rows"]
    tc = next(c for c in prof["columns"] if c["name"] == "TotalCharges")
    assert tc["n_missing"] == 11


def test_config_validation(client):
    did = state["dataset_id"]
    r = client.put(f"/api/v1/datasets/{did}/config", json={"target_column": "tenure"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_target"
    r = client.put(f"/api/v1/datasets/{did}/config", json={"target_column": "Nope"})
    assert r.status_code == 422
    r = client.put(
        f"/api/v1/datasets/{did}/config",
        json={"target_column": "Churn", "positive_label": "Yes", "id_column": "customerID", "excluded_columns": ["gender"],
              "column_roles": {"tenure": "tenure", "monthly_charges": "MonthlyCharges", "total_charges": "TotalCharges",
                               "contract": "Contract", "payment_method": "PaymentMethod"}},
    )
    assert r.status_code == 200, r.text
    assert r.json()["excluded_columns"] == ["gender"]


def test_predict_without_model_fails(client):
    r = client.post("/api/v1/predictions", json={"dataset_id": state["dataset_id"]})
    assert r.status_code == 422 and r.json()["error"]["code"] == "no_active_model"


def test_train_three_models(client):
    r = client.post("/api/v1/models/train", json={
        "dataset_id": state["dataset_id"], "algorithms": ["logistic_regression", "random_forest", "xgboost"],
        "cv_folds": 3, "params": FAST,
    })
    assert r.status_code == 202, r.text
    exp = client.get(f"/api/v1/models/experiments/{r.json()['id']}").json()
    assert exp["status"] == "completed", exp
    assert [m["status"] for m in exp["models"]] == ["completed"] * 3
    for m in exp["models"]:
        assert set(m["test_metrics"]) >= {"roc_auc", "pr_auc", "precision", "recall", "f1", "accuracy", "brier"}
        assert m["cv_metrics"]["roc_auc"]["mean"] > 0.6
        assert m["mlflow_run_id"], "MLflow run should be recorded"
    state["models"] = {m["algorithm"]: m["id"] for m in exp["models"]}
    metrics = client.get(f"/api/v1/models/{state['models']['xgboost']}/metrics").json()
    assert metrics["test"]["roc_curve"] and metrics["test"]["calibration"]
    assert "gender" not in {i["feature"] for i in metrics["importance"]}


def test_invalid_train_request(client):
    r = client.post("/api/v1/models/train", json={"dataset_id": state["dataset_id"], "algorithms": ["svm"]})
    assert r.status_code == 422


def test_activate_and_predict(client):
    mid = state["models"]["xgboost"]
    r = client.post(f"/api/v1/models/{mid}/activate")
    assert r.status_code == 200 and r.json()["is_active"] is True
    r = client.post("/api/v1/predictions", json={"dataset_id": state["dataset_id"]})
    assert r.status_code == 202, r.text
    batch = client.get(f"/api/v1/predictions/{r.json()['id']}").json()
    assert batch["status"] == "completed", batch
    assert batch["n_in_training"] > 0  # training rows are flagged, not hidden
    state["batch_id"] = batch["id"]


def test_customer_listing_filters_and_export(client):
    r = client.get("/api/v1/customers", params={"risk": ["high", "critical"], "page_size": 10}).json()
    assert all(c["risk"] in ("high", "critical") for c in r["items"])
    probs = [c["probability"] for c in r["items"]]
    assert probs == sorted(probs, reverse=True)
    r2 = client.get("/api/v1/customers", params={"contract": ["Two year"], "sort": "tenure", "order": "asc"}).json()
    assert all(c["contract"] == "Two year" for c in r2["items"])
    csv_text = client.get("/api/v1/customers/export.csv", params={"risk": ["critical"]}).text
    assert csv_text.splitlines()[0].startswith("customer_id,churn_probability")
    state["customer"] = r["items"][0]["customer_id"] if r["items"] else client.get("/api/v1/customers").json()["items"][0]["customer_id"]


def test_customer_detail_and_shap_explanation(client):
    cid = state["customer"]
    d = client.get(f"/api/v1/customers/{cid}").json()
    assert d["model"]["id"] == state["models"]["xgboost"]
    e = client.get(f"/api/v1/customers/{cid}/explanation").json()
    assert e["reconstructed_probability"] == pytest.approx(e["predicted_probability"], abs=1e-4)
    assert e["output_space"] == "log_odds"
    assert client.get("/api/v1/customers/does-not-exist").status_code == 404


def test_overview_insights_scenario_monitoring(client):
    ov = client.get("/api/v1/overview").json()
    assert ov["kpis"]["customers"] > 0 and len(ov["bands"]) == 4
    assert sum(b["count"] for b in ov["bands"]) == ov["kpis"]["customers"]
    assert ov["time_trend"]["available"] is False
    for s in ov["signals"]:
        assert s["lift"] >= 1.25 and s["calculation"]
    ins = client.get("/api/v1/insights").json()
    assert ins["by_contract"]
    sc = client.post("/api/v1/insights/scenario", json={"target_threshold": 0.5, "cost_per_customer": 20, "success_rate": 0.3}).json()
    assert sc["result"]["net_value"] == pytest.approx(sc["result"]["retained_value"] - sc["result"]["campaign_cost"])
    mon = client.get("/api/v1/monitoring/overview").json()
    assert mon["snapshot"]["prediction_drift"]["psi"] >= 0
    perf = mon["snapshot"]["performance"]
    assert perf is None or perf["available"] is False or perf["n_labelled"] < ov["kpis"]["customers"]


def test_thresholds_validation(client):
    assert client.put("/api/v1/workspace/thresholds", json={"medium": 0.5, "high": 0.4, "critical": 0.9}).status_code == 422
    assert client.put("/api/v1/workspace/thresholds", json={"medium": 0.25, "high": 0.5, "critical": 0.75}).status_code == 200


def test_prediction_on_dataset_missing_columns(client):
    buf = io.BytesIO(b"customerID,tenure,Churn\n" + b"".join(f"c{i},{i},{'Yes' if i % 3 else 'No'}\n".encode() for i in range(40)))
    ds = client.post("/api/v1/datasets/upload", files={"file": ("partial.csv", buf, "text/csv")}).json()
    r = client.post("/api/v1/predictions", json={"dataset_id": ds["id"]})
    assert r.status_code == 422 and "missing_columns" in r.json()["error"]["details"]


def test_workspace_currency(client):
    ws = client.get("/api/v1/workspace").json()
    assert ws["workspace"]["currency"] == "USD" and "INR" in ws["currencies"]
    assert client.put("/api/v1/workspace/currency", json={"currency": "INR"}).status_code == 200
    assert client.get("/api/v1/workspace").json()["workspace"]["currency"] == "INR"
    assert client.put("/api/v1/workspace/currency", json={"currency": "XYZ"}).status_code == 422
    client.put("/api/v1/workspace/currency", json={"currency": "USD"})
