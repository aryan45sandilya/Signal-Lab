"""Dataset ingestion, configuration and profiling."""

from __future__ import annotations

import hashlib
import shutil
import uuid
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import NotFoundError, ValidationFailed
from app.core.logging import get_logger, log_event
from app.db.models import Dataset, DatasetProfile, DatasetVersion, Workspace
from app.ml import data as mldata
from app.ml.profiling import build_profile

logger = get_logger(__name__)


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def check_dataset_quota(db: Session, ws: Workspace) -> None:
    limit = get_settings().max_datasets_per_user
    if dataset_count(db, ws) >= limit:
        raise ValidationFailed(f"You have reached the limit of {limit} datasets. Delete one to upload another.", code="quota_exceeded")


def ingest_file(db: Session, ws: Workspace, tmp_path: Path, filename: str, name: str | None, *, is_sample: bool = False, description: str | None = None) -> Dataset:
    settings = get_settings()
    check_dataset_quota(db, ws)
    loaded = mldata.load_dataset(tmp_path)  # raises ValidationFailed for invalid CSVs
    if loaded.raw.shape[0] > settings.max_rows:
        raise ValidationFailed(
            f"The file has {loaded.raw.shape[0]:,} rows; the limit is {settings.max_rows:,}.", code="too_many_rows"
        )
    dest = settings.datasets_dir / f"{uuid.uuid4().hex}.csv"
    shutil.copyfile(tmp_path, dest)

    target = mldata.suggest_target(loaded)
    positive = None
    if target:
        try:
            positive = mldata.validate_target(loaded, target, None)
        except ValidationFailed:
            target = None
    id_col = mldata.suggest_id(loaded)
    roles = mldata.suggest_roles([c for c in loaded.raw.columns if c not in (target, id_col)])

    ds = Dataset(workspace_id=ws.id, name=name or Path(filename).stem, description=description, is_sample=is_sample)
    db.add(ds)
    db.flush()
    version = DatasetVersion(
        dataset_id=ds.id,
        version=1,
        original_filename=filename,
        storage_path=str(dest),
        sha256=_sha256(dest),
        size_bytes=dest.stat().st_size,
        n_rows=int(loaded.raw.shape[0]),
        n_columns=int(loaded.raw.shape[1]),
        target_column=target,
        positive_label=positive,
        id_column=id_col,
        excluded_columns=[],
        column_roles=roles,
    )
    db.add(version)
    db.flush()
    _store_profile(db, version)
    db.commit()
    log_event(logger, "dataset ingested", dataset_id=ds.id, rows=version.n_rows, cols=version.n_columns, target=target)
    return ds


def _store_profile(db: Session, version: DatasetVersion) -> DatasetProfile:
    loaded = mldata.load_cached(version.storage_path)
    profile = build_profile(
        loaded,
        target=version.target_column,
        positive_label=version.positive_label,
        id_column=version.id_column,
        excluded_columns=version.excluded_columns or [],
        column_roles=version.column_roles or {},
    )
    if version.target_column:
        profile["target_labels"] = mldata.target_labels(loaded, version.target_column)
    if version.profile:
        version.profile.profile = profile
    else:
        version.profile = DatasetProfile(profile=profile)
    return version.profile


def get_dataset(db: Session, ws: Workspace, dataset_id: int) -> Dataset:
    ds = db.get(Dataset, dataset_id)
    if not ds or ds.workspace_id != ws.id:
        raise NotFoundError(f"Dataset {dataset_id} not found")
    return ds


def latest_version(ds: Dataset) -> DatasetVersion:
    if not ds.versions:
        raise NotFoundError("Dataset has no versions")
    return ds.versions[-1]


def update_config(db: Session, ws: Workspace, dataset_id: int, cfg) -> DatasetVersion:  # noqa: ANN001
    ds = get_dataset(db, ws, dataset_id)
    version = latest_version(ds)
    loaded = mldata.load_cached(version.storage_path)
    cols = set(loaded.raw.columns)
    for c in [cfg.target_column, cfg.id_column, *cfg.excluded_columns, *cfg.column_roles.values()]:
        if c and c not in cols:
            raise ValidationFailed(f"Column '{c}' does not exist in this dataset.", code="unknown_column")
    if cfg.target_column and cfg.target_column == cfg.id_column:
        raise ValidationFailed("The target and identifier must be different columns.")
    positive = mldata.validate_target(loaded, cfg.target_column, cfg.positive_label) if cfg.target_column else None
    version.target_column = cfg.target_column
    version.positive_label = positive
    version.id_column = cfg.id_column
    version.excluded_columns = list(cfg.excluded_columns)
    version.column_roles = dict(cfg.column_roles)
    _store_profile(db, version)
    db.commit()
    return version


def sample_already_loaded(db: Session, ws: Workspace) -> Dataset | None:
    return db.scalar(select(Dataset).where(Dataset.workspace_id == ws.id, Dataset.is_sample.is_(True)))


def load_sample(db: Session, ws: Workspace) -> Dataset:
    existing = sample_already_loaded(db, ws)
    if existing:
        return existing
    path = get_settings().sample_dataset_path
    if not path.exists():
        raise NotFoundError("Sample dataset file is not present on the server (see README to download it).")
    return ingest_file(
        db, ws, path, path.name, "IBM Telco Customer Churn (sample)", is_sample=True,
        description="Public IBM sample dataset of 7,043 telecom subscribers. Included for demonstration.",
    )


def dataset_count(db: Session, ws: Workspace) -> int:
    return int(db.scalar(select(func.count(Dataset.id)).where(Dataset.workspace_id == ws.id)) or 0)
