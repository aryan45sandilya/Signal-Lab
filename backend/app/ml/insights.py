"""Traceable segment analysis and business scenario arithmetic."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd
from scipy.stats import norm

from app.ml.profiling import numeric_bins

MIN_SEGMENT_SHARE = 0.03
MIN_SEGMENT_N = 30
MIN_LIFT = 1.25
MAX_P = 0.001


def two_proportion_p(x1: int, n1: int, x2: int, n2: int) -> float:
    if n1 == 0 or n2 == 0:
        return 1.0
    p = (x1 + x2) / (n1 + n2)
    se = math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2))
    if se == 0:
        return 1.0
    z = (x1 / n1 - x2 / n2) / se
    return float(2 * (1 - norm.cdf(abs(z))))


def segment_table(frame: pd.DataFrame, feature: str, kind: str) -> pd.DataFrame:
    """frame has columns: feature, 'p' (predicted), optional 'y' (observed), optional 'monthly'."""
    if kind == "numeric":
        groups, order = numeric_bins(frame[feature].astype(float), n_bins=5)
    else:
        groups = frame[feature].fillna("(missing)").astype(str)
        order = groups.value_counts().index.tolist()
    f = frame.assign(_g=groups).dropna(subset=["_g"])
    agg: dict[str, Any] = {"p": ["count", "mean", "sum"]}
    if "y" in f.columns:
        agg["y"] = ["sum", "mean"]
    if "monthly" in f.columns:
        f = f.assign(_exp=f["monthly"].fillna(0) * f["p"])
        agg["_exp"] = ["sum"]
    t = f.groupby("_g").agg(agg)
    t.columns = ["_".join(c) for c in t.columns]
    t = t.reindex([o for o in order if o in t.index])
    return t


def signals(frame: pd.DataFrame, features: dict[str, str], has_labels: bool) -> list[dict[str, Any]]:
    """Segments whose churn rate is materially and significantly above the population rate.

    Uses observed churn labels when available, otherwise mean predicted probability
    (and says which). Each result carries the numbers needed to reproduce it.
    """
    n_total = len(frame)
    basis = "observed" if has_labels else "predicted"
    overall = float(frame["y"].mean()) if has_labels else float(frame["p"].mean())
    out = []
    for feat, kind in features.items():
        if kind == "categorical" and frame[feat].nunique() > 20:
            continue
        t = segment_table(frame, feat, kind)
        for seg, row in t.iterrows():
            n = int(row["p_count"])
            if n < max(MIN_SEGMENT_N, MIN_SEGMENT_SHARE * n_total) or n == n_total:
                continue
            rate = float(row["y_mean"]) if has_labels else float(row["p_mean"])
            lift = rate / overall if overall > 0 else 0.0
            if lift < MIN_LIFT:
                continue
            if has_labels:
                x1 = int(row["y_sum"])
                pval = two_proportion_p(x1, n, int(frame["y"].sum()) - x1, n_total - n)
                if pval > MAX_P:
                    continue
            else:
                pval = None
            out.append({
                "feature": feat,
                "segment": str(seg),
                "kind": kind,
                "basis": basis,
                "n": n,
                "share": n / n_total,
                "rate": rate,
                "overall_rate": overall,
                "lift": lift,
                "p_value": pval,
                "mean_predicted": float(row["p_mean"]),
                "excess": n * (rate - overall),
                "expected_monthly_loss": float(row["_exp_sum"]) if "_exp_sum" in row else None,
                "calculation": (
                    f"{basis} churn rate in segment = {rate:.4f} (n={n:,}); population = {overall:.4f} (n={n_total:,}); "
                    f"lift = {lift:.2f}×"
                    + (f"; two-proportion z-test p = {pval:.2e}" if pval is not None else "")
                ),
            })
    out.sort(key=lambda r: -r["excess"])
    # Keep the strongest signal per feature first, then fill
    seen: set[str] = set()
    primary = [r for r in out if not (r["feature"] in seen or seen.add(r["feature"]))]
    rest = [r for r in out if r not in primary]
    return (primary + rest)[:10]


def scenario(
    probabilities: np.ndarray,
    monthly: np.ndarray | None,
    *,
    target_threshold: float,
    cost_per_customer: float,
    success_rate: float,
    value_mode: str,
    months_retained: float,
    flat_value: float,
) -> dict[str, Any]:
    """Expected-value arithmetic for a retention campaign. Hypothetical by construction."""

    def value_of(mask: np.ndarray) -> np.ndarray:
        if value_mode == "monthly_x_months" and monthly is not None:
            return np.nan_to_num(monthly[mask]) * months_retained
        return np.full(int(mask.sum()), flat_value)

    def compute(t: float) -> dict[str, float]:
        mask = probabilities >= t
        n = int(mask.sum())
        p = probabilities[mask]
        expected_churners = float(p.sum())
        expected_saved = expected_churners * success_rate
        value = float((p * success_rate * value_of(mask)).sum())
        cost = n * cost_per_customer
        return {
            "threshold": float(t),
            "targeted": n,
            "expected_churners": expected_churners,
            "expected_saved": expected_saved,
            "retained_value": value,
            "campaign_cost": cost,
            "net_value": value - cost,
            "roi": (value - cost) / cost if cost > 0 else None,
        }

    current = compute(target_threshold)
    sweep = [compute(float(t)) for t in np.round(np.arange(0.05, 0.96, 0.05), 2)]
    best = max(sweep, key=lambda r: r["net_value"])
    return {
        "result": current,
        "sweep": sweep,
        "best_threshold": best["threshold"],
        "formulas": {
            "targeted": "count of customers with predicted probability ≥ threshold",
            "expected_churners": "Σ pᵢ over targeted customers (assumes calibrated probabilities)",
            "expected_saved": "expected_churners × assumed success rate",
            "retained_value": (
                "Σ pᵢ × success rate × (monthly chargeᵢ × months retained)"
                if value_mode == "monthly_x_months"
                else "Σ pᵢ × success rate × flat customer value"
            ),
            "campaign_cost": "targeted × cost per customer",
            "net_value": "retained_value − campaign_cost",
        },
    }
