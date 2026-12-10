# MedTrust – Essential Medicine Stockout Prevention & Hospital Network Platform

MedTrust is a full-stack healthcare SaaS prototype designed to help hospitals prevent essential medicine stockouts and reduce expiry-related wastage by connecting hospitals, pharmacists, compliance reviewers, and administrators on a unified inventory and redistribution network.

---

## Core Capabilities

- **Role-Based Workspaces & Access Control:** Dedicated dashboards, navigation, profile management, and route guards for four primary roles (**Administrator**, **Reviewer**, **Hospital**, and **Pharmacist**), plus 14 granular permissions for invited administrative team members.
- **Inventory & Dedicated Stock Updates:** Real-time batch monitoring (Surplus, Adequate, Low Stock, Critical, Near Expiry, Expired), an immutable stock transaction ledger, automated stock & expiry alerts, and bulk CSV/Excel upload with downloadable templates, row-level validation, and safe *Add New* vs. *Update Existing* import modes.
- **Synchronized Medicine Requests:** Single canonical request records shared across requesting hospitals, supplying hospitals, pharmacists, and administrators with full, partial, counter-offer, and rejection workflows plus real-time Server-Sent Events (SSE) synchronization.
- **End-to-End Transfer Workflow:** Automated transfer creation upon request acceptance, milestone tracking (*Accepted → Preparing → Ready for Dispatch → Dispatched → In Transit → Delivered*), expiry and reserve safety checks, and atomic SQLite transactions on delivery confirmation that deduct sender stock and credit receiver stock exactly once.
- **Interactive Hyderabad City Map:** Leaflet + OpenStreetMap visualization displaying registered demo hospitals and directional dotted transfer routes color-coded by status (*Pending*, *Accepted/Preparing*, *Dispatched/In Transit*, *Delivered*, *Rejected/Cancelled*) with clickable route details and filters.
- **Hospital Registration & Manual Document Verification:** Public onboarding submission feeding directly into the Reviewer queue, complete with a multi-page certificate previewer (zoom, page navigation, download), missing-document/mismatch flags, and timestamped review history.
- **Stockout Prevention & Analytics:** Prototype days-until-stockout risk scoring and nearby surplus redistribution recommendations requiring explicit user authorization, alongside role-scoped reports and CSV exports.

---

## AI-Powered Intelligence & Decision Support

MedTrust includes a dedicated **MedTrust AI Intelligence** module (`/ai-intelligence`) integrated into the existing light-theme workspace for authorized **Administrator**, **Hospital**, and **Pharmacist** accounts:

### 1. AI Stockout Prediction
- **Statistical Forecasting (WMA + OLS):** Computes Linearly Weighted Moving Average (WMA) and Ordinary Least Squares (OLS) linear trend slope (`server/ai-engine.ts`) from actual recorded daily consumption (`daily_consumption_records`).
- **Operational Inventory Context:** Evaluates usable non-expired stock (excluding expired batches), incoming and outgoing confirmed transfers (`inventory_settled = 0`), pending medicine requests, replenishment lead time (`lead_time_days`), and earliest valid batch expiry dates.
- **Transparent Decision Support:** Reports simple average daily consumption, weighted daily burn, trend direction/slope (`Rising`, `Stable`, `Declining`), estimated days remaining, estimated stockout dates, 7-day/14-day demand projections, risk levels (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`), confidence indicators (`High`, `Moderate`, `Low`, `Insufficient Data`), calculation explanations, four real-data Recharts charts, paginated inspection with per-medicine depletion curves, and CSV export.
- **Honest Insufficient-Data Handling:** Requires at least **3 daily consumption entries** for statistical forecasting. When fewer than 3 days of history exist, the engine never fabricates consumption history—it explicitly displays `"Insufficient historical data for reliable forecasting."`, leaves estimated days remaining unset, and applies deterministic stock-versus-minimum threshold checks.

### 2. AI Surplus Detection
- **Potential vs. Safely Transferable Surplus:** Evaluates verified hospital inventory to distinguish `potential_surplus_quantity` (stock above forecasted 14-day demand or conservative reserve) from `confirmed_transferable_quantity`.
- **Supplier Safety Stock Protection:** Strictly protects each supplying hospital's calculated `safety_stock_quantity`, subtracting both committed outgoing transfers and pending incoming requests held against that hospital so redistribution never endangers the supplier.
- **Expiry Safety Window:** Strictly excludes expired batches and batches expiring within the configured `< 7 days` safety window, while flagging usable near-expiry batches (`≤ 45 days`) as redistribution priorities and listing nearby at-risk receiving hospitals.

### 3. Intelligent Hospital Matching
- **Transparent 100-Point Scoring Engine:** Ranks verified candidate suppliers for open requests and proactive `HIGH`/`CRITICAL` shortage risks across five weighted factors:
  - Medicine availability & fulfillment coverage (**30 pts**)
  - Expiry window suitability (**25 pts**)
  - Geographic Haversine distance & transport feasibility (**20 pts**)
  - Supplier post-transfer safety margin (**15 pts**)
  - Request urgency alignment (**10 pts**)
- **Human-in-the-Loop Governance:** Every recommendation carries `requires_human_approval: true` with a plain-English explanation and score breakdown. Transfers are never auto-approved or auto-executed; authorized hospital or pharmacy staff must confirm and submit requests through the existing `POST /api/requests` workflow.

### 4. Gemini AI Assistant
- **Server-Side Gemini Integration:** Powered by `@google/genai` (`gemini-4-hydrogen`) exclusively inside the Express backend (`server/ai-gemini.ts`, mounted at `/api/ai/assistant/*`).
- **Authenticated, Permission-Scoped Grounding:** Retrieves live SQLite predictions, verified network surplus, matching candidates, active requests, and transfers strictly scoped to the signed-in user's role and `hospital_id`, attaching grounding metadata (model, scope, record counts analysed) to every assistant response.
- **No Frontend Key Exposure & Graceful Fallback:** `GEMINI_API_KEY` stays strictly on the server and is never exposed in frontend assets or API responses. If `GEMINI_API_KEY` is missing or the upstream Gemini service is temporarily unavailable, the assistant returns a sanitized `503` notice while Modules 1–3 and all core hospital workflows continue working normally.

### 5. AI Data and Database
MedTrust preserves all 14 existing SQLite tables (`hospitals`, `users`, `sessions`, `hospital_documents`, `hospital_reviews`, `medicines`, `inventory`, `stock_transactions`, `medicine_requests`, `transfers`, `notifications`, `activity_logs`, `invitations`, `announcements`) and all existing records untouched. `initAiSchema()` (`server/ai-db.ts`) applies strictly additive `CREATE TABLE IF NOT EXISTS` migrations for four AI tables:

| Table | Purpose |
| :--- | :--- |
| `daily_consumption_records` | Persists daily medicine usage synced from real `stock_transactions` (`Stock Reduced` / `Medicine Dispatched`), manual daily dispensing logs (`manual_log`), and an optional clearly labelled sample test series (`sample_baseline`). |
| `inventory_snapshots` | Stores daily point-in-time inventory quantity, minimum reserve, and expiry snapshots for longitudinal analysis. |
| `ai_insights_history` | Audits saved point-in-time AI summary snapshots (scope, module, risk level, method, and summary payload). |
| `ai_conversations` | Persists per-user Gemini AI Assistant conversation turns and serialized grounding metadata (`grounding_meta_json`). |

Real historical daily consumption data (at least 3 recorded days per hospital-medicine pair) is required for reliable statistical forecasting; stock reductions in `/api/stock-updates` and manual entries in `/api/ai/consumption` continuously build this history over time.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19 (`^19.0.1`), TypeScript (`^7.0.2`), Tailwind CSS v4 (`^4.3.3`), Motion (`^12.23.24`), Lucide React (`^0.546.0`) |
| **Maps & Charts** | Leaflet (`^1.9.4`) + OpenStreetMap (`tile.openstreetmap.org`), Recharts (`^3.11.3`) |
| **AI & Forecasting** | Google Gemini API via `@google/genai` (`^2.4.0`, `gemini-4-hydrogen`), Linearly Weighted Moving Average (WMA) & Ordinary Least Squares (OLS) trend engine, Haversine multi-factor hospital matching |
| **Import / Export** | SheetJS (`xlsx ^0.18.5`) for `.xlsx`/`.xls`/`.csv` parsing and template export |
| **Backend** | Node.js (v22+), Express 4 (`^4.21.2`), `dotenv` (`^17.2.3`), Server-Sent Events (`/api/events`) |
| **Database** | SQLite (`better-sqlite3 ^13.2.0`) in WAL mode with foreign keys & ACID transactions |
| **Build Tooling** | Vite 8 (`^8.3.0`), `tsx` (`^4.21.0`), TypeScript |

---

## Project Structure

```text
├── server.ts                         # Express entry point (mounts /api, /api/ai, initAiSchema + Vite dev / production dist)
├── server/
│   ├── db.ts                         # SQLite schema, scrypt hashing, Haversine helper, and Hyderabad demo seed data
│   ├── routes.ts                     # Core REST API, RBAC/permission guards, SQL transactions, SSE hub & AI cache hooks
│   ├── ai-db.ts                      # Additive AI schema migrations, consumption sync, snapshots & opt-in sample loader
│   ├── ai-engine.ts                  # Stockout forecasting (WMA/OLS), surplus detection, 100-pt hospital matching & charts
│   ├── ai-gemini.ts                  # Server-side @google/genai assistant with permission-scoped SQLite grounding
│   └── ai-routes.ts                  # Authenticated & RBAC-enforced /api/ai/* REST routes
├── src/
│   ├── App.tsx                       # SPA router with role & permission URL protection (includes /ai-intelligence)
│   ├── main.tsx                      # React root entrypoint
│   ├── index.css                     # Tailwind CSS v4 light-theme design tokens & Leaflet styles
│   ├── types.ts                      # Shared TypeScript interfaces, admin permissions & AI intelligence types
│   ├── lib/
│   │   └── api.ts                    # In-memory Bearer token HTTP client & CSV/date helpers
│   ├── context/
│   │   └── AuthContext.tsx           # Auth state, SSE live synchronization, notifications, toasts
│   ├── components/
│   │   ├── AppShell.tsx              # Responsive collapsible sidebar (with AI Intelligence nav), top bar & notifications
│   │   └── ui.tsx                    # Reusable cards, modals, status indicators, avatars & controls
│   └── pages/
│       ├── LoginPage.tsx             # Sign-in screen & public hospital registration form
│       ├── DashboardPage.tsx         # Role-specific dashboards & stockout recommendations
│       ├── AiIntelligencePage.tsx    # MedTrust AI Intelligence (predictions, charts, surplus, matching, assistant, history)
│       ├── InventoryPage.tsx         # My Inventory, Medicine Availability & Add Medicine
│       ├── StockUpdatesPage.tsx      # Dedicated Stock Updates, History & CSV/Excel bulk upload
│       ├── RequestsPage.tsx          # All, Incoming & Outgoing synchronized medicine requests
│       ├── TransfersPage.tsx         # Transfer lifecycle management & milestone tracking
│       ├── NetworkPage.tsx           # Verified hospital directory & surplus discovery
│       ├── CityMapPage.tsx           # Interactive Hyderabad Leaflet/OpenStreetMap transfer map
│       ├── ReviewerPage.tsx          # Hospital applications & interactive document viewer
│       ├── AdminManagePage.tsx       # Hospitals, Pharmacists, Users, Team Permissions & Logs
│       ├── ReportsPage.tsx           # Role-scoped charts, risk overview & CSV report export
│       └── NotificationsProfilePage.tsx # Notification Center, Profiles & Account Settings
├── .env.example                      # Environment variable template (GEMINI_API_KEY, APP_URL)
├── index.html                        # HTML entry point & typography imports
├── package.json                      # Dependencies & npm scripts
└── vite.config.ts                    # Vite + Tailwind v4 configuration
```

---

## Getting Started

### Prerequisites

- **Node.js 22+** (required for running `node server.ts` in production mode)
- **npm** (or **bun**)

### Installation

```bash
npm install
```

### Environment Configuration

Configure required server-side environment variables based on `.env.example` (never commit `.env` or real secret values to Git):

```bash
GEMINI_API_KEY="YOUR_SERVER_SIDE_GEMINI_API_KEY"
APP_URL="http://localhost:3000"
# Optional: isolate automated test runs from medtrust.db
# MEDTRUST_DB_PATH="/tmp/medtrust-test.db"
# Optional (Production): override seeded admin/reviewer passwords (min 12 chars)
# MEDTRUST_ADMIN_PASSWORD=""
# MEDTRUST_REVIEWER_PASSWORD=""
```

- `GEMINI_API_KEY` is read strictly on the backend (`server/ai-gemini.ts`) and is required for the Gemini AI Assistant. It is never exposed in client-side code, Vite `VITE_*` variables, or API responses.
- `MEDTRUST_DB_PATH` lets automated test suites run against a separate SQLite file without touching the live `medtrust.db` database.
- `MEDTRUST_ADMIN_PASSWORD` and `MEDTRUST_REVIEWER_PASSWORD` allow production deployments (such as Render) to enforce separate server-side credentials for privileged roles without resetting or recreating existing database records.
- If `GEMINI_API_KEY` is not set, the Gemini AI Assistant gracefully reports unavailability while stockout prediction, surplus detection, hospital matching, and all core MedTrust modules remain fully functional.

### Running in Development

Starts the Express API server with Vite middleware on port `3000`:

```bash
npm run dev
```

Open `http://localhost:3000` in your browser. On first startup, `server/db.ts` automatically creates `medtrust.db` and seeds the Hyderabad hospital network demo dataset, and `server/ai-db.ts` initializes the additive AI tables without altering existing records.

### Production Build & Start (Render / Node.js 22+)

```bash
npm run build
NODE_ENV=production PORT=3000 npm run start
```

### Type-Checking

```bash
npm run lint
```

---

## Demo Accounts (Development / Local Testing Only)

Nine development accounts are pre-seeded in `server/db.ts` so developers and automated testing suites can validate all four application roles (**Administrator**, **Reviewer**, **Hospital**, and **Pharmacist**) without using personal emails or production credentials.

**Credential security policy:**
- Actual passwords are **not published in `README.md`**. For local development and automated testing, inspect the local `seedDemoData()` setup in `server/db.ts`.
- Never use personal email accounts or production administrator credentials in automated tests; point test runs to an isolated SQLite file via `MEDTRUST_DB_PATH`.
- In production deployments (such as Render), set strong server-side `MEDTRUST_ADMIN_PASSWORD` and `MEDTRUST_REVIEWER_PASSWORD` environment variables so production privileged accounts remain strictly separate from development demo credentials, and do not grant public evaluators unrestricted administrator access.

| Role | Organization | Development Demo Email | Access Scope |
| :--- | :--- | :--- | :--- |
| **Administrator** | MedTrust Central (Primary) | `admin@medtrust.demo` | Network-wide governance & team permissions (override password in production) |
| **Reviewer** | Compliance Team | `reviewer1@medtrust.demo` | Hospital application & document verification only (no private inventory access) |
| **Reviewer** | Compliance Team | `reviewer2@medtrust.demo` | Hospital accreditation review only (no private inventory access) |
| **Hospital** | Sunrise Multi-Specialty Hospital | `sunrise@medtrust.demo` | Scoped to Sunrise inventory, requests, transfers & own-hospital AI forecasts |
| **Hospital** | CityCare General Hospital | `citycare@medtrust.demo` | Scoped to CityCare inventory, requests, transfers & own-hospital AI forecasts |
| **Hospital** | GreenLife Medical Center | `greenlife@medtrust.demo` | Scoped to GreenLife inventory, requests, transfers & own-hospital AI forecasts |
| **Pharmacist** | Sunrise Multi-Specialty Hospital | `pharmacist.sunrise@medtrust.demo` | Scoped to Sunrise pharmacy operations & own-hospital AI forecasts |
| **Pharmacist** | CityCare General Hospital | `pharmacist.citycare@medtrust.demo` | Scoped to CityCare pharmacy operations & own-hospital AI forecasts |
| **Pharmacist** | GreenLife Medical Center | `pharmacist.greenlife@medtrust.demo` | Scoped to GreenLife pharmacy operations & own-hospital AI forecasts |

> **Database Preservation Notice:** Never delete `medtrust.db` (or its `-wal`/`-shm` files) or run reset scripts in production. SQLite files (`*.db`, `*.db-wal`, `*.db-shm`, `*.sqlite`, `*.sqlite3`) are excluded via `.gitignore` so live databases and session tables are never committed to GitHub. If a database file was previously tracked in a local Git clone, untrack it safely without deleting the file on disk via `git rm --cached medtrust.db medtrust.db-wal medtrust.db-shm`.

---

## Architecture & Security Highlights

- **Server-Side Authentication:** Passwords are salted and hashed using `crypto.scryptSync` and verified with `crypto.timingSafeEqual`. Session tokens are opaque server-stored tokens sent via `Authorization: Bearer` headers and held in client memory rather than `localStorage`.
- **Development vs. Production Credential Separation:** Seeded development accounts remain available locally for 4-role testing, while production deployments can override Administrator and Reviewer passwords via server-side environment variables (`MEDTRUST_ADMIN_PASSWORD`, `MEDTRUST_REVIEWER_PASSWORD`) without resetting existing database records.
- **Repository & Database Hygiene:** `.gitignore` blocks `*.db`, `*.db-wal`, `*.db-shm`, `*.sqlite`, `*.sqlite3`, and `.env*` (except `.env.example`), preventing accidental exposure of SQLite records, password hashes, or session tokens.
- **Enforced RBAC & Permissions:** Every `/api/*` and `/api/ai/*` endpoint validates the active session, user role, hospital ownership (`hospital_id`), and granular administrator permissions.
- **Role-Scoped AI Isolation:** Hospital and Pharmacist users can only view private stockout forecasts for their own hospital (cross-hospital forecast requests return `403`), and Compliance Reviewers are restricted from private hospital inventory intelligence (`403`).
- **Server-Side Gemini Proxy & Key Protection:** `@google/genai` executes solely on the Express server using permission-scoped SQLite context; `GEMINI_API_KEY` is never exposed in frontend bundles or API responses, and upstream error messages are sanitized.
- **Human Approval & Graceful AI Fallback:** Hospital matching recommendations require explicit human confirmation via the standard request workflow, and Gemini outages degrade cleanly (`503`) without interrupting core inventory or statistical forecasting modules.
- **Transactional Integrity:** Inventory modifications, request acceptance, and transfer delivery execute inside `better-sqlite3` transactions to enforce non-negative quantities, block expired batch transfers, and prevent duplicate stock deductions or additions.
- **Parameterized Queries:** All database operations across core and AI tables use prepared statements.

---

## AI Testing & Validation

The following end-to-end checks were executed and verified against the running application and SQLite database using the seeded development demo accounts across all four roles (**Administrator**, **Reviewer**, **Hospital**, and **Pharmacist**):

- **WMA & OLS Forecasting Math:** Verified against known 5-day consumption test inputs (`[10, 12, 14, 16, 18]`), confirming exact simple average (`14`), linearly weighted moving average (`15.33`), OLS trend slope (`+2.0/day`), `Rising` trend detection, estimated days remaining, and `CRITICAL` risk classification.
- **Insufficient-Data Handling:** Confirmed medicines with fewer than 3 daily consumption records return `has_sufficient_history: false`, `estimated_days_remaining: null`, and `"Insufficient historical data for reliable forecasting."` while falling back to deterministic threshold checks.
- **Expired Exclusion & Safety Stock Protection:** Confirmed expired inventory (e.g., expired Atropine at GreenLife Medical Center) is strictly excluded from surplus detection and hospital matching, and every surplus recommendation enforces `≥ 7 days` to expiry and preserves `safety_stock_quantity` after committed outgoing transfers.
- **Intelligent Hospital Matching:** Verified ranked candidate generation with 100-point score breakdowns, plain-English explanations, and `requires_human_approval: true`.
- **Live Grounded Gemini AI Assistant:** Verified server-side Gemini replies reference actual SQLite hospitals and medicines within the user's scope, return grounding metadata, and contain zero `GEMINI_API_KEY` exposure in API payloads or compiled `dist/` assets.
- **RBAC & Cross-Hospital Access Control:** Verified unauthenticated `/api/ai/predictions` returns `401`, cross-hospital queries from Hospital and Pharmacist accounts return `403`, Reviewer access to private AI inventory routes returns `403`, and Administrator network access works as permitted.
- **Build, Startup & Regression Preservation:** Verified `npm run lint` (`tsc --noEmit`), `npm run build`, and production `NODE_ENV=production node server.ts` startup on Node.js 22, while confirming existing login, inventory, requests, transfers, notifications, City Map routes, and pre-existing SQLite records remain intact.

---

## Prototype Disclaimers & Limitations

- **AI Forecasts Are Decision-Support Estimates:** Stockout dates, demand projections, surplus quantities, and hospital matching scores are analytical decision-support estimates based on recorded consumption and stock levels—not guaranteed clinical demand predictions or autonomous clinical/procurement decisions. Authorized pharmacists and hospital coordinators remain responsible for verifying stock and approving transfers.
- **Simulated Geospatial & Prototype Seed Data:** Hospital locations in Hyderabad, directional transfer routes on the City Map, starter demo inventory batches, and the optional clearly labelled sample consumption test series (`sample_baseline`) are simulated prototype data—not live GPS vehicle tracking or real hospital ERP telemetry.
- **Manual Verification Only:** Document verification in the Reviewer module reflects manual review of uploaded files; no external government registry or HFR API verification is performed.
- **In-Memory Client Sessions:** Because session tokens are kept in memory, a full browser page reload will prompt you to sign in again.
