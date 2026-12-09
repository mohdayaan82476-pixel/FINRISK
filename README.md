<<<<<<< HEAD
# FinRisk AI

**RAG-Powered Financial Risk Analysis, AML/CFT Monitoring & Compliance Investigation Platform**

FinRisk AI combines a deterministic, auditable financial risk rule engine with per-user FAISS semantic search and Gemini AI grounded reasoning to help compliance teams monitor transactions, triage alerts, manage investigations, and export audit-ready PDFs.

---

## Key Capabilities

- **High-Contrast FinTech Dashboard (`React` + `TypeScript` + `Tailwind` + `Recharts`):**
  - Dark-first FinTech aesthetic with `JetBrains Mono` (`tabular-nums`) for transaction IDs, currency amounts, and timestamps.
  - **1-Click Demo Mode:** Populates the workspace from `sample_data/` (`sample_transactions.csv` + 3 compliance PDFs) and runs risk scoring + FAISS indexing in one click.
  - **Live Transaction Stream Simulator:** Streams realistic transaction variations every 2.5 seconds with highlight animations and High-Risk toast alerts.
  - **Risk Rules / What-If Sliders:** Dynamically test threshold and score cutoff changes across KPI cards and charts in memory, with admin promotion to live backend rules (`PUT /risk/rules/{rule_id}`).
- **Deterministic Risk Engine & Explainability:**
  - Evaluates 7 configurable rules: `RULE-HIGH-AMOUNT`, `RULE-RAPID-SUCCESSION`, `RULE-REPEATED-TXN`, `RULE-UNUSUAL-TIMING`, `RULE-FREQUENT-TRANSFERS`, `RULE-DATA-INCONSISTENCY`, and `RULE-HIGH-RISK-VENDOR` (admin-editable merchant/beneficiary watchlist).
  - Displays compact explainable reason tags (`Amount Anomaly`, `Velocity Spike`, `Off-Hours`, `High-Risk Vendor`, etc.) across ledger tables, alerts, and PDF exports.
- **Slide-Over Transaction Inspection & 1-Click Case Escalation:**
  - Right-side inspection drawer displaying full monospace metadata, triggered rule weights, **Encrypted at Rest (`AES-256-GCM`)** status, **Ask AI about this transaction**, and **Escalate to Case** (`POST /investigations/`).
- **Investigation Workpapers & Account Link Graph:**
  - Transaction- and account-level case management with audit timelines, evidence attachment, and an interactive **Account & Counterparty Link Graph** mapping `account_id`, `merchant`, `beneficiary_id`, and `location` clusters.
- **RAG AI Financial Assistant:**
  - PyMuPDF PDF extraction + `all-MiniLM-L6-v2` (384-dim) embeddings + per-user FAISS cosine similarity retrieval + Google Gemini synthesis (with live status indicator and deterministic fallback when `GEMINI_API_KEY` is unset).
- **Enterprise Security, Audit Trail & Compliance Reports:**
  - Dedicated **Audit Log** tab (`/audit`) showing authentication, encryption/decryption, import, and export events with category filtering, status badges, actor/role info, and 1-click CSV export.
  - **1-Click Compliance Summary PDF** (`GET /reports/compliance-summary`) and per-case/per-transaction ReportLab PDF exports.

---

## Architecture

```text
FinRisk-AI/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI app, CORS, lifespan, access-log query redaction
│   │   ├── config.py            # Pydantic Settings (ConfigDict) & security validation
│   │   ├── database.py          # Async Motor/MongoDB + AES-256-GCM encrypted local JSON fallback
│   │   ├── routers/             # auth, transactions, risk, documents, assistant, investigations, dashboard, reports, audit
│   │   └── services/            # risk_engine, rag_service, document_service, retrieval_service, report_service, storage_encryption
│   ├── scripts/                 # setup_local_secrets.py, migrate_local_storage.py
│   ├── tests/                   # 47+ unit & integration tests (pytest)
│   └── Dockerfile
├── frontend/
│   ├── src/
│   │   ├── pages/               # Overview, Transactions, RiskMonitoring, Assistant, Documents, Investigations, Reports, AuditLog, Settings
│   │   ├── components/          # TransactionInspectionDrawer, WhatIfPanel, AccountLinkGraph, layout & common UI
│   │   ├── services/            # Axios API client with in-memory JWT + cookie refresh interceptor
│   │   └── utils/               # riskReasons.ts, whatIfRiskEngine.ts
│   ├── nginx.conf
│   └── Dockerfile
├── sample_data/                 # sample_transactions.csv & 3 compliance guideline PDFs
├── docker-compose.yml
└── SECURITY.md
```

---

## Security Highlights

- **Authentication & RBAC:** `bcrypt` password hashing, 15-minute `HS256` access JWTs held in memory (not `localStorage`), 7-day `HttpOnly; SameSite=Strict` rotated refresh cookies in `auth_sessions`, strict `Origin` validation, 5-attempt/15-min login lockout, and roles (`admin`, `risk_analyst`, `read_only_auditor`).
- **At-Rest Storage Encryption:** Authenticated **AES-256-GCM** envelope encryption (`FINRISK-AESGCM\x01`) protects persisted PDFs, per-user FAISS indexes/metadata, and the local fallback JSON store.
- **Privacy & Logging:** Global exception handlers omit sensitive payloads and stack messages; Uvicorn access logs redact query strings. See [SECURITY.md](SECURITY.md) for production deployment requirements.

---

## Local Setup

### 1. Backend
```powershell
cd backend
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt pytest pytest-asyncio httpx
.\.venv\Scripts\python.exe scripts\setup_local_secrets.py
```
Optional: set `GEMINI_API_KEY` in `backend\.env` for live Gemini responses (without it, the assistant operates in deterministic fallback mode).

Start the backend server:
```powershell
.\.venv\Scripts\uvicorn.exe app.main:app --reload --host 127.0.0.1 --port 8001
```

### 2. Frontend
```powershell
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. (Vite proxies `/api` to `http://127.0.0.1:8001` via `frontend/vite.config.ts`.)

---

## Docker Setup

Ensure `backend/.env` exists (run `python backend/scripts/setup_local_secrets.py` first if needed), then run:
```bash
docker compose up --build
```
- Frontend: `http://localhost:5173`
- Backend API: `http://localhost:8001`
- MongoDB: `localhost:27017`

## Free Cloud Demo (Render + MongoDB Atlas)

The root `render.yaml` defines a free Render API service and static frontend. It generates JWT and encryption secrets in Render and prompts for `MONGODB_URI`; create a free MongoDB Atlas cluster and enter its application connection string in the Render prompt. Enable TLS and configure Atlas network access for Render (Render free services do not provide fixed outbound IPs).

To deploy:

1. Push this repository to GitHub and connect it to Render.
2. In Render, create a **Blueprint** from the repository root and apply `render.yaml`.
3. Enter the Atlas connection string when prompted for `MONGODB_URI`. Use a dedicated database user with a strong password.
4. Wait for `finrisk-ai-api` and `finrisk-ai-web` to finish deploying, then open the frontend URL.

This is a demo configuration, not production hosting. Render's free backend filesystem is ephemeral, so uploaded PDFs and FAISS indexes can disappear after restarts or redeploys; free services can also sleep. The generated encryption key is managed by Render, so any encrypted files lost with the filesystem cannot be recovered. The app's Python embedding dependencies may also exceed free-tier memory during document processing. Do not upload real financial, customer, or other sensitive data. The frontend and API hostnames in `render.yaml` assume the service names shown above; update `CORS_ORIGINS` and `VITE_API_URL` if Render assigns different URLs.

The Gemini integration is optional; add `GEMINI_API_KEY` to the API service's environment in Render to enable it. Never commit secrets or paste them into source files.

---

## Verification

```powershell
# Backend tests
cd backend
.\.venv\Scripts\python.exe -m pytest -v

# Frontend TypeScript & production bundle
cd frontend
npm run build
```
=======
# FINRISK
>>>>>>> 2ac1a4588aeb95f0c1bf72034cfa488d38828fff
