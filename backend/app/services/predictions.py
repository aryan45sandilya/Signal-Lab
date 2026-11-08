"""Batch prediction serving, prediction history and monitoring snapshots."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime

import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score
from sqlalchemy import insert, select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ConflictError, NotFoundError, ValidationFailed
from app.core.logging import get_logger, log_event
from app.db.models import CustomerPrediction, DatasetVersion, ModelVersion, MonitoringSnapshot, PredictionBatch, Workspace
from app.db.session import SessionLocal
from app.ml import data as mldata
from app.ml.drift import compare
from app.ml.evaluation import threshold_metrics
from app.services.datasets import get_dataset, latest_version
from app.services.training_jobs import load_bundle
from app.services.workspace import notify

logger = get_logger(__name__)
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="predict")


def active_model(db: Session, ws: Workspace) -> ModelVersion | None:
    return db.scalar(select(ModelVersion).where(ModelVersion.workspace_id == ws.id, ModelVersion.is_active.is_(True)))


def get_model(db: Session, ws: Workspace, model_id: int) -> ModelVersion:
    mv = db.get(ModelVersion, model_id)
    if not mv or mv.workspace_id != ws.id:
        raise NotFoundError(f"Model {model_id} not found")
    return mv


def activate(db: Session, ws: Workspace, model_id: int) -> ModelVersion:
    mv = get_model(db, ws, model_id)
    if mv.status != "completed":
        raise ValidationFailed("Only successfully trained models can be activated.", code="model_not_ready")
    load_bundle(mv)  # artifact must exist
    for other in db.scalars(select(ModelVersion).where(ModelVersion.workspace_id == ws.id, ModelVersion.is_active.is_(True))):
        other.is_active = False
    mv.is_active = True
    notify(db, ws.id, "info", f"Active model set to {mv.algorithm.replace('_', ' ')} v{mv.version}")
    db.commit()
    return mv


def create_batch(db: Session, ws: Workspace, dataset_id: int, model_id: int | None, *, run_async: bool = True) -> PredictionBatch:
    ds = get_dataset(db, ws, dataset_id)
    version = latest_version(ds)
    mv = get_model(db, ws, model_id) if model_id else active_model(db, ws)
    if not mv:
        raise ValidationFailed("No model selected. Activate a trained model in the Model Laboratory first.", code="no_active_model")
    bundle = load_bundle(mv)
    loaded = mldata.load_cached(version.storage_path)
    needed = bundle["numeric"] + bundle["categorical"]
    missing = [c for c in needed if c not in loaded.clean.columns]
    if missing:
        raise ValidationFailed(
            "The dataset is missing columns the model requires.", code="invalid_prediction_payload", details={"missing_columns": missing}
        )
    busy = db.scalar(select(PredictionBatch.id).where(PredictionBatch.workspace_id == ws.id, PredictionBatch.status.in_(["queued", "running"])))
    if busy:
        raise ConflictError("A scoring job is already in progress. Wait for it to finish.")
    batch = PredictionBatch(workspace_id=ws.id, model_version_id=mv.id, dataset_version_id=version.id, status="queued")
    db.add(batch)
    db.commit()
    if run_async and get_settings().inline_jobs:
        _executor.submit(run_batch, batch.id)
    return batch


def _num(v: object) -> float | None:
    try:
        f = float(v)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return None if np.isnan(f) else f


def run_batch(batch_id: int) -> None:
    db = SessionLocal()
    try:
        claimed = db.execute(
            update(PredictionBatch).where(PredictionBatch.id == batch_id, PredictionBatch.status == "queued").values(status="running")
        ).rowcount
        db.commit()
        if not claimed:
            return
        batch = db.get(PredictionBatch, batch_id)
        assert batch
        mv = db.get(ModelVersion, batch.model_version_id)
        version = db.get(DatasetVersion, batch.dataset_version_id)
        assert mv and version
        bundle = load_bundle(mv)
        loaded = mldata.load_cached(version.storage_path)
        feats = bundle["numeric"] + bundle["categorical"]
        X = loaded.clean[feats].copy()
        for c in bundle["categorical"]:
            X[c] = X[c].astype(object)
        for c in bundle["numeric"]:
            X[c] = pd.to_numeric(X[c], errors="coerce")
        probs = bundle["pipeline"].predict_proba(X)[:, 1]
        id_col = version.id_column if version.id_column in loaded.raw.columns else bundle.get("id_column")
        keys = mldata.customer_keys(loaded, id_col)
        same_data = version.id == bundle["dataset_version_id"]
        train_keys = set(bundle["train_keys"]) if same_data else set()

        labels = None
        target = bundle["target_column"]
        if target in loaded.raw.columns:
            y = mldata.encode_target(loaded, target, bundle["positive_label"])
            labels = y.to_numpy()
        roles = version.column_roles or {}

        def role(name: str) -> pd.Series | None:
            col = roles.get(name)
            return loaded.clean[col] if col and col in loaded.clean.columns else None

        tenure, monthly, total = role("tenure"), role("monthly_charges"), role("total_charges")
        contract, payment = role("contract"), role("payment_method")
        rows = []
        for i, key in enumerate(keys):
            lab = labels[i] if labels is not None else np.nan
            rows.append({
                "batch_id": batch.id,
                "customer_key": key[:120],
                "row_index": i,
                "probability": float(probs[i]),
                "actual_label": None if np.isnan(lab) else int(lab),
                "in_training_set": key in train_keys,
                "tenure": _num(tenure.iloc[i]) if tenure is not None else None,
                "monthly_charges": _num(monthly.iloc[i]) if monthly is not None else None,
                "total_charges": _num(total.iloc[i]) if total is not None else None,
                "contract": None if contract is None or pd.isna(contract.iloc[i]) else str(contract.iloc[i])[:120],
                "payment_method": None if payment is None or pd.isna(payment.iloc[i]) else str(payment.iloc[i])[:120],
            })
        for start in range(0, len(rows), 2000):
            db.execute(insert(CustomerPrediction), rows[start : start + 2000])

        in_train = np.array([r["in_training_set"] for r in rows])
        hist = np.histogram(probs, bins=50, range=(0, 1))[0]
        summary = {
            "mean_probability": float(probs.mean()),
            "median_probability": float(np.median(probs)),
            "histogram": hist.tolist(),
            "has_labels": labels is not None,
            "same_dataset_as_training": same_data,
            "role_columns": roles,
        }
        drift = compare(mv.evaluation["reference"], X, probs)
        performance = _performance(labels, probs, in_train, mv.decision_threshold)
        db.add(MonitoringSnapshot(
            batch_id=batch.id, model_version_id=mv.id, feature_drift=mldata.jsonable(drift["feature_drift"]),
            prediction_drift=mldata.jsonable(drift["prediction_drift"]), missing_rates=mldata.jsonable(drift["missing_rates"]),
            performance=mldata.jsonable(performance) if performance else None,
        ))
        batch.n_rows, batch.n_in_training = len(rows), int(in_train.sum())
        batch.summary = mldata.jsonable(summary)
        batch.status, batch.completed_at = "completed", datetime.now(UTC)
        notify(db, batch.workspace_id, "success", f"Scored {len(rows):,} customers",
               f"Model {mv.algorithm.replace('_', ' ')} v{mv.version}", "/app/customers")
        db.commit()
        log_event(logger, "batch scored", batch_id=batch.id, rows=len(rows))
    except Exception as exc:
        logger.exception("prediction batch failed")
        db.rollback()
        batch = db.get(PredictionBatch, batch_id)
        if batch:
            batch.status, batch.error = "failed", f"{type(exc).__name__}: {exc}"
            notify(db, batch.workspace_id, "error", "Prediction batch failed", batch.error[:300], "/app/monitoring")
            db.commit()
    finally:
        db.close()


def _performance(labels: np.ndarray | None, probs: np.ndarray, in_train: np.ndarray, threshold: float) -> dict | None:
    if labels is None:
        return None
    mask = ~np.isnan(labels) & ~in_train
    n = int(mask.sum())
    note = (
        "Computed only on rows that carry an outcome label and were not used for training."
        if in_train.any() else "Computed on all rows that carry an outcome label."
    )
    y = labels[mask].astype(int)
    if n < 50 or len(np.unique(y)) < 2:
        return {"available": False, "n_labelled": n, "note": "Not enough out-of-sample labelled rows to measure performance."}
    p = probs[mask]
    at = threshold_metrics(y, p, threshold)
    return {
        "available": True,
        "n_labelled": n,
        "note": note,
        "roc_auc": float(roc_auc_score(y, p)),
        "pr_auc": float(average_precision_score(y, p)),
        "brier": float(brier_score_loss(y, p)),
        "precision": at["precision"],
        "recall": at["recall"],
        "f1": at["f1"],
        "observed_rate": float(y.mean()),
        "mean_predicted": float(p.mean()),
    }


def latest_batch(db: Session, ws: Workspace, batch_id: int | None = None) -> PredictionBatch | None:
    if batch_id:
        b = db.get(PredictionBatch, batch_id)
        if not b or b.workspace_id != ws.id:
            raise NotFoundError(f"Prediction batch {batch_id} not found")
        return b
    mv = active_model(db, ws)
    q = select(PredictionBatch).where(PredictionBatch.workspace_id == ws.id, PredictionBatch.status == "completed")
    if mv:
        b = db.scalar(q.where(PredictionBatch.model_version_id == mv.id).order_by(PredictionBatch.id.desc()))
        if b:
            return b
    return db.scalar(q.order_by(PredictionBatch.id.desc()))
