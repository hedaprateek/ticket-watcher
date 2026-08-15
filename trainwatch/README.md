# 🚆 TrainWatch — Smart Ticket Availability Alerts

Full-stack application that monitors Indian train ticket availability and sends you smart alerts — so you never book too early or miss your seat.

---

## Tech Stack
| Layer | Tech |
|---|---|
| Frontend | React 18 + TypeScript + Tailwind CSS |
| Backend | Node.js + Express |
| Database | SQLite (via better-sqlite3 — zero setup) |
| Scraping | Axios + Cheerio (multi-source) |
| Realtime | WebSocket (ws) |
| Notifications | Nodemailer (Email) + Browser Push |
| Scheduling | node-cron |

---

## Quick Start

### 1. Backend
```bash
cd backend
npm install
cp .env.example .env
# Edit .env with your SMTP credentials (optional — works without email too)
npm run dev
# API runs on http://localhost:4000
```

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
# App runs on http://localhost:5173
```

### 3. Open the app
Visit **http://localhost:5173**, register an account, search for a train, and set your first alert.

---

## How It Works

```
User sets alert
      ↓
node-cron polls every minute
      ↓
Finds alerts due for checking (based on poll_interval_min)
      ↓
Checks availability via RapidAPI (circuit breaker + quota budget)
      ↓
Could not resolve? → broadcast SOURCE_DEGRADED, skip. No snapshot written.
      ↓
Saves availability snapshot to SQLite
      ↓
Rules engine evaluates: "seats ≤ threshold?"
      ↓
If triggered + not in cooldown:
  → Send email notification
  → Push to WebSocket clients (live dashboard update)
  → Browser notification (if permitted)
      ↓
Wait until next poll interval
```

---

## Data Sources

Audited live in Aug 2026. Only two sources survived; the rest were removed.

| Capability | Source | Key needed | Status |
|---|---|---|---|
| Station autocomplete | Bundled list (8,991 stations) | No | Offline, cannot fail |
| Train / route search | **Erail** `getTrains.aspx` | No | ✅ Working |
| Train / route search | RapidAPI `irctc1` | Yes | Preferred when configured (adds class lists) |
| **Seat availability** | RapidAPI `irctc1` | **Yes** | Only working source |

**Sources removed, with evidence:**

| Source | Result |
|---|---|
| ConfirmTkt `/api/trains-between-stations` | 404 |
| ConfirmTkt `/api/availability/...` | 404 |
| ConfirmTkt `securedapi` v1 / v2 | 404 |
| Erail `getSeatAvailability.aspx` | 404 — no such endpoint |
| RailYatri / NTES | 200 but HTML only, no JSON API |
| `api.trainman.in` | DNS no longer resolves |

ConfirmTkt was deleted rather than kept as a fallback: since every path 404s, leaving it in the chain cost three doomed requests plus exponential backoff on *every* call before reaching Erail.

> **There is no free seat-availability source.** Train search works fully with zero keys. Availability requires `RAPIDAPI_KEY` (free tier: 500 req/month). Without it the app reports availability as *unavailable* rather than silently showing zero seats — the two mean opposite things to an alert rule.

### Resilience

- **Circuit breaker** per source — after 3 consecutive failures a source is skipped for 10 min, then probed once. "No such route" and "no API key" are *not* counted as source faults, so a healthy source is never disabled by unanswerable requests.
- **Retry policy** — only network errors, 429, and 5xx are retried. A 404 is never retried.
- **Caching** — schedules 10 min, availability 60 s.
- **Quota budget** — hard ceiling on RapidAPI calls, with 20% reserved for interactive searches so background polling can't drain the month. Persisted to the `api_quota` table, so a restart cannot silently reset the month's count. RapidAPI's dashboard remains the authority; this is a local guard, not a mirror of their meter.
- **Graceful degradation** — unresolvable availability returns `available: false` with a `reason_code`, never a fake `0`.

Check `GET /api/health/sources` to see live breaker state and remaining quota.

### ⚠️ Behind a corporate TLS proxy?

If every scrape fails with `self-signed certificate in certificate chain`, your network inspects TLS. Export the corporate root CA as `.pem` and set `TRAINWATCH_CA_FILE` (or `NODE_EXTRA_CA_CERTS`) to it. **Do not** set `NODE_TLS_REJECT_UNAUTHORIZED=0` — that disables certificate verification process-wide.

### Known limitations

- **Running-days ordering is unverified.** Erail's 7-bit running-days mask has no documented day order. Daily trains (`1111111`) render correctly either way, but part-week trains may be shifted. Treat displayed running days as advisory.
- **Station names come from a community dataset** and may lag official renames. Casing is inconsistent (`MUMBAI CST` vs `Mumbai Central`) because the upstream data is.

## Station data

`src/data/stations.json` (8,991 stations) is generated from the
[DataMeet railways dataset](https://github.com/datameet/railways) — open data,
no API key. Regenerate occasionally:

```bash
npm run build:stations
```

It's bundled rather than fetched at runtime: the list changes a few times a
year, so a network call per keystroke would add latency and a failure mode for
nothing. If the JSON is missing, autocomplete falls back to ~144 curated major
stations and logs a warning.

A curated overlay in `src/data/stations.js` supplies **ranking** (so "PUN"
surfaces Pune Jn rather than an obscure namesake) and **city grouping** (so
"Mumbai" finds CSTM/BCT/LTT — the raw dataset has state but no city).

> **Adding a station? Validate the code against Erail first.** A code returning
> zero trains for a busy pairing is not real. That check caught five invalid
> codes already shipped in the curated list — `SWV`, `EDN`, `HDAP`, `DUND` and
> `VDLR` — plus a duplicated `AF` and two wrong junctions (`GTNR`→`GZB`,
> `PTK`→`PTA`). Those stations silently returned no trains.

---

## Alert Rule Types
| Rule | Meaning |
|---|---|
| `lte` | Notify when seats ≤ N (almost full — most common) |
| `lt`  | Notify when seats < N |
| `any` | Notify when any seat opens |
| `full`| Notify when train is fully booked |
| `waitlist` | Notify when waitlist appears |
| `gte` | Notify when plenty of seats (N or more) |

---

## Configuration (.env)

See `backend/.env.example` for the annotated full list. The ones that matter:

```
PORT=4000
JWT_SECRET=your-secret-here      # Change for production

RAPIDAPI_KEY=                    # Required for seat availability. Free: 500/mo
RAPIDAPI_MONTHLY_QUOTA=500       # Hard ceiling — guards against burning the tier
RAPIDAPI_POLLER_SHARE=0.8        # Reserve 20% for interactive searches

# TRAINWATCH_CA_FILE=            # Corporate root CA .pem, if behind a TLS proxy

BREAKER_FAIL_THRESHOLD=3         # Failures before a source is disabled
BREAKER_COOLDOWN_MS=600000       # ...and for how long
SEARCH_CACHE_TTL_MS=600000       # Schedules change rarely
AVAIL_CACHE_TTL_MS=60000         # Availability changes fast
SCRAPER_DELAY_MS=2000
```

### Budgeting the free tier

500 requests/month is tight. One alert polled every 5 min is **~8,600 calls/month** — you'd exhaust the tier in under two days. Realistic budget: **one alert at ~90-minute intervals**, or a handful of alerts checked a few times a day. The quota guard enforces the ceiling, but you choose `poll_interval_min` when creating the alert.

---

## Project Structure
```
trainwatch/
├── backend/
│   └── src/
│       ├── index.js             # Express + WebSocket server
│       ├── database.js          # SQLite setup + schema
│       ├── routes/index.js      # All API routes
│       ├── data/stations.js     # Bundled station list (offline autocomplete)
│       ├── scrapers/
│       │   ├── trainScraper.js  # Source orchestrator + graceful degradation
│       │   ├── httpClient.js    # Shared axios: CA trust + sane retry policy
│       │   ├── resilience.js    # Circuit breaker, TTL cache, quota budget
│       │   └── providers/
│       │       ├── erail.js     # Free, keyless — schedules & route search
│       │       └── rapidapi.js  # Keyed — seat availability
│       ├── workers/
│       │   └── pollWorker.js    # Cron-based monitoring engine
│       ├── services/
│       │   └── emailService.js  # HTML email notifications
│       ├── middleware/auth.js   # JWT auth
│       └── utils/logger.js
└── frontend/
    └── src/
        ├── main.tsx             # App entry + router
        ├── pages/
        │   ├── Auth.tsx         # Login + register
        │   ├── Search.tsx       # Train search + alert wizard
        │   └── Alerts.tsx       # Dashboard + trend charts
        ├── components/
        │   └── Layout.tsx       # Nav + WebSocket init
        ├── store/index.ts       # Zustand state + API client
        ├── hooks/useWebSocket.ts# Live updates hook
        └── types/index.ts       # All TypeScript types
```

---

## API Reference
| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/register` | Register new user |
| POST | `/api/auth/login` | Login |
| GET  | `/api/auth/me` | Current user |
| GET  | `/api/stations/search?q=` | Station autocomplete |
| GET  | `/api/trains/search?from=&to=&date=` | Search trains |
| GET  | `/api/trains/availability?train=&from=&to=&date=&class=` | Live availability |
| GET  | `/api/alerts` | List my alerts |
| POST | `/api/alerts` | Create alert |
| PATCH| `/api/alerts/:id` | Update alert (pause/resume) |
| DELETE | `/api/alerts/:id` | Delete alert |
| GET  | `/api/alerts/:id/history` | Snapshot history |
| POST | `/api/alerts/:id/check-now` | Force immediate check |
| GET  | `/api/notifications` | Notification history |
| GET  | `/api/health/sources` | Live source health, circuit breakers, quota |

### Response semantics

- `GET /api/trains/search` → `200` with `data: []` when the route genuinely has no direct trains; `503` only when every source is unreachable.
- `GET /api/trains/availability` → `503` with `degraded: true` and a `reasonCode` (`NOT_CONFIGURED`, `QUOTA_EXCEEDED`, `BREAKER_OPEN`, `NO_DATA`) when availability can't be resolved. Clients must not render this as "0 seats".
