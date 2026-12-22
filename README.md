# PhishCatcher

**Real-time intelligent phishing detection & browser protection** - Batch D2 major project
(Srija Avunuri, Savitha, Sama Bharath Reddy, Rasakonda Uday; guide: P. Laxmi Prasanna).

PhishCatcher implements the stacked ensemble from *“Website Phishing Attack Detection Using Innovative
Meta Learning-Based Ensemble Approach”* (Naseeb et al., IEEE Access 13, 2025,
doi:10.1109/ACCESS.2025.3610961) and extends it into a working product: a Flask web app, a Chrome
extension, risk levels with confidence, per-indicator explanations, reputation checks, a verified-sample
retraining loop and adversarial robustness testing.

---

## Contents
1. [Features](#features) · 2. [Results](#results-measured-by-this-project) · 3. [Technology stack](#technology-stack) ·
4. [Architecture](#architecture) · 5. [Installation](#installation) · 6. [Running](#running-the-application) ·
7. [Usage](#usage) · 8. [Chrome extension](#chrome-extension) · 9. [API](#api-documentation) ·
10. [Project structure](#project-structure) · 11. [Testing](#testing) · 12. [Sources, assumptions & decisions](#sources-assumptions--engineering-decisions) ·
13. [Troubleshooting](#troubleshooting) · 14. [Future enhancements](#future-enhancements)

---

## Features

| Area | What it does |
|---|---|
| **Scan a URL** | Fetches the page (SSRF-safe), extracts the paper's 48 features, runs the ensemble, adds risk & reputation signals and explains the verdict. Animated pipeline, risk gauge, PDF report. |
| **Ensemble model** | ANN (512-256-128-128, BatchNorm, 30% dropout, Adam, ≤150 epochs, batch 64) + Bagging KNN (10 × K=7, Euclidean) → Logistic Regression meta-learner, with SMOTE, standardisation and median imputation. Keras/TensorFlow; scikit-learn MLP fallback. |
| **Risk levels** | Safe / Suspicious / High Risk / Critical on a 0-100 score, with model confidence. |
| **Explainable detection** | Sampled Shapley contributions per indicator; they always add up to the site's score difference from a typical legitimate site. |
| **Reputation verification** | Domain age (RDAP), TLS certificate trust, DNS, admin allow/block lists, optional Google Safe Browsing. |
| **Chrome extension (MV3)** | Scores every page using the live DOM, toolbar badge, popup with reasons, full-screen warning for risky pages, API-key auth. |
| **History** | Live search, risk/source/date filters, sorting, pagination, delete, CSV export. |
| **Batch scan** | Upload .txt/.csv of up to 50 URLs; background processing with live progress. |
| **Dashboard** | Threat KPIs, risk distribution, scans-per-day chart (7/30/90 d), most-flagged domains, activity feed. |
| **Feedback → retraining** | Users report wrong verdicts; admins approve them into verified samples that are merged into the next training run. |
| **Model management** | Train new versions in the background (choose dataset, backend, epochs, 10-fold CV), compare metrics, activate, delete, export metrics CSV, upload validated datasets. |
| **Adversarial testing** | Generates 10 evasive variants of a URL (look-alike domains, `@` masking, IP host, obfuscated path…) and reports which evade detection. |
| **Accounts** | Registration, login, roles (user/admin), password change, API keys (hashed), notifications, user administration. |
| **UI/UX** | Tailwind design system with light/dark themes, GSAP + ScrollTrigger animations, Lenis smooth scroll, three.js hero, micro-interactions, reduced-motion support, responsive down to 360 px. |

## Results (measured by this project)

Trained with the paper's configuration on the cited dataset (10,000 sites, stratified 80/20 split,
random_state 42, Keras backend). These numbers come from `flask train` on this machine; your run may
differ slightly.

| Model | Accuracy | Precision | Recall | F1 | AUC | Paper reported acc. |
|---|---|---|---|---|---|---|
| **Stacked ensemble** | **97.55%** | 97.50% | 97.60% | 97.55% | 0.9966 | 97.20% |
| ANN | 97.50% | 97.31% | 97.70% | 97.50% | 0.9969 | 96.72% |
| Bagging KNN | 96.00% | 95.63% | 96.40% | 96.02% | 0.9893 | 95.41% |
| Linear SVM | 95.30% | 94.41% | 96.30% | 95.35% | 0.9865 | 94.88% |
| Logistic Regression | 95.20% | 94.49% | 96.00% | 95.24% | 0.9869 | 92.00% |

10-fold cross-validation of the stacked model (`flask train --cv10`): accuracy **97.54% ± 0.75%**
(95% CI 97.08-98.00%); the paper reports 96.12% ± 0.36%.

**Real-world check** (performed during development, not part of the test set): 16 popular legitimate
sites (Google, GitHub, Microsoft login, PayPal sign-in, SBI, HDFC, IRCTC, LinkedIn…) were all rated
**Safe** after the HTTPS drift correction described below; before it, 3 of 16 were false positives.
Recall on live phishing sites was not measured - no live phishing feed was used.

## Technology stack

| Layer | Technology |
|---|---|
| Backend | Python 3.11, Flask 3, Flask-SQLAlchemy (SQLite by default), Flask-Login, Flask-WTF (CSRF) |
| ML | scikit-learn, imbalanced-learn (SMOTE), TensorFlow/Keras (ANN), pandas, NumPy, joblib |
| Extraction | requests, BeautifulSoup, tldextract (offline public-suffix list) |
| Reports | ReportLab (PDF), CSV |
| Frontend | HTML5, Jinja2, Tailwind CSS 3, vanilla JS modules, GSAP + ScrollTrigger, Lenis, three.js |
| Extension | Chrome Manifest V3, service worker, Shadow-DOM warning overlay |
| Testing | pytest (62 tests), Playwright (browser E2E, dev only) |

## Architecture

```
Browser / Chrome extension
        │  HTML pages (Jinja) · JSON (fetch + CSRF) · /api/v1 (API key)
        ▼
Flask blueprints ── main · auth · scans · api · extension_api · admin
        │
Services ── scanner ─┬─ fetcher (SSRF-safe)          ┐
                     ├─ ml.features (48 features)     │ one scan
                     ├─ ml.registry → ensemble model  │
                     ├─ enrichment (RDAP/TLS/DNS/SB)  │
                     ├─ reputation (allow/block)      │
                     ├─ risk (score & level)          │
                     └─ explain (Shapley)             ┘
          training_jobs · batch · adversarial · reports · stats · activity
        │
SQLAlchemy models ── users · api_keys · scans · batch_jobs · feedback · verified_samples
                     reputation_entries · model_versions · training_datasets
                     adversarial_runs · activity_logs · notifications
        │
SQLite (instance/phishcatcher.db) + model artifacts (instance/models/*.joblib)
```

**Database relationships:** a user has many scans, API keys, feedback and notifications; a scan belongs
to a user, optionally a batch job and the model version that scored it; feedback links a user to a scan
(one per user per scan); approved feedback creates a verified sample, which records the model version
that first used it.

## Installation

Requirements: Python 3.11+ (3.11 tested), pip; Node 18+ only if you want to rebuild CSS.

```powershell
cd PhishCatcher
python -m venv .venv
.\.venv\Scripts\activate            # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt     # TensorFlow is ~400 MB; remove tensorflow-cpu to use the sklearn ANN
copy .env.example .env              # macOS/Linux: cp .env.example .env
python -c "import secrets; print(secrets.token_hex(32))"   # paste into SECRET_KEY in .env
```

The built CSS (`app/static/css/app.css`) and vendored JS (`app/static/vendor/`) are committed, so Node is
not needed to run the app. To change styles:

```powershell
npm install
npm run build        # copies GSAP/Lenis/three.js into static/vendor and builds Tailwind
npm run watch:css    # while editing templates
```

### Environment setup
All settings live in `.env` (see `.env.example`): `SECRET_KEY` (required), `DATABASE_URL`, ML settings
(`ANN_BACKEND`, `ANN_EPOCHS`…), scanning (`FETCH_TIMEOUT`, `ENRICHMENT_ENABLED`, `ALLOW_PRIVATE_FETCH`),
`SAFE_BROWSING_API_KEY` (optional), risk thresholds, `HTTPS_DRIFT_CORRECTION`, `URL_ONLY_CAP` and rate limits.

### Database setup
```powershell
flask --app run init-db          # tables are also created automatically on start
flask --app run create-admin     # prompts for email, name and password
```

### Dataset and model
The dataset is included at `data/raw/Phishing_Legitimate_full.arff`. To re-download and checksum it:
`flask --app run fetch-dataset`. Then train:

```powershell
flask --app run train            # paper configuration, ~2 min on a laptop CPU
flask --app run train --cv10     # also 10-fold cross-validation (~25 min)
```

The first successful model becomes active automatically. This installation already contains two trained
versions (v2 active).

## Running the application

```powershell
python run.py                    # http://127.0.0.1:5000
```
Production: set `FLASK_ENV_NAME=production`, `SESSION_COOKIE_SECURE=true`, serve behind HTTPS with a
WSGI server (e.g. `waitress-serve --port 8000 run:app`). Background jobs run in threads, so use a single
process.

## Usage

1. Register (or sign in as the admin you created).
2. **Scan URL** → paste a link → read the verdict, reasons and reputation signals; download the PDF.
3. **History** to search/filter/export; **Batch scan** for lists.
4. Report wrong verdicts from any result; admins review them under **Admin → Feedback**.
5. Admins: **Models** (train/activate/compare), **Verified samples**, **Reputation**, **Adversarial tests**, **Users**.

## Chrome extension

1. Download from the **Extension** page (or use the `extension/` folder).
2. `chrome://extensions` → Developer mode → **Load unpacked** → select the folder.
3. Create a key under **Settings → API keys**, open the extension's options, enter the server URL
   (e.g. `http://127.0.0.1:5000`) and the key, click **Test connection**, then **Save**.

The extension sends the page URL and rendered HTML (≤ 900 KB) only to your server. Verdicts are cached
for 10 minutes per URL; “Proceed anyway” is remembered for the browser session.

## API documentation

Web API (session cookie + `X-CSRFToken` header; JSON responses `{"ok": true, ...}` or `{"ok": false, "error": "...", "field": "..."}`):

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/scans` | `{"url"}` → full scan result (201) |
| GET | `/api/scans` | List: `q, level (repeatable), source, from, to, sort, page, per_page, scope=all (admin)` |
| GET / DELETE | `/api/scans/<id>` | Get / delete a scan |
| POST | `/api/scans/<id>/feedback` | `{"verdict": "phishing"|"legitimate", "comment"}` |
| POST | `/api/batches` | multipart `file` (.txt/.csv) → job (202) |
| GET | `/api/batches/<id>` | Batch progress |
| GET | `/api/stats/dashboard?days=7..90` | Dashboard aggregates |
| GET / POST | `/api/notifications`, `/api/notifications/read` | Notifications |
| POST / DELETE | `/api/keys`, `/api/keys/<id>` | Create (key shown once) / revoke API key |

Extension API (header `X-API-Key: pc_…`, no CSRF):

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/ping` | Validate key, return user and model version |
| POST | `/api/v1/scan` | `{"url", "html"?, "final_url"?}` → compact result with reasons and `report_url` |

Admin API (`/admin/api/...`, admin session): `POST models/train`, `GET models/<id>`, `POST models/<id>/activate`,
`DELETE models/<id>`, `POST datasets` (multipart), `DELETE datasets/<id>`, `PATCH feedback/<id>`
`{"status"}`, `POST samples`, `DELETE samples/<id>`, `POST|PATCH|DELETE reputation[/<id>]`,
`PATCH|DELETE users/<id>`, `POST adversarial`, `DELETE adversarial/<id>`. CSV: `GET /admin/models/<id>/metrics.csv`,
`GET /scans/export.csv`; PDF: `GET /scans/<id>/report.pdf`.

Rate limits: scans and batches 30/min per user, login/register 10/min (configurable). Errors: 401 unauthenticated,
403 forbidden, 404 not found / not yours, 409 conflict, 413 too large, 422 validation, 429 rate limited, 503 no active model.

## Project structure

```
PhishCatcher/
├── app/
│   ├── __init__.py            app factory, security headers, error handlers, logging
│   ├── cli.py                 init-db, create-admin, fetch-dataset, train
│   ├── extensions.py  forms.py
│   ├── ml/                    features.py (48 features) · dataset.py · estimators.py (paper models)
│   │                          training.py (evaluation) · registry.py (active model)
│   ├── models/                SQLAlchemy models
│   ├── routes/                main · auth · scans · api · extension_api · admin
│   ├── services/              scanner · fetcher · enrichment · reputation · risk · explain
│   │                          training_jobs · batch · adversarial · reports · stats · activity
│   ├── utils/                 urls · security (admin/API-key/rate limit) · filters
│   ├── templates/             base · layouts/ · components/ · pages/ (+ auth/, admin/)
│   └── static/                css/ (input.css → app.css) · js/ (modules + components/) · vendor/ · images/
├── extension/                 Chrome MV3 extension
├── data/raw/                  paper dataset (ARFF)
├── tests/                     pytest suite
├── scripts/copy-vendor.mjs    vendor-copy script for npm run build
├── config.py  run.py  requirements*.txt  package.json  tailwind.config.js  .env.example
└── instance/                  (git-ignored) database, model artifacts, uploads, logs
```

## Testing

```powershell
pytest                      # 62 tests: features, auth, scans, batch, extension API, admin, training, security, risk
```
Tests train a small scikit-learn model on 1,500 dataset rows and mock network fetches, so they run
offline in about 20 seconds. During development the UI was also exercised in Microsoft Edge via Playwright
(every page at 360/768/1440 px in light and dark themes, console-error and horizontal-overflow checks,
real scans, and the extension loaded unpacked showing its warning on a local fake login page).

## Sources, assumptions & engineering decisions

**From the base paper:** model architectures and hyper-parameters, SMOTE, imputation and
standardisation, 80/20 split, 10-fold CV, LR/SVM baselines, ablation, dataset choice (ref. [28]).

**From the project documents (features PDF, Review-1 PPT):** Chrome extension, Safe/Suspicious/High
Risk/Critical with confidence, explanations, reputation layer, SSL/DNS/domain signals, dataset
updating & retraining, adversarial testing, AUC + latency metrics, SQLite.

**Decisions and deviations (all documented in code):**
- **Flask instead of FastAPI.** The features PDF suggests FastAPI; the implementation brief required Flask.
- **Dataset date.** The paper describes 2019-2024 data, but its cited dataset is Tan (2018) on Mendeley/Kaggle; that dataset is used.
- **Early stopping** (patience 15 on validation loss, best weights restored) caps the paper's 150 epochs.
- **HTTPS drift correction (`HTTPS_DRIFT_CORRECTION`, on by default).** 99.6% of legitimate and 98.1% of phishing pages in the dataset use plain HTTP, so the model learned HTTPS as a phishing signal. That made 3 of 16 real legitimate sites false positives. At inference `NoHttps` is fed at its training-majority value; plain HTTP instead adds +8 in the risk layer. Measured cost on the held-out test set: accuracy 97.55% → 97.45%.
- **URL-only cap (`URL_ONLY_CAP`).** If the page cannot be fetched, page features are imputed and the model alone cannot rate above Suspicious (URL-only scoring of real legitimate sites was ~0.9 phishing probability). Blocklist and Safe Browsing can still raise it.
- **Risk score** = phishing probability × 100, plus small fixed adjustments: domain < 30 days +12, < 180 days +5, untrusted TLS +10, no DNS +5, plain HTTP +8; blocklist ≥ 97, Safe Browsing ≥ 95, allowlist ≤ 10. Thresholds 35/60/85 are configurable. These are engineering choices, not learned values.
- **Explanations** use sampled Shapley values (12 antithetic permutation pairs) against a “typical legitimate site” baseline; they are deterministic per input.
- **Live feature extraction** re-implements the dataset's 48 features; rule thresholds (RT features) were verified against the data. Static HTML is used server-side; the extension supplies the rendered DOM.
- Polynomial-feature/PCA analysis mentioned in the paper's EDA is not part of the deployed model, since the paper does not specify it as a model stage.

## Troubleshooting

| Problem | Fix |
|---|---|
| `SECRET_KEY is not set` | Copy `.env.example` to `.env` and set a random `SECRET_KEY`. |
| “No trained model is active yet” | `flask --app run train`, or Admin → Models → Train / Activate. |
| TensorFlow fails to install | Remove `tensorflow-cpu` from requirements; the ANN falls back to scikit-learn (`ANN_BACKEND=sklearn`). |
| Scans say “resolves to a private address” | SSRF protection. For lab testing on a LAN set `ALLOW_PRIVATE_FETCH=true` (never in production). |
| Slow scans | RDAP/TLS lookups need internet; set `ENRICHMENT_ENABLED=false` offline. |
| Extension “Cannot reach server” | Check the server URL (no trailing slash) and that `python run.py` is running; regenerate the key if revoked. |
| Styles look unstyled | `app/static/css/app.css` missing → `npm install && npm run build`. |
| “database is locked” | Use one server process; SQLite runs in WAL mode with a 15 s busy timeout. |

## Future enhancements
- Deep feature learning on raw URLs/HTML (CNN/Transformer), as proposed in the paper's future work.
- Headless-browser (Playwright) extraction for script-heavy pages in server-side scans.
- ONNX export for in-browser inference.
- Adversarial training with the variants produced by the robustness tester.
- Retraining on a modern labelled dataset to remove the HTTPS-era drift instead of correcting for it.
- Task queue (Celery/RQ) and PostgreSQL for multi-process deployments.
