"""MLflow experiment tracking (best-effort: failures are recorded, never hidden)."""

from __future__ import annotations

import os
import threading
from typing import Any

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger(__name__)
_lock = threading.Lock()
_configured = False


def _mlflow():
    global _configured
    os.environ.setdefault("MLFLOW_DISABLE_AGENT_HINT", "1")
    import mlflow

    with _lock:
        if not _configured:
            mlflow.set_tracking_uri(get_settings().resolved_mlflow_uri)
            _configured = True
    return mlflow


def ensure_experiment(name: str) -> str:
    mlflow = _mlflow()
    exp = mlflow.get_experiment_by_name(name)
    if exp:
        return exp.experiment_id
    artifact_root = (get_settings().storage_dir / "mlflow-artifacts").resolve().as_uri()
    return mlflow.create_experiment(name, artifact_location=artifact_root)


def log_run(
    experiment_id: str,
    run_name: str,
    params: dict[str, Any],
    metrics: dict[str, float],
    tags: dict[str, str],
    summary: dict[str, Any],
) -> str:
    mlflow = _mlflow()
    with _lock:  # the fluent API keeps a thread-local active run; serialise to be safe
        with mlflow.start_run(experiment_id=experiment_id, run_name=run_name) as run:
            mlflow.log_params({k: str(v)[:250] for k, v in params.items()})
            mlflow.log_metrics({k: float(v) for k, v in metrics.items()})
            mlflow.set_tags(tags)
            mlflow.log_dict(summary, "evaluation_summary.json")
            return run.info.run_id
