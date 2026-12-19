<div align="center">

# SignalLab

### Know who is leaving. Understand why.

Explainable customer-churn intelligence: upload customer data, train and compare models,<br>
score every customer, and see exactly which signals drive each prediction.

![Python](https://img.shields.io/badge/Python-3.12+-20231f?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-backend-20231f?style=flat-square&logo=fastapi&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-20231f?style=flat-square&logo=nextdotjs&logoColor=white)
![XGBoost](https://img.shields.io/badge/XGBoost%20·%20scikit--learn-models-b45e43?style=flat-square)
![SHAP](https://img.shields.io/badge/SHAP-explanations-b45e43?style=flat-square)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-20231f?style=flat-square&logo=postgresql&logoColor=white)

</div>

---

## ✦ What it does

| | |
|---|---|
| **Data Studio** | Upload a CSV and get an instant profile: types, missing and invalid values, duplicates, distributions, correlations and a leakage check. |
| **Model Laboratory** | Train Logistic Regression, Random Forest and XGBoost on the same split. Compare ROC-AUC, PR-AUC, recall, precision and calibration, then activate one. |
| **Customer Explorer** | Every customer ranked by churn probability, with filters, sorting and CSV export. |
| **Explainability** | Global feature importance, SHAP summary plots, and a waterfall for any single customer. |
| **Business Insights** | Revenue at risk by segment and an adjustable retention-campaign scenario. |
| **Monitoring** | Prediction history, feature and prediction drift (PSI) and live performance when outcomes are known. |
| **Accounts** | Email sign-in with a private workspace for every user. |

## ✦ Quick start

**Requirements:** Python 3.12+ and Node 20+.

```bash
# 1 · API  (http://localhost:8010)
cd backend
python -m venv .venv && .venv/Scripts/activate      # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn app.main:app --port 8010
```

```bash
# 2 · Web  (http://localhost:3000)
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Open **http://localhost:3000**, create an account, then:

1. **Data Studio** → *Load IBM Telco sample*
2. **Model Laboratory** → *New experiment* → train all three models
3. **Activate** the model you prefer
4. **Overview** → *Generate predictions*

Prefer containers? `docker compose up --build` starts the web app, API and PostgreSQL together.

## ✦ Deploy to Render

The included [`render.yaml`](render.yaml) blueprint creates everything in one step:

| Service | Role |
|---|---|
| `signallab-web` | Public Next.js site; proxies `/api` to the private API |
| `signallab-api` | Private FastAPI service and job worker, with a 10 GB disk |
| `signallab-db` | Managed PostgreSQL 16 |

In Render choose **New → Blueprint**, select this repository and click **Apply**. When the deploy finishes, open the web URL and create the first account.

## ✦ How it works

```
Browser ──► Next.js (signallab-web) ──/api──► FastAPI (signallab-api) ──► PostgreSQL
                                                     │
                                              job worker ──► models · datasets on disk · MLflow
```

**ML pipeline**

1. **Ingest:** explicit type inference; blanks and `NA` become missing values, never zeros.
2. **Guard:** identifiers and high-cardinality text are excluded; leakage candidates are flagged.
3. **Train:** stratified train/test split, K-fold cross-validation and optional randomised search, all on the training split. Preprocessing lives inside a scikit-learn pipeline, so nothing leaks between folds.
4. **Evaluate:** held-out ROC, precision–recall and calibration curves, plus a live threshold trade-off.
5. **Explain:** SHAP values matched to each model (LinearExplainer or TreeSHAP), summed back to the original columns. Additivity is checked on every run.
6. **Serve & monitor:** versioned artifacts, batch scoring, prediction history and PSI drift against the training data.

**Results on the IBM Telco sample** (7,043 customers, held-out test set of 1,409)

| Model | ROC-AUC | PR-AUC | Brier |
|---|:-:|:-:|:-:|
| Logistic Regression | 0.842 | 0.633 | 0.138 |
| Random Forest | 0.841 | 0.654 | 0.137 |
| XGBoost | 0.843 | 0.657 | 0.137 |

## ✦ Security

- Passwords hashed with **scrypt**; sessions use **HttpOnly** cookies, and only token hashes are stored
- Every query is scoped to the signed-in user's workspace, and tests verify that users can't see each other's data
- CSRF header check, sign-in rate limiting and per-user upload limits
- The API has no public address in production and is reachable only through the web app
- Security headers on every page; account deletion removes all of a user's data

## ✦ Configuration

| Variable | Default | Purpose |
|---|---|---|
| `SIGNALLAB_DATABASE_URL` | SQLite file | Database connection (PostgreSQL in production) |
| `SIGNALLAB_ENVIRONMENT` | `development` | `production` enables secure cookies |
| `SIGNALLAB_STORAGE_DIR` | `backend/storage` | Uploaded files and model artifacts |
| `SIGNALLAB_INLINE_JOBS` | `true` | `false` hands jobs to the separate worker |
| `SIGNALLAB_ALLOW_SIGNUPS` | `true` | `false` closes registration |
| `SIGNALLAB_MAX_UPLOAD_MB` | `50` | Upload size limit |
| `API_INTERNAL_URL` | `http://127.0.0.1:8010` | Where the web app forwards `/api` requests |

## ✦ Project structure

```
backend/
  app/api/        REST endpoints (accounts, data, models, predictions, analytics)
  app/ml/         ingestion, profiling, training, evaluation, SHAP, drift, insights
  app/services/   business logic, job runner, MLflow tracking
  app/worker.py   background job worker
  alembic/        database migrations
frontend/
  src/app/        landing page, sign-in and the seven workspace pages
  src/components/ design system and charts (risk spectrum, waterfall, beeswarm)
render.yaml       one-click Render deployment
```

## ✦ Tests

```bash
cd backend  && pytest -q                                     # API, ML pipeline, accounts and isolation
cd frontend && npm test && npx tsc --noEmit && npm run lint
```

<div align="center">
<sub>The sample data is the public IBM Telco Customer Churn dataset.</sub>
</div>

## Walkthrough and local checks

The evaluation notes show where holdout metrics, thresholds, and calibration enter the pipeline. See the [code walkthrough](docs/classification-evaluation.md) and [local verification guide](docs/classification-evaluation-checks.md).

## Where the local demo stores data

The default backend settings use SQLite and a local storage directory. The storage directory has separate dataset and artifact subdirectories. If the tracking URI is empty, the backend uses a SQLite MLflow database under the same storage directory. Keep all three locations together when reproducing a local training run, and use a disposable data directory when checking an upload.

See [backend settings](backend/app/core/config.py) and the [environment template](backend/.env.example) before switching environments or cleaning up local runs.
