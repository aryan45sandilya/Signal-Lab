"""Background execution of training experiments with persisted, real stage progress."""

from __future__ import annotations

import traceback
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import joblib
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ConflictError, NotFoundError, ValidationFailed
from app.core.logging import get_logger, log_event
from app.db.models import DatasetVersion, Experiment, ModelMetric, ModelVersion, PredictionBatch, Workspace
from app.db.session import SessionLocal
from app.ml import data as mldata
from app.ml.pipeline import ALGORITHMS
from app.ml.training import TrainingCancelled, TrainingConfig, prepare, stages_for, train_one
from app.schemas import TrainRequest
from app.services import tracking
from app.services.datasets import get_dataset, latest_version
from app.services.workspace import notify

logger = get_logger(__name__)
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="train")


def now() -> datetime:
    return datetime.now(UTC)


def recover_interrupted() -> None:
    """Jobs cannot survive a process restart; mark them failed instead of pretending they run."""
    msg = "Interrupted: the API process restarted before this job finished."
    with SessionLocal() as db:
        db.execute(update(Experiment).where(Experiment.status.in_(["queued", "running"])).values(status="failed", error=msg))
        db.execute(update(ModelVersion).where(ModelVersion.status.in_(["queued", "running"])).values(status="failed", error=msg))
        db.execute(update(PredictionBatch).where(PredictionBatch.status.in_(["queued", "running"])).values(status="failed", error=msg))
        db.commit()


def create_experiment(db: Session, ws: Workspace, req: TrainRequest, *, run_async: bool = True) -> Experiment:
    ds = get_dataset(db, ws, req.dataset_id)
    version = latest_version(ds)
    if not version.target_column or not version.positive_label:
        raise ValidationFailed("Select a binary target column in Data Studio before training.", code="missing_target")
    running = db.scalar(select(func.count(Experiment.id)).where(Experiment.workspace_id == ws.id, Experiment.status.in_(["queued", "running"])))
    if running:
        raise ConflictError("A training experiment is already in progress. Wait for it to finish or cancel it.")
    config = req.model_dump()
    cfg = _to_cfg(req)
    exp = Experiment(
        workspace_id=ws.id,
        dataset_version_id=version.id,
        name=req.name or f"{ds.name} · {', '.join(ALGORITHMS[a] for a in req.algorithms)}",
        status="queued",
        config={**config, "target_column": version.target_column, "positive_label": version.positive_label,
                "id_column": version.id_column, "dataset_sha256": version.sha256},
    )
    db.add(exp)
    db.flush()
    for algo in req.algorithms:
        next_v = (db.scalar(select(func.max(ModelVersion.version)).where(ModelVersion.workspace_id == ws.id, ModelVersion.algorithm == algo)) or 0) + 1
        db.add(ModelVersion(
            workspace_id=ws.id, experiment_id=exp.id, dataset_version_id=version.id, algorithm=algo, version=next_v,
            status="queued", stage_count=len(stages_for(cfg)), decision_threshold=req.decision_threshold,
            params={},
        ))
    db.commit()
    if run_async and get_settings().inline_jobs:
        _executor.submit(run_experiment, exp.id)
    # Otherwise the experiment stays "queued" in the database until the worker process claims it.
    return exp


def cancel_experiment(db: Session, ws: Workspace, exp_id: int) -> Experiment:
    exp = db.get(Experiment, exp_id)
    if not exp or exp.workspace_id != ws.id:
        raise NotFoundError("Experiment not found")
    if exp.status not in ("queued", "running"):
        raise ConflictError(f"Experiment is already {exp.status}.")
    exp.cancel_requested = True
    db.commit()
    return exp


def _to_cfg(req: TrainRequest) -> TrainingConfig:
    return TrainingConfig(
        algorithms=list(req.algorithms), test_size=req.test_size, random_seed=req.random_seed, cv_folds=req.cv_folds,
        tune=req.tune, tuning_iterations=req.tuning_iterations, tuning_metric=req.tuning_metric, imbalance=req.imbalance,
        drop_duplicates=req.drop_duplicates, decision_threshold=req.decision_threshold,
        excluded_features=list(req.excluded_features), params={k: dict(v) for k, v in req.params.items()},
    )


def _is_cancelled(exp_id: int) -> bool:
    with SessionLocal() as db:
        return bool(db.scalar(select(Experiment.cancel_requested).where(Experiment.id == exp_id)))


def run_experiment(exp_id: int) -> None:
    db = SessionLocal()
    try:
        # Atomic claim: only one runner (API thread or worker process) can move queued -> running.
        claimed = db.execute(
            update(Experiment).where(Experiment.id == exp_id, Experiment.status == "queued").values(status="running", started_at=now())
        ).rowcount
        db.commit()
        if not claimed:
            return
        exp = db.get(Experiment, exp_id)
        assert exp is not None
        req = TrainRequest(**{k: v for k, v in exp.config.items() if k in TrainRequest.model_fields})
        cfg = _to_cfg(req)
        version = db.get(DatasetVersion, exp.dataset_version_id)
        assert version is not None
        try:
            loaded = mldata.load_cached(version.storage_path)
            prepared = prepare(
                loaded, target=exp.config["target_column"], positive_label=exp.config["positive_label"],
                id_column=exp.config.get("id_column"), excluded_columns=version.excluded_columns or [], cfg=cfg,
            )
        except Exception as exc:  # data preparation failure fails every model honestly
            _fail_all(db, exp, f"Data preparation failed: {exc}")
            return
        try:
            exp.mlflow_experiment_id = tracking.ensure_experiment(f"signallab-ws{exp.workspace_id}")
            db.commit()
        except Exception as exc:  # tracking problems are surfaced but do not block training
            logger.warning("mlflow unavailable: %s", exc)

        outcomes = []
        for mv in list(exp.models):
            if _is_cancelled(exp_id):
                mv.status, mv.error = "cancelled", "Cancelled before start."
                db.commit()
                outcomes.append("cancelled")
                continue
            outcomes.append(_train_model(db, exp, mv, prepared, cfg))
        exp.completed_at = now()
        if "completed" in outcomes:
            exp.status = "completed" if all(o == "completed" for o in outcomes) else "partial"
        elif "cancelled" in outcomes:
            exp.status = "cancelled"
        else:
            exp.status = "failed"
            exp.error = exp.error or "All models failed."
        ok = outcomes.count("completed")
        notify(db, exp.workspace_id, "success" if ok else "error", f"Experiment “{exp.name}” {exp.status}",
               f"{ok} of {len(outcomes)} models trained.", f"/app/models?experiment={exp.id}")
        db.commit()
        log_event(logger, "experiment finished", experiment_id=exp.id, status=exp.status)
    except Exception:
        logger.exception("experiment crashed")
        db.rollback()
        exp = db.get(Experiment, exp_id)
        if exp:
            _fail_all(db, exp, "Unexpected error: " + traceback.format_exc(limit=2))
    finally:
        db.close()


def _fail_all(db: Session, exp: Experiment, message: str) -> None:
    exp.status, exp.error, exp.completed_at = "failed", message, now()
    for mv in exp.models:
        if mv.status in ("queued", "running"):
            mv.status, mv.error = "failed", message
    notify(db, exp.workspace_id, "error", f"Experiment “{exp.name}” failed", message[:300], f"/app/models?experiment={exp.id}")
    db.commit()


def _train_model(db: Session, exp: Experiment, mv: ModelVersion, prepared, cfg: TrainingConfig) -> str:  # noqa: ANN001
    mv.status, mv.started_at = "running", now()
    db.commit()

    def on_stage(stage: str, index: int) -> None:
        mv.stage, mv.stage_index = stage, index
        db.commit()

    try:
        result = train_one(mv.algorithm, prepared, cfg, on_stage, lambda: _is_cancelled(exp.id))
    except TrainingCancelled:
        mv.status, mv.error, mv.completed_at = "cancelled", "Cancelled by user.", now()
        db.commit()
        return "cancelled"
    except Exception as exc:
        logger.exception("model training failed")
        mv.status, mv.error, mv.completed_at = "failed", f"{type(exc).__name__}: {exc}", now()
        db.commit()
        return "failed"

    artifact = get_settings().artifacts_dir / f"model_{mv.id}_{mv.algorithm}_v{mv.version}.joblib"
    joblib.dump({
        "pipeline": result.pipeline,
        "algorithm": mv.algorithm,
        "numeric": prepared.features.numeric,
        "categorical": prepared.features.categorical,
        "background": result.background,
        "train_keys": prepared.keys_train,
        "test_keys": prepared.keys_test,
        "dataset_version_id": mv.dataset_version_id,
        "target_column": exp.config["target_column"],
        "positive_label": exp.config["positive_label"],
        "id_column": exp.config.get("id_column"),
    }, artifact)

    test_metrics = result.evaluation["metrics"]
    mv.params = {k: v for k, v in result.params.items()}
    mv.best_params = result.best_params
    mv.artifact_path = str(Path(artifact))
    mv.training_duration_s = result.duration_s
    mv.evaluation = mldata.jsonable({
        "test": result.evaluation,
        "cv": result.cv,
        "explanation": result.explanation,
        "reference": result.reference,
        "data": prepared.report,
        "config": {k: v for k, v in exp.config.items() if k != "params"},
    })
    for name, value in test_metrics.items():
        db.add(ModelMetric(model_version_id=mv.id, name=name, split="test", value=float(value)))
    for name, stat in result.cv.items():
        db.add(ModelMetric(model_version_id=mv.id, name=name, split="cv_mean", value=stat["mean"]))
        db.add(ModelMetric(model_version_id=mv.id, name=name, split="cv_std", value=stat["std"]))

    if exp.mlflow_experiment_id:
        try:
            mv.mlflow_run_id = tracking.log_run(
                exp.mlflow_experiment_id,
                f"{mv.algorithm}-v{mv.version}",
                {**result.params, "imbalance": cfg.imbalance, "test_size": cfg.test_size, "cv_folds": cfg.cv_folds,
                 "seed": cfg.random_seed, "tuned": cfg.tune},
                {**{f"test_{k}": v for k, v in test_metrics.items()}, **{f"cv_{k}_mean": v["mean"] for k, v in result.cv.items()},
                 "training_duration_s": result.duration_s},
                {"signallab.model_version_id": str(mv.id), "signallab.dataset_version_id": str(mv.dataset_version_id),
                 "signallab.dataset_sha256": exp.config.get("dataset_sha256", ""), "signallab.artifact_path": str(artifact),
                 "signallab.algorithm": mv.algorithm},
                {"test_metrics": test_metrics, "cv": result.cv, "data": mldata.jsonable(prepared.report)},
            )
        except Exception as exc:
            logger.warning("mlflow logging failed: %s", exc)
            mv.evaluation = {**mv.evaluation, "tracking_warning": f"MLflow logging failed: {exc}"}
    mv.status, mv.stage, mv.stage_index, mv.completed_at = "completed", "completed", mv.stage_count, now()
    db.commit()
    log_event(logger, "model trained", model_id=mv.id, algorithm=mv.algorithm, roc_auc=test_metrics["roc_auc"], secs=round(result.duration_s, 2))
    return "completed"


def load_bundle(mv: ModelVersion) -> dict:
    if mv.status != "completed" or not mv.artifact_path:
        raise ValidationFailed(f"Model {mv.id} has not completed training.", code="model_not_ready")
    path = Path(mv.artifact_path)
    if not path.exists():
        raise NotFoundError(f"Model artifact for model {mv.id} is missing from storage.", code="missing_artifact")
    return _bundle_cached(str(path), path.stat().st_mtime)


_bundles: dict[tuple[str, float], dict] = {}


def _bundle_cached(path: str, mtime: float) -> dict:
    key = (path, mtime)
    if key not in _bundles:
        if len(_bundles) > 8:
            _bundles.pop(next(iter(_bundles)))
        _bundles[key] = joblib.load(path)
    return _bundles[key]
