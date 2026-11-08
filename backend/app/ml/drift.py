"""Reference statistics captured at training time and drift (PSI) against inference data."""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

EPS = 1e-4
PSI_BANDS = [(0.1, "stable"), (0.25, "moderate"), (float("inf"), "significant")]


def psi(expected: np.ndarray, actual: np.ndarray) -> float:
    e = np.clip(np.asarray(expected, dtype=float), EPS, None)
    a = np.clip(np.asarray(actual, dtype=float), EPS, None)
    e, a = e / e.sum(), a / a.sum()
    return float(np.sum((a - e) * np.log(a / e)))


def psi_label(value: float) -> str:
    for limit, label in PSI_BANDS:
        if value < limit:
            return label
    return "significant"


def build_reference(X_train: pd.DataFrame, numeric: list[str], categorical: list[str], test_scores: np.ndarray) -> dict[str, Any]:
    features: dict[str, Any] = {}
    for col in numeric:
        v = X_train[col].astype(float)
        edges = np.unique(np.nanquantile(v.dropna(), np.linspace(0, 1, 11))) if v.notna().any() else np.array([0.0])
        if len(edges) < 2:
            edges = np.array([edges[0] - 0.5, edges[0] + 0.5])
        inner = edges[1:-1].tolist()
        counts = np.bincount(np.digitize(v.dropna(), inner), minlength=len(inner) + 1)
        features[col] = {
            "kind": "numeric",
            "inner_edges": inner,
            "edges": edges.tolist(),
            "proportions": (counts / max(counts.sum(), 1)).tolist(),
            "missing_rate": float(v.isna().mean()),
            "mean": float(v.mean()) if v.notna().any() else None,
        }
    for col in categorical:
        v = X_train[col].astype(object).where(X_train[col].notna(), "__missing__").astype(str)
        props = v.value_counts(normalize=True)
        features[col] = {
            "kind": "categorical",
            "categories": props.index.tolist(),
            "proportions": props.to_numpy().tolist(),
            "missing_rate": float(X_train[col].isna().mean()),
        }
    pred_counts = np.histogram(test_scores, bins=10, range=(0, 1))[0]
    return {
        "features": features,
        "prediction": {"edges": np.linspace(0, 1, 11).tolist(), "proportions": (pred_counts / pred_counts.sum()).tolist()},
        "n_train": int(len(X_train)),
    }


def compare(reference: dict[str, Any], X: pd.DataFrame, scores: np.ndarray) -> dict[str, Any]:
    feature_rows = []
    missing_rows = []
    for col, ref in reference["features"].items():
        if col not in X.columns:
            feature_rows.append({"feature": col, "kind": ref["kind"], "psi": None, "status": "absent"})
            continue
        if ref["kind"] == "numeric":
            v = pd.to_numeric(X[col], errors="coerce")
            counts = np.bincount(np.digitize(v.dropna(), ref["inner_edges"]), minlength=len(ref["inner_edges"]) + 1)
            actual = counts / max(counts.sum(), 1)
            expected = np.asarray(ref["proportions"])
            bins = [
                {"bin": i, "label": f"{ref['edges'][i]:.4g}–{ref['edges'][i + 1]:.4g}", "reference": float(expected[i]), "current": float(actual[i])}
                for i in range(len(expected))
            ]
            cur_missing = float(v.isna().mean())
        else:
            v = X[col].astype(object).where(X[col].notna(), "__missing__").astype(str)
            props = v.value_counts(normalize=True)
            cats = list(ref["categories"])
            unseen = [c for c in props.index if c not in cats]
            expected = np.asarray(list(ref["proportions"]) + [0.0] * (1 if unseen else 0))
            actual = np.asarray([props.get(c, 0.0) for c in cats] + ([float(props[unseen].sum())] if unseen else []))
            labels = cats + (["(unseen categories)"] if unseen else [])
            bins = [{"bin": i, "label": labels[i], "reference": float(expected[i]), "current": float(actual[i])} for i in range(len(labels))]
            cur_missing = float(X[col].isna().mean())
        value = psi(expected, actual)
        feature_rows.append({"feature": col, "kind": ref["kind"], "psi": value, "status": psi_label(value), "bins": bins})
        missing_rows.append({"feature": col, "reference": ref["missing_rate"], "current": cur_missing})
    pred_counts = np.histogram(scores, bins=10, range=(0, 1))[0]
    cur = pred_counts / max(pred_counts.sum(), 1)
    ref_pred = np.asarray(reference["prediction"]["proportions"])
    pv = psi(ref_pred, cur)
    feature_rows.sort(key=lambda r: -(r["psi"] or 0))
    return {
        "feature_drift": feature_rows,
        "missing_rates": missing_rows,
        "prediction_drift": {
            "psi": pv,
            "status": psi_label(pv),
            "bins": [
                {"label": f"{i * 10}–{(i + 1) * 10}%", "reference": float(ref_pred[i]), "current": float(cur[i])}
                for i in range(10)
            ],
            "reference_source": "held-out test predictions at training time",
        },
    }
