"""Background worker: runs queued training experiments and prediction batches.

Run with ``python -m app.worker`` alongside the API (set SIGNALLAB_INLINE_JOBS=false on the API).
Jobs are claimed atomically in the database, so the queue survives restarts and the API process
stays responsive while models train. Scoring batches run before training because they are short.
"""

from __future__ import annotations

import os
import signal
import time

os.environ.setdefault("MLFLOW_DISABLE_AGENT_HINT", "1")

from sqlalchemy import select  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.core.logging import configure_logging, get_logger, log_event  # noqa: E402
from app.db.migrate import upgrade_to_head  # noqa: E402
from app.db.models import Experiment, PredictionBatch  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.services.predictions import run_batch  # noqa: E402
from app.services.training_jobs import recover_interrupted, run_experiment  # noqa: E402

logger = get_logger("signallab.worker")
_stop = False


def _handle_stop(*_: object) -> None:
    global _stop
    _stop = True


def process_next() -> bool:
    """Run the oldest queued job, if any. Returns True when a job was processed."""
    with SessionLocal() as db:
        batch_id = db.scalar(select(PredictionBatch.id).where(PredictionBatch.status == "queued").order_by(PredictionBatch.id).limit(1))
        exp_id = None if batch_id else db.scalar(
            select(Experiment.id).where(Experiment.status == "queued").order_by(Experiment.id).limit(1)
        )
    if batch_id:
        log_event(logger, "job claimed", kind="prediction_batch", id=batch_id)
        run_batch(batch_id)
        return True
    if exp_id:
        log_event(logger, "job claimed", kind="experiment", id=exp_id)
        run_experiment(exp_id)
        return True
    return False


def main(poll_seconds: float = 1.5) -> None:
    configure_logging(get_settings().log_level)
    signal.signal(signal.SIGTERM, _handle_stop)
    signal.signal(signal.SIGINT, _handle_stop)
    upgrade_to_head()
    recover_interrupted()
    log_event(logger, "worker started")
    while not _stop:
        try:
            if not process_next():
                time.sleep(poll_seconds)
        except Exception:  # a job failure is recorded on the job; never let it kill the worker
            logger.exception("worker loop error")
            time.sleep(poll_seconds)
    log_event(logger, "worker stopped")


if __name__ == "__main__":
    main()
