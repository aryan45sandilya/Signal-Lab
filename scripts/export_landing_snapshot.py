"""Export a snapshot of a real SignalLab run for the static landing page.

Usage: python scripts/export_landing_snapshot.py [api_base]
Requires: sample dataset loaded, models trained, one model active, one batch scored.
Every number in the output comes from the API; the file records where it came from.
"""

import json
import sys
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8010").rstrip("/") + "/api/v1"
OUT = Path(__file__).resolve().parents[1] / "frontend" / "src" / "data" / "landing-snapshot.json"


def get(path):
    with urllib.request.urlopen(BASE + path) as r:
        return json.load(r)


ws = get("/workspace")
active = ws["active_model"]
assert active, "activate a model first"
models = [m for m in get("/models") if m["status"] == "completed"]
latest_exp = max(m["experiment_id"] for m in models)
models = [m for m in models if m["experiment_id"] == latest_exp]
metrics = {m["id"]: get(f"/models/{m['id']}/metrics") for m in models}
am = metrics[active["id"]]
ov = get("/overview")
top = get("/customers?risk=critical&exclude_training=true&page_size=5")["items"][0]
ex = get(f"/customers/{top['customer_id']}/explanation")

snapshot = {
    "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
    "source": "IBM Telco Customer Churn sample dataset (7,043 customers), trained in SignalLab",
    "active_model": active["label"],
    "test_histogram": am["test"]["score_histogram"],
    "n_test": am["test"]["n_test"],
    "thresholds": ws["workspace"]["risk_thresholds"],
    "models": [
        {
            "label": f"{m['algorithm']}",
            "algorithm": m["algorithm"],
            "roc_auc": metrics[m["id"]]["test"]["metrics"]["roc_auc"],
            "pr_auc": metrics[m["id"]]["test"]["metrics"]["pr_auc"],
            "recall": metrics[m["id"]]["test"]["metrics"]["recall"],
            "precision": metrics[m["id"]]["test"]["metrics"]["precision"],
            "brier": metrics[m["id"]]["test"]["metrics"]["brier"],
            "duration_s": m["training_duration_s"],
            "roc_curve": metrics[m["id"]]["test"]["roc_curve"][::4],
        }
        for m in models
    ],
    "importance": am["importance"][:8],
    "by_contract": ov["by_contract"],
    "observed_churn_rate": ov["kpis"]["observed_churn_rate"],
    "explanation": {
        "customer_id": ex["customer_id"],
        "base_value": ex["base_value"],
        "model_output": ex["model_output"],
        "base_probability": ex["base_probability"],
        "probability": ex["reconstructed_probability"],
        "output_space": ex["output_space"],
        "contributions": ex["contributions"],
    },
}
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(snapshot, indent=1))
print("wrote", OUT)
