"""FastAPI application entrypoint."""

import os
import time
from contextlib import asynccontextmanager

os.environ.setdefault("MLFLOW_DISABLE_AGENT_HINT", "1")

from fastapi import FastAPI, Request  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402

from app.api.v1.auth import router as auth_router  # noqa: E402
from app.api.v1.routes import router  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.errors import register_error_handlers  # noqa: E402
from app.core.logging import configure_logging, get_logger, log_event  # noqa: E402
from app.db.migrate import upgrade_to_head  # noqa: E402
from app.services.training_jobs import recover_interrupted  # noqa: E402

settings = get_settings()
configure_logging(settings.log_level)
logger = get_logger("signallab")

# Browsers cannot attach a custom header to a cross-site form post or simple request,
# so requiring it on every state-changing call blocks CSRF in addition to SameSite=Lax cookies.
CSRF_HEADER = "x-signallab-request"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


@asynccontextmanager
async def lifespan(_: FastAPI):
    upgrade_to_head()
    if settings.inline_jobs:
        # With a separate worker, the worker owns job recovery (an API restart must not fail live jobs).
        recover_interrupted()
    log_event(logger, "api started", database=settings.database_url.split("://")[0], inline_jobs=settings.inline_jobs)
    yield


app = FastAPI(
    title=settings.app_name,
    version="1.1.0",
    description="Explainable customer churn intelligence: ingestion, training, prediction, SHAP explanations and monitoring.",
    lifespan=lifespan,
    docs_url=None if settings.is_production else "/docs",
    redoc_url=None,
    openapi_url=None if settings.is_production else "/openapi.json",
)
app.add_middleware(
    CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True, allow_methods=["*"], allow_headers=["*"]
)
register_error_handlers(app)


@app.middleware("http")
async def csrf_and_access_log(request: Request, call_next):
    if request.method not in SAFE_METHODS and request.url.path.startswith("/api/") and request.headers.get(CSRF_HEADER) != "1":
        return JSONResponse(
            status_code=403,
            content={"error": {"code": "csrf_failed", "message": "Missing request header. Reload the page and try again.", "details": None}},
        )
    start = time.perf_counter()
    response = await call_next(request)
    if request.url.path.startswith("/api/") and request.url.path != "/api/v1/health":
        log_event(logger, "request", method=request.method, path=request.url.path, status=response.status_code,
                  ms=round((time.perf_counter() - start) * 1000, 1))
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Cache-Control", "no-store")
    return response


app.include_router(auth_router)
app.include_router(router)
