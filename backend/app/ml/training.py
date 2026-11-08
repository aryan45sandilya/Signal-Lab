"""Model training: split, cross-validate / tune on training data only, evaluate on held-out test.

This module is persistence-agnostic. Progress is reported through callbacks so the
service layer can persist real stage transitions.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd
from sklearn.model_selection import RandomizedSearchCV, StratifiedKFold, cross_validate, train_test_split
from sklearn.pipeline import Pipeline

from app.ml.data import FeatureSelection, LoadedDataset, customer_keys, encode_target, select_features
from app.ml.drift import build_reference
from app.ml.evaluation import evaluate
from app.ml.explain import PipelineExplainer, global_summary
from app.ml.pipeline import DEFAULT_PARAMS, SEARCH_SPACES, build_pipeline

CV_SCORING = {
    "roc_auc": "roc_auc",
    "pr_auc": "average_precision",
    "precision": "precision",
    "recall": "recall",
    "f1": "f1",
    "accuracy": "accuracy",
}


class TrainingCancelled(Exception):
    pass


@dataclass
class TrainingConfig:
    algorithms: list[str]
    test_size: float = 0.2
    random_seed: int = 42
    cv_folds: int = 5
    tune: bool = False
    tuning_iterations: int = 12
    tuning_metric: str = "pr_auc"
    imbalance: str = "none"  # none | class_weight
    drop_duplicates: bool = False
    decision_threshold: float = 0.5
    excluded_features: list[str] = field(default_factory=list)
    params: dict[str, dict[str, Any]] = field(default_factory=dict)


@dataclass
class PreparedData:
    X: pd.DataFrame
    y: np.ndarray
    keys: list[str]
    features: FeatureSelection
    report: dict[str, Any]
    X_train: pd.DataFrame
    X_test: pd.DataFrame
    y_train: np.ndarray
    y_test: np.ndarray
    keys_train: list[str]
    keys_test: list[str]


def prepare(
    loaded: LoadedDataset,
    *,
    target: str,
    positive_label: str,
    id_column: str | None,
    excluded_columns: list[str],
    cfg: TrainingConfig,
) -> PreparedData:
    features = select_features(loaded, target, id_column, list(excluded_columns) + list(cfg.excluded_features))
    if not features.all:
        raise ValueError("No usable feature columns remain after exclusions.")
    y_all = encode_target(loaded, target, positive_label)
    keys_all = np.asarray(customer_keys(loaded, id_column))
    keep = y_all.notna().to_numpy()
    report: dict[str, Any] = {"rows_total": int(len(y_all)), "rows_missing_target_excluded": int((~keep).sum())}
    if cfg.drop_duplicates:
        dup_cols = [c for c in loaded.raw.columns if c != id_column]
        dup = loaded.raw.duplicated(subset=dup_cols, keep="first").to_numpy()
        report["duplicates_dropped"] = int((dup & keep).sum())
        keep &= ~dup
    else:
        report["duplicates_dropped"] = 0
    X = loaded.clean.loc[keep, features.all].reset_index(drop=True)
    for col in features.categorical:
        X[col] = X[col].astype(object)
    y = y_all[keep].astype(int).to_numpy()
    keys = keys_all[keep].tolist()
    if len(np.unique(y)) < 2:
        raise ValueError("The target has only one class after cleaning; a classifier cannot be trained.")
    minority = int(min(np.bincount(y)))
    if minority < cfg.cv_folds * 2:
        raise ValueError(f"Only {minority} rows in the minority class: too few for {cfg.cv_folds}-fold cross-validation.")
    idx = np.arange(len(y))
    tr, te = train_test_split(idx, test_size=cfg.test_size, random_state=cfg.random_seed, stratify=y)
    report.update({
        "rows_used": int(len(y)),
        "n_train": int(len(tr)),
        "n_test": int(len(te)),
        "positive_rate_train": float(y[tr].mean()),
        "positive_rate_test": float(y[te].mean()),
        "numeric_features": features.numeric,
        "categorical_features": features.categorical,
        "excluded": features.excluded,
    })
    return PreparedData(
        X=X,
        y=y,
        keys=keys,
        features=features,
        report=report,
        X_train=X.iloc[tr].reset_index(drop=True),
        X_test=X.iloc[te].reset_index(drop=True),
        y_train=y[tr],
        y_test=y[te],
        keys_train=[keys[i] for i in tr],
        keys_test=[keys[i] for i in te],
    )


def stages_for(cfg: TrainingConfig) -> list[str]:
    return ["cross_validation" if not cfg.tune else "tuning", "fitting", "evaluation", "explanation", "registration"]


@dataclass
class ModelResult:
    pipeline: Pipeline
    params: dict[str, Any]
    best_params: dict[str, Any] | None
    cv: dict[str, dict[str, float]]
    evaluation: dict[str, Any]
    explanation: dict[str, Any]
    reference: dict[str, Any]
    background: pd.DataFrame
    duration_s: float


def train_one(
    algorithm: str,
    data: PreparedData,
    cfg: TrainingConfig,
    on_stage: Callable[[str, int], None],
    is_cancelled: Callable[[], bool],
) -> ModelResult:
    t0 = time.perf_counter()
    num, cat = data.features.numeric, data.features.categorical
    params = {**DEFAULT_PARAMS[algorithm], **cfg.params.get(algorithm, {})}
    pipe = build_pipeline(algorithm, num, cat, params, cfg.imbalance, data.y_train, cfg.random_seed)
    folds = StratifiedKFold(n_splits=cfg.cv_folds, shuffle=True, random_state=cfg.random_seed)

    def check() -> None:
        if is_cancelled():
            raise TrainingCancelled()

    # Stage 1: CV or tuning — training split only. The test split is never seen here.
    on_stage(stages_for(cfg)[0], 0)
    best_params = None
    if cfg.tune:
        search = RandomizedSearchCV(
            pipe,
            SEARCH_SPACES[algorithm],
            n_iter=cfg.tuning_iterations,
            scoring=CV_SCORING,
            refit=cfg.tuning_metric,
            cv=folds,
            random_state=cfg.random_seed,
            n_jobs=1,
        )
        search.fit(data.X_train, data.y_train)
        bi = search.best_index_
        cv = {
            m: {"mean": float(search.cv_results_[f"mean_test_{m}"][bi]), "std": float(search.cv_results_[f"std_test_{m}"][bi])}
            for m in CV_SCORING
        }
        best_params = {k.replace("model__", ""): (v.item() if hasattr(v, "item") else v) for k, v in search.best_params_.items()}
        params = {**params, **best_params}
        check()
        on_stage("fitting", 1)
        fitted = search.best_estimator_  # refit on the full training split
    else:
        res = cross_validate(pipe, data.X_train, data.y_train, cv=folds, scoring=CV_SCORING, n_jobs=1)
        cv = {m: {"mean": float(np.mean(res[f"test_{m}"])), "std": float(np.std(res[f"test_{m}"]))} for m in CV_SCORING}
        check()
        on_stage("fitting", 1)
        fitted = pipe.fit(data.X_train, data.y_train)
    check()

    on_stage("evaluation", 2)
    p_test = fitted.predict_proba(data.X_test)[:, 1]
    evaluation = evaluate(data.y_test, p_test, cfg.decision_threshold)
    check()

    on_stage("explanation", 3)
    rng = np.random.default_rng(cfg.random_seed)
    bg_idx = rng.choice(len(data.X_train), size=min(200, len(data.X_train)), replace=False)
    background = data.X_train.iloc[bg_idx].reset_index(drop=True)
    explainer = PipelineExplainer(fitted, algorithm, num, cat, background)
    ex_idx = rng.choice(len(data.X_test), size=min(600, len(data.X_test)), replace=False)
    explanation = global_summary(explainer, data.X_test.iloc[ex_idx].reset_index(drop=True))
    # Additivity check on a few rows: base + sum(contrib) must reproduce the model output.
    sample = data.X_test.iloc[ex_idx[:20]].reset_index(drop=True)
    contrib, base = explainer.explain(sample)
    recon = explainer.to_probability(base + contrib.sum(axis=1))
    explanation["additivity_max_error"] = float(np.max(np.abs(recon - fitted.predict_proba(sample)[:, 1])))
    reference = build_reference(data.X_train, num, cat, p_test)
    check()
    on_stage("registration", 4)
    return ModelResult(
        pipeline=fitted,
        params=params,
        best_params=best_params,
        cv=cv,
        evaluation=evaluation,
        explanation=explanation,
        reference=reference,
        background=background,
        duration_s=time.perf_counter() - t0,
    )
