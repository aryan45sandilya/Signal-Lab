"""Application configuration loaded from environment variables."""

from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="SIGNALLAB_", extra="ignore")

    app_name: str = "SignalLab API"
    environment: str = "development"  # "production" enables secure cookies and hides /docs
    # SQLite by default for zero-dependency local runs; production uses PostgreSQL.
    database_url: str = f"sqlite:///{(BACKEND_ROOT / 'storage' / 'signallab.db').as_posix()}"
    storage_dir: Path = BACKEND_ROOT / "storage"
    sample_dataset_path: Path = BACKEND_ROOT / "data" / "sample" / "telco_customer_churn.csv"
    mlflow_tracking_uri: str = ""  # empty -> sqlite file under storage_dir
    cors_origins: list[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]
    log_level: str = "INFO"

    # Jobs: True runs training/scoring in a thread inside the API (local dev, tests).
    # False leaves jobs queued in the database for the separate worker process (`python -m app.worker`).
    inline_jobs: bool = True

    # Accounts & sessions
    session_cookie: str = "sl_session"
    session_days: int = 30
    cookie_secure: bool | None = None  # default: True in production
    allow_signups: bool = True

    # Per-user limits that keep one account from exhausting a shared server
    max_upload_mb: int = 50
    max_rows: int = 250_000
    max_datasets_per_user: int = 20

    @field_validator("database_url")
    @classmethod
    def normalise_postgres_url(cls, v: str) -> str:
        # Render and Heroku-style URLs use postgres:// which SQLAlchemy no longer accepts.
        if v.startswith("postgres://"):
            return "postgresql+psycopg2://" + v[len("postgres://") :]
        if v.startswith("postgresql://"):
            return "postgresql+psycopg2://" + v[len("postgresql://") :]
        return v

    @property
    def is_production(self) -> bool:
        return self.environment.lower() == "production"

    @property
    def secure_cookies(self) -> bool:
        return self.is_production if self.cookie_secure is None else self.cookie_secure

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @property
    def datasets_dir(self) -> Path:
        return self.storage_dir / "datasets"

    @property
    def artifacts_dir(self) -> Path:
        return self.storage_dir / "artifacts"

    @property
    def resolved_mlflow_uri(self) -> str:
        if self.mlflow_tracking_uri:
            return self.mlflow_tracking_uri
        return f"sqlite:///{(self.storage_dir / 'mlflow.db').as_posix()}"


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    settings.datasets_dir.mkdir(parents=True, exist_ok=True)
    settings.artifacts_dir.mkdir(parents=True, exist_ok=True)
    return settings
