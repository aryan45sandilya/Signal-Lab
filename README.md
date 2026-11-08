# SignalLab

**Find the signals before customers disappear.** SignalLab is an explainable customer-churn platform. It ingests a customer CSV, profiles and validates it, and trains and compares Logistic Regression, Random Forest and XGBoost. It then scores every customer with the model you activate, explains each prediction with SHAP, turns the probabilities into revenue exposure, and monitors drift.

Every number in the app is computed from data you load and models you train. The IBM Telco Customer Churn dataset ships as a clearly labelled **sample**. The landing page reads from `frontend/src/data/landing-snapshot.json`, an exported snapshot of a real training run (see `scripts/export_landing_snapshot.py`) that records its own provenance.

---

## 1. Quick start (local, no Docker)

Requirements: Python 3.12+ (tested on 3.14) and Node 20+ (tested on 24).

```bash
# Backend
cd backend
python -m venv .venv
.venv/Scripts/activate            # Windows (macOS/Linux: source .venv/bin/activate)
pip install -r requirements-dev.txt
uvicorn app.main:app --port 8010  # applies Alembic migrations on start; docs at http://localhost:8010/docs
```

```bash
# Frontend (second terminal)
cd frontend
npm install
cp .env.example .env.local        # API_INTERNAL_URL=http://localhost:8010 (the /api proxy target)
npm run dev                       # http://localhost:3000   (or: npm run build && npm start)
```

Then open **http://localhost:3000**, click **Get started** and create an account (local accounts live in your SQLite file). In the workspace:
1. **Data Studio** → *Load IBM Telco sample* (or upload your own CSV).
2. **Model Laboratory** → *New experiment* → train all three models (about 1 minute on a laptop).
3. Click **Activate** on the model you want to serve.
4. **Overview** → *Generate predictions*. Every page now has data.

> Port 8010 is the local default because 8000 is often taken. Docker Compose uses 8000.

### Docker Compose (PostgreSQL)

```bash
docker compose up --build         # web :3000, api :8000, postgres :5432
```

The sample CSV is part of the API image (`backend/data/sample`). If you cloned without it, download it once:
`curl -L -o backend/data/sample/telco_customer_churn.csv https://raw.githubusercontent.com/IBM/telco-customer-churn-on-icp4d/master/data/Telco-Customer-Churn.csv`

## 2. Deploying to Render

`render.yaml` is a Render Blueprint that creates three resources in one step:

| Resource | Type | Purpose |
|---|---|---|
| `signallab-web` | Web service (public) | Next.js site. Its `/api/*` route proxies to the API over Render's private network |
| `signallab-api` | Private service + 10 GB disk | FastAPI and the job worker (`start.sh`), uploaded CSVs and model artifacts on `/data` |
| `signallab-db` | PostgreSQL 16 | Accounts, datasets, models, predictions |

1. Push this repository to GitHub.
2. In Render: **New → Blueprint**, select the repository, review and **Apply**.
3. Wait for the first deploy, then open the `signallab-web` URL and create the first account.

Approximate cost: about $40/month (web starter, API standard with 2 GB RAM for model training, basic Postgres, 10 GB disk). The region is Singapore; change `region` in `render.yaml` before applying if you prefer another.

To stop new registrations at any time, set `SIGNALLAB_ALLOW_SIGNUPS=false` on `signallab-api`.

## 3. Accounts and security

* **Accounts:** email + password. Passwords are hashed with scrypt and a per-user salt; plain passwords are never stored or logged.
* **Sessions:** a random 256-bit token in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` in production). Only a SHA-256 of the token is stored. Sessions last 30 days; signing out deletes them.
* **Isolation:** every user gets a private workspace and every query is scoped to it. `tests/test_auth.py` signs in as a second user and checks that 16 different routes to another user's data return 404.
* **CSRF:** state-changing requests must carry the `X-SignalLab-Request: 1` header, which other sites cannot send, on top of `SameSite=Lax` cookies.
* **Brute force:** sign-in is limited to 8 attempts per email and 30 per IP every 5 minutes; sign-up to 10 per IP per hour.
* **Limits per user:** 50 MB per upload (enforced while streaming), 250,000 rows per file, 20 datasets, one training experiment and one scoring job at a time.
* **Network:** the API has no public URL in production; only the web service can reach it. API docs (`/docs`) are disabled in production. The site sends `X-Frame-Options`, HSTS, `nosniff`, `Referrer-Policy` and a restrictive `frame-ancestors` policy.
* **Deleting an account** (account menu → Delete account, password required) removes the user, their workspace, every dataset file and model artifact.

## 4. Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `SIGNALLAB_DATABASE_URL` | `sqlite:///backend/storage/signallab.db` | SQLAlchemy URL. Compose sets `postgresql+psycopg2://…` |
| `SIGNALLAB_STORAGE_DIR` | `backend/storage` | Uploaded CSVs, model artifacts, MLflow artifacts |
| `SIGNALLAB_MLFLOW_TRACKING_URI` | *(empty → `sqlite:///<storage>/mlflow.db`)* | Point at a shared MLflow server if you have one |
| `SIGNALLAB_CORS_ORIGINS` | `["http://localhost:3000","http://127.0.0.1:3000"]` | JSON list |
| `SIGNALLAB_MAX_UPLOAD_MB` | `50` | Upload size limit |
| `SIGNALLAB_LOG_LEVEL` | `INFO` | JSON-line structured logs to stdout |
| `SIGNALLAB_ENVIRONMENT` | `development` | `production` turns on Secure cookies and hides `/docs` |
| `SIGNALLAB_INLINE_JOBS` | `true` | `false` leaves jobs queued for the separate worker (`python -m app.worker`) |
| `SIGNALLAB_ALLOW_SIGNUPS` | `true` | `false` closes registration |
| `SIGNALLAB_MAX_ROWS` / `SIGNALLAB_MAX_DATASETS_PER_USER` | `250000` / `20` | Per-user limits |
| `API_INTERNAL_URL` (frontend, runtime) | `http://localhost:8010` | Where the `/api` proxy forwards requests |

No secrets are required for local use. Compose reads `POSTGRES_PASSWORD` (default `signallab`); override it in `.env` for anything shared.

## 5. Implemented features

| Page | What works |
|---|---|
| **01 Landing** | Editorial hero with the risk spectrum, capabilities, the 8-stage pipeline, a real SHAP waterfall, model comparison with ROC curves, a contract-risk preview, an architecture diagram and a CTA. All figures come from the real snapshot. |
| **02 Overview** | KPIs from the latest batch (customers, high/critical counts, predicted vs observed churn, revenue exposed, active model, training time), the **risk spectrum** signature chart with band ledger, risk segmentation, tenure curve (observed vs predicted, toggleable legend), contract / monthly-charge breakdowns, revenue at risk by band, and **Signals worth investigating**. Signals are segments with lift ≥ 1.25×, n ≥ 3% and p < 0.001, with an expandable calculation. There is a 4-step empty state, and a notice when predictions came from a non-active model. |
| **03 Data Studio** | Drag-and-drop upload with real byte progress, validation errors with details, and the sample loader. Profile tab (rows, columns, features, missing cells, duplicates, record-validity bar, target distribution, preprocessing plan). Configure tab: target, positive label, ID, business-role mapping, feature exclusions (react-hook-form + zod) and the workspace **currency**. Columns tab: per-feature inspector with histogram or categories, churn rate by bin, and single-feature AUC. Relationships tab: correlation heatmap, collinearity warning and association ranking. Quality tab: leakage, missing/invalid, duplicates and delete. Raw preview. |
| **04 Model Laboratory** | Experiment form: algorithms, split, seed, CV folds, randomised search (iterations + metric), imbalance handling, duplicate dropping, decision threshold and per-algorithm hyperparameters. Live run log driven by **real stage transitions** from the worker, with cancel. Comparison table (7 held-out metrics, CV mean ± sd, time, best-per-metric marker, activate). ROC, PR and calibration overlays. Interactive threshold slider with confusion matrix and precision/recall/F1 sweep, feature importance, and run metadata including the MLflow run id. |
| **05 Customer Explorer** | Server-side search, risk / contract / tenure / charges / probability filters, an *exclude training rows* toggle, sorting, pagination, column visibility and CSV export of the filtered set. Training rows are flagged. The mobile layout is a compact list. The detail drawer shows probability, band, percentile, model, timestamp, outcome, full profile and the SHAP waterfall with increasing/decreasing factors and a causal disclaimer. |
| **06 Explainability** | Model selector; global mean-\|SHAP\| importance; SHAP beeswarm (colour = value percentile); signed direction with share-pushed-up; individual explanations for any scored customer; a methodology section (what SHAP is, how it is computed here, why it is not causal, limitations). |
| **07 Business Insights** | Totals, a calibration caveat, risk by contract/tenure/payment/charges (predicted and observed), and retention segments (band × contract). The scenario model has adjustable threshold, cost, success rate and value model (monthly × months, or flat CLV). It shows the result, a net-value sweep across thresholds, the full formulas and a "hypothetical" disclaimer. |
| **08 Monitoring** | Active model and version, batch and row volume, prediction history, prediction-distribution PSI, per-feature PSI with distribution comparison, missing-rate comparison, and out-of-sample labelled performance when labels exist (otherwise an explicit "unknown"). Also the model registry and a written list of limitations. |
| **Shell** | Dark ledger sidebar with an animated active indicator, dataset selector, active-model chip, notifications from real job events, a ⌘K/Ctrl+K command palette (pages, actions, live customer/dataset/model search), Alt+1–7 navigation, page transitions and reduced-motion support. |

## 6. Architecture

```
frontend/  Next.js 16 (App Router, TS strict) · Tailwind 4 · Motion · Recharts · lucide · react-hook-form + zod · Inter Tight / Inter
  src/app/            landing (/) and workspace (/app/*) routes
  src/components/ui   primitives: Button, PageHeader, Section, Figure, Tabs, Segmented, Toggle, Drawer, Popover, states…
  src/components/charts  RiskSpectrum (signature), Waterfall, Beeswarm, ImportanceBars, SegmentBars, Heatmap, ConfusionMatrix…
  src/lib             typed API client (api.ts, types.ts), useApi hook, formatters
backend/   FastAPI · Pydantic v2 · SQLAlchemy 2 · Alembic · pandas · scikit-learn · XGBoost · SHAP · MLflow
  app/api/v1/routes.py     REST endpoints (OpenAPI at /docs)
  app/services/            datasets, training_jobs (worker), predictions (worker), analytics, tracking (MLflow), workspace
  app/ml/                  data (ingest/typing), profiling, pipeline, training, evaluation, explain, drift, insights
  app/db/                  models.py (schema), session.py, migrate.py ; alembic/versions/0001_initial_schema.py
```

* **Training is separate from serving.** `POST /models/train` enqueues an experiment on a single-worker thread pool. The worker persists `stage`/`stage_index` for every model, and the UI polls this real job state. Prediction batches run on their own worker.
* **Artifacts.** Each trained pipeline (preprocessor + estimator, SHAP background sample, train/test customer keys) is a versioned joblib file in `storage/artifacts`. The database stores only its path.
* **Reproducibility.** Every model version records its dataset version and SHA-256, full config, parameters and MLflow run id. Every prediction batch records its model version and dataset version.
* **Redis is not used.** One API process with in-process workers is enough for this workload. If the process restarts mid-job, the job is marked *failed (interrupted)* rather than left "running".

## 7. Database schema

| Table | Key columns |
|---|---|
| `users` | id, email (unique), display_name, password_hash (scrypt), last_login_at |
| `auth_sessions` | id, user_id → users, token_hash (SHA-256, unique), created_at, expires_at, user_agent |
| `workspaces` | id, name, owner_id → users, risk_thresholds (JSON), currency (ISO 4217, default `USD`) |
| `datasets` | id, workspace_id → workspaces, name, description, is_sample |
| `dataset_versions` | id, dataset_id → datasets, version (unique per dataset), original_filename, storage_path, sha256, size, n_rows, n_columns, target_column, positive_label, id_column, excluded_columns, column_roles |
| `dataset_profiles` | id, dataset_version_id → dataset_versions (unique), profile (JSON) |
| `experiments` | id, workspace_id, dataset_version_id, name, status, config (JSON), cancel_requested, mlflow_experiment_id, error, started/completed_at |
| `model_versions` | id, workspace_id, experiment_id, dataset_version_id, algorithm, version (unique per workspace+algorithm), status, stage, stage_index/count, params, best_params, decision_threshold, artifact_path, mlflow_run_id, training_duration_s, evaluation (JSON: curves, CV, SHAP summary, drift reference), error, is_active |
| `model_metrics` | id, model_version_id, name, split (`test`/`cv_mean`/`cv_std`), value. Unique (model, name, split) |
| `prediction_batches` | id, workspace_id, model_version_id, dataset_version_id, status, n_rows, n_in_training, summary, error |
| `customer_predictions` | id, batch_id, customer_key (unique per batch), row_index, probability, actual_label, in_training_set, tenure, monthly_charges, total_charges, contract, payment_method. Index (batch_id, probability) |
| `prediction_explanations` | id, customer_prediction_id (unique), base_value, output_space, contributions (JSON). Computed on demand, then cached |
| `monitoring_snapshots` | id, batch_id (unique), model_version_id, feature_drift, prediction_drift, missing_rates, performance |
| `notifications` | id, workspace_id, kind, title, body, link, read |

All tables have primary keys, foreign keys with `ON DELETE CASCADE`, and created/updated timestamps where relevant. Only mapped business attributes are copied into `customer_predictions`; the full row is read from the stored CSV when a detail view needs it.

## 8. API (prefix `/api/v1`, interactive docs at `/docs`)

| Method & path | Purpose |
|---|---|
| `GET /health` | Liveness + DB check (no sign-in needed) |
| `POST /auth/signup` · `POST /auth/login` · `POST /auth/logout` · `GET /auth/me` | Accounts and sessions |
| `POST /auth/delete-account` | Delete the signed-in account and all of its data (password required) |
| `GET /workspace` · `PUT /workspace/thresholds` | Workspace, user, active model, datasets, supported currencies · update risk thresholds (validated medium < high < critical) |
| `PUT /workspace/currency` | Set the currency label (`USD`, `EUR`, `GBP`, `INR`, `JPY`, `CNY`, `CAD`, `AUD`, `SGD`, `AED`, `CHF`, `BRL`, `ZAR`) |
| `GET /notifications` · `POST /notifications/read` | Job activity feed |
| `GET /search?q=` | Command-palette search |
| `POST /datasets/upload` (multipart `file`, `name`) | Validate, store, infer schema, profile |
| `POST /datasets/sample` | Load the IBM Telco sample (idempotent) |
| `GET /datasets` · `GET /datasets/{id}` · `DELETE /datasets/{id}` | List / get / delete |
| `GET /datasets/{id}/profile` · `GET /datasets/{id}/preview` | Profile JSON · raw rows |
| `PUT /datasets/{id}/config` | Target, positive label, ID, exclusions, business roles (triggers re-profile) |
| `POST /models/train` | Launch an experiment (202) |
| `GET /models/experiments` · `GET /models/experiments/{id}` · `POST …/{id}/cancel` | Experiment log with per-model stage progress |
| `GET /models?status=` · `GET /models/{id}/metrics` · `POST /models/{id}/activate` | Versions · full evaluation · select for inference |
| `POST /predictions` · `GET /predictions` · `GET /predictions/{id}` | Score a dataset with a model (202) · history |
| `GET /customers` | Paginated, filterable, sortable scored customers |
| `GET /customers/export.csv` | CSV of the filtered set |
| `GET /customers/{id}` · `GET /customers/{id}/explanation` | Detail · SHAP decomposition |
| `GET /overview` · `GET /insights` · `POST /insights/scenario` | Analytics |
| `GET /explainability/global?model_id=` | Global SHAP summary |
| `GET /monitoring/overview?batch_id=` | Drift, history, performance |

Every route except `/health` and `/auth/signup|login` requires a signed-in session. Errors use one envelope: `{"error": {"code", "message", "details"}}`. Codes include `invalid_csv`, `empty_dataset`, `unsupported_file`, `missing_target`, `invalid_target`, `no_active_model`, `model_not_ready`, `missing_artifact`, `invalid_prediction_payload` (with `missing_columns`), `no_predictions`, `not_authenticated`, `invalid_credentials`, `email_taken`, `too_many_attempts`, `csrf_failed`, `quota_exceeded`, `too_many_rows`, `file_too_large` and `backend_unavailable`.

## 9. ML pipeline

1. **Ingestion.** The CSV is read as text. Duplicate or blank headers, an empty file and single-column files are rejected.
2. **Schema inference.** A column is numeric if at least 95% of its non-missing values parse as numbers; values that don't parse are counted as *invalid* and listed. Unique keys become *identifiers*. Columns with more than 60 categories are high-cardinality *text*. Constant and empty columns are excluded. Blank strings and `NA/null/?` are treated as missing, so the 11 blank Telco `TotalCharges` values become missing, not zero.
3. **Profiling.** Missingness, duplicates (full-row and ID), distributions, churn rate by bin/category, point-biserial r and Cramér's V, a correlation matrix and collinear pairs (|r| ≥ 0.8).
4. **Leakage inspection.** A single-feature AUC of 0.95 or more is flagged *high*. Outcome-like column names (cancel, churn, termination…) are flagged *review*. The user decides what to exclude.
5. **Cleaning.** Nothing is dropped silently. Missing-target rows are excluded and counted. Duplicate dropping is opt-in per experiment and recorded.
6. **Split.** Stratified train/test split (default 80/20, seeded).
7. **Preprocessing inside the pipeline.** Median imputation (plus standardisation for LR only) for numeric features, and constant `__missing__` imputation with one-hot encoding (`handle_unknown="ignore"`) for categorical ones. It is all a `sklearn.Pipeline`, so every CV fold refits it and no information leaks across folds.
8. **CV / tuning.** `StratifiedKFold` cross-validation on the training split. Optional `RandomizedSearchCV`, optimising PR-AUC by default. **The test split is never used for tuning.**
9. **Imbalance.** `none` (default; keeps probabilities calibrated, which the revenue maths needs) or class weights (`balanced`, `balanced_subsample`, `scale_pos_weight`).
10. **Evaluation on the held-out test set.** ROC-AUC, PR-AUC, accuracy, precision, recall, F1, Brier, log-loss, confusion matrix at the chosen threshold, a threshold sweep from 0.05 to 0.95, ROC/PR curves and a 10-bin quantile calibration curve.
11. **Explainability.** LR uses `shap.LinearExplainer` with an independent masker over 200 training rows (log-odds). RF uses `shap.TreeExplainer` (probability). XGBoost uses its native TreeSHAP, `pred_contribs`, which is the same algorithm (log-odds). One-hot columns are summed to their source feature. Additivity is verified on every training run (`additivity_max_error`, < 1e-3 in tests).
12. **Registration.** A joblib artifact, metric rows, the evaluation JSON, an MLflow run (params, metrics, tags, `evaluation_summary.json`) and a drift reference (training deciles and category shares, plus the test prediction distribution).
13. **Serving.** A batch scores every row with the selected version. Customers that were in the training split are flagged, because their scores are in-sample.
14. **Monitoring.** PSI per feature and for predictions, plus missing rates. Performance is computed only on labelled rows that were **not** used for training.

Results on the IBM Telco sample (seed 42, 5-fold CV, default parameters, held-out n = 1,409):

| Model | ROC-AUC | PR-AUC | Recall@0.5 | Precision@0.5 | Brier | Train time |
|---|---|---|---|---|---|---|
| Logistic Regression | 0.842 | 0.633 | 0.559 | 0.657 | 0.138 | 1.6 s |
| Random Forest | 0.841 | 0.654 | 0.519 | 0.674 | 0.137 | 50 s* |
| XGBoost | 0.843 | 0.657 | 0.532 | 0.663 | 0.137 | 11.5 s |

\*Most of the Random Forest time is exact TreeSHAP on 600 test rows.

## 10. Tests

```bash
cd backend && pytest -q        # 40 tests: accounts, isolation, CSRF, limits, worker,: ingestion, profiling, leakage, 3× training + SHAP additivity, tuning, drift, scenario, full API flow
cd frontend && npm test        # 13 tests: risk logic, formatting, API client errors, RiskSpectrum, ConfusionMatrix, interactive primitives
cd frontend && npx tsc --noEmit && npm run lint && npm run build
```

CI (`.github/workflows/ci.yml`) runs the backend tests, applies the migrations to a PostgreSQL service, and runs frontend typecheck, lint, tests and build.

## 11. Known limitations

* **No password reset by email yet.** Users who forget their password cannot recover the account without an administrator (there is no email provider configured).
* **One API instance.** The rate limiter is in memory and the disk attaches to one service, so the API runs as a single instance. Scaling out would need shared storage (S3/R2) and a shared rate limiter.
* **No calendar trend.** The Telco data has no dates, so the overview shows churn by tenure month and says so. Other datasets with a date column don't get a time trend either yet.
* **One job runs at a time across all users.** Jobs queue in the database and a single worker process runs them in order (scoring before training). Busy periods mean waiting in the queue. Jobs interrupted by a restart are marked failed and can be re-run.
* **SHAP for individual customers is computed on demand** (about 50 ms for XGBoost and LR, slower for large RFs), then cached. Global summaries use up to 600 test rows.
* **Dataset versions.** Each upload creates a new dataset (version 1). Editing the configuration updates that version's metadata instead of creating a new version, and the configuration a model used is copied into its experiment record.
* **Uploads are held in memory for profiling**, so files near the 50 MB limit need a few hundred MB of RAM.
* **The Render deployment and Docker images have not been run yet** (Docker isn't installed on the development machine). Local runs and tests use SQLite; CI applies the migrations to PostgreSQL.
* The landing page shows a static snapshot. Regenerate it with `python scripts/export_landing_snapshot.py` after retraining.

* **Currency is a label, not a conversion.** Data Studio → Configure sets one currency for the whole workspace. It changes the symbol and number format (₹ uses lakh/crore grouping), never the amounts, and it applies to every dataset in the workspace. The IBM Telco sample is in US dollars.

## 12. Not yet built

* Password reset and email verification (needs an email provider).
* Team workspaces with invitations and roles.
* Scoring a single customer from a JSON payload (only batch scoring of an uploaded dataset exists).
* Drift alerts and scheduled re-scoring.
* Browser end-to-end tests (Playwright). Frontend tests are component and unit tests.
