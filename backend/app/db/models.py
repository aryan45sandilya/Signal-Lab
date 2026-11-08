"""Relational schema for SignalLab.

Large artefacts (uploaded CSVs, fitted pipelines) live on disk under the storage
directory; rows here only keep references plus metadata needed for reproducibility.
"""

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utcnow() -> datetime:
    return datetime.now(UTC)


class Base(DeclarativeBase):
    type_annotation_map = {dict[str, Any]: JSON, list[Any]: JSON}


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class User(TimestampMixin, Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True)
    display_name: Mapped[str] = mapped_column(String(120))
    # scrypt hash; NULL for legacy rows created before accounts existed (they cannot sign in)
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AuthSession(Base):
    """A signed-in browser. Only a SHA-256 of the cookie token is stored."""

    __tablename__ = "auth_sessions"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)


DEFAULT_THRESHOLDS = {"medium": 0.30, "high": 0.60, "critical": 0.80}


class Workspace(TimestampMixin, Base):
    __tablename__ = "workspaces"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    risk_thresholds: Mapped[dict[str, Any]] = mapped_column(JSON, default=lambda: dict(DEFAULT_THRESHOLDS))
    # ISO 4217 code used only to label monetary columns; values are never converted.
    currency: Mapped[str] = mapped_column(String(3), default="USD", server_default="USD")


class Dataset(TimestampMixin, Base):
    __tablename__ = "datasets"
    id: Mapped[int] = mapped_column(primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_sample: Mapped[bool] = mapped_column(Boolean, default=False)
    versions: Mapped[list["DatasetVersion"]] = relationship(
        back_populates="dataset", cascade="all, delete-orphan", order_by="DatasetVersion.version"
    )


class DatasetVersion(TimestampMixin, Base):
    __tablename__ = "dataset_versions"
    __table_args__ = (UniqueConstraint("dataset_id", "version"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    dataset_id: Mapped[int] = mapped_column(ForeignKey("datasets.id", ondelete="CASCADE"), index=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    original_filename: Mapped[str] = mapped_column(String(255))
    storage_path: Mapped[str] = mapped_column(String(500))
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    size_bytes: Mapped[int] = mapped_column(Integer)
    n_rows: Mapped[int] = mapped_column(Integer)
    n_columns: Mapped[int] = mapped_column(Integer)
    # Modelling configuration (editable by the user, recorded on every model trained from it)
    target_column: Mapped[str | None] = mapped_column(String(200), nullable=True)
    positive_label: Mapped[str | None] = mapped_column(String(200), nullable=True)
    id_column: Mapped[str | None] = mapped_column(String(200), nullable=True)
    excluded_columns: Mapped[list[Any]] = mapped_column(JSON, default=list)
    column_roles: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    dataset: Mapped[Dataset] = relationship(back_populates="versions")
    profile: Mapped["DatasetProfile | None"] = relationship(
        back_populates="dataset_version", cascade="all, delete-orphan", uselist=False
    )


class DatasetProfile(TimestampMixin, Base):
    __tablename__ = "dataset_profiles"
    id: Mapped[int] = mapped_column(primary_key=True)
    dataset_version_id: Mapped[int] = mapped_column(
        ForeignKey("dataset_versions.id", ondelete="CASCADE"), unique=True
    )
    profile: Mapped[dict[str, Any]] = mapped_column(JSON)
    dataset_version: Mapped[DatasetVersion] = relationship(back_populates="profile")


class Experiment(TimestampMixin, Base):
    """One training launch: a set of algorithms trained against one dataset version."""

    __tablename__ = "experiments"
    id: Mapped[int] = mapped_column(primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    dataset_version_id: Mapped[int] = mapped_column(ForeignKey("dataset_versions.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)
    config: Mapped[dict[str, Any]] = mapped_column(JSON)
    cancel_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    mlflow_experiment_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    models: Mapped[list["ModelVersion"]] = relationship(
        back_populates="experiment", cascade="all, delete-orphan", order_by="ModelVersion.id"
    )


class ModelVersion(TimestampMixin, Base):
    __tablename__ = "model_versions"
    __table_args__ = (
        UniqueConstraint("workspace_id", "algorithm", "version"),
        Index("ix_model_versions_ws_active", "workspace_id", "is_active"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    experiment_id: Mapped[int] = mapped_column(ForeignKey("experiments.id", ondelete="CASCADE"), index=True)
    dataset_version_id: Mapped[int] = mapped_column(ForeignKey("dataset_versions.id", ondelete="CASCADE"))
    algorithm: Mapped[str] = mapped_column(String(40))
    version: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)
    stage: Mapped[str | None] = mapped_column(String(40), nullable=True)
    stage_index: Mapped[int] = mapped_column(Integer, default=0)
    stage_count: Mapped[int] = mapped_column(Integer, default=1)
    params: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    best_params: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    decision_threshold: Mapped[float] = mapped_column(Float, default=0.5)
    artifact_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    mlflow_run_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    training_duration_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    evaluation: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=False)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    experiment: Mapped[Experiment] = relationship(back_populates="models")
    metrics: Mapped[list["ModelMetric"]] = relationship(back_populates="model_version", cascade="all, delete-orphan")


class ModelMetric(Base):
    __tablename__ = "model_metrics"
    __table_args__ = (UniqueConstraint("model_version_id", "name", "split"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    model_version_id: Mapped[int] = mapped_column(ForeignKey("model_versions.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(40))
    split: Mapped[str] = mapped_column(String(20))  # test | cv_mean | cv_std
    value: Mapped[float] = mapped_column(Float)
    model_version: Mapped[ModelVersion] = relationship(back_populates="metrics")


class PredictionBatch(TimestampMixin, Base):
    __tablename__ = "prediction_batches"
    id: Mapped[int] = mapped_column(primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    model_version_id: Mapped[int] = mapped_column(ForeignKey("model_versions.id", ondelete="CASCADE"), index=True)
    dataset_version_id: Mapped[int] = mapped_column(ForeignKey("dataset_versions.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(20), default="queued")
    n_rows: Mapped[int] = mapped_column(Integer, default=0)
    n_in_training: Mapped[int] = mapped_column(Integer, default=0)
    summary: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class CustomerPrediction(Base):
    __tablename__ = "customer_predictions"
    __table_args__ = (
        UniqueConstraint("batch_id", "customer_key"),
        Index("ix_cp_batch_prob", "batch_id", "probability"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    batch_id: Mapped[int] = mapped_column(ForeignKey("prediction_batches.id", ondelete="CASCADE"), index=True)
    customer_key: Mapped[str] = mapped_column(String(120))
    row_index: Mapped[int] = mapped_column(Integer)
    probability: Mapped[float] = mapped_column(Float)
    actual_label: Mapped[int | None] = mapped_column(Integer, nullable=True)
    in_training_set: Mapped[bool] = mapped_column(Boolean, default=False)
    # Business attributes copied from mapped column roles for filtering. No free-text PII is stored.
    tenure: Mapped[float | None] = mapped_column(Float, nullable=True)
    monthly_charges: Mapped[float | None] = mapped_column(Float, nullable=True)
    total_charges: Mapped[float | None] = mapped_column(Float, nullable=True)
    contract: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    payment_method: Mapped[str | None] = mapped_column(String(120), nullable=True)


class PredictionExplanation(Base):
    __tablename__ = "prediction_explanations"
    id: Mapped[int] = mapped_column(primary_key=True)
    customer_prediction_id: Mapped[int] = mapped_column(
        ForeignKey("customer_predictions.id", ondelete="CASCADE"), unique=True
    )
    base_value: Mapped[float] = mapped_column(Float)
    output_space: Mapped[str] = mapped_column(String(20))  # log_odds | probability
    contributions: Mapped[list[Any]] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class MonitoringSnapshot(Base):
    __tablename__ = "monitoring_snapshots"
    id: Mapped[int] = mapped_column(primary_key=True)
    batch_id: Mapped[int] = mapped_column(ForeignKey("prediction_batches.id", ondelete="CASCADE"), unique=True)
    model_version_id: Mapped[int] = mapped_column(ForeignKey("model_versions.id", ondelete="CASCADE"), index=True)
    feature_drift: Mapped[list[Any]] = mapped_column(JSON)
    prediction_drift: Mapped[dict[str, Any]] = mapped_column(JSON)
    missing_rates: Mapped[list[Any]] = mapped_column(JSON)
    performance: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[int] = mapped_column(primary_key=True)
    workspace_id: Mapped[int] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20))  # success | error | info
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str | None] = mapped_column(Text, nullable=True)
    link: Mapped[str | None] = mapped_column(String(200), nullable=True)
    read: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
