"""Read-side analytics: customers, explanations, overview, insights and monitoring."""

from __future__ import annotations

import csv
import io
from typing import Any

import numpy as np
import pandas as pd
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session

from app.core.errors import NotFoundError, ValidationFailed
from app.db.models import (
    CustomerPrediction,
    Dataset,
    DatasetVersion,
    Experiment,
    ModelVersion,
    MonitoringSnapshot,
    PredictionBatch,
    PredictionExplanation,
    Workspace,
)
from app.ml import data as mldata
from app.ml.explain import PipelineExplainer, cached_explainer
from app.ml.insights import scenario, segment_table, signals
from app.ml.pipeline import ALGORITHMS
from app.services.predictions import active_model, latest_batch
from app.services.training_jobs import load_bundle

RISK_ORDER = ["low", "medium", "high", "critical"]


def model_label(mv: ModelVersion | None) -> str | None:
    return f"{ALGORITHMS.get(mv.algorithm, mv.algorithm)} v{mv.version}" if mv else None


def risk_of(p: float, t: dict[str, float]) -> str:
    if p >= t["critical"]:
        return "critical"
    if p >= t["high"]:
        return "high"
    if p >= t["medium"]:
        return "medium"
    return "low"


def risk_case(t: dict[str, float]):
    p = CustomerPrediction.probability
    return case(
        (p >= t["critical"], "critical"), (p >= t["high"], "high"), (p >= t["medium"], "medium"), else_="low"
    )


def require_batch(db: Session, ws: Workspace, batch_id: int | None) -> PredictionBatch:
    b = latest_batch(db, ws, batch_id)
    if not b:
        raise NotFoundError("No predictions yet. Generate predictions with a trained model first.", code="no_predictions")
    if b.status != "completed":
        raise ValidationFailed(f"Prediction batch {b.id} is {b.status}.", code="batch_not_ready")
    return b


# --------------------------------------------------------------------------- customers
SORTABLE = {
    "probability": CustomerPrediction.probability,
    "tenure": CustomerPrediction.tenure,
    "monthly_charges": CustomerPrediction.monthly_charges,
    "total_charges": CustomerPrediction.total_charges,
    "customer_id": CustomerPrediction.customer_key,
    "contract": CustomerPrediction.contract,
}


def customer_query(batch: PredictionBatch, ws: Workspace, f: dict[str, Any]):
    t = ws.risk_thresholds
    q = select(CustomerPrediction).where(CustomerPrediction.batch_id == batch.id)
    if f.get("risk"):
        q = q.where(risk_case(t).in_(f["risk"]))
    if f.get("contract"):
        q = q.where(CustomerPrediction.contract.in_(f["contract"]))
    if f.get("search"):
        q = q.where(CustomerPrediction.customer_key.ilike(f"%{f['search']}%"))
    for col, lo, hi in (
        (CustomerPrediction.tenure, "tenure_min", "tenure_max"),
        (CustomerPrediction.monthly_charges, "charges_min", "charges_max"),
        (CustomerPrediction.probability, "prob_min", "prob_max"),
    ):
        if f.get(lo) is not None:
            q = q.where(col >= f[lo])
        if f.get(hi) is not None:
            q = q.where(col <= f[hi])
    if f.get("exclude_training"):
        q = q.where(CustomerPrediction.in_training_set.is_(False))
    return q


def to_row(cp: CustomerPrediction, t: dict[str, float]) -> dict[str, Any]:
    return {
        "customer_id": cp.customer_key,
        "probability": cp.probability,
        "risk": risk_of(cp.probability, t),
        "tenure": cp.tenure,
        "contract": cp.contract,
        "monthly_charges": cp.monthly_charges,
        "total_charges": cp.total_charges,
        "payment_method": cp.payment_method,
        "actual_label": cp.actual_label,
        "in_training_set": cp.in_training_set,
    }


def list_customers(db: Session, ws: Workspace, batch_id: int | None, filters: dict[str, Any], sort: str, order: str, page: int, page_size: int) -> dict[str, Any]:
    batch = require_batch(db, ws, batch_id)
    q = customer_query(batch, ws, filters)
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    col = SORTABLE.get(sort, CustomerPrediction.probability)
    q = q.order_by(col.desc().nulls_last() if order == "desc" else col.asc().nulls_last(), CustomerPrediction.id)
    rows = db.scalars(q.offset((page - 1) * page_size).limit(page_size)).all()
    contracts = db.scalars(
        select(CustomerPrediction.contract).where(CustomerPrediction.batch_id == batch.id, CustomerPrediction.contract.is_not(None)).distinct()
    ).all()
    mv = db.get(ModelVersion, batch.model_version_id)
    return {
        "items": [to_row(r, ws.risk_thresholds) for r in rows],
        "total": int(total),
        "page": page,
        "page_size": page_size,
        "batch": _batch_meta(db, batch, mv),
        "facets": {"contract": sorted(contracts)},
    }


def export_customers_csv(db: Session, ws: Workspace, batch_id: int | None, filters: dict[str, Any]) -> str:
    batch = require_batch(db, ws, batch_id)
    q = customer_query(batch, ws, filters).order_by(CustomerPrediction.probability.desc())
    buf = io.StringIO()
    w = csv.writer(buf)
    mv = db.get(ModelVersion, batch.model_version_id)
    w.writerow(["customer_id", "churn_probability", "risk", "tenure", "contract", "monthly_charges", "total_charges",
                "payment_method", "actual_label", "in_training_set", "model_version", "prediction_batch"])
    for cp in db.scalars(q):
        r = to_row(cp, ws.risk_thresholds)
        w.writerow([r["customer_id"], f"{r['probability']:.6f}", r["risk"], r["tenure"], r["contract"], r["monthly_charges"],
                    r["total_charges"], r["payment_method"], r["actual_label"], r["in_training_set"], model_label(mv), batch.id])
    return buf.getvalue()


def _batch_meta(db: Session, batch: PredictionBatch, mv: ModelVersion | None) -> dict[str, Any]:
    version = db.get(DatasetVersion, batch.dataset_version_id)
    ds = db.get(Dataset, version.dataset_id) if version else None
    return {
        "id": batch.id,
        "created_at": batch.created_at.isoformat(),
        "completed_at": batch.completed_at.isoformat() if batch.completed_at else None,
        "model_version_id": batch.model_version_id,
        "model_label": model_label(mv),
        "dataset_name": ds.name if ds else None,
        "dataset_version_id": batch.dataset_version_id,
        "n_rows": batch.n_rows,
        "n_in_training": batch.n_in_training,
    }


def _get_cp(db: Session, batch: PredictionBatch, customer_id: str) -> CustomerPrediction:
    cp = db.scalar(select(CustomerPrediction).where(CustomerPrediction.batch_id == batch.id, CustomerPrediction.customer_key == customer_id))
    if not cp:
        raise NotFoundError(f"Customer '{customer_id}' not found in prediction batch {batch.id}")
    return cp


def customer_detail(db: Session, ws: Workspace, customer_id: str, batch_id: int | None) -> dict[str, Any]:
    batch = require_batch(db, ws, batch_id)
    cp = _get_cp(db, batch, customer_id)
    mv = db.get(ModelVersion, batch.model_version_id)
    version = db.get(DatasetVersion, batch.dataset_version_id)
    assert mv and version
    loaded = mldata.load_cached(version.storage_path)
    raw_row = loaded.raw.iloc[cp.row_index]
    bundle = load_bundle(mv)
    model_features = set(bundle["numeric"] + bundle["categorical"])
    attributes = [
        {"name": c, "value": None if loaded.missing_mask.iloc[cp.row_index][c] else raw_row[c], "used_by_model": c in model_features}
        for c in loaded.raw.columns
        if c != version.id_column
    ]
    # percentile within batch
    below = db.scalar(select(func.count()).where(CustomerPrediction.batch_id == batch.id, CustomerPrediction.probability < cp.probability)) or 0
    return {
        **to_row(cp, ws.risk_thresholds),
        "percentile": below / max(batch.n_rows, 1),
        "attributes": attributes,
        "batch": _batch_meta(db, batch, mv),
        "model": {"id": mv.id, "label": model_label(mv), "algorithm": mv.algorithm, "decision_threshold": mv.decision_threshold},
        "prediction_timestamp": (batch.completed_at or batch.created_at).isoformat(),
        "thresholds": ws.risk_thresholds,
    }


def _explainer_for(mv: ModelVersion) -> PipelineExplainer:
    bundle = load_bundle(mv)
    return cached_explainer(
        mv.id, lambda: PipelineExplainer(bundle["pipeline"], mv.algorithm, bundle["numeric"], bundle["categorical"], bundle["background"])
    )


def customer_explanation(db: Session, ws: Workspace, customer_id: str, batch_id: int | None) -> dict[str, Any]:
    batch = require_batch(db, ws, batch_id)
    cp = _get_cp(db, batch, customer_id)
    mv = db.get(ModelVersion, batch.model_version_id)
    assert mv
    cached = db.scalar(select(PredictionExplanation).where(PredictionExplanation.customer_prediction_id == cp.id))
    if not cached:
        version = db.get(DatasetVersion, batch.dataset_version_id)
        assert version
        bundle = load_bundle(mv)
        loaded = mldata.load_cached(version.storage_path)
        feats = bundle["numeric"] + bundle["categorical"]
        X = loaded.clean.iloc[[cp.row_index]][feats].copy()
        for c in bundle["categorical"]:
            X[c] = X[c].astype(object)
        explainer = _explainer_for(mv)
        contrib, base = explainer.explain(X)
        rows = []
        for j, feat in enumerate(explainer.sources):
            v = X.iloc[0][feat]
            rows.append({"feature": feat, "value": None if pd.isna(v) else (float(v) if feat in bundle["numeric"] else str(v)), "contribution": float(contrib[0, j])})
        rows.sort(key=lambda r: -abs(r["contribution"]))
        cached = PredictionExplanation(customer_prediction_id=cp.id, base_value=float(base), output_space=explainer.output_space, contributions=rows)
        db.add(cached)
        db.commit()
    contribs = cached.contributions
    total = cached.base_value + sum(r["contribution"] for r in contribs)
    if cached.output_space == "log_odds":
        base_prob = float(1 / (1 + np.exp(-cached.base_value)))
        final_prob = float(1 / (1 + np.exp(-total)))
    else:
        base_prob, final_prob = cached.base_value, total
    return {
        "customer_id": cp.customer_key,
        "model": {"id": mv.id, "label": model_label(mv), "algorithm": mv.algorithm},
        "output_space": cached.output_space,
        "base_value": cached.base_value,
        "base_probability": base_prob,
        "model_output": total,
        "reconstructed_probability": final_prob,
        "predicted_probability": cp.probability,
        "contributions": contribs,
        "increasing": [r for r in contribs if r["contribution"] > 0][:8],
        "decreasing": [r for r in contribs if r["contribution"] < 0][:8],
        "computed_at": cached.created_at.isoformat(),
    }


def global_explainability(db: Session, ws: Workspace, model_id: int | None) -> dict[str, Any]:
    mv = db.get(ModelVersion, model_id) if model_id else active_model(db, ws)
    if not mv or mv.workspace_id != ws.id:
        raise NotFoundError("No model selected. Train and activate a model first.", code="no_active_model")
    if mv.status != "completed" or not mv.evaluation:
        raise ValidationFailed("Model has not completed training.", code="model_not_ready")
    return {"model": {"id": mv.id, "label": model_label(mv), "algorithm": mv.algorithm}, **mv.evaluation["explanation"]}


# --------------------------------------------------------------------------- frames
def batch_frame(db: Session, batch: PredictionBatch) -> pd.DataFrame:
    rows = db.execute(
        select(
            CustomerPrediction.row_index, CustomerPrediction.probability, CustomerPrediction.actual_label,
            CustomerPrediction.monthly_charges, CustomerPrediction.in_training_set,
        ).where(CustomerPrediction.batch_id == batch.id).order_by(CustomerPrediction.row_index)
    ).all()
    df = pd.DataFrame(rows, columns=["row_index", "p", "y", "monthly", "in_train"])
    return df


def _joined(db: Session, batch: PredictionBatch) -> tuple[pd.DataFrame, dict[str, str], DatasetVersion, dict]:
    version = db.get(DatasetVersion, batch.dataset_version_id)
    mv = db.get(ModelVersion, batch.model_version_id)
    assert version and mv
    bundle = load_bundle(mv)
    loaded = mldata.load_cached(version.storage_path)
    f = batch_frame(db, batch)
    feats = {c: "numeric" for c in bundle["numeric"]} | {c: "categorical" for c in bundle["categorical"]}
    data = loaded.clean.iloc[f["row_index"].to_numpy()][list(feats)].reset_index(drop=True)
    joined = pd.concat([data, f.reset_index(drop=True)], axis=1)
    return joined, feats, version, bundle


def _segments(joined: pd.DataFrame, col: str | None, kind: str, has_labels: bool) -> list[dict[str, Any]]:
    if not col or col not in joined.columns:
        return []
    frame = joined[[col, "p", "monthly"] + (["y"] if has_labels else [])]
    t = segment_table(frame, col, kind)
    out = []
    for seg, r in t.iterrows():
        out.append({
            "segment": str(seg),
            "n": int(r["p_count"]),
            "mean_probability": float(r["p_mean"]),
            "expected_churners": float(r["p_sum"]),
            "observed_rate": float(r["y_mean"]) if has_labels and "y_mean" in r else None,
            "expected_monthly_loss": float(r["_exp_sum"]) if "_exp_sum" in r else None,
        })
    return out


# --------------------------------------------------------------------------- overview
def overview(db: Session, ws: Workspace) -> dict[str, Any]:
    mv = active_model(db, ws)
    n_datasets = db.scalar(select(func.count(Dataset.id)).where(Dataset.workspace_id == ws.id)) or 0
    n_models = db.scalar(select(func.count(ModelVersion.id)).where(ModelVersion.workspace_id == ws.id, ModelVersion.status == "completed")) or 0
    batch = latest_batch(db, ws)
    state = {
        "has_dataset": n_datasets > 0,
        "has_model": n_models > 0,
        "has_active_model": mv is not None,
        "has_predictions": batch is not None,
    }
    base = {"state": state, "thresholds": ws.risk_thresholds, "active_model": _model_brief(mv)}
    if not batch:
        return base
    bmv = db.get(ModelVersion, batch.model_version_id)
    joined, feats, version, bundle = _joined(db, batch)
    t = ws.risk_thresholds
    p = joined["p"].to_numpy()
    has_labels = joined["y"].notna().any()
    if has_labels:
        joined["y"] = joined["y"].astype(float)
    risk = np.array([risk_of(x, t) for x in p])
    monthly = joined["monthly"].to_numpy(dtype=float) if joined["monthly"].notna().any() else None
    bands = []
    for r in RISK_ORDER:
        m = risk == r
        bands.append({
            "risk": r,
            "count": int(m.sum()),
            "share": float(m.mean()),
            "mean_probability": float(p[m].mean()) if m.any() else None,
            "monthly_revenue": float(np.nansum(monthly[m])) if monthly is not None else None,
            "expected_monthly_loss": float(np.nansum(monthly[m] * p[m])) if monthly is not None else None,
        })
    roles = version.column_roles or {}
    tenure_col = roles.get("tenure")
    tenure_curve = []
    if tenure_col and tenure_col in joined.columns:
        tv = joined[tenure_col].astype(float)
        bins = np.unique(np.quantile(tv.dropna(), np.linspace(0, 1, 13))) if tv.notna().any() else []
        if len(bins) > 2:
            cut = pd.cut(tv, bins=bins, include_lowest=True)
            g = joined.assign(_b=cut).groupby("_b", observed=True)
            for interval, grp in g:
                tenure_curve.append({
                    "label": f"{max(interval.left, bins[0]):.0f}–{interval.right:.0f}",
                    "mid": float((interval.left + interval.right) / 2),
                    "n": int(len(grp)),
                    "mean_probability": float(grp["p"].mean()),
                    "observed_rate": float(grp["y"].mean()) if has_labels else None,
                })
    result = {
        **base,
        "batch": _batch_meta(db, batch, bmv),
        "batch_model": _model_brief(bmv),
        "batch_is_active_model": bool(mv and bmv and mv.id == bmv.id),
        "kpis": {
            "customers": int(len(p)),
            "high_risk": int((p >= t["high"]).sum()),
            "critical": int((p >= t["critical"]).sum()),
            "mean_probability": float(p.mean()),
            "share_above_decision_threshold": float((p >= bmv.decision_threshold).mean()) if bmv else None,
            "observed_churn_rate": float(joined["y"].mean()) if has_labels else None,
            "monthly_revenue_total": float(np.nansum(monthly)) if monthly is not None else None,
            "expected_monthly_loss": float(np.nansum(monthly * p)) if monthly is not None else None,
            "high_risk_monthly_revenue": float(np.nansum(monthly[p >= t["high"]])) if monthly is not None else None,
        },
        "histogram": batch.summary.get("histogram") if batch.summary else None,
        "bands": bands,
        "has_labels": bool(has_labels),
        "roles": roles,
        "by_contract": _segments(joined, roles.get("contract"), "categorical", has_labels),
        "by_payment": _segments(joined, roles.get("payment_method"), "categorical", has_labels),
        "by_monthly": _segments(joined, roles.get("monthly_charges"), "numeric", has_labels),
        "by_tenure": tenure_curve,
        "time_trend": {
            "available": False,
            "reason": "This dataset has no date column, so a calendar trend cannot be computed. The tenure curve shows "
            "churn against months since sign-up instead.",
        },
        "signals": signals(joined.drop(columns=["row_index", "in_train"]), feats, bool(has_labels)),
    }
    return result


def _model_brief(mv: ModelVersion | None) -> dict[str, Any] | None:
    if not mv:
        return None
    m = (mv.evaluation or {}).get("test", {}).get("metrics", {})
    return {
        "id": mv.id,
        "label": model_label(mv),
        "algorithm": mv.algorithm,
        "version": mv.version,
        "trained_at": mv.completed_at.isoformat() if mv.completed_at else None,
        "roc_auc": m.get("roc_auc"),
        "pr_auc": m.get("pr_auc"),
        "decision_threshold": mv.decision_threshold,
    }


# --------------------------------------------------------------------------- insights
def business_insights(db: Session, ws: Workspace, batch_id: int | None) -> dict[str, Any]:
    batch = require_batch(db, ws, batch_id)
    joined, feats, version, _ = _joined(db, batch)
    has_labels = joined["y"].notna().any()
    if has_labels:
        joined["y"] = joined["y"].astype(float)
    roles = version.column_roles or {}
    t = ws.risk_thresholds
    p = joined["p"].to_numpy()
    monthly = joined["monthly"].to_numpy(dtype=float) if joined["monthly"].notna().any() else None
    # Retention segments: risk band × contract (when available)
    segs = []
    contract_col = roles.get("contract")
    risk = pd.Series([risk_of(x, t) for x in p])
    key = risk + (" · " + joined[contract_col].fillna("(missing)").astype(str) if contract_col and contract_col in joined else "")
    for k, idx in joined.groupby(key).groups.items():
        sub = joined.loc[idx]
        r = risk_of(float(sub["p"].iloc[0]), t)
        if r in ("low",):
            continue
        segs.append({
            "segment": k,
            "risk": r,
            "n": int(len(sub)),
            "mean_probability": float(sub["p"].mean()),
            "expected_churners": float(sub["p"].sum()),
            "monthly_revenue": float(np.nansum(sub["monthly"])) if monthly is not None else None,
            "expected_monthly_loss": float(np.nansum(sub["monthly"] * sub["p"])) if monthly is not None else None,
        })
    segs.sort(key=lambda s: -(s["expected_monthly_loss"] or s["expected_churners"]))
    mv = db.get(ModelVersion, batch.model_version_id)
    return {
        "batch": _batch_meta(db, batch, mv),
        "has_monthly_charges": monthly is not None,
        "roles": roles,
        "thresholds": t,
        "totals": {
            "customers": int(len(p)),
            "at_risk": int((p >= t["high"]).sum()),
            "expected_churners": float(p.sum()),
            "monthly_revenue": float(np.nansum(monthly)) if monthly is not None else None,
            "expected_monthly_loss": float(np.nansum(monthly * p)) if monthly is not None else None,
            "high_risk_monthly_revenue": float(np.nansum(monthly[p >= t["high"]])) if monthly is not None else None,
        },
        "by_contract": _segments(joined, roles.get("contract"), "categorical", has_labels),
        "by_tenure": _segments(joined, roles.get("tenure"), "numeric", has_labels),
        "by_payment": _segments(joined, roles.get("payment_method"), "categorical", has_labels),
        "by_monthly": _segments(joined, roles.get("monthly_charges"), "numeric", has_labels),
        "retention_segments": segs[:12],
        "calibration_note": _calibration_note(mv),
    }


def _calibration_note(mv: ModelVersion | None) -> str | None:
    if not mv or not mv.evaluation:
        return None
    m = mv.evaluation["test"]["metrics"]
    cal = mv.evaluation["test"]["calibration"]
    gap = max(abs(c["mean_predicted"] - c["observed_rate"]) for c in cal) if cal else 0
    weighted = (mv.evaluation.get("config") or {}).get("imbalance") == "class_weight"
    note = f"Held-out Brier score {m['brier']:.3f}; largest calibration-bin gap {gap:.1%}."
    if weighted:
        note += (" This model was trained with class weighting, which inflates probabilities relative to observed churn. "
                 "Expected-value figures that sum probabilities will overstate counts; treat them as relative.")
    return note


def run_scenario(db: Session, ws: Workspace, req) -> dict[str, Any]:  # noqa: ANN001
    batch = require_batch(db, ws, req.batch_id)
    f = batch_frame(db, batch)
    monthly = f["monthly"].to_numpy(dtype=float) if f["monthly"].notna().any() else None
    if req.value_mode == "monthly_x_months" and monthly is None:
        raise ValidationFailed("No monthly-charges column is mapped; use a flat customer value instead.", code="no_monthly_charges")
    out = scenario(
        f["p"].to_numpy(), monthly, target_threshold=req.target_threshold, cost_per_customer=req.cost_per_customer,
        success_rate=req.success_rate, value_mode=req.value_mode, months_retained=req.months_retained, flat_value=req.flat_value,
    )
    out["assumptions"] = req.model_dump()
    out["disclaimer"] = "Hypothetical expected values from model probabilities and your assumptions. Not realised revenue."
    return out


# --------------------------------------------------------------------------- monitoring
def monitoring_overview(db: Session, ws: Workspace, batch_id: int | None) -> dict[str, Any]:
    mv = active_model(db, ws)
    batches = db.scalars(select(PredictionBatch).where(PredictionBatch.workspace_id == ws.id).order_by(PredictionBatch.id.desc()).limit(50)).all()
    history = []
    for b in batches:
        bmv = db.get(ModelVersion, b.model_version_id)
        history.append({**_batch_meta(db, b, bmv), "status": b.status, "error": b.error,
                        "mean_probability": (b.summary or {}).get("mean_probability")})
    # Always validate an explicit batch_id against this workspace, even when it has no batches yet.
    selected = latest_batch(db, ws, batch_id) if (batches or batch_id) else None
    snap = db.scalar(select(MonitoringSnapshot).where(MonitoringSnapshot.batch_id == selected.id)) if selected else None
    smv = db.get(ModelVersion, selected.model_version_id) if selected else None
    total_scored = db.scalar(select(func.coalesce(func.sum(PredictionBatch.n_rows), 0)).where(PredictionBatch.workspace_id == ws.id, PredictionBatch.status == "completed"))
    trained = db.scalars(select(ModelVersion).where(ModelVersion.workspace_id == ws.id, ModelVersion.status == "completed").order_by(ModelVersion.id.desc()).limit(20)).all()
    return {
        "active_model": _model_brief(mv),
        "prediction_volume": {"batches": len([h for h in history if h["status"] == "completed"]), "rows_scored": int(total_scored or 0)},
        "history": history,
        "selected_batch": _batch_meta(db, selected, smv) if selected else None,
        "selected_model": _model_brief(smv),
        "training_reference": {
            "n_train": (smv.evaluation or {}).get("reference", {}).get("n_train") if smv else None,
            "test_metrics": (smv.evaluation or {}).get("test", {}).get("metrics") if smv else None,
        },
        "snapshot": {
            "feature_drift": snap.feature_drift,
            "prediction_drift": snap.prediction_drift,
            "missing_rates": snap.missing_rates,
            "performance": snap.performance,
            "created_at": snap.created_at.isoformat(),
        } if snap else None,
        "model_history": [_model_brief(m) for m in trained],
        "limitations": [
            "Drift is measured with the Population Stability Index (PSI) against the model's training split. "
            "PSI < 0.10 is usually stable, 0.10–0.25 moderate, and > 0.25 significant. These are rules of thumb, not tests.",
            "Live accuracy is only known when outcome labels arrive. Without labels, SignalLab reports distribution drift, not performance.",
            "If a batch re-scores the training dataset, drift will be near zero by construction. Rows used in training are "
            "excluded from performance figures.",
        ],
    }


def experiments_list(db: Session, ws: Workspace) -> list[Experiment]:
    return list(db.scalars(select(Experiment).where(Experiment.workspace_id == ws.id).order_by(Experiment.id.desc())).all())


def search_everything(db: Session, ws: Workspace, q: str) -> dict[str, Any]:
    out: dict[str, Any] = {"customers": [], "datasets": [], "models": []}
    if not q:
        return out
    batch = latest_batch(db, ws)
    if batch and batch.status == "completed":
        out["customers"] = [
            {"customer_id": c.customer_key, "probability": c.probability}
            for c in db.scalars(select(CustomerPrediction).where(CustomerPrediction.batch_id == batch.id, CustomerPrediction.customer_key.ilike(f"%{q}%")).limit(6))
        ]
    out["datasets"] = [{"id": d.id, "name": d.name} for d in db.scalars(select(Dataset).where(Dataset.workspace_id == ws.id, Dataset.name.ilike(f"%{q}%")).limit(5))]
    algos = [k for k, v in ALGORITHMS.items() if q.lower() in v.lower() or q.lower() in k]
    if algos:
        out["models"] = [{"id": m.id, "label": model_label(m), "status": m.status} for m in db.scalars(
            select(ModelVersion).where(ModelVersion.workspace_id == ws.id, or_(*[ModelVersion.algorithm == a for a in algos])).order_by(ModelVersion.id.desc()).limit(5))]
    return out
