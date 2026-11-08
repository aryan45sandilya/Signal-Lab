"""CSV ingestion, schema inference and deterministic cleaning.

Every CSV is read as text first so that type inference is explicit and auditable:
blank strings (e.g. Telco ``TotalCharges``) are recorded as missing rather than
silently coerced, and non-numeric values in numeric columns are reported as invalid.
"""

from __future__ import annotations

import re
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from app.core.errors import ValidationFailed

MISSING_TOKENS = {"", "na", "n/a", "nan", "null", "none", "?", "-"}
NUMERIC_PARSE_THRESHOLD = 0.95
MAX_CATEGORIES = 60

ROLE_PATTERNS: dict[str, list[str]] = {
    "tenure": [r"tenure", r"monthsactive", r"monthssubscribed"],
    "monthly_charges": [r"monthlycharge", r"monthlyfee", r"monthlyrevenue", r"mrr", r"monthlyspend"],
    "total_charges": [r"totalcharge", r"totalrevenue", r"totalspend", r"lifetimevalue"],
    "contract": [r"contract", r"plan(type)?$", r"subscriptiontype"],
    "payment_method": [r"paymentmethod", r"payment"],
}
TARGET_NAME_HINTS = [r"^churn", r"churned$", r"^exited$", r"^cancel", r"attrition"]
ID_NAME_HINTS = [r"customerid$", r"^id$", r"userid$", r"accountid$", r"clientid$", r"_id$"]
POSITIVE_LABEL_HINTS = ["yes", "true", "1", "churned", "churn", "y", "exited", "cancelled", "canceled"]


def _norm(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", name.lower())


@dataclass
class ColumnSchema:
    name: str
    kind: str  # numeric | categorical | identifier | text | constant | empty
    n_missing: int
    n_invalid: int
    invalid_examples: list[str]
    n_unique: int
    note: str | None = None


@dataclass
class LoadedDataset:
    raw: pd.DataFrame  # stripped strings
    missing_mask: pd.DataFrame
    clean: pd.DataFrame  # typed: float for numeric, object (NaN = missing) otherwise
    schema: dict[str, ColumnSchema] = field(default_factory=dict)


def _header(path: Path) -> list[str]:
    import csv

    with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
        return [h.strip() for h in next(csv.reader(f), [])]


def read_csv_text(path: Path) -> pd.DataFrame:
    header = _header(path)
    dupes = sorted({h for h in header if header.count(h) > 1 and h})
    if dupes:
        raise ValidationFailed("Duplicate column names found.", code="invalid_csv", details={"columns": dupes})
    try:
        raw = pd.read_csv(
            path, dtype=str, keep_default_na=False, na_filter=False, encoding_errors="replace", low_memory=False
        )
    except pd.errors.EmptyDataError as exc:
        raise ValidationFailed("The file is empty.", code="empty_dataset") from exc
    except (pd.errors.ParserError, UnicodeDecodeError, ValueError) as exc:
        raise ValidationFailed(f"The file could not be parsed as CSV: {exc}", code="invalid_csv") from exc
    if raw.shape[1] < 2:
        raise ValidationFailed(
            "The CSV must contain at least two columns (features and a target).", code="invalid_csv"
        )
    if raw.shape[0] == 0:
        raise ValidationFailed("The CSV has a header row but no records.", code="empty_dataset")
    blank_headers = [c for c in raw.columns if str(c).strip() == "" or str(c).startswith("Unnamed:")]
    if blank_headers:
        raise ValidationFailed(
            "Some columns have no header name.", code="invalid_csv", details={"columns": blank_headers}
        )
    raw.columns = [str(c).strip() for c in raw.columns]
    if raw.columns.duplicated().any():
        dupes = raw.columns[raw.columns.duplicated()].tolist()
        raise ValidationFailed("Duplicate column names found.", code="invalid_csv", details={"columns": dupes})
    raw = raw.astype(object)
    for col in raw.columns:
        raw[col] = raw[col].map(lambda v: v.strip() if isinstance(v, str) else v)
    return raw


def infer_column(name: str, values: pd.Series, missing: pd.Series) -> tuple[ColumnSchema, pd.Series]:
    n = len(values)
    present = values[~missing]
    n_missing = int(missing.sum())
    if len(present) == 0:
        return ColumnSchema(name, "empty", n_missing, 0, [], 0, "All values are missing."), pd.Series(
            np.nan, index=values.index, dtype=object
        )
    parsed = pd.to_numeric(present, errors="coerce")
    ok_ratio = float(parsed.notna().mean())
    n_unique = int(present.nunique())
    norm = _norm(name)

    if ok_ratio >= NUMERIC_PARSE_THRESHOLD:
        invalid = present[parsed.isna()]
        typed = pd.Series(np.nan, index=values.index, dtype=float)
        typed[~missing] = parsed.astype(float)
        is_int = bool(np.all(np.mod(parsed.dropna(), 1) == 0))
        looks_id = any(re.search(p, norm) for p in ID_NAME_HINTS)
        if looks_id and is_int and n_unique >= 0.98 * len(present):
            kind, note = "identifier", "Unique integer key; treated as an identifier, not a predictive feature."
        elif n_unique <= 1:
            kind, note = "constant", "Single distinct value; carries no information."
        else:
            kind, note = "numeric", None
        return (
            ColumnSchema(name, kind, n_missing, int(len(invalid)), invalid.astype(str).unique()[:5].tolist(), n_unique, note),
            typed,
        )

    typed = values.where(~missing, np.nan).astype(object)
    ratio = n_unique / max(len(present), 1)
    looks_id = any(re.search(p, norm) for p in ID_NAME_HINTS)
    if n_unique <= 1:
        kind, note = "constant", "Single distinct value; carries no information."
    elif (looks_id and ratio > 0.9) or (ratio > 0.98 and n_unique > 50):
        kind, note = "identifier", "Values are (nearly) unique per row; treated as an identifier."
    elif n_unique > MAX_CATEGORIES:
        kind, note = "text", f"{n_unique} distinct values; high-cardinality text is not used as a feature."
    else:
        kind, note = "categorical", None
        if 0 < ok_ratio < NUMERIC_PARSE_THRESHOLD and ok_ratio > 0.5:
            note = f"{ok_ratio:.0%} of values are numeric; mixed column treated as categorical."
    del n
    return ColumnSchema(name, kind, n_missing, 0, [], n_unique, note), typed


def load_dataset(path: Path) -> LoadedDataset:
    raw = read_csv_text(path)
    missing = raw.apply(lambda s: s.map(lambda v: (not isinstance(v, str)) or v.lower() in MISSING_TOKENS))
    clean = pd.DataFrame(index=raw.index)
    schema: dict[str, ColumnSchema] = {}
    for col in raw.columns:
        col_schema, typed = infer_column(col, raw[col], missing[col])
        schema[col] = col_schema
        clean[col] = typed
    return LoadedDataset(raw=raw, missing_mask=missing, clean=clean, schema=schema)


_cache: dict[tuple[str, float], LoadedDataset] = {}
_cache_lock = threading.Lock()


def load_cached(path: str | Path) -> LoadedDataset:
    p = Path(path)
    key = (str(p), p.stat().st_mtime)
    with _cache_lock:
        if key in _cache:
            return _cache[key]
    loaded = load_dataset(p)
    with _cache_lock:
        if len(_cache) > 6:
            _cache.pop(next(iter(_cache)))
        _cache[key] = loaded
    return loaded


# --------------------------------------------------------------------------- config helpers


def suggest_roles(columns: list[str]) -> dict[str, str]:
    roles: dict[str, str] = {}
    for role, patterns in ROLE_PATTERNS.items():
        for col in columns:
            if col in roles.values():
                continue
            if any(re.search(p, _norm(col)) for p in patterns):
                roles[role] = col
                break
    return roles


def suggest_target(loaded: LoadedDataset) -> str | None:
    binary = [c for c, s in loaded.schema.items() if s.n_unique == 2 and s.kind in ("categorical", "numeric")]
    for pattern in TARGET_NAME_HINTS:
        for col in binary:
            if re.search(pattern, _norm(col)):
                return col
    return None


def suggest_id(loaded: LoadedDataset) -> str | None:
    for col, s in loaded.schema.items():
        if s.kind == "identifier":
            return col
    return None


def target_labels(loaded: LoadedDataset, target: str) -> list[str]:
    present = loaded.raw.loc[~loaded.missing_mask[target], target]
    return sorted(present.astype(str).unique().tolist())


def suggest_positive_label(labels: list[str]) -> str | None:
    lowered = {lab.lower(): lab for lab in labels}
    for hint in POSITIVE_LABEL_HINTS:
        if hint in lowered:
            return lowered[hint]
    return labels[-1] if labels else None


def validate_target(loaded: LoadedDataset, target: str, positive_label: str | None) -> str:
    if target not in loaded.schema:
        raise ValidationFailed(f"Target column '{target}' does not exist.", code="missing_target")
    labels = target_labels(loaded, target)
    if len(labels) != 2:
        raise ValidationFailed(
            f"Target column '{target}' must be binary; found {len(labels)} distinct values.",
            code="invalid_target",
            details={"values": labels[:10]},
        )
    pos = positive_label or suggest_positive_label(labels)
    if pos not in labels:
        raise ValidationFailed(
            f"Positive label '{pos}' is not a value of '{target}'.", code="invalid_target", details={"values": labels}
        )
    return pos  # type: ignore[return-value]


def encode_target(loaded: LoadedDataset, target: str, positive_label: str) -> pd.Series:
    """1 = positive (churn), 0 = negative, NaN = missing target."""
    y = (loaded.raw[target].astype(str) == positive_label).astype(float)
    y[loaded.missing_mask[target]] = np.nan
    return y


@dataclass
class FeatureSelection:
    numeric: list[str]
    categorical: list[str]
    excluded: dict[str, str]  # column -> reason

    @property
    def all(self) -> list[str]:
        return self.numeric + self.categorical


def select_features(
    loaded: LoadedDataset,
    target: str | None,
    id_column: str | None,
    excluded_columns: list[str] | None,
) -> FeatureSelection:
    numeric: list[str] = []
    categorical: list[str] = []
    excluded: dict[str, str] = {}
    user_excluded = set(excluded_columns or [])
    for col, s in loaded.schema.items():
        if col == target:
            excluded[col] = "target"
        elif col == id_column:
            excluded[col] = "identifier column"
        elif col in user_excluded:
            excluded[col] = "excluded by user"
        elif s.kind in ("identifier", "text", "constant", "empty"):
            excluded[col] = s.note or s.kind
        elif s.kind == "numeric":
            numeric.append(col)
        else:
            categorical.append(col)
    return FeatureSelection(numeric, categorical, excluded)


def customer_keys(loaded: LoadedDataset, id_column: str | None) -> list[str]:
    if id_column and id_column in loaded.raw.columns:
        keys = loaded.raw[id_column].astype(str).tolist()
    else:
        keys = [f"row-{i + 1}" for i in range(len(loaded.raw))]
    seen: dict[str, int] = {}
    out = []
    for k in keys:
        if k in seen:
            seen[k] += 1
            out.append(f"{k}#{seen[k]}")
        else:
            seen[k] = 1
            out.append(k)
    return out


def jsonable(value: Any) -> Any:
    if isinstance(value, (np.floating,)):
        v = float(value)
        return None if np.isnan(v) or np.isinf(v) else v
    if isinstance(value, float):
        return None if np.isnan(value) or np.isinf(value) else value
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, np.bool_):
        return bool(value)
    if isinstance(value, dict):
        return {str(k): jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, np.ndarray)):
        return [jsonable(v) for v in value]
    if value is pd.NA or value is pd.NaT:
        return None
    return value
