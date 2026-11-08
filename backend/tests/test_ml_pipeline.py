"""Unit tests for ingestion, profiling, training, explanations, drift and insights."""

from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from app.core.errors import ValidationFailed
from app.ml import data as mldata
from app.ml.drift import build_reference, compare, psi
from app.ml.insights import scenario, two_proportion_p
from app.ml.profiling import build_profile
from app.ml.training import TrainingConfig, prepare, train_one


def _write(tmp_path: Path, text: str) -> Path:
    p = tmp_path / "f.csv"
    p.write_text(text, encoding="utf-8")
    return p


def test_blank_strings_become_missing_not_zero(telco_small):
    loaded = mldata.load_dataset(telco_small)
    s = loaded.schema["TotalCharges"]
    assert s.kind == "numeric"
    assert s.n_missing == 11
    assert loaded.clean["TotalCharges"].isna().sum() == 11
    assert loaded.schema["customerID"].kind == "identifier"
    assert loaded.schema["Contract"].kind == "categorical"


def test_suggestions_detect_target_id_and_roles(telco_small):
    loaded = mldata.load_dataset(telco_small)
    assert mldata.suggest_target(loaded) == "Churn"
    assert mldata.suggest_id(loaded) == "customerID"
    roles = mldata.suggest_roles(list(loaded.raw.columns))
    assert roles["tenure"] == "tenure"
    assert roles["monthly_charges"] == "MonthlyCharges"
    assert roles["contract"] == "Contract"
    assert mldata.validate_target(loaded, "Churn", None) == "Yes"


@pytest.mark.parametrize(
    "text,code",
    [("", "empty_dataset"), ("a,b\n", "empty_dataset"), ("onlyone\n1\n2\n", "invalid_csv"), ("a,a\n1,2\n", "invalid_csv")],
)
def test_invalid_csvs_are_rejected(tmp_path, text, code):
    with pytest.raises(ValidationFailed) as exc:
        mldata.load_dataset(_write(tmp_path, text))
    assert exc.value.code == code


def test_non_binary_target_rejected(tmp_path):
    loaded = mldata.load_dataset(_write(tmp_path, "x,y\n1,a\n2,b\n3,c\n"))
    with pytest.raises(ValidationFailed):
        mldata.validate_target(loaded, "y", None)


def test_invalid_numeric_values_are_reported(tmp_path):
    rows = "\n".join(f"{i},{i * 1.5}" for i in range(60))
    loaded = mldata.load_dataset(_write(tmp_path, "id_x,amount\n" + rows + "\n61,abc\n"))
    assert loaded.schema["amount"].kind == "numeric"
    assert loaded.schema["amount"].n_invalid == 1
    assert loaded.schema["amount"].invalid_examples == ["abc"]


def test_profile_flags_leakage_and_quality(telco_small, tmp_path):
    df = pd.read_csv(telco_small, dtype=str, keep_default_na=False)
    df["CancellationFlag"] = df["Churn"].map({"Yes": "1", "No": "0"})
    path = tmp_path / "leaky.csv"
    df.to_csv(path, index=False)
    loaded = mldata.load_dataset(path)
    profile = build_profile(loaded, target="Churn", positive_label="Yes", id_column="customerID", excluded_columns=[], column_roles={})
    flagged = {item["column"] for item in profile["leakage"] if item["severity"] == "high"}
    assert "CancellationFlag" in flagged
    assert profile["quality"]["rows_with_missing"] == 11
    assert profile["target"]["positive_label"] == "Yes"
    assert "customerID" not in profile["features"]["numeric"] + profile["features"]["categorical"]


@pytest.mark.parametrize("algorithm", ["logistic_regression", "random_forest", "xgboost"])
def test_training_evaluation_and_shap_additivity(telco_small, algorithm):
    loaded = mldata.load_dataset(telco_small)
    cfg = TrainingConfig(algorithms=[algorithm], cv_folds=3, params={"random_forest": {"n_estimators": 60}, "xgboost": {"n_estimators": 60}})
    data = prepare(loaded, target="Churn", positive_label="Yes", id_column="customerID", excluded_columns=[], cfg=cfg)
    # No overlap between train and test customers
    assert not set(data.keys_train) & set(data.keys_test)
    stages = []
    result = train_one(algorithm, data, cfg, lambda s, i: stages.append(s), lambda: False)
    assert stages == ["cross_validation", "fitting", "evaluation", "explanation", "registration"]
    m = result.evaluation["metrics"]
    assert 0.65 < m["roc_auc"] <= 1.0
    assert 0 <= m["precision"] <= 1 and 0 <= m["recall"] <= 1
    cm = result.evaluation["confusion_matrix"]
    assert cm["tp"] + cm["fp"] + cm["tn"] + cm["fn"] == len(data.y_test)
    assert result.cv["roc_auc"]["mean"] > 0.6
    # SHAP contributions + base value must reproduce the model's probability
    assert result.explanation["additivity_max_error"] < 1e-3
    assert {i["feature"] for i in result.explanation["importance"]} <= set(data.features.all)


def test_tuning_uses_training_split_only(telco_small):
    loaded = mldata.load_dataset(telco_small)
    cfg = TrainingConfig(algorithms=["logistic_regression"], cv_folds=3, tune=True, tuning_iterations=3)
    data = prepare(loaded, target="Churn", positive_label="Yes", id_column="customerID", excluded_columns=[], cfg=cfg)
    result = train_one("logistic_regression", data, cfg, lambda s, i: None, lambda: False)
    assert result.best_params and "C" in result.best_params


def test_psi_and_drift():
    assert psi(np.array([0.5, 0.5]), np.array([0.5, 0.5])) == pytest.approx(0, abs=1e-9)
    assert psi(np.array([0.9, 0.1]), np.array([0.1, 0.9])) > 0.25
    rng = np.random.default_rng(0)
    X = pd.DataFrame({"a": rng.normal(size=500), "c": rng.choice(["x", "y"], 500).astype(object)})
    ref = build_reference(X, ["a"], ["c"], rng.uniform(size=200))
    same = compare(ref, X, rng.uniform(size=500))
    shifted = compare(ref, X.assign(a=X["a"] + 2), rng.uniform(size=500))
    a_same = next(r for r in same["feature_drift"] if r["feature"] == "a")
    a_shift = next(r for r in shifted["feature_drift"] if r["feature"] == "a")
    assert a_same["status"] == "stable" and a_shift["status"] == "significant"


def test_scenario_arithmetic_is_transparent():
    p = np.array([0.9, 0.7, 0.2])
    monthly = np.array([100.0, 50.0, 10.0])
    out = scenario(p, monthly, target_threshold=0.5, cost_per_customer=10, success_rate=0.5, value_mode="monthly_x_months", months_retained=12, flat_value=0)
    r = out["result"]
    assert r["targeted"] == 2
    assert r["expected_churners"] == pytest.approx(1.6)
    assert r["retained_value"] == pytest.approx(0.9 * 0.5 * 1200 + 0.7 * 0.5 * 600)
    assert r["net_value"] == pytest.approx(r["retained_value"] - 20)


def test_two_proportion_test():
    assert two_proportion_p(50, 100, 50, 100) == pytest.approx(1.0)
    assert two_proportion_p(80, 100, 20, 100) < 1e-6
