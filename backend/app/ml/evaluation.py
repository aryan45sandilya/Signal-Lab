"""Held-out evaluation: metrics, curves, calibration and threshold trade-offs."""

from __future__ import annotations

from typing import Any

import numpy as np
from sklearn.calibration import calibration_curve
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    log_loss,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)


def _downsample(xs: np.ndarray, ys: np.ndarray, ts: np.ndarray | None, n: int = 160) -> list[dict[str, float]]:
    if len(xs) > n:
        idx = np.unique(np.linspace(0, len(xs) - 1, n).astype(int))
        xs, ys = xs[idx], ys[idx]
        ts = ts[idx] if ts is not None else None
    out = []
    for i in range(len(xs)):
        row = {"x": float(xs[i]), "y": float(ys[i])}
        if ts is not None and np.isfinite(ts[i]):
            row["threshold"] = float(ts[i])
        out.append(row)
    return out


def threshold_metrics(y: np.ndarray, p: np.ndarray, t: float) -> dict[str, float]:
    pred = (p >= t).astype(int)
    tn, fp, fn, tp = confusion_matrix(y, pred, labels=[0, 1]).ravel()
    return {
        "threshold": float(t),
        "accuracy": float(accuracy_score(y, pred)),
        "precision": float(precision_score(y, pred, zero_division=0)),
        "recall": float(recall_score(y, pred, zero_division=0)),
        "f1": float(f1_score(y, pred, zero_division=0)),
        "tp": int(tp),
        "fp": int(fp),
        "tn": int(tn),
        "fn": int(fn),
        "flagged_share": float(pred.mean()),
    }


def evaluate(y: np.ndarray, p: np.ndarray, threshold: float) -> dict[str, Any]:
    y = np.asarray(y).astype(int)
    p = np.asarray(p, dtype=float)
    at = threshold_metrics(y, p, threshold)
    fpr, tpr, roc_t = roc_curve(y, p)
    prec, rec, pr_t = precision_recall_curve(y, p)
    pr_t = np.append(pr_t, np.nan)
    frac_pos, mean_pred = calibration_curve(y, p, n_bins=10, strategy="quantile")
    bin_counts = np.histogram(p, bins=np.quantile(p, np.linspace(0, 1, 11)))[0]
    metrics = {
        "roc_auc": float(roc_auc_score(y, p)),
        "pr_auc": float(average_precision_score(y, p)),
        "accuracy": at["accuracy"],
        "precision": at["precision"],
        "recall": at["recall"],
        "f1": at["f1"],
        "brier": float(brier_score_loss(y, p)),
        "log_loss": float(log_loss(y, np.clip(p, 1e-7, 1 - 1e-7))),
        "base_rate": float(y.mean()),
    }
    sweep = [threshold_metrics(y, p, float(t)) for t in np.round(np.arange(0.05, 0.96, 0.05), 2)]
    hist_counts, hist_edges = np.histogram(p, bins=20, range=(0, 1))
    hist_pos = np.histogram(p[y == 1], bins=20, range=(0, 1))[0]
    return {
        "metrics": metrics,
        "confusion_matrix": {k: at[k] for k in ("tp", "fp", "tn", "fn")},
        "threshold": float(threshold),
        "roc_curve": _downsample(fpr, tpr, roc_t),
        "pr_curve": _downsample(rec[::-1], prec[::-1], pr_t[::-1]),
        "calibration": [
            {"mean_predicted": float(m), "observed_rate": float(f), "count": int(c)}
            for m, f, c in zip(mean_pred, frac_pos, bin_counts[: len(mean_pred)], strict=False)
        ],
        "threshold_sweep": sweep,
        "score_histogram": {
            "edges": hist_edges.tolist(),
            "counts": hist_counts.tolist(),
            "positives": hist_pos.tolist(),
        },
        "n_test": int(len(y)),
        "n_test_positive": int(y.sum()),
    }
