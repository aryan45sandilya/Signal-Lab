"""SHAP explanations matched to the fitted estimator.

* Logistic Regression -> ``shap.LinearExplainer`` with an interventional (independent)
  masker over a training-sample background. Output space: log-odds.
* Random Forest -> ``shap.TreeExplainer`` (exact TreeSHAP). Output space: probability.
* XGBoost -> XGBoost's built-in TreeSHAP (``pred_contribs=True``), the same algorithm as
  ``shap.TreeExplainer`` without a version-coupling between the two libraries.
  Output space: log-odds.

One-hot columns are summed back to their source feature, which preserves additivity:
``base_value + sum(contributions) == model output`` for every row.
"""

from __future__ import annotations

import threading
from typing import Any

import numpy as np
import pandas as pd
import shap
import xgboost as xgb
from sklearn.pipeline import Pipeline

from app.ml.pipeline import feature_groups


class PipelineExplainer:
    def __init__(self, pipe: Pipeline, algorithm: str, numeric: list[str], categorical: list[str], background: pd.DataFrame):
        self.pipe = pipe
        self.algorithm = algorithm
        self.pre = pipe.named_steps["pre"]
        self.model = pipe.named_steps["model"]
        self.sources, groups, _ = feature_groups(pipe, numeric, categorical)
        self.groups = np.asarray(groups)
        self._group_matrix = np.zeros((len(groups), len(self.sources)))
        self._group_matrix[np.arange(len(groups)), self.groups] = 1.0
        bg_t = np.asarray(self.pre.transform(background), dtype=float)
        if algorithm == "logistic_regression":
            self.output_space = "log_odds"
            self._explainer = shap.LinearExplainer(self.model, shap.maskers.Independent(bg_t, max_samples=len(bg_t)))
            self.base_value = float(np.ravel(self._explainer.expected_value)[0])
        elif algorithm == "random_forest":
            self.output_space = "probability"
            self._explainer = shap.TreeExplainer(self.model)
            ev = np.ravel(self._explainer.expected_value)
            self.base_value = float(ev[1] if ev.size > 1 else ev[0])
        elif algorithm == "xgboost":
            self.output_space = "log_odds"
            self._explainer = None
            self.base_value = float("nan")  # set per call from the bias column (constant across rows)
        else:
            raise ValueError(algorithm)

    def _raw(self, Xt: np.ndarray) -> tuple[np.ndarray, float]:
        if self.algorithm == "xgboost":
            contribs = self.model.get_booster().predict(xgb.DMatrix(Xt), pred_contribs=True)
            return contribs[:, :-1], float(contribs[0, -1])
        if self.algorithm == "random_forest":
            vals = self._explainer.shap_values(Xt, check_additivity=False)
            if isinstance(vals, list):
                vals = vals[1]
            elif np.ndim(vals) == 3:
                vals = vals[:, :, 1]
            return np.asarray(vals), self.base_value
        vals = self._explainer.shap_values(Xt)
        return np.asarray(vals), self.base_value

    def explain(self, X: pd.DataFrame) -> tuple[np.ndarray, float]:
        """Return (contributions[n_rows, n_source_features], base_value)."""
        Xt = np.asarray(self.pre.transform(X), dtype=float)
        vals, base = self._raw(Xt)
        if self.algorithm == "xgboost":
            self.base_value = base
        return vals @ self._group_matrix, base

    def to_probability(self, output: np.ndarray | float) -> np.ndarray | float:
        if self.output_space == "log_odds":
            return 1.0 / (1.0 + np.exp(-np.asarray(output)))
        return output


def global_summary(explainer: PipelineExplainer, X: pd.DataFrame, max_points: int = 250, top: int = 15) -> dict[str, Any]:
    contrib, base = explainer.explain(X)
    mean_abs = np.abs(contrib).mean(axis=0)
    mean_signed = contrib.mean(axis=0)
    order = np.argsort(-mean_abs)
    rng = np.random.default_rng(0)
    idx = rng.choice(len(X), size=min(max_points, len(X)), replace=False)
    importance = []
    beeswarm = []
    for j in order:
        feat = explainer.sources[j]
        col = X[feat]
        pos_share = float((contrib[:, j] > 0).mean())
        importance.append({
            "feature": feat,
            "mean_abs": float(mean_abs[j]),
            "mean": float(mean_signed[j]),
            "positive_share": pos_share,
        })
        if len(beeswarm) < top:
            points = []
            if pd.api.types.is_numeric_dtype(col):
                ranks = col.rank(pct=True)
                for i in idx:
                    v = col.iloc[i]
                    points.append({
                        "shap": float(contrib[i, j]),
                        "value": None if pd.isna(v) else float(v),
                        "level": None if pd.isna(ranks.iloc[i]) else float(ranks.iloc[i]),
                    })
                kind = "numeric"
            else:
                for i in idx:
                    v = col.iloc[i]
                    points.append({"shap": float(contrib[i, j]), "value": None if pd.isna(v) else str(v), "level": None})
                kind = "categorical"
            beeswarm.append({"feature": feat, "kind": kind, "points": points})
    return {
        "output_space": explainer.output_space,
        "base_value": float(base),
        "n_rows": int(len(X)),
        "importance": importance,
        "beeswarm": beeswarm,
    }


_cache: dict[int, PipelineExplainer] = {}
_lock = threading.Lock()


def cached_explainer(model_id: int, factory) -> PipelineExplainer:  # noqa: ANN001
    with _lock:
        if model_id in _cache:
            return _cache[model_id]
    exp = factory()
    with _lock:
        if len(_cache) > 8:
            _cache.pop(next(iter(_cache)))
        _cache[model_id] = exp
    return exp
