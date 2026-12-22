# PhishCatcher — Complete Setup Guide

Welcome to **PhishCatcher**. You can run this project in **two ways**:

1. **Browser Extension Only (Fastest — No Python or server needed):** Load the `extension/` folder directly into Chrome or Microsoft Edge. The trained stacked ensemble model (`v2.20261007`) is already bundled inside `extension/model/`.
2. **Full Web Application + Extension Sync:** Run the Python/Flask backend locally (for multi-user accounts, server-side model retraining, database persistence, and optional Hybrid/Server-first extension sync).

---

## Part 1: Browser Extension Setup (Standalone Mode)

Use this option if you just want the complete PhishCatcher suite inside Chrome or Microsoft Edge with **zero backend setup**.

### Step 1 — Get the Project Folder
- Clone the repository or unzip the shared PhishCatcher folder to a permanent location on your computer (do not delete or move the folder after loading it in the browser).
- Verify that these files exist inside `extension/`:
  - `extension/manifest.json`
  - `extension/model/model-meta.json`
  - `extension/model/model-weights.bin`

### Step 2 — Load the Extension in Chrome or Edge
1. Open your browser and go to:
   - **Google Chrome:** `chrome://extensions`
   - **Microsoft Edge:** `edge://extensions`
2. Turn **ON** the **Developer mode** toggle (top-right in Chrome, left sidebar in Edge).
3. Click **Load unpacked**.
4. Browse to the project folder and select the **`extension`** subfolder (e.g., `...\PhishCatcher\extension`).
5. Pin **PhishCatcher** to your browser toolbar from the Extensions puzzle-piece icon.

### Step 3 — Start Using PhishCatcher
On installation, the full **PhishCatcher Dashboard** (`app.html#dashboard`) opens automatically. You can access everything from:
- **Toolbar Popup:** Shows the current tab's risk score (`0–100`), confidence, top Shapley reasons, quick **Allowlist / Blocklist** buttons, **Re-scan page**, **Open Dashboard**, and **Side Panel**.
- **Side Panel:** Opens the full PhishCatcher interface alongside any webpage you are browsing.
- **Full-Page App (`app.html`):** Includes:
  - **Dashboard:** Threat KPIs, risk distribution bar, 7/30/90-day scan chart, top flagged domains, recent scans, and activity feed.
  - **Scan URL:** Paste any URL (or click the built-in **Legitimate examples** / **Phishing demos** chips) to run the 8-stage pipeline and view the risk gauge, Shapley explanations, RDAP/DNS/Safe Browsing details, and all 48 extracted features.
  - **History:** Search, filter by risk/source/date, sort, delete, and export CSV.
  - **Batch Scan:** Upload `.txt`/`.csv` files or paste up to 50 URLs (or click **Load sample URLs**).
  - **Reputation Lists:** Manage custom Allowlist and Blocklist domains.
  - **Feedback & Verified Samples:** Review flagged verdicts and export verified 48-feature samples as CSV.
  - **Adversarial Tests:** Generate 10 evasive URL variants of any URL and measure ensemble detection rate.
  - **Models & Research:** View evaluation metrics, confusion matrix, ROC curve, feature importance, and ANN training curve.
  - **Settings & Sync:** Switch between Standalone/Hybrid/Server modes, adjust warning thresholds, add an optional Google Safe Browsing API key, toggle Light/Dark theme, or export a JSON backup.

> **Important:** Whenever you update files inside `extension/`, go to `chrome://extensions` (or `edge://extensions`) and click the **Reload** (`↻`) button on the PhishCatcher card.

---

## Part 2: Full Web Application Setup (Flask Backend)

Use this option if you want to run the Flask web server, create user/admin accounts, or train new model versions.

### Prerequisites
- **Python 3.11+** (Python 3.11 tested)
- **pip** (comes with Python)
- **Node.js 18+** *(optional — only needed if you edit CSS templates and want to rebuild Tailwind CSS)*

### Step 1 — Open Terminal in the Project Root
```powershell
cd PhishCatcher
```

### Step 2 — Create and Activate a Virtual Environment
**Windows (PowerShell):**
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```
*(If PowerShell blocks script activation, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, or use `.\.venv\Scripts\activate.bat` in Command Prompt.)*

**macOS / Linux:**
```bash
python3 -m venv .venv
source .venv/bin/activate
```

### Step 3 — Install Python Dependencies
```bash
pip install -r requirements.txt
```
> **Note:** `requirements.txt` includes `tensorflow-cpu` (~400 MB) for the Keras ANN backend. If you prefer a lighter install, you can remove `tensorflow-cpu` and set `ANN_BACKEND=sklearn` in `.env` to use scikit-learn's `MLPClassifier` fallback.

### Step 4 — Create `.env` Configuration
1. Copy `.env.example` to `.env`:
   - **Windows PowerShell:** `copy .env.example .env`
   - **macOS / Linux:** `cp .env.example .env`
2. Generate a secure `SECRET_KEY`:
   ```bash
   python -c "import secrets; print(secrets.token_hex(32))"
   ```
3. Open `.env` in a text editor and paste the generated string after `SECRET_KEY=`.
4. *(Optional)* Add a `SAFE_BROWSING_API_KEY=` if you want Google Safe Browsing v4 lookups on the server.

### Step 5 — Initialize the Database & Create an Admin User
Tables are created automatically on app start, or you can initialize them explicitly and create your admin account:
```bash
flask --app run init-db
flask --app run create-admin
```
Follow the prompts to enter the admin **email**, **name**, and **password** (at least 8 characters).

### Step 6 — Dataset & Model Training *(Optional if `instance/models/` already exists)*
The dataset (`data/raw/Phishing_Legitimate_full.arff`) is already included. If you want to verify/re-download it or train a fresh model:
```bash
# Optional: re-download and SHA-256 verify dataset
flask --app run fetch-dataset

# Train the stacked ensemble (~2 minutes on CPU)
flask --app run train
```
*(To also run 10-fold cross-validation, run `flask --app run train --cv10`, which takes ~25 minutes.)*

If you retrain a new model and want to bundle its updated weights into the browser extension:
```bash
python scripts/export_extension_model.py
```

### Step 7 — Run the Flask Web Application
**Windows:**
- Run `python run.py` (or double-click `start.bat`)

**macOS / Linux:**
```bash
python run.py
```
Open **`http://127.0.0.1:5000`** in your browser.

For production deployment (behind HTTPS):
```bash
set FLASK_ENV_NAME=production
set SESSION_COOKIE_SECURE=true
waitress-serve --port 8000 run:app
```

---

## Part 3: Connecting the Extension to the Flask Server *(Optional)*

By default, the browser extension runs in **Standalone (100% in-browser ML)** mode. If you also want it to sync scans with your Flask server:

1. Sign in to the web app at `http://127.0.0.1:5000`.
2. Go to **Settings → API keys**, enter a key name (e.g., `My Laptop`), and click **Create key**. Copy the key (starts with `pc_...` — it is shown only once).
3. In the browser extension, open **Settings & sync** (or extension **Options**).
4. Set **Inference engine mode** to:
   - **Hybrid:** Instant in-browser ML results + background sync to your Flask server, or
   - **Server-first:** Uses the Flask `/api/v1/scan` API (with automatic local fallback if the server is offline).
5. Enter your **Server address** (`http://127.0.0.1:5000`) and paste your **API key**.
6. Click **Test connection**, then **Save settings**.

---

## Part 4: Rebuilding Frontend Assets *(Developers Only)*

The compiled Tailwind CSS (`app/static/css/app.css`) and vendored libraries (`app/static/vendor/`) are already included, so Node.js is **not** required to run the app. If you modify CSS or frontend templates:
```bash
npm install
npm run build        # copies vendor JS and builds minified Tailwind CSS
npm run watch:css    # watches CSS changes during development
```

---

## Part 5: Running Automated Tests

**Python backend test suite (62 tests):**
```bash
pip install -r requirements-dev.txt
pytest
```

**Extension JS syntax & engine parity check (requires Node.js 18+):**
```powershell
Get-ChildItem extension -Recurse -Filter *.js | ForEach-Object { node --check $_.FullName }
```

---

## Part 6: Checklist Before Sharing This Code

If you are zipping this folder or pushing to GitHub to share with others:

1. **Never share your `.env` file** — `.env` contains your `SECRET_KEY` and any personal API keys. Make sure `.env.example` is present instead.
2. **Do not share `instance/phishcatcher.db` with personal accounts** unless intended — recipients can generate a fresh database using `flask --app run init-db` and `flask --app run create-admin`.
3. **Keep `extension/model/` intact** — `model-meta.json` and `model-weights.bin` are required for the extension to run standalone without a Python server.
4. **Do not include `.venv/` or `node_modules/`** when creating a `.zip` archive — recipients recreate `.venv` from `requirements.txt` (this keeps the zip size small).

---

## Troubleshooting

| Issue | Fix |
|---|---|
| **"Load unpacked" says manifest missing** | Make sure you selected the `extension/` folder inside `PhishCatcher`, not the outer `PhishCatcher` root folder. |
| **Extension changes don't appear** | Go to `chrome://extensions` (or `edge://extensions`) and click **Reload** (`↻`) on PhishCatcher, then refresh open tabs. |
| **`SECRET_KEY` error when running Flask** | Ensure `.env` exists in the project root and `SECRET_KEY=` has a non-empty random hex string. |
| **TensorFlow install fails or is too slow** | Remove `tensorflow-cpu` from `requirements.txt`, run `pip install -r requirements.txt`, and set `ANN_BACKEND=sklearn` in `.env`. |
| **Extension cannot reach `http://127.0.0.1:5000`** | Confirm `python run.py` is running, there is no trailing slash in the server URL, and the full `pc_...` API key was pasted without extra spaces. |
