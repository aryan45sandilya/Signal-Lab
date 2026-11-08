"""Version 1 REST API."""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import NotFoundError, ValidationFailed
from app.db.models import Dataset, DatasetVersion, Experiment, ModelVersion, Notification, PredictionBatch, User, Workspace
from app.db.session import get_db
from app.ml import data as mldata
from app.ml.pipeline import ALGORITHMS, DEFAULT_PARAMS
from app.schemas import (
    SUPPORTED_CURRENCIES,
    CurrencyIn,
    DatasetConfigIn,
    DatasetOut,
    DatasetVersionOut,
    ExperimentOut,
    ModelVersionOut,
    NotificationOut,
    PredictionBatchOut,
    PredictRequest,
    ScenarioRequest,
    Thresholds,
    TrainRequest,
    UserOut,
    WorkspaceOut,
)
from app.services import analytics, datasets, predictions, training_jobs
from app.services.workspace import current_user, current_workspace

router = APIRouter(prefix="/api/v1")
DB = Annotated[Session, Depends(get_db)]
WS = Annotated[Workspace, Depends(current_workspace)]


# ------------------------------------------------------------------ system
@router.get("/health", tags=["system"])
def health(db: DB) -> dict[str, str]:
    db.execute(select(1))
    return {"status": "ok"}


@router.get("/workspace", tags=["workspace"])
def workspace(db: DB, ws: WS, user: Annotated[User, Depends(current_user)]) -> dict[str, Any]:
    mv = predictions.active_model(db, ws)
    ds = db.scalars(select(Dataset).where(Dataset.workspace_id == ws.id).order_by(Dataset.id.desc())).all()
    unread = db.query(Notification).filter(Notification.workspace_id == ws.id, Notification.read.is_(False)).count()
    return {
        "user": UserOut.model_validate(user).model_dump(),
        "workspace": WorkspaceOut.model_validate(ws).model_dump(),
        "active_model": analytics._model_brief(mv),
        "datasets": [_dataset_out(d).model_dump(mode="json") for d in ds],
        "unread_notifications": unread,
        "algorithms": ALGORITHMS,
        "currencies": list(SUPPORTED_CURRENCIES),
        "default_params": DEFAULT_PARAMS,
    }


@router.put("/workspace/thresholds", tags=["workspace"])
def set_thresholds(body: Thresholds, db: DB, ws: WS) -> Thresholds:
    ws.risk_thresholds = body.model_dump()
    db.commit()
    return body


@router.put("/workspace/currency", tags=["workspace"])
def set_currency(body: CurrencyIn, db: DB, ws: WS) -> CurrencyIn:
    """Change the currency label for monetary columns. Amounts are not converted."""
    ws.currency = body.currency
    db.commit()
    return body


@router.get("/notifications", response_model=list[NotificationOut], tags=["workspace"])
def notifications(db: DB, ws: WS) -> list[Notification]:
    return list(db.scalars(select(Notification).where(Notification.workspace_id == ws.id).order_by(Notification.id.desc()).limit(30)))


@router.post("/notifications/read", tags=["workspace"])
def notifications_read(db: DB, ws: WS) -> dict[str, bool]:
    db.execute(update(Notification).where(Notification.workspace_id == ws.id).values(read=True))
    db.commit()
    return {"ok": True}


@router.get("/search", tags=["workspace"])
def search(db: DB, ws: WS, q: str = Query("", max_length=100)) -> dict[str, Any]:
    return analytics.search_everything(db, ws, q.strip())


# ------------------------------------------------------------------ datasets
def _dataset_out(d: Dataset) -> DatasetOut:
    out = DatasetOut.model_validate(d)
    if d.versions:
        out.latest = DatasetVersionOut.model_validate(d.versions[-1])
    return out


@router.post("/datasets/upload", response_model=DatasetOut, status_code=201, tags=["datasets"])
def upload_dataset(db: DB, ws: WS, file: UploadFile = File(...), name: str | None = Form(None)) -> DatasetOut:
    filename = file.filename or "upload.csv"
    if not filename.lower().endswith(".csv"):
        raise ValidationFailed("Only .csv files are supported.", code="unsupported_file")
    settings = get_settings()
    datasets.check_dataset_quota(db, ws)
    written = 0
    # Count bytes while streaming so an oversized upload is rejected without filling the disk.
    with tempfile.NamedTemporaryFile(delete=False, suffix=".csv", dir=settings.storage_dir) as tmp:
        tmp_path = Path(tmp.name)
        while chunk := file.file.read(1 << 20):
            written += len(chunk)
            if written > settings.max_upload_bytes:
                break
            tmp.write(chunk)
    try:
        if written > settings.max_upload_bytes:
            raise ValidationFailed(f"File exceeds the {settings.max_upload_mb} MB limit.", code="file_too_large")
        if written == 0:
            raise ValidationFailed("The file is empty.", code="empty_dataset")
        ds = datasets.ingest_file(db, ws, tmp_path, filename, name)
    finally:
        tmp_path.unlink(missing_ok=True)
    return _dataset_out(ds)


@router.post("/datasets/sample", response_model=DatasetOut, status_code=201, tags=["datasets"])
def load_sample(db: DB, ws: WS) -> DatasetOut:
    return _dataset_out(datasets.load_sample(db, ws))


@router.get("/datasets", response_model=list[DatasetOut], tags=["datasets"])
def list_datasets(db: DB, ws: WS) -> list[DatasetOut]:
    return [_dataset_out(d) for d in db.scalars(select(Dataset).where(Dataset.workspace_id == ws.id).order_by(Dataset.id.desc()))]


@router.get("/datasets/{dataset_id}", response_model=DatasetOut, tags=["datasets"])
def get_dataset(dataset_id: int, db: DB, ws: WS) -> DatasetOut:
    return _dataset_out(datasets.get_dataset(db, ws, dataset_id))


@router.get("/datasets/{dataset_id}/profile", tags=["datasets"])
def dataset_profile(dataset_id: int, db: DB, ws: WS) -> dict[str, Any]:
    ds = datasets.get_dataset(db, ws, dataset_id)
    v = datasets.latest_version(ds)
    if not v.profile:
        raise NotFoundError("Profile not available")
    return {"dataset": _dataset_out(ds).model_dump(mode="json"), "profile": v.profile.profile}


@router.get("/datasets/{dataset_id}/preview", tags=["datasets"])
def dataset_preview(dataset_id: int, db: DB, ws: WS, limit: int = Query(25, ge=1, le=200)) -> dict[str, Any]:
    v = datasets.latest_version(datasets.get_dataset(db, ws, dataset_id))
    loaded = mldata.load_cached(v.storage_path)
    head = loaded.raw.head(limit)
    return {"columns": list(head.columns), "rows": head.to_numpy().tolist()}


@router.put("/datasets/{dataset_id}/config", response_model=DatasetVersionOut, tags=["datasets"])
def configure_dataset(dataset_id: int, body: DatasetConfigIn, db: DB, ws: WS) -> DatasetVersion:
    return datasets.update_config(db, ws, dataset_id, body)


@router.delete("/datasets/{dataset_id}", status_code=204, tags=["datasets"])
def delete_dataset(dataset_id: int, db: DB, ws: WS) -> Response:
    ds = datasets.get_dataset(db, ws, dataset_id)
    in_use = db.scalar(select(ModelVersion.id).join(DatasetVersion, DatasetVersion.id == ModelVersion.dataset_version_id)
                       .where(DatasetVersion.dataset_id == ds.id, ModelVersion.is_active.is_(True)))
    if in_use:
        raise ValidationFailed("This dataset trained the active model. Activate another model before deleting it.", code="in_use")
    paths = [v.storage_path for v in ds.versions]
    db.delete(ds)
    db.commit()
    for p in paths:
        Path(p).unlink(missing_ok=True)
    return Response(status_code=204)


# ------------------------------------------------------------------ models
def _model_out(mv: ModelVersion) -> ModelVersionOut:
    out = ModelVersionOut.model_validate(mv)
    out.test_metrics = {m.name: m.value for m in mv.metrics if m.split == "test"}
    cv: dict[str, dict[str, float]] = {}
    for m in mv.metrics:
        if m.split.startswith("cv_"):
            cv.setdefault(m.name, {})[m.split[3:]] = m.value
    out.cv_metrics = cv
    return out


def _experiment_out(db: Session, e: Experiment) -> ExperimentOut:
    fields = {k: getattr(e, k) for k in ExperimentOut.model_fields if k not in ("models", "dataset_name")}
    out = ExperimentOut.model_validate(fields)
    v = db.get(DatasetVersion, e.dataset_version_id)
    ds = db.get(Dataset, v.dataset_id) if v else None
    out.dataset_name = ds.name if ds else None
    out.models = [_model_out(m) for m in e.models]
    return out


@router.post("/models/train", response_model=ExperimentOut, status_code=202, tags=["models"])
def train(body: TrainRequest, db: DB, ws: WS) -> ExperimentOut:
    exp = training_jobs.create_experiment(db, ws, body)
    db.refresh(exp)
    return _experiment_out(db, exp)


@router.get("/models/experiments", response_model=list[ExperimentOut], tags=["models"])
def experiments(db: DB, ws: WS) -> list[ExperimentOut]:
    return [_experiment_out(db, e) for e in analytics.experiments_list(db, ws)]


@router.get("/models/experiments/{experiment_id}", response_model=ExperimentOut, tags=["models"])
def experiment(experiment_id: int, db: DB, ws: WS) -> ExperimentOut:
    e = db.get(Experiment, experiment_id)
    if not e or e.workspace_id != ws.id:
        raise NotFoundError("Experiment not found")
    db.refresh(e)
    return _experiment_out(db, e)


@router.post("/models/experiments/{experiment_id}/cancel", response_model=ExperimentOut, tags=["models"])
def cancel(experiment_id: int, db: DB, ws: WS) -> ExperimentOut:
    return _experiment_out(db, training_jobs.cancel_experiment(db, ws, experiment_id))


@router.get("/models", response_model=list[ModelVersionOut], tags=["models"])
def models(db: DB, ws: WS, status: str | None = None) -> list[ModelVersionOut]:
    q = select(ModelVersion).where(ModelVersion.workspace_id == ws.id)
    if status:
        q = q.where(ModelVersion.status == status)
    return [_model_out(m) for m in db.scalars(q.order_by(ModelVersion.id.desc()))]


@router.get("/models/{model_id}/metrics", tags=["models"])
def model_metrics(model_id: int, db: DB, ws: WS) -> dict[str, Any]:
    mv = predictions.get_model(db, ws, model_id)
    if mv.status != "completed" or not mv.evaluation:
        raise ValidationFailed(f"Model {model_id} is {mv.status}; no evaluation is available.", code="model_not_ready")
    ev = mv.evaluation
    return {
        "model": _model_out(mv).model_dump(mode="json"),
        "test": ev["test"],
        "cv": ev["cv"],
        "importance": ev["explanation"]["importance"],
        "data": ev["data"],
        "tracking_warning": ev.get("tracking_warning"),
    }


@router.post("/models/{model_id}/activate", response_model=ModelVersionOut, tags=["models"])
def activate(model_id: int, db: DB, ws: WS) -> ModelVersionOut:
    return _model_out(predictions.activate(db, ws, model_id))


# ------------------------------------------------------------------ predictions
def _batch_out(db: Session, b: PredictionBatch) -> PredictionBatchOut:
    out = PredictionBatchOut.model_validate(b)
    mv = db.get(ModelVersion, b.model_version_id)
    out.model_label = analytics.model_label(mv)
    v = db.get(DatasetVersion, b.dataset_version_id)
    ds = db.get(Dataset, v.dataset_id) if v else None
    out.dataset_name = ds.name if ds else None
    return out


@router.post("/predictions", response_model=PredictionBatchOut, status_code=202, tags=["predictions"])
def predict(body: PredictRequest, db: DB, ws: WS) -> PredictionBatchOut:
    return _batch_out(db, predictions.create_batch(db, ws, body.dataset_id, body.model_version_id))


@router.get("/predictions", response_model=list[PredictionBatchOut], tags=["predictions"])
def list_batches(db: DB, ws: WS) -> list[PredictionBatchOut]:
    return [_batch_out(db, b) for b in db.scalars(select(PredictionBatch).where(PredictionBatch.workspace_id == ws.id).order_by(PredictionBatch.id.desc()).limit(100))]


@router.get("/predictions/{batch_id}", response_model=PredictionBatchOut, tags=["predictions"])
def get_batch(batch_id: int, db: DB, ws: WS) -> PredictionBatchOut:
    b = db.get(PredictionBatch, batch_id)
    if not b or b.workspace_id != ws.id:
        raise NotFoundError("Prediction batch not found")
    return _batch_out(db, b)


# ------------------------------------------------------------------ customers
def _filters(
    risk: list[str] | None = Query(None),
    contract: list[str] | None = Query(None),
    search: str | None = Query(None, max_length=120),
    tenure_min: float | None = None,
    tenure_max: float | None = None,
    charges_min: float | None = None,
    charges_max: float | None = None,
    prob_min: float | None = Query(None, ge=0, le=1),
    prob_max: float | None = Query(None, ge=0, le=1),
    exclude_training: bool = False,
) -> dict[str, Any]:
    if risk and set(risk) - set(analytics.RISK_ORDER):
        raise ValidationFailed("risk must be one of low, medium, high, critical")
    return {k: v for k, v in locals().items()}


Filters = Annotated[dict[str, Any], Depends(_filters)]


@router.get("/customers", tags=["customers"])
def customers(
    db: DB, ws: WS, filters: Filters, batch_id: int | None = None,
    sort: str = "probability", order: str = Query("desc", pattern="^(asc|desc)$"),
    page: int = Query(1, ge=1), page_size: int = Query(25, ge=5, le=200),
) -> dict[str, Any]:
    return analytics.list_customers(db, ws, batch_id, filters, sort, order, page, page_size)


@router.get("/customers/export.csv", tags=["customers"])
def export_customers(db: DB, ws: WS, filters: Filters, batch_id: int | None = None) -> Response:
    content = analytics.export_customers_csv(db, ws, batch_id, filters)
    return Response(content, media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="signallab_customers.csv"'})


@router.get("/customers/{customer_id}", tags=["customers"])
def customer(customer_id: str, db: DB, ws: WS, batch_id: int | None = None) -> dict[str, Any]:
    return analytics.customer_detail(db, ws, customer_id, batch_id)


@router.get("/customers/{customer_id}/explanation", tags=["customers"])
def customer_explanation(customer_id: str, db: DB, ws: WS, batch_id: int | None = None) -> dict[str, Any]:
    return analytics.customer_explanation(db, ws, customer_id, batch_id)


# ------------------------------------------------------------------ analytics
@router.get("/overview", tags=["analytics"])
def overview(db: DB, ws: WS) -> dict[str, Any]:
    return analytics.overview(db, ws)


@router.get("/explainability/global", tags=["analytics"])
def explain_global(db: DB, ws: WS, model_id: int | None = None) -> dict[str, Any]:
    return analytics.global_explainability(db, ws, model_id)


@router.get("/insights", tags=["analytics"])
def insights(db: DB, ws: WS, batch_id: int | None = None) -> dict[str, Any]:
    return analytics.business_insights(db, ws, batch_id)


@router.post("/insights/scenario", tags=["analytics"])
def insights_scenario(body: ScenarioRequest, db: DB, ws: WS) -> dict[str, Any]:
    return analytics.run_scenario(db, ws, body)


@router.get("/monitoring/overview", tags=["analytics"])
def monitoring(db: DB, ws: WS, batch_id: int | None = None) -> dict[str, Any]:
    return analytics.monitoring_overview(db, ws, batch_id)
