# Development Roadmap

**Status:** Approved planning baseline for delivery sequencing  
**Last updated:** 2026-12-15  
**Inputs:** [`PROJECT_OVERVIEW.md`](./PROJECT_OVERVIEW.md), [`REQUIREMENTS.md`](./REQUIREMENTS.md), [`ARCHITECTURE.md`](./ARCHITECTURE.md), [`DATABASE_DESIGN.md`](./DATABASE_DESIGN.md), [`TECHNICAL_DECISIONS.md`](./TECHNICAL_DECISIONS.md), [`openapi.yaml`](./openapi.yaml)

This roadmap sequences delivery by technical dependency and risk, not by feature count. The central business guarantee — **a seat is never sold twice** — depends on MongoDB replica-set topology, embedded per-departure inventory, and a single-document conditional claim. Everything else is ordered around proving that guarantee early.

---

## 1. Delivery principles

1. **Prove the risky core before building breadth.** Holds, atomic claims, expiry, and idempotency (FR-SEAT-03, SA-06, AC-03, AC-04) come before operator/admin screens and email polish.
2. **Two deployables, one owner of business rules.** `web` (Next.js) renders only; `api` (Express) owns all rules, all writes, and all authorisation (AD-15, AR-01, AR-02).
3. **MongoDB is a replica set in every environment.** Without a replica set, T1–T5 transactions fail at runtime (AD-2, R4). Local dev and CI must mirror production topology (AD-13).
4. **Lazy expiry is authoritative; cron is a backstop.** No correctness guarantee depends on scheduled-job timing (AR-39, SA-04).
5. **Idempotency is part of every write contract.** Holds, payment initiation, IPN handling, cron sweeps, and emails must tolerate duplicates (AD-6, AD-19, NFR-REL-03).
6. **Decision gates are explicit.** A phase does not start if a blocking product/technical decision is unresolved; defaults listed in the docs are used only where explicitly marked non-blocking.

---

## 2. Dependency overview

```mermaid
flowchart LR
  M0["M0 Foundation<br/>(this scaffold)"] --> M1["M1 Accounts & Access"]
  M0 --> M2["M2 Catalog & Departures"]
  M1 --> M3["M3 Search & Availability"]
  M2 --> M3
  M3 --> M4["M4 Holds & Bookings<br/>(critical concurrency path)"]
  M1 --> M4
  M4 --> M5["M5 Payments & Confirmation"]
  M5 --> M6["M6 Email & Ticket Delivery"]
  M1 --> M7["M7 Operator & Admin"]
  M2 --> M7
  M4 --> M7
  M5 --> M7
  M5 --> M8["M8 Hardening & Launch"]
  M6 --> M8
  M7 --> M8
```

**Critical path:** `M0 → M2 → M3 → M4 → M5 → M8`  
**Maximum safe parallelism after M0:** `M1` (accounts) can run alongside `M2` (catalog). `M4` cannot start without both because a hold requires an authenticated passenger and a materialised departure. `M7` can start operator catalog screens once `M1` + `M2` land, while `M4`/`M5` are still in progress.

---

## 3. Decision gates (start before the dependent phase)

| Gate | Decisions needed | Blocks | Owner | Notes |
| --- | --- | --- | --- | --- |
| **G0 — Topology & hosting** | AD-1 (MongoDB), AD-2 (replica set all envs), AD-3/AD-17 (embedded seats), AD-5 (majority writes/primary reads), AD-13 (test topology), AD-14 (separate Node host for API), AD-15 (web never touches DB) | M0 local DB, M4 correctness tests, M8 deploy | Engineering / Product | Most are already reflected in `ARCHITECTURE.md`; confirm AD-14 hosting and provision Atlas/local replica set before M4 concurrency tests. |
| **G1 — Inventory schema** | Q20/AD-24/AD-25 seat numbering & layout; AD-27 (`activeHoldKey` pattern); AD-28 (seats stay embedded) | M2 departure schema, M3 seat map UI | Product / Engineering | Seat array works as 1–100 meanwhile; final labels/layout affect UI and `seats[].label`. |
| **G2 — Booking schema** | Q19/AD-26 passenger name per seat vs per booking; AD-29 snapshot fields; BR-07/Q17 hold TTL (default 10 min); BR-13/AD-8 one active hold | M4 bookings schema | Product | Q19 is blocking for the bookings document shape. |
| **G3 — Payment & exceptions** | AD-7 (IPN validation API mandatory), AD-9/AD-31/Q24 exception resolution powers, Q22/AD-10 reconciliation window, Q28 tax display, SSLCommerz sandbox credentials | M5 payment module, M7 admin exception resolution | Product / Finance | Q24 and Q28 are explicitly marked blocking in `REQUIREMENTS.md`. |
| **G4 — Email & ticket** | AD-22 email provider + retry policy, Q16 email content, Q23 QR payload, verified sending domain | M6 email delivery | Product / Ops | Outbox write is needed inside T3 (M5); drain/templates follow in M6. |
| **G5 — Launch readiness** | Q13 scale target, Q18 operator data visibility, Q25 cut-off (default 15 min), Q27 language, Q29/Q31 QR verification scope, Q30 retention, AD-30 TTL windows, AD-32 audit cadence | M8 launch | Product / Ops / Legal | Non-blocking for build; needed before launch sign-off. |

> **Lead-time items to begin in M0/M1:** Vercel project + domain, MongoDB Atlas replica-set cluster, SSLCommerz sandbox onboarding, transactional email provider + domain verification. These do not block scaffolding but will block M5/M6/M8 if left late.

---

## 4. Milestones

### M0 — Foundation (initialized by this setup)

**Depends on:** none (G0 for live MongoDB connection)  
**Modules:** root workspace, `apps/web`, `apps/api`, shared tooling  
**Scope delivered:**

- npm workspaces monorepo with separate `web` and `api` deployables.
- Next.js (App Router) + TypeScript shell; same-origin `/api/*` rewrite proxy to Express.
- Express + TypeScript API with modular layout, Zod environment validation, structured JSON logging with request trace IDs, centralized `AppError`/error-envelope middleware, liveness/readiness endpoints.
- MongoDB driver configuration with pool/timeout/write-concern settings, health ping, replica-set detection warning, graceful shutdown.
- ESLint flat configs, Prettier, EditorConfig, `.env.example` files, development/build/lint/typecheck/format scripts.
- `docs/PROJECT_SETUP.md` with runbook and verified startup results.

**Exit criteria:**

- `npm install`, lint, typecheck, and builds succeed.
- API liveness returns 200; readiness reports 200 when MongoDB is reachable and 503 with diagnostic body when it is not.
- Web starts and serves its landing shell; `/api/health` proxies through Next to the API.
- No business routes, collections, authentication, or payment logic exist.

---

### M1 — Accounts & Access

**Depends on:** M0, G0  
**Modules:** `auth` (+ shared RBAC capability map), UI auth pages  
**Scope:**

- `users`, `sessions`, `auth_tokens` collections with indexes and validators per `DATABASE_DESIGN.md` §4.1–4.3.
- Registration, email verification, login/logout, password reset, profile read/update; Argon2id hashing; opaque database-backed sessions with hashed tokens and rotation; single-use hashed auth tokens (FR-ACC-01…05, AR-11…15).
- Capability-based authorisation map and route middleware; exclusive roles; no `role === 'admin'` scattered in handlers (AR-16…18, RBAC-01…05).
- Admin user management endpoints can be stubbed behind capability checks, completed in M7.
- Shared-store CSRF/Origin protection and rate limiting foundation for auth endpoints (AR-20, AR-22). In-memory rate limits are not acceptable for multi-instance deployment.
- Transactional account-email writes go through `email_outbox`; actual delivery wiring completes in M6 (FR-EML-05).
- Audit hooks for admin/sensitive actions (FR-ACC-08, FR-ADM-07).

**Key acceptance/negative tests:** FR-ACC-01…08, RBAC-01…05, AC-22 (suspension effective next request), AC-24 (admin cannot book), forged/expired session and token cases.

**Exit criteria:** auth contract in `openapi.yaml` implemented; all auth errors use the shared error envelope; session revocation and role re-evaluation work per request; email provider is not required to test queued outbox rows.

---

### M2 — Catalog & Departure Materialisation

**Depends on:** M0, M1 (for operator/admin capabilities), G1  
**Modules:** `catalog` (+ operator API surface in M7 can consume it)  
**Scope:**

- Collections/indexes/validators for `stations`, `trains`, `routes`, `schedules`, `departures` (`DATABASE_DESIGN.md` §4.4–4.8).
- Operator CRUD for trains, routes, schedules (FR-OPR-01…03), initial version with freeze/capacity rules enforced where sales exist (BR-01, BR-12, FR-OPR-06/07; full edge cases verified with M4).
- Departure materialisation job: rolling 30-day window, exactly 100 seats embedded per departure, idempotent upsert on `(scheduleId, serviceDate)` (FR-OPR-04, SA-07/08, D12, AR-37).
- Job-run lease in `job_runs` and job registry in `platform` module; scheduled trigger wiring (cron) can be local/CI-triggered until M8 deploy.
- Decimal128 money helpers and `schemaVersion` conventions in shared kernel (DM-03, DM-07, BR-18).
- Operator departure list, sold/available counts, and manifest read (name + seat only; contact details admin-only per Q18 default) — FR-OPR-05.

**Key acceptance tests:** BR-01 seat count exactly 100; idempotent re-materialisation; unique `(scheduleId, serviceDate)`; AC-25 capacity guard once hold/sold states exist.

**Exit criteria:** dated departures with embedded seat arrays materialise for the next 30 days; seat shape is frozen after G1; materialisation job is safe to run concurrently twice.

---

### M3 — Search & Availability

**Depends on:** M1, M2  
**Modules:** `catalog` read service + `inventory` read side, passenger UI search/seat-map shell  
**Scope:**

- Search endpoint by origin/destination/date with route order, future departure, 0–30 day window validation, ordering by departure time, distinguishing no-route vs sold-out responses (FR-SRC-01…07, BR-06, BR-20, SA-09, AC-27).
- Availability derived directly from embedded seat states with lazy expiry applied at read time (SA-01, SA-04, SA-05, AD-11). No denormalised availability counter.
- Seat map read endpoint (available / held by me / unavailable) and departure detail endpoint per `openapi.yaml`.
- UI: responsive search form/results and read-only seat map skeleton; no hold mutation yet.
- Performance baseline for indexed departure search against seeded data.

**Key acceptance tests:** AC-28 (held seats reduce availability), AC-29 (passed departures hidden/rejected), window boundary rejection, origin = destination / unknown station validation, availability parity between search and seat map.

**Exit criteria:** search results never show more availability than the seat-state truth; seat map and search share one availability rule; no writes to inventory occur in this milestone.

---

### M4 — Holds & Bookings (critical concurrency path)

**Depends on:** M1, M2, M3, G1, G2, G0 replica set + test topology  
**Modules:** `inventory`, `bookings`, shared idempotency/idempotency-key store, passenger UI hold flow  
**Scope:**

- `bookings`, `booking_events`, `idempotency_keys` collections/indexes per `DATABASE_DESIGN.md` §4.9–4.10, §4.15.
- **T1 claim transaction:** insert booking (`held`, unclaimed) + single conditional `findOneAndUpdate` on departure document claiming all 1–4 seats atomically (`status: scheduled`, future departure, every requested seat available or lazily expired); on failure mark booking inert/failed and return 409 naming conflicting seats (FR-SEAT-03/07, SA-06, SA-11, AR-25/26, AD-3/AD-4/AD-18).
- Validation edge rules: 1–4 unique valid seat numbers, verified passenger only, one active hold per passenger via partial unique index on `activeHoldKey` (BR-02, BR-13, AD-8), no auto-substitution.
- Idempotency-Key header contract scoped per user with request-hash replay and 422 on key reuse with different payload (AD-6, AD-19, FR-SEAT, AC-05).
- Hold TTL (`holdExpiresAt` absolute UTC), release endpoint, lazy expiry, expiry sweeper backstop with job lease, payment-protection flag field prepared for M5 (FR-SEAT-05/09, FR-BKG-09, LC-1, LC-3, SA-04, SA-10, AR-39).
- Booking reference generator (unique, human-readable, non-predictable), immutable snapshot of train/departure/fare, booking detail/history endpoints, append-only booking events (FR-BKG-01…08, FR-BKG-03/04, AD-20, DM-02/05/06).
- Ownership enforcement: cross-user reads return 404; terminal bookings reject edits (FR-BKG-06/07, AR-16…18, AC-21, AC-26).
- Passenger UI: seat selection, hold countdown, release, reload/re-entry of active hold, booking history/detail shell.

**Key acceptance tests (must run against replica-set topology):** AC-02, AC-03 (N parallel claims for last seat → exactly one succeeds), AC-04 (4-seat partial collision → zero held), AC-05 (duplicate submit → same booking), AC-07/AC-08 (expiry boundary), AC-09 (release), AC-20, AC-21, AC-26, AC-28, AC-29. Add deterministic property/integration tests for `seats[]` integrity (100 unique 1–100).

**Exit criteria:** concurrency suite passes repeatedly against the production-like topology; no loop of per-seat updates exists; booking status is a projection of append-only events; sweeper is idempotent under overlapping runs.

---

### M5 — Payments & Confirmation

**Depends on:** M4, M1, G3, provisioned SSLCommerz sandbox  
**Modules:** `payments`, cross-module writes to `bookings`/`inventory`, IPN webhook route, UI checkout/return pages  
**Scope:**

- `payments`, `payment_events`, `payment_exceptions` collections/indexes/validators (`DATABASE_DESIGN.md` §4.11–4.13).
- Payment initiation endpoint: server-side amount from booking, `Idempotency-Key`, **T2** transaction (insert attempt `initiated`, set booking `payment_pending`, set hold-protection flag); gateway session creation outside transaction; persist provider ref (FR-PAY-01…03, LC-2, AR-23/24, AC-10/11/18).
- Hosted checkout redirect, return page that only reports state (never confirms), browser back/reload safe (FR-PAY-04, BR-10, AC-12).
- IPN handler: acknowledge fast, call gateway validation API as authoritative source, verify amount/currency/reference/status against stored booking, store raw event hash/forensics, reject/log forged or terminal/invalid cases (FR-PAY-05, 07, AD-7, EC-12…15, AC-13…15).
- **T3** confirmation transaction: unique `eventKey` dedupe, mark payment `succeeded`, confirm booking, flip seats `held → sold`, insert `email_outbox` row for confirmation; idempotent replay/out-of-order handling (FR-PAY-06, LC-1/LC-2, AR-27).
- **T4** failure/expiry release path with payment protection respected; gateway downtime/timeout handling (`unknown`, not silently confirmed/released); reconciliation window job opening `payment_exceptions` (FR-PAY-08/09/12, AD-10, EC-06/10/11, AC-16…18).
- Admin payment visibility endpoints can be exposed here or completed with admin UI in M7.

**Key acceptance tests:** AC-01 payment portion, AC-06, AC-10…18, forged IPN, duplicate/late/out-of-order IPN, amount tampering, gateway timeout fake. Use deterministic gateway fakes (success, failure, timeout, duplicate callback, late callback) per Overview §5.11.

**Exit criteria:** a booking can only become `confirmed` through a validated IPN inside T3; duplicate IPNs create exactly one transition and one outbox row; no network call exists inside any transaction; checksum/amount mismatch never changes state.

---

### M6 — Email & Ticket Delivery

**Depends on:** M5 (T3 writes outbox row), G4, email provider/domain  
**Modules:** `notifications`, outbox drain job, ticket/confirmation UI  
**Scope:**

- `email_outbox` collection/indexes (`DATABASE_DESIGN.md` §4.14); drain job with `dedupeKey`, bounded retries/backoff, provider message ID recorded, lease-safe concurrency (FR-EML-03, AR-37…39, AC-19).
- Templates: account verification/password reset emails (from M1) and booking confirmation with reference, departure details, seats, amount, QR payload per Q23; no mutating unauthenticated links (FR-EML-02/05/06, Q16).
- Ticket/resend endpoint and rate limiting; resend does not create new booking/payment records (FR-EML-04, EC-24).
- In-app ticket view as fallback when email provider is down (EC-15).

**Key acceptance tests:** AC-19 (retry dedupe), confirmation email queued exactly once on T3, provider-down booking remains confirmed, resend rate limit.

**Exit criteria:** email failure never changes booking state; outbox drain is idempotent and bounded; confirmation content renders from committed booking snapshot only.

---

### M7 — Operator & Admin Console

**Depends on:** M1, M2, M4 (sales state), M5 (payments/exceptions), G3 for exception resolution  
**Modules:** `admin`, operator/admin UI screens, catalog/booking/payment read APIs  
**Scope:**

- Operator screens: trains, routes, schedules, departure materialisation status, departure counts/manifest (name + seat only), freeze rules once any seat sold, capacity reduction guard (FR-OPR-01…09, BR-12, EC-17, EC-18, AC-25).
- Admin screens: user list/search/filter, role changes, suspend/reactivate with immediate session rejection, last-admin guard, booking/payment inspection, exception queue and resolution per AD-9/Q24, audit log view, platform stats (FR-ADM-01…07, RBAC-05, AC-22, AC-30).
- **T5** admin exception resolution transaction with audit log write; capabilities enforced server-side; negative tests per role per endpoint (NFR-SEC-03, RBAC-01…05, AC-23, AC-24).
- Audit log collection/indexes/validators and insert-only enforcement (`DATABASE_DESIGN.md` §4.16).

**Key acceptance tests:** AC-22 (suspension mid-flow), AC-23 (operator boundary), AC-24 (role separation), AC-25 (capacity guard), AC-30 (audit completeness). Full RBAC negative matrix for every route.

**Exit criteria:** every operator/admin capability is enforced by API middleware + service ownership checks, never UI hiding; role changes/suspensions apply on next request; all state-changing admin actions audited.

---

### M8 — Hardening, Operations & Launch

**Depends on:** M5, M6, M7, G5, provisioned deployment targets  
**Modules:** all modules, `platform` jobs/health/observability, deployment configuration  
**Scope:**

- Remaining background jobs: payment reconciliation (`unknown → exception`), drift audit comparing seats/bookings/payments/expiry, outbox drain scheduling, departure materialisation cron; lease safety and alert thresholds (AD-23, AD-32, AR-37…39, NFR-REL-02/04).
- Security hardening: HTTPS/HSTS, cookie flags, CSRF, shared-store rate limits, secret scanning, dependency audit, authorization negative suite, no PII/secrets in logs (AR-20/21/22/33/34/36, NFR-SEC-01…06).
- Performance/load tests against NFR targets: search p95 < 1 s, hold p95 < 1.5 s, IPN < 5 s; verify pooling under concurrency (NFR-PERF-01…03, NFR-MNT-02).
- Observability: structured logs with trace IDs on all state transitions, metrics/counters for hold conflicts, IPN rejections, expiry sweeps, email failures; alertable dashboards (NFR-OBS-01/02, AR-32/35).
- Deployment: `web` on Vercel, `api` on approved long-lived Node host (AD-14), MongoDB Atlas replica set, cron scheduling, environment/secrets configuration, backups + documented restore drill (NFR-DATA-02), runbooks for stuck holds/exceptions/gateway outage.
- Full acceptance suite AC-01…AC-30 + concurrency/replay suite green on production-like topology; traceability audit against `REQUIREMENTS.md`.

**Exit criteria:** all Must functional requirements and NFRs verified; operational runbooks and backup restore tested; no open blocking decisions; launch sign-off on G5.

---

## 5. Parallel workstreams

| Workstream | Starts | Runs through | Notes |
| --- | --- | --- | --- |
| **Backend modules** (`auth`, `catalog`, `inventory`, `bookings`, `payments`, `notifications`, `admin`, `platform`) | M0 | M8 | Enforce `public.ts` façades, no circular imports, service-only cross-module calls (AR-06…10). |
| **Frontend** | M0 shell | M8 | Auth UI in M1, search/seat map in M3/M4, checkout/return in M5, operator/admin in M7. UI never holds business rules (AR-01). |
| **Test harness** | M0/M1 | M8 | Replica-set integration environment, deterministic gateway/email fakes, concurrency suite built alongside M4, not after. |
| **Security & abuse controls** | M1 | M8 | Capability matrix + negative tests early; CSRF/rate limiting shared store before public launch. |
| **Observability & jobs** | M0 health/logging | M8 | Request trace IDs and error envelope standardized now; metrics, job leases, and alerts expand with each module. |
| **External provisioning** | M0 | M5 | Start Atlas, Vercel, SSLCommerz sandbox, email domain early; these have lead times outside engineering control. |
| **Documentation & contracts** | M0 | M8 | Keep OpenAPI contract and collection/index docs synchronized per milestone; update setup/runbooks as scripts evolve. |

---

## 6. Ordering rationale and key risks

| Ordering choice | Why it cannot move later without rework |
| --- | --- |
| Foundation before business modules | Env validation, error envelope, trace IDs, health checks, module boundaries, and Mongo configuration are cross-cutting. Retrofitting them changes every handler and log line. |
| Replica-set topology before M4 | Standalone `mongod` passes single-threaded tests and fails transactions at runtime (R4). Concurrency tests must mirror production (AD-13). |
| Embedded seat claim (AD-3) before booking UX | The claim filter is the oversell guarantee. Building UI/checkout first would encode assumptions that break when atomic multi-seat claims replace per-seat writes. |
| Payments after holds | Hold-then-charge (D1) requires T1/T2/T4 and idempotency contracts first; reversing this creates orphaned charges with no refund path (D5, A15). |
| Outbox insert in T3, delivery in M6 | Confirmation must be queued atomically with the booking transition, but external email calls must never sit inside a transaction (AR-23, FR-EML-03). |
| Operator/admin console after core flows | Admin exception resolution depends on payment states (Q24/AD-9); operator freeze/capacity rules depend on real sold/hold states from M4. |
| Observability/load/audit jobs before launch | Reconciliation and drift audits close MongoDB's cross-collection gaps; without them, silent drift is only detected by customers. |

**Top risks carried by this sequence:** R1/R2 (oversell/partial claim) and R4 (no transactions) are attacked in M0/M4 via topology and concurrency tests; R5 (forged IPN) is attacked in M5 via validation API mandatory + amount/reference checks; R6 (duplicates) is attacked across M1/M4/M5/M6 via idempotency keys, unique event keys, and outbox dedupe; R7 (availability drift) is prevented by AD-11 derive-don't-cache in M3 and audited in M8.

---

## 7. Definition of Done (every milestone)

A milestone is done only when:

- All its requirements have implementation + automated tests (unit/integration where applicable) and its mapped ACs pass.
- New API routes match `openapi.yaml` or the contract is updated first; every error uses the shared error envelope with a stable code and trace ID.
- Authorisation is server-side and covered by a negative test per role.
- No network call sits inside a database transaction; writes are idempotent where retries/callbacks are possible.
- Logs are structured and free of PII/secrets; job runs have leases if they can overlap.
- `npm run lint`, `npm run typecheck`, `npm run build`, and the relevant test suite pass in CI.
- Docs/runbooks and `PROJECT_SETUP.md` are updated for any new environment variables, scripts, or operational procedures.

---

## 8. Immediate next actions after this scaffold

1. Confirm G0 (especially AD-14 API hosting) and provision local/Atlas replica set; run `npm run dev` with a reachable MongoDB and verify `/api/health/ready` returns 200.
2. Resolve G2/Q19 before writing booking schema, and G1/Q20 before finalising seat labels.
3. Start M1 (`auth`) and M2 (`catalog`) in parallel; begin external provisioning (SSLCommerz, email, Vercel) in parallel.
4. Add CI pipeline running install, format check, lint, typecheck, build, and replica-set integration tests.
