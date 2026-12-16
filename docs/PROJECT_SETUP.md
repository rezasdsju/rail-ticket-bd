# Project Setup

**Status:** Foundation + catalog/search/availability verified (in-memory test repositories; MongoDB unavailable on verification host)  
**Last updated:** 2026-12-16  
**Stack:** Next.js (App Router) + TypeScript (`web`) · Express.js + TypeScript (`api`) · MongoDB replica set  
**Related:** [`DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md) · [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`TECHNICAL_DECISIONS.md`](./TECHNICAL_DECISIONS.md)

This document describes the repository foundation plus the implemented
catalog/search/availability milestone and the minimal session-auth prerequisite
used to protect operator routes. It does not claim full authentication
(registration, login, password reset, CSRF, rate limits), bookings, payments,
email, manifests, or admin flows; see the roadmap for delivery order.

---

## 1. What is initialized

| Area | Implementation |
| --- | --- |
| Monorepo | npm workspaces (`apps/api`, `apps/web`), root scripts, shared Prettier config |
| Frontend | Next.js 16 App Router + TypeScript, minimal landing shell, same-origin `/api/*` rewrite proxy to Express |
| Backend | Express 5 + TypeScript (ESM), modular `router → controller → service` layout under `src/modules`; `platform/health`, minimal `auth` session/capability prerequisite, `inventory` read-side seat availability, and `catalog` (stations, trains, routes, schedules, materialised departures, search, operator views) |
| Database | Official MongoDB Node driver configured with pooling, timeouts, majority write concern, primary reads, replica-set detection warning and health ping |
| Environment validation | Zod schema in `apps/api/src/config/env.ts` (fail-fast, clear errors, no secret values printed); `apps/web/next.config.ts` validates `API_PROXY_TARGET` |
| Logging | Pino structured JSON logs with service name, ISO timestamps, redaction, per-request `traceId`, duration/status/outcome; query strings and bodies are never logged |
| Error handling | Shared `AppError`, centralized error middleware, single OpenAPI error envelope, 404/validation/JSON-parse handling, generic 500 response |
| Health checks | `GET /api/health` (liveness) and `GET /api/health/ready` (readiness incl. MongoDB ping) |
| Shutdown | SIGINT/SIGTERM graceful HTTP + MongoDB shutdown with forced-exit timeout |
| Tooling | ESLint flat configs for both apps, Prettier, EditorConfig, `.gitignore`, `.env.example` files, development/build/start/lint/typecheck/format scripts |

**Deliberately excluded from this phase:** full authentication flows (registration, email verification, login/logout, password reset, session rotation, CSRF, rate limiting), booking holds/payments/email, the operator manifest endpoint, admin modules, background jobs, Docker files, and CI pipeline configuration. These are sequenced in the roadmap. MongoDB collection validators/migrations are not yet applied by this module; only catalog indexes are ensured lazily.

---

## 2. Repository structure

```text
rail-ticket-bd/
├── apps/
│   ├── api/                              # Express API (owns all rules and writes)
│   │   ├── src/
│   │   │   ├── app.ts                    # createApp(): middleware + routes wiring
│   │   │   ├── server.ts                 # HTTP listener, MongoDB connect, graceful shutdown
│   │   │   ├── config/env.ts             # Zod environment validation
│   │   │   ├── db/mongo.ts               # shared MongoClient, ping, disconnect
│   │   │   ├── http/
│   │   │   │   ├── routes.ts             # mounts modules under /api
│   │   │   │   └── middleware/           # trace context, request logger, not-found, error handler
│   │   │   ├── modules/
│   │   │   │   ├── README.md             # module boundary/layering rules
│   │   │   │   └── platform/             # health module (public.ts façade)
│   │   │   └── shared/
│   │   │       ├── errors/app-error.ts   # AppError + stable contract error codes
│   │   │       └── logger.ts             # Pino logger with redaction
│   │   ├── .env.example
│   │   ├── eslint.config.mjs
│   │   ├── package.json
│   │   └── tsconfig.json
│   └── web/                              # Next.js web app (renders only)
│       ├── src/app/
│       │   ├── layout.tsx
│       │   ├── page.tsx
│       │   └── globals.css
│       ├── .env.example
│       ├── eslint.config.mjs
│       ├── next.config.ts                # validates API_PROXY_TARGET + /api proxy
│       ├── package.json
│       └── tsconfig.json
├── docs/
│   ├── DEVELOPMENT_ROADMAP.md
│   ├── PROJECT_SETUP.md
│   └── ...                               # approved planning documents
├── .editorconfig
├── .gitignore
├── .prettierignore
├── .prettierrc.json
├── package.json
└── package-lock.json
```

Generated artifacts (`node_modules/`, `dist/`, `.next/`, `next-env.d.ts`, `.env*` except `.env.example`) are gitignored.

---

## 3. Prerequisites

| Requirement | Version used for verification | Notes |
| --- | --- | --- |
| Node.js | v22.18.0 | Root `engines` requires `>=22.0.0`; API dev script uses Node's built-in `--watch` + `tsx` loader. |
| npm | 10.9.3 | Workspace-aware scripts via npm workspaces. |
| MongoDB | Not installed on the verification host | Required as a **replica set** for readiness 200 and for all future transaction work (AD-2). Liveness and the web shell work without it; readiness intentionally returns 503. |

For local development, run a single-node replica set (or use MongoDB Atlas) and point `MONGODB_URI` at it. Example with a local `mongod` once installed:

```powershell
# Terminal 1 — start a single-node replica set member
mongod --replSet rs0 --dbpath .mongodb-data --bind_ip 127.0.0.1 --port 27017

# Terminal 2 — initialise the replica set once
mongosh --eval "rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: '127.0.0.1:27017' }] })"
```

The default `.env.example` uses `mongodb://127.0.0.1:27017/?replicaSet=rs0`. Atlas connection strings (`mongodb+srv://...`) work by setting `MONGODB_URI` and `MONGODB_DB_NAME`.

---

## 4. Installation

```powershell
npm install
Copy-Item apps/api/.env.example apps/api/.env
Copy-Item apps/web/.env.example apps/web/.env
```

Both `.env` files are gitignored. Existing process environment variables always
take precedence over `.env` values (the API loads `.env` with Node's
`process.loadEnvFile`, so no `dotenv` dependency is needed).

---

## 5. Environment variables

### `apps/api/.env`

| Variable | Required | Default | Validation / purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` |
| `HOST` | No | `0.0.0.0` | Non-empty bind host |
| `PORT` | No | `4000` | Integer 1–65535 |
| `LOG_LEVEL` | No | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` |
| `MONGODB_URI` | **Yes** | — | Must start with `mongodb://` or `mongodb+srv://` |
| `MONGODB_DB_NAME` | No | `rail_ticket_bd` | 1–63 chars of letters, digits, `_`, `-` |
| `MONGODB_MAX_POOL_SIZE` | No | `10` | Integer 1–100 |
| `MONGODB_MIN_POOL_SIZE` | No | `0` | Integer 0–100; must not exceed max pool size |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | No | `5000` | Integer 500–60000 |

Invalid configuration stops the API before it binds a port and prints a clear
list of fields/messages without echoing secret values.

### `apps/web/.env`

| Variable | Required | Default | Validation / purpose |
| --- | --- | --- | --- |
| `API_PROXY_TARGET` | No | `http://127.0.0.1:4000` | Must be an absolute `http(s)` origin with no path, query, hash, or credentials. Used by the Next rewrite `/api/:path*` → `${API_PROXY_TARGET}/api/:path*`. |

Because the browser only calls same-origin `/api/*`, cookies stay first-party
and no CORS layer is needed.

---

## 6. Development and build scripts

Run from the repository root:

| Script | What it does |
| --- | --- |
| `npm run dev` | Starts API (`http://127.0.0.1:4000`) and web (`http://127.0.0.1:3000`) concurrently |
| `npm run dev:api` | API only: `node --watch --import tsx src/server.ts` |
| `npm run dev:web` | Web only: `next dev --port 3000` |
| `npm run build` | Builds API (`tsc` → `apps/api/dist`) then web (`next build`) |
| `npm run start` | Runs both production builds concurrently (`start:api` + `start:web`); set `NODE_ENV=production` in the deployment environment (the local `.env.example` uses `development`) |
| `npm run start:api` / `npm run start:web` | Run one production build |
| `npm run lint` | ESLint across both workspaces |
| `npm run typecheck` | `tsc --noEmit` across both workspaces (API includes `tsconfig.test.json` for tests) |
| `npm test` | API unit + HTTP integration tests via Node's built-in test runner and `tsx` (in-memory repositories; no MongoDB required) |
| `npm run format` | Prettier write across the repo (docs excluded via `.prettierignore`) |
| `npm run format:check` | Prettier check |
| `npm run check` | Full local gate: `format:check` → `lint` → `typecheck` → `build` |

### Dependency version notes

- TypeScript is pinned to `~5.9.3` because `eslint-config-next@16.5.1` and
  `typescript-eslint@8.76.0` declare peer support `<6.1.0` while the registry
  latest is 7.x.
- ESLint is pinned to `^9.39.5` across both workspaces. ESLint 10 is rejected by
  `eslint-plugin-import@2.32.0` (transitive dependency of `eslint-config-next`),
  which previously caused npm to hoist an invalid mixed tree. `npm ls` is clean
  on the current lockfile.
- No ORM, auth library, validation framework beyond Zod, logging transport,
  Tailwind, or test framework is installed yet; those arrive with the milestones
  in the roadmap.

---

## 7. API foundation behavior

### Endpoints

| Method | Path | Behavior |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness. Always `200` while the process is running: `{ "status": "ok", "service": "api", "timestamp": "...", "uptimeSeconds": n }`. No database call. |
| `GET` | `/api/health/ready` | Readiness. Pings MongoDB (attempting connection if startup connection failed). `200 { "status": "ready", "checks": { "mongodb": "up" } }` or `503 { "status": "not_ready", "checks": { "mongodb": "down" }, "traceId": "..." }`. |
| `GET` | `/api/stations` | Active stations for typeahead; optional `q` filter (`422` on invalid query). |
| `GET` | `/api/search` | Departure search by `origin`, `destination`, `date`, `page`, `limit`; returns ordered journey summaries, pagination, and 0–30 day window (`422` validation/outside-window). |
| `GET` | `/api/departures/{id}` | Departure detail with seat map and `bookingClosesAt` (departure minus 15 minutes). |
| `GET` | `/api/departures/{id}/seats` | Live seat states with lazy expiry of timed-out holds. |
| `GET/POST/PATCH` | `/api/operator/trains[/{id}]` | Operator/admin train management; operators see/change only own trains; capacity guard (`CAPACITY_BELOW_ALLOCATED`). Requires session with `catalog:write`. |
| `GET/POST/PATCH` | `/api/operator/routes[/{id}]` | Operator/admin route management with stop validation and sold-seat freeze (`RECORD_FROZEN`). |
| `GET/POST/PATCH` | `/api/operator/schedules[/{id}]` | Operator/admin schedule management, departure materialisation, and sold-seat freeze. |
| `GET` | `/api/operator/departures` | Occupancy/status per departure for a date; operators see only own trains, admins see all. |

The API binds HTTP **before** attempting MongoDB connection, so liveness works
during database outages and readiness reports the failure. On startup without a
reachable database the API logs a warning; readiness retries the connection.

### Error envelope

All application errors go through the centralized error middleware and return:

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Route not found",
    "details": {},
    "traceId": "6d660e9d-bd07-481f-96b3-4eee879846be"
  }
}
```

- `details` is omitted unless supplied.
- `code` values match `docs/openapi.yaml` (`VALIDATION_FAILED`, `NOT_FOUND`,
  `INTERNAL`, and the contract's domain codes reserved for later modules).
- Unknown errors return `500` with a generic message; full error details are
  written only to server logs.
- Malformed JSON returns `400 VALIDATION_FAILED`; unknown routes return `404 NOT_FOUND`.
- Every response includes `x-request-id`; an incoming valid `x-request-id` is
  echoed, otherwise a UUID is generated. The same value appears in error bodies
  and logs.

### Logging and redaction

- Pino emits one JSON object per line with `service: "rail-ticket-bd-api"` and ISO timestamps.
- Each completed request logs `traceId`, `method`, `path` (original URL without
  query string), `statusCode`, `durationMs`, and `outcome` (`ok`, `client_error`, `error`).
- Rejected requests log `traceId`, method/path, status, and error code; server
  errors log the error object. Passwords, tokens, secrets, `Authorization`, and
  `Cookie` header paths are redacted if ever passed to the logger.

### MongoDB configuration

`apps/api/src/db/mongo.ts` creates one lazily shared `MongoClient` with:

- `writeConcern: { w: 'majority' }` and `readPreference: 'primary'` (AD-5);
- configurable `minPoolSize` / `maxPoolSize` and `serverSelectionTimeoutMS`;
- `appName: 'rail-ticket-bd-api'`;
- a `hello` check that logs a warning if the connected deployment is not a
  replica set (`mongodb_connected_without_replica_set`), because transactions
  require a replica set (AD-2);
- `pingMongo()` used by readiness and `disconnectMongo()` used during shutdown.

Catalog collections (`stations`, `trains`, `routes`, `schedules`,
`departures`) and their indexes (including the unique
`{scheduleId, serviceDate}` departure index and single-field
`{"seats.holdExpiresAt"}` index) are declared in
`apps/api/src/modules/catalog/catalog.indexes.ts` and ensured lazily by the
Mongo repository on first use. Collection `$jsonSchema` validators and
migrations are not yet implemented.

### Graceful shutdown

On `SIGINT`/`SIGTERM` (or fatal `uncaughtException`), the server stops accepting
connections, closes MongoDB, and exits. A 10-second forced-exit timer prevents a
hung shutdown. If the HTTP close callback does not fire because a client is
stuck, the timer terminates the process.

---

## 8. Verification results

**Verification host:** Windows, Node v22.18.0, npm 10.9.3, no MongoDB server installed/running unless noted.

| Check | Command | Result |
| --- | --- | --- |
| Clean install | `npm install` (after removing `node_modules` and lockfile) | Passed; 454 packages; 0 vulnerabilities; `npm ls eslint` clean at `9.39.5` |
| Formatting | `npm run format:check` | Passed — all matched files formatted |
| Lint | `npm run lint` | Passed for `@rail-ticket-bd/api` and `@rail-ticket-bd/web` |
| Typecheck | `npm run typecheck` | Passed for both workspaces |
| Build | `npm run build` | Passed — API `tsc` output in `apps/api/dist`; Next 16.5.1 production build compiled `/` and `/_not-found` |
| Fresh typecheck/build | Removed `.next`, `next-env.d.ts`, `apps/api/dist`, then ran `npm run check` | Passed (format, lint, typecheck, API build, Next build) |
| Dev stack startup | `npm run dev` | Both ports bound: API `4000`, web `3000` |
| Production stack startup | `npm run start` (after build) | Both ports bound; API served health/errors and web proxied `/api/*` |
| API liveness | `GET http://127.0.0.1:4000/api/health` | `200`, JSON status `ok`, `x-request-id` present |
| API readiness (DB down) | `GET http://127.0.0.1:4000/api/health/ready` | `503`, `{ status: "not_ready", checks: { mongodb: "down" }, traceId }` |
| API not found | `GET http://127.0.0.1:4000/api/does-not-exist` | `404`, error envelope `NOT_FOUND` |
| API malformed JSON | `POST` invalid JSON | `400`, error envelope `VALIDATION_FAILED` |
| Web home | `GET http://127.0.0.1:3000/` | `200`, renders “Railway Ticket Booking” |
| Web proxy → API | `GET http://127.0.0.1:3000/api/health` | `200`, same API JSON (rewrite works) |
| Web proxy readiness | `GET http://127.0.0.1:3000/api/health/ready` | `503`, proxied readiness JSON |
| Web proxy not found | `GET http://127.0.0.1:3000/api/does-not-exist` | `404`, proxied error envelope |
| Env validation | Start API with invalid `MONGODB_URI` / non-numeric `PORT` | Exit code `1` before listening; listed `PORT` and `MONGODB_URI` field errors |
| Structured logs | Inspect API stdout | JSON lines with `traceId`, original `path` (token query string omitted: `/api/health`), status, duration |
| Graceful shutdown | Stop servers via test harness | Not directly exercised — harness force-terminated the process tree on Windows; implementation uses SIGINT/SIGTERM handlers with a 10 s forced-exit timer |
| Catalog unit + HTTP tests | `npm test` | Passed — 27 tests (validation, auth/ownership, search, availability/lazy expiry, capacity/freeze guards, index specs) using in-memory repositories |
| Full local gate | `npm run check` | Passed after catalog/test changes (format, lint, typecheck incl. tests, API build, Next build) |

> Catalog HTTP tests use injected in-memory `CatalogRepository` and
> `SessionRepository` implementations with a fixed clock; no live MongoDB
> repository/readiness `200` integration test has been run because no MongoDB
> server is installed on the verification host.

**Actual observed responses (dev and production runs):**

- `GET /api/health` → `200` `{"status":"ok","service":"api","timestamp":"...","uptimeSeconds":6}`
- `GET /api/health/ready` (MongoDB not running) → `503` `{"status":"not_ready","checks":{"mongodb":"down"},"traceId":"..."}`
- `GET /api/does-not-exist` → `404` `{"error":{"code":"NOT_FOUND","message":"Route not found","traceId":"..."}}`
- Malformed JSON → `400` `{"error":{"code":"VALIDATION_FAILED","message":"Request body is not valid JSON","traceId":"..."}}`
- `GET http://127.0.0.1:3000/` → `200` with “Railway Ticket Booking”
- `GET http://127.0.0.1:3000/api/health` → `200` with the same API payload (proxy verified)
- `GET http://127.0.0.1:3000/api/does-not-exist` → `404` with the proxied error envelope

> A live MongoDB readiness `200` check was **not** run because no MongoDB server is installed on the verification host (an attempted temporary `mongodb-memory-server` download timed out outside the repo and was abandoned). The readiness code path is implemented and will return `200` once a replica-set `MONGODB_URI` is reachable. Update this table after running against MongoDB.

---

## 9. What to build next

Follow [`DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md):

1. Confirm decision gates (especially AD-14 API hosting and Q19/Q20 schema decisions) and provision a MongoDB replica set.
2. Complete M1 (`auth`): registration/login/verification/password reset/session rotation, CSRF, rate limits, and admin user management; only minimal session lookup/capability checks exist now.
3. Run catalog/search tests against MongoDB and add the replica-set integration/concurrency test harness alongside M4.
4. Implement bookings/payments/email and the deferred operator manifest endpoint; add CI to run `npm run check` plus integration tests.

When adding a business module, follow `apps/api/src/modules/README.md`:
create a private module folder with a `public.ts` façade, expose only services to
other modules, raise `AppError` for domain failures, and update `openapi.yaml`
before implementing new routes.
