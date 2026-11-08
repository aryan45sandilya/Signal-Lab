"""Estimator pipelines and hyperparameter search spaces."""

from __future__ import annotations

from typing import Any

import numpy as np
from scipy.stats import loguniform
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from xgboost import XGBClassifier

ALGORITHMS = {
    "logistic_regression": "Logistic Regression",
    "random_forest": "Random Forest",
    "xgboost": "XGBoost",
}

DEFAULT_PARAMS: dict[str, dict[str, Any]] = {
    "logistic_regression": {"C": 1.0, "max_iter": 2000},
    "random_forest": {"n_estimators": 300, "max_depth": 10, "min_samples_leaf": 3, "max_features": "sqrt"},
    "xgboost": {
        "n_estimators": 300,
        "max_depth": 4,
        "learning_rate": 0.05,
        "subsample": 0.85,
        "colsample_bytree": 0.8,
        "min_child_weight": 3,
    },
}

SEARCH_SPACES: dict[str, dict[str, Any]] = {
    "logistic_regression": {"model__C": loguniform(1e-2, 1e1)},
    "random_forest": {
        "model__n_estimators": [200, 300, 500],
        "model__max_depth": [6, 10, 16, None],
        "model__min_samples_leaf": [1, 3, 5, 10],
        "model__max_features": ["sqrt", 0.3, 0.5],
    },
    "xgboost": {
        "model__n_estimators": [200, 300, 500],
        "model__max_depth": [3, 4, 5, 6],
        "model__learning_rate": [0.02, 0.05, 0.1],
        "model__subsample": [0.7, 0.85, 1.0],
        "model__colsample_bytree": [0.6, 0.8, 1.0],
        "model__min_child_weight": [1, 3, 5],
    },
}


def build_preprocessor(algorithm: str, numeric: list[str], categorical: list[str]) -> ColumnTransformer:
    num_steps: list[tuple[str, Any]] = [("impute", SimpleImputer(strategy="median"))]
    if algorithm == "logistic_regression":
        num_steps.append(("scale", StandardScaler()))
    cat_steps = [
        ("impute", SimpleImputer(strategy="constant", fill_value="__missing__")),
        ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
    ]
    transformers = []
    if numeric:
        transformers.append(("num", Pipeline(num_steps), numeric))
    if categorical:
        transformers.append(("cat", Pipeline(cat_steps), categorical))
    return ColumnTransformer(transformers, remainder="drop", verbose_feature_names_out=True)


def build_estimator(algorithm: str, params: dict[str, Any], imbalance: str, y_train: np.ndarray, seed: int):
    balanced = imbalance == "class_weight"
    if algorithm == "logistic_regression":
        return LogisticRegression(
            C=float(params.get("C", 1.0)),
            max_iter=int(params.get("max_iter", 2000)),
            class_weight="balanced" if balanced else None,
            random_state=seed,
        )
    if algorithm == "random_forest":
        md = params.get("max_depth")
        return RandomForestClassifier(
            n_estimators=int(params.get("n_estimators", 300)),
            max_depth=None if md in (None, "", 0) else int(md),
            min_samples_leaf=int(params.get("min_samples_leaf", 3)),
            max_features=params.get("max_features", "sqrt"),
            class_weight="balanced_subsample" if balanced else None,
            n_jobs=-1,
            random_state=seed,
        )
    if algorithm == "xgboost":
        pos = float(np.sum(y_train == 1))
        neg = float(np.sum(y_train == 0))
        return XGBClassifier(
            n_estimators=int(params.get("n_estimators", 300)),
            max_depth=int(params.get("max_depth", 4)),
            learning_rate=float(params.get("learning_rate", 0.05)),
            subsample=float(params.get("subsample", 0.85)),
            colsample_bytree=float(params.get("colsample_bytree", 0.8)),
            min_child_weight=float(params.get("min_child_weight", 3)),
            scale_pos_weight=(neg / pos) if balanced and pos > 0 else 1.0,
            eval_metric="logloss",
            tree_method="hist",
            n_jobs=-1,
            random_state=seed,
        )
    raise ValueError(f"Unknown algorithm '{algorithm}'")


def build_pipeline(
    algorithm: str,
    numeric: list[str],
    categorical: list[str],
    params: dict[str, Any],
    imbalance: str,
    y_train: np.ndarray,
    seed: int,
) -> Pipeline:
    return Pipeline([
        ("pre", build_preprocessor(algorithm, numeric, categorical)),
        ("model", build_estimator(algorithm, params, imbalance, y_train, seed)),
    ])


def feature_groups(pipe: Pipeline, numeric: list[str], categorical: list[str]) -> tuple[list[str], list[int], list[str]]:
    """Map each transformed column back to its source feature.

    Returns (source_features, group_index_per_transformed_column, transformed_names).
    Summing SHAP values within a group is exact because SHAP values are additive.
    """
    pre: ColumnTransformer = pipe.named_steps["pre"]
    names = list(pre.get_feature_names_out())
    sources: list[str] = []
    groups: list[int] = []
    for name, transformer, cols in pre.transformers_:
        if name == "num":
            for c in cols:
                sources.append(c)
                groups.append(len(sources) - 1)
        elif name == "cat":
            enc: OneHotEncoder = transformer.named_steps["onehot"]
            for c, cats in zip(cols, enc.categories_, strict=True):
                sources.append(c)
                groups.extend([len(sources) - 1] * len(cats))
    assert len(groups) == len(names), "feature group mapping out of sync with transformer output"
    del numeric, categorical
    return sources, groups, names
