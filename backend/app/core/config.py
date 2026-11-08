"""Application configuration loaded from environment variables."""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="SIGNALLAB_", extra="ignore")

    app_name: str = "SignalLab API"
    environment: str = "development"
    # SQLite by default for zero-dependency local runs; Docker Compose sets PostgreSQL.
    database_url: str = f"sqlite:///{(BACKEND_ROOT / 'storage' / 'signallab.db').as_posix()}"
    storage_dir: Path = BACKEND_ROOT / "storage"
    sample_dataset_path: Path = BACKEND_ROOT / "data" / "sample" / "telco_customer_churn.csv"
    mlflow_tracking_uri: str = ""  # empty -> sqlite file under storage_dir
    cors_origins: list[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]
    max_upload_mb: int = 50
    training_workers: int = 2
    log_level: str = "INFO"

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
