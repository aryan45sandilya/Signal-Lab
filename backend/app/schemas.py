"""Typed API contracts."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

T = TypeVar("T")
Algorithm = Literal["logistic_regression", "random_forest", "xgboost"]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int


# ---------------------------------------------------------------- workspace
class Thresholds(BaseModel):
    medium: float = Field(ge=0.01, le=0.99)
    high: float = Field(ge=0.01, le=0.99)
    critical: float = Field(ge=0.01, le=0.99)

    @model_validator(mode="after")
    def ordered(self) -> Thresholds:
        if not (self.medium < self.high < self.critical):
            raise ValueError("Thresholds must satisfy medium < high < critical")
        return self


SUPPORTED_CURRENCIES = ("USD", "EUR", "GBP", "INR", "JPY", "CNY", "CAD", "AUD", "SGD", "AED", "CHF", "BRL", "ZAR")
Currency = Literal["USD", "EUR", "GBP", "INR", "JPY", "CNY", "CAD", "AUD", "SGD", "AED", "CHF", "BRL", "ZAR"]


class CurrencyIn(BaseModel):
    currency: Currency


class UserOut(ORM):
    id: int
    email: str
    display_name: str


class WorkspaceOut(ORM):
    id: int
    name: str
    risk_thresholds: Thresholds
    currency: str = "USD"


class NotificationOut(ORM):
    id: int
    kind: str
    title: str
    body: str | None
    link: str | None
    read: bool
    created_at: datetime


# ---------------------------------------------------------------- datasets
class DatasetVersionOut(ORM):
    id: int
    version: int
    original_filename: str
    sha256: str
    size_bytes: int
    n_rows: int
    n_columns: int
    target_column: str | None
    positive_label: str | None
    id_column: str | None
    excluded_columns: list[str]
    column_roles: dict[str, str]
    created_at: datetime


class DatasetOut(ORM):
    id: int
    name: str
    description: str | None
    is_sample: bool
    created_at: datetime
    latest: DatasetVersionOut | None = None


class DatasetConfigIn(BaseModel):
    target_column: str | None = None
    positive_label: str | None = None
    id_column: str | None = None
    excluded_columns: list[str] = []
    column_roles: dict[str, str] = {}

    @field_validator("column_roles")
    @classmethod
    def known_roles(cls, v: dict[str, str]) -> dict[str, str]:
        allowed = {"tenure", "monthly_charges", "total_charges", "contract", "payment_method"}
        bad = set(v) - allowed
        if bad:
            raise ValueError(f"Unknown roles: {sorted(bad)}")
        return {k: c for k, c in v.items() if c}


# ---------------------------------------------------------------- models
class TrainRequest(BaseModel):
    dataset_id: int
    algorithms: list[Algorithm] = Field(min_length=1)
    name: str | None = Field(default=None, max_length=200)
    test_size: float = Field(default=0.2, ge=0.1, le=0.4)
    random_seed: int = Field(default=42, ge=0, le=2**31 - 1)
    cv_folds: int = Field(default=5, ge=2, le=10)
    tune: bool = False
    tuning_iterations: int = Field(default=12, ge=2, le=60)
    tuning_metric: Literal["roc_auc", "pr_auc", "f1", "recall", "precision"] = "pr_auc"
    imbalance: Literal["none", "class_weight"] = "none"
    drop_duplicates: bool = False
    decision_threshold: float = Field(default=0.5, ge=0.05, le=0.95)
    excluded_features: list[str] = []
    params: dict[Algorithm, dict[str, Any]] = {}

    @field_validator("algorithms")
    @classmethod
    def unique(cls, v: list[str]) -> list[str]:
        return list(dict.fromkeys(v))


class ModelVersionOut(ORM):
    id: int
    experiment_id: int
    dataset_version_id: int
    algorithm: str
    version: int
    status: str
    stage: str | None
    stage_index: int
    stage_count: int
    params: dict[str, Any]
    best_params: dict[str, Any] | None
    decision_threshold: float
    mlflow_run_id: str | None
    training_duration_s: float | None
    error: str | None
    is_active: bool
    started_at: datetime | None
    completed_at: datetime | None
    created_at: datetime
    test_metrics: dict[str, float] = {}
    cv_metrics: dict[str, dict[str, float]] = {}


class ExperimentOut(ORM):
    id: int
    name: str
    status: str
    dataset_version_id: int
    dataset_name: str | None = None
    config: dict[str, Any]
    error: str | None
    mlflow_experiment_id: str | None
    started_at: datetime | None
    completed_at: datetime | None
    created_at: datetime
    models: list[ModelVersionOut] = []


# ---------------------------------------------------------------- predictions
class PredictRequest(BaseModel):
    dataset_id: int
    model_version_id: int | None = None


class PredictionBatchOut(ORM):
    id: int
    model_version_id: int
    dataset_version_id: int
    status: str
    n_rows: int
    n_in_training: int
    summary: dict[str, Any] | None
    error: str | None
    created_at: datetime
    completed_at: datetime | None
    model_label: str | None = None
    dataset_name: str | None = None


RiskLevel = Literal["low", "medium", "high", "critical"]


class CustomerRow(BaseModel):
    customer_id: str
    probability: float
    risk: RiskLevel
    tenure: float | None
    contract: str | None
    monthly_charges: float | None
    total_charges: float | None
    payment_method: str | None
    actual_label: int | None
    in_training_set: bool


class ScenarioRequest(BaseModel):
    batch_id: int | None = None
    target_threshold: float = Field(default=0.6, ge=0.0, le=1.0)
    cost_per_customer: float = Field(default=25.0, ge=0)
    success_rate: float = Field(default=0.25, ge=0, le=1)
    value_mode: Literal["monthly_x_months", "flat"] = "monthly_x_months"
    months_retained: float = Field(default=12, ge=0, le=120)
    flat_value: float = Field(default=500.0, ge=0)
