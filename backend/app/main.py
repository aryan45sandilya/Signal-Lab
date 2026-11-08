"""FastAPI application entrypoint."""

import os
import time
from contextlib import asynccontextmanager

os.environ.setdefault("MLFLOW_DISABLE_AGENT_HINT", "1")

from fastapi import FastAPI, Request  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402

from app.api.v1.routes import router  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.errors import register_error_handlers  # noqa: E402
from app.core.logging import configure_logging, get_logger, log_event  # noqa: E402
from app.db.migrate import upgrade_to_head  # noqa: E402
from app.services.training_jobs import recover_interrupted  # noqa: E402
from app.services.workspace import bootstrap  # noqa: E402

settings = get_settings()
configure_logging(settings.log_level)
logger = get_logger("signallab")


@asynccontextmanager
async def lifespan(_: FastAPI):
    upgrade_to_head()
    bootstrap()
    recover_interrupted()
    log_event(logger, "api started", database=settings.database_url.split("://")[0])
    yield


app = FastAPI(
    title=settings.app_name,
    version="1.0.0",
    description="Explainable customer churn intelligence: ingestion, training, prediction, SHAP explanations and monitoring.",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True, allow_methods=["*"], allow_headers=["*"]
)
register_error_handlers(app)


@app.middleware("http")
async def access_log(request: Request, call_next):
    start = time.perf_counter()
    response = await call_next(request)
    if request.url.path.startswith("/api/") and request.url.path != "/api/v1/health":
        log_event(logger, "request", method=request.method, path=request.url.path, status=response.status_code,
                  ms=round((time.perf_counter() - start) * 1000, 1))
    return response


app.include_router(router)
