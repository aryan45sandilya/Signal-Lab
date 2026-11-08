"""Dataset profiling: quality, distributions, target relationships and leakage checks."""

from __future__ import annotations

import re
from typing import Any

import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

from app.ml.data import LoadedDataset, _norm, encode_target, jsonable, select_features

LEAKAGE_AUC = 0.95
LEAKAGE_NAME_HINTS = [r"cancel", r"churn", r"termination", r"enddate", r"closedate", r"exitdate", r"refund", r"lastday"]


def _histogram(values: pd.Series, bins: int = 20) -> dict[str, Any]:
    v = values.dropna().to_numpy(dtype=float)
    if len(v) == 0:
        return {"edges": [], "counts": []}
    if np.unique(v).size <= bins:
        uniq, counts = np.unique(v, return_counts=True)
        return {"discrete": True, "values": uniq.tolist(), "counts": counts.tolist()}
    counts, edges = np.histogram(v, bins=bins)
    return {"discrete": False, "edges": edges.tolist(), "counts": counts.tolist()}


def _numeric_summary(values: pd.Series) -> dict[str, Any]:
    v = values.dropna()
    if v.empty:
        return {}
    q = v.quantile([0.0, 0.25, 0.5, 0.75, 1.0]).tolist()
    return {
        "mean": float(v.mean()),
        "std": float(v.std(ddof=1)) if len(v) > 1 else 0.0,
        "min": q[0],
        "q1": q[1],
        "median": q[2],
        "q3": q[3],
        "max": q[4],
        "skew": float(v.skew()) if len(v) > 2 else 0.0,
        "zeros": int((v == 0).sum()),
    }


def _categorical_counts(values: pd.Series, top: int = 15) -> list[dict[str, Any]]:
    counts = values.fillna("(missing)").astype(str).value_counts()
    rows = [{"value": k, "count": int(c)} for k, c in counts.head(top).items()]
    if len(counts) > top:
        rows.append({"value": f"Other ({len(counts) - top})", "count": int(counts.iloc[top:].sum())})
    return rows


def numeric_bins(values: pd.Series, n_bins: int = 6) -> tuple[pd.Series, list[str]]:
    v = values.astype(float)
    try:
        binned, edges = pd.qcut(v, q=n_bins, retbins=True, duplicates="drop")
    except ValueError:
        binned, edges = pd.cut(v, bins=min(n_bins, max(v.nunique(), 1)), retbins=True)
    labels = []
    for i in range(len(edges) - 1):
        labels.append(f"{edges[i]:,.4g}–{edges[i + 1]:,.4g}")
    codes = binned.cat.codes
    lab = pd.Series([labels[c] if c >= 0 else None for c in codes], index=values.index, dtype=object)
    return lab, labels


def _target_relationship(col: str, kind: str, clean: pd.DataFrame, y: pd.Series) -> list[dict[str, Any]]:
    mask = y.notna()
    if kind == "numeric":
        groups, order = numeric_bins(clean.loc[mask, col])
    else:
        groups = clean.loc[mask, col].fillna("(missing)").astype(str)
        order = groups.value_counts().index.tolist()[:15]
    frame = pd.DataFrame({"g": groups, "y": y[mask]}).dropna(subset=["g"])
    agg = frame.groupby("g")["y"].agg(["count", "mean"])
    return [
        {"group": g, "count": int(agg.loc[g, "count"]), "rate": float(agg.loc[g, "mean"])}
        for g in order
        if g in agg.index
    ]


def _cramers_v(x: pd.Series, y: pd.Series) -> float:
    table = pd.crosstab(x.fillna("(missing)").astype(str), y)
    if table.shape[0] < 2 or table.shape[1] < 2:
        return 0.0
    n = table.to_numpy().sum()
    expected = np.outer(table.sum(1), table.sum(0)) / n
    chi2 = float(((table.to_numpy() - expected) ** 2 / expected).sum())
    k = min(table.shape) - 1
    return float(np.sqrt(chi2 / (n * k))) if k > 0 else 0.0


def _single_feature_auc(col: str, kind: str, clean: pd.DataFrame, y: pd.Series) -> float | None:
    mask = y.notna() & clean[col].notna()
    yy = y[mask].astype(int)
    if yy.nunique() < 2 or mask.sum() < 20:
        return None
    if kind == "numeric":
        score = clean.loc[mask, col].astype(float)
    else:
        # In-sample target-rate encoding: optimistic by construction, used only as a screen.
        cats = clean.loc[mask, col].astype(str)
        score = cats.map(yy.groupby(cats).mean())
    auc = float(roc_auc_score(yy, score))
    return max(auc, 1 - auc)


def build_profile(
    loaded: LoadedDataset,
    *,
    target: str | None,
    positive_label: str | None,
    id_column: str | None,
    excluded_columns: list[str] | None,
    column_roles: dict[str, str],
) -> dict[str, Any]:
    raw, clean, schema, missing = loaded.raw, loaded.clean, loaded.schema, loaded.missing_mask
    n_rows, n_cols = raw.shape
    features = select_features(loaded, target, id_column, excluded_columns)
    y = encode_target(loaded, target, positive_label) if target and positive_label else None

    dup_cols = [c for c in raw.columns if c != id_column]
    dup_mask = raw.duplicated(subset=dup_cols, keep="first")
    n_dup_ids = int(raw[id_column].duplicated().sum()) if id_column and id_column in raw.columns else 0

    invalid_mask = pd.DataFrame(False, index=raw.index, columns=raw.columns)
    for col, s in schema.items():
        if s.kind == "numeric" and s.n_invalid:
            invalid_mask[col] = (~missing[col]) & clean[col].isna()
    feat_cols = features.all
    rows_missing = missing[feat_cols].any(axis=1) if feat_cols else pd.Series(False, index=raw.index)
    rows_invalid = invalid_mask[feat_cols].any(axis=1) if feat_cols else pd.Series(False, index=raw.index)
    target_missing = missing[target] if target else pd.Series(False, index=raw.index)
    valid = ~(rows_missing | rows_invalid | target_missing)

    columns: list[dict[str, Any]] = []
    associations: list[dict[str, Any]] = []
    leakage: list[dict[str, Any]] = []
    role_by_col = {v: k for k, v in column_roles.items()}
    for col, s in schema.items():
        entry: dict[str, Any] = {
            "name": col,
            "kind": s.kind,
            "n_missing": s.n_missing,
            "missing_pct": s.n_missing / n_rows,
            "n_invalid": s.n_invalid,
            "invalid_examples": s.invalid_examples,
            "n_unique": s.n_unique,
            "note": s.note,
            "role": "target" if col == target else ("identifier" if col == id_column else role_by_col.get(col)),
            "is_feature": col in feat_cols,
            "exclusion_reason": features.excluded.get(col),
        }
        if s.kind == "numeric":
            entry["summary"] = _numeric_summary(clean[col])
            entry["histogram"] = _histogram(clean[col])
        elif s.kind in ("categorical", "constant"):
            entry["categories"] = _categorical_counts(clean[col])
        if y is not None and col in feat_cols:
            entry["target_relationship"] = _target_relationship(col, s.kind, clean, y)
            m = y.notna()
            if s.kind == "numeric":
                both = m & clean[col].notna()
                corr = float(np.corrcoef(clean.loc[both, col].astype(float), y[both])[0, 1]) if both.sum() > 2 else 0.0
                associations.append({"feature": col, "measure": "point-biserial r", "value": corr, "strength": abs(corr)})
            else:
                v = _cramers_v(clean.loc[m, col], y[m])
                associations.append({"feature": col, "measure": "Cramér's V", "value": v, "strength": v})
            auc = _single_feature_auc(col, s.kind, clean, y)
            entry["single_feature_auc"] = auc
            if auc is not None and auc >= LEAKAGE_AUC:
                leakage.append({
                    "column": col,
                    "severity": "high",
                    "reason": f"This feature alone separates the target with AUC {auc:.3f}. "
                    "Values this strong usually mean the column is recorded after the outcome.",
                })
        if col != target and any(re.search(p, _norm(col)) for p in LEAKAGE_NAME_HINTS):
            leakage.append({
                "column": col,
                "severity": "review",
                "reason": "The column name suggests it may describe the outcome itself. Confirm it is known before churn happens.",
            })
        columns.append(entry)

    # Numeric correlation matrix (features + target)
    num_cols = features.numeric
    corr_frame = clean[num_cols].astype(float).copy()
    if y is not None:
        corr_frame[f"{target} (target)"] = y
    corr = corr_frame.corr().round(4) if corr_frame.shape[1] >= 2 else pd.DataFrame()
    collinear = []
    for i, a in enumerate(num_cols):
        for b in num_cols[i + 1 :]:
            r = corr.loc[a, b] if a in corr.index and b in corr.columns else np.nan
            if pd.notna(r) and abs(r) >= 0.8:
                collinear.append({"a": a, "b": b, "r": float(r)})

    target_block = None
    if target:
        counts = raw.loc[~missing[target], target].astype(str).value_counts()
        pos_rate = float(y.mean()) if y is not None and y.notna().any() else None
        target_block = {
            "column": target,
            "positive_label": positive_label,
            "distribution": [{"label": k, "count": int(c)} for k, c in counts.items()],
            "n_missing": int(missing[target].sum()),
            "positive_rate": pos_rate,
            "imbalance_ratio": (1 - pos_rate) / pos_rate if pos_rate else None,
        }

    binary_candidates = [c for c, s in schema.items() if s.n_unique == 2 and s.kind in ("categorical", "numeric")]

    plan = _preprocessing_plan(loaded, features, target, id_column, int(dup_mask.sum()), int(target_missing.sum()))

    profile = {
        "overview": {
            "n_rows": n_rows,
            "n_columns": n_cols,
            "n_features": len(feat_cols),
            "n_numeric": len(features.numeric),
            "n_categorical": len(features.categorical),
            "n_missing_cells": int(missing.to_numpy().sum()),
            "n_duplicate_rows": int(dup_mask.sum()),
            "n_duplicate_ids": n_dup_ids,
        },
        "quality": {
            "valid_rows": int(valid.sum()),
            "rows_with_missing": int(rows_missing.sum()),
            "rows_with_invalid": int(rows_invalid.sum()),
            "rows_missing_target": int(target_missing.sum()),
            "duplicate_rows": int(dup_mask.sum()),
            "duplicate_ids": n_dup_ids,
        },
        "columns": columns,
        "target": target_block,
        "target_candidates": binary_candidates,
        "associations": sorted(associations, key=lambda a: -a["strength"]),
        "correlation": {"columns": corr.columns.tolist(), "matrix": corr.to_numpy().tolist()} if not corr.empty else None,
        "collinear_pairs": collinear,
        "leakage": leakage,
        "preprocessing_plan": plan,
        "features": {"numeric": features.numeric, "categorical": features.categorical, "excluded": features.excluded},
    }
    return jsonable(profile)


def _preprocessing_plan(
    loaded: LoadedDataset, features, target: str | None, id_column: str | None, n_dup: int, n_target_missing: int
) -> list[dict[str, str]]:
    plan: list[dict[str, str]] = []
    if id_column:
        plan.append({"step": "Identifier", "detail": f"'{id_column}' is kept to label customers but never used as a model input."})
    for col, reason in features.excluded.items():
        if col not in (target, id_column):
            plan.append({"step": "Excluded column", "detail": f"'{col}': {reason}"})
    for col in features.numeric:
        s = loaded.schema[col]
        if s.n_missing or s.n_invalid:
            extra = f" and {s.n_invalid} non-numeric values ({', '.join(s.invalid_examples[:3])})" if s.n_invalid else ""
            plan.append({
                "step": "Numeric imputation",
                "detail": f"'{col}' has {s.n_missing} missing{extra}. They are filled with the median of the training "
                "rows, fitted inside each training fold.",
            })
    for col in features.categorical:
        s = loaded.schema[col]
        if s.n_missing:
            plan.append({
                "step": "Categorical missing",
                "detail": f"'{col}' has {s.n_missing} missing values. They are encoded as their own '__missing__' category.",
            })
    if features.categorical:
        plan.append({
            "step": "Encoding",
            "detail": f"{len(features.categorical)} categorical features are one-hot encoded. Categories not seen "
            "during training are ignored at prediction time.",
        })
    if features.numeric:
        plan.append({"step": "Scaling", "detail": "Numeric features are standardised for Logistic Regression only. Tree models use raw values."})
    if n_dup:
        plan.append({
            "step": "Duplicates",
            "detail": f"{n_dup} rows duplicate another row on every non-ID column. They are kept unless you choose "
            "'drop duplicates' when training.",
        })
    if n_target_missing:
        plan.append({"step": "Missing target", "detail": f"{n_target_missing} rows have no target value. They are excluded from training and evaluation."})
    plan.append({
        "step": "Leakage guard",
        "detail": "Imputers, scalers and encoders are fitted only on training folds, inside a scikit-learn Pipeline.",
    })
    return plan
