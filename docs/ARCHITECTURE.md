# Architecture — Modular Monolith

**Inputs:** [`PROJECT_OVERVIEW.md`](./PROJECT_OVERVIEW.md) (D1–D12), [`REQUIREMENTS.md`](./REQUIREMENTS.md), [`TECHNICAL_DECISIONS.md`](./TECHNICAL_DECISIONS.md) (AD-1…AD-13).
**Stack:** Next.js (UI) · Express.js (API) · TypeScript · MongoDB.
**Decisions introduced here:** AD-14…AD-24 (see §9). **No code.**

---

## 1. Shape of the system

One repository, **two deployables**, one database:

- **`web`** — Next.js. Renders UI, owns no business rules, never touches MongoDB.
- **`api`** — Express. Owns every rule, every write, and all authorisation.
- **MongoDB** — a replica set (AD-2), single database, one collection set owned by the API.

The "monolith" is the Express process: internally split into modules with enforced import boundaries, deployed together. Modules are separated for comprehensibility and future extraction, not because they run apart.

```mermaid
flowchart LR
  subgraph Client
    B[Browser]
  end

  subgraph Web["web · Next.js on Vercel"]
    RSC[Server Components]
    CL[Client Components]
    RW["/api/* rewrite proxy"]
  end

  subgraph API["api · Express + TypeScript"]
    direction TB
    HTTP[HTTP layer<br/>routers · middleware · error mapper]
    subgraph Modules["Application modules"]
      AUTH[auth]
      CAT[catalog]
      INV[inventory]
      BKG[bookings]
      PAY[payments]
      NOT[notifications]
      ADM[admin]
    end
    JOBS[jobs / scheduler]
    SHARED[shared kernel<br/>errors · logger · clock · money · ids]
  end

  DB[(MongoDB replica set)]
  GW[[SSLCommerz]]
  MAIL[[Email provider]]

  B -->|HTTPS| RSC
  B -->|HTTPS| CL
  CL -->|fetch /api/*| RW
  RW -->|proxy, first-party cookies| HTTP
  HTTP --> Modules
  JOBS --> Modules
  Modules --> SHARED
  Modules --> DB
  PAY -->|session + IPN| GW
  NOT -->|outbox drain| MAIL
  GW -.->|IPN callback| HTTP
```

**Why proxy `/api/*` through Next instead of calling Express cross-origin:** cookies stay first-party, `SameSite=Lax` remains usable, CORS disappears, and the browser origin never changes. The cost is one extra hop and a Next rewrite config.

---

## 2. Frontend / backend boundary

| Concern | `web` (Next.js) | `api` (Express) |
| --- | --- | --- |
| Routing, layout, seat-map interaction | ✅ | — |
| Form-level validation (feedback only) | ✅ | authoritative |
| Authentication state | reads session cookie via API | issues/rotates/revokes |
| Authorisation | hides UI affordances | **enforces, always** |
| Availability queries | renders | computes from seat state |
| Seat claim, booking, payment | calls API | owns |
| Emails, IPN, cron | — | owns |

**Rules**

| ID | Rule |
| --- | --- |
| AR-01 | `web` contains no business rule that affects money, seats, or access. UI checks are cosmetic. |
| AR-02 | `web` never imports server data code and never receives database credentials. |
| AR-03 | Every API response is renderable from data alone; no server-side session state is required for correctness. |
| AR-04 | Shared `types` package is types-only — no runtime logic, no database models. |
| AR-05 | Server Components may fetch the API during render; mutating actions are always client-initiated through forms/actions. |

**Trade-off.** This duplicates a fetch layer that Next could skip by talking to MongoDB directly, and adds ~10–30 ms per read. It buys exactly one authorisation surface. With three roles and a payment path, a second enforcement point is a liability, not an optimisation.

---

## 3. Backend modules

| Module | Owns | Collections | Does not |
| --- | --- | --- | --- |
| `auth` | Registration, verification, login, sessions, password reset, RBAC capability check | `users`, `sessions`, `auth_tokens` | Manage trains, bookings |
| `catalog` | Stations, trains, routes, schedules, departure materialisation | `stations`, `trains`, `routes`, `schedules`, `departures` | Own seat states |
| `inventory` | Seat availability, atomic claims, releases, expiry sweeper | `departures.seats` | Price, charge, email |
| `bookings` | Booking lifecycle, history, reference generation | `bookings`, `booking_events` | Call the gateway |
| `payments` | Session init, IPN validation, payment state, reconciliation | `payments`, `payment_events`, `payment_exceptions` | Decide seat availability |
| `notifications` | Outbox, templates, retries | `email_outbox` | Know business rules |
| `admin` | User administration, audit view, exception resolution | `audit_logs` (+ reads all) | Bypass module rules |
| `platform` | Health, config, job registry, request context | `job_runs`, `system_flags` | Business logic |

### Layering inside each module

`router → controller → service (use case) → repository → model/collection`.

| ID | Rule |
| --- | --- |
| AR-06 | Controllers never touch repositories directly; services never touch `req`/`res`. |
| AR-07 | A module may call another module's **service interface**, never its repository or collection. |
| AR-08 | Cross-module writes happen in one direction only: `payments → bookings`, `bookings → inventory`, `notifications` receives events, never initiates. |
| AR-09 | No circular module imports; dependency direction is enforced by lint, not convention. |
| AR-10 | Each module exports a `public.ts` façade; everything else is private to the module. |

**Why modules at all, if one process?** The expensive mistakes in this product are cross-cutting: a payment handler quietly flipping seat state, or an admin endpoint reusing a passenger query. Module boundaries make those imports visible in review.

---

## 4. Authentication and authorisation

### 4.1 Authentication — opaque session cookies

| ID | Decision |
| --- | --- |
| AR-11 | Passwords hashed with Argon2id; parameters stored with the hash for future rehashing. |
| AR-12 | Sessions are database-backed: a random opaque token in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie; only the token's hash is stored. |
| AR-13 | Session validity is checked per request, so suspension and role change take effect on the next request (RBAC-04, FR-ACC-07). |
| AR-14 | Login rotates the session ID; logout revokes server-side. |
| AR-15 | Email verification and password-reset tokens are single-use, hashed at rest, and TTL-expired. |

**Why not JWT.** A JWT cannot be revoked without a server-side deny-list, which recreates the session table while losing its simplicity. The requirement that a suspended admin's access dies immediately is incompatible with stateless tokens.

**Trade-off.** Every request costs one indexed lookup. Acceptable: it is a single primary-key read, and it is the mechanism that makes suspension and RBAC-04 honest.

### 4.2 Authorisation — capabilities, not role strings

Roles are exclusive (BR-16). Each role maps to a capability set at one place; middleware checks `capability ∈ role`, never `role === 'admin'` scattered through handlers.

| Capability | Passenger | Operator | Admin |
| --- | --- | --- | --- |
| `booking:create` | ✅ | — | — |
| `booking:read:own` | ✅ | — | ✅ |
| `catalog:write` | — | ✅ | ✅ |
| `manifest:read` | — | ✅ | ✅ |
| `user:manage` | — | — | ✅ |
| `payment:read` | — | — | ✅ |
| `exception:resolve` | — | — | ✅ |
| `audit:read` | — | — | ✅ |

| ID | Rule |
| --- | --- |
| AR-16 | Authorisation is a route-level middleware plus ownership checks in services (`booking.userId === actor.id`). |
| AR-17 | Admin does **not** inherit passenger capabilities (RBAC-02); the seat-claim path rejects admin sessions. |
| AR-18 | Denials return 403 with no resource existence leak; cross-user reads return 404, not 403. |
| AR-19 | Sensitive actions (role change, suspension, exception resolution) require a fresh session check and are audited. |

### 4.3 CSRF and transport

| ID | Rule |
| --- | --- |
| AR-20 | Mutating requests require an `Origin` match and a double-submit CSRF token; `SameSite=Lax` alone is not treated as sufficient. |
| AR-21 | `Secure` cookies only; HSTS at the edge; no secrets in URLs. |
| AR-22 | Rate limits on login, registration, reset, and hold creation — shared-store backed, since in-memory counters do not survive multiple instances. |

---

## 5. Request flows

### 5.1 Seat hold (the critical path)

```mermaid
sequenceDiagram
  autonumber
  participant U as Passenger
  participant W as web
  participant A as api/inventory
  participant D as MongoDB

  U->>W: Select 1-4 seats, click Hold
  W->>A: POST /bookings  (idempotency-key)
  A->>D: read availability (lazy expiry applied)
  A->>D: TX: insert booking (held, unclaimed)
  A->>D: TX: conditional claim of all seats on departure doc
  alt all seats available
    D-->>A: claimed, inventoryVersion++
    A->>D: TX commit, booking marked claimed
    A-->>W: 201 booking + holdExpiresAt
    W-->>U: seat map with countdown
  else any seat taken
    D-->>A: no match
    A->>D: TX abort, booking marked failed
    A-->>W: 409 with conflicting seat numbers
    W-->>U: refresh availability
  end
```

### 5.2 Payment and confirmation

```mermaid
sequenceDiagram
  autonumber
  participant U as Passenger
  participant A as api/payments
  participant G as SSLCommerz
  participant D as MongoDB

  U->>A: POST /bookings/:ref/payment (idempotency-key)
  A->>D: TX: payment attempt (initiated), protect hold
  A->>G: create session (outside TX)
  G-->>A: redirect URL + tran id
  A->>D: persist provider ref
  A-->>U: 303 redirect
  U->>G: pay
  G-->>A: IPN (untrusted)
  A->>G: validate transaction (authoritative)
  G-->>A: valid + amount + status
  A->>D: TX: dedupe event, confirm booking, seats held→sold, outbox insert
  A-->>G: 200
  G-->>U: browser returns
  U->>A: GET booking (shows confirmed, or awaiting confirmation)
```

---

## 6. Transaction boundaries

| TX | Collections | Contents | Why together |
| --- | --- | --- | --- |
| **T1** Claim | `bookings`, `departures` | Insert booking as `held`, conditionally claim N seats, stamp `holdId`/`holdExpiresAt` | A booking must never exist holding seats it did not claim, nor seats be held by a booking that does not exist |
| **T2** Payment start | `payments`, `bookings`, `booking_events` | Insert attempt, set `payment_pending`, set hold-protected flag | Prevents expiry during checkout (FR-PAY-12) |
| **T3** IPN confirm | `payment_events`, `payments`, `bookings`, `departures`, `email_outbox` | Dedupe insert, mark paid, confirm booking, seats → `sold`, queue email | One external fact must move every dependent record once |
| **T4** Failure/expiry | `bookings`, `departures`, `booking_events` | Release seats, terminal status | Seats and status must not disagree |
| **T5** Admin resolution | `payment_exceptions`, `bookings`, `audit_logs` | Record resolution, apply allowed effect, audit | Only audited path that may force a state |

| ID | Rule |
| --- | --- |
| AR-23 | No network call (gateway, email) inside a transaction — ever. |
| AR-24 | Every transaction is short (single digits of documents) and uses majority write concern. |
| AR-25 | Transactions are wrapped in a retry helper that retries transient errors only, and the enclosed work is idempotent. |
| AR-26 | Where a single-document conditional write suffices (claim conflict detection, sweeper release), no transaction is opened — the atomic write is the primitive. |
| AR-27 | T3 may receive duplicate and out-of-order events; the unique event key plus expected-state guard makes it a no-op or a correction, never a double-apply. |

**Key nuance.** T1's correctness comes from the **single-document conditional claim**, not from the transaction. The transaction only prevents an orphan booking. If transactions were unavailable, the system would still never oversell — it could only leave unreferenced holds, which the sweeper reclaims. That is a deliberate defence-in-depth ordering.

---

## 7. Error handling and logging

### 7.1 Error model

One error shape everywhere:

| Field | Content |
| --- | --- |
| `code` | Stable machine code (`SEAT_UNAVAILABLE`, `HOLD_EXPIRED`, `PAYMENT_ALREADY_IN_FLIGHT`, `FORBIDDEN`, `VALIDATION_FAILED`) |
| `message` | Human-readable, safe to display |
| `details` | Optional; e.g. the conflicting seat numbers |
| `traceId` | Matches the server log entry |

| HTTP | When | Notes |
| --- | --- | --- |
| 400 | Schema/validation failure | Field-level details |
| 401 | No or invalid session | Never reveals whether an account exists |
| 403 | Authenticated, not permitted | |
| 404 | Missing **or** not owned | Prevents existence probing |
| 409 | Seat conflict, duplicate reference, state conflict | `SEAT_UNAVAILABLE` carries seats |
| 410 | Hold expired | Client must restart selection |
| 422 | Business rule violation (5 seats, past departure, outside window) | |
| 429 | Rate limit | `Retry-After` |
| 502/504 | Gateway/validation unavailable | Retryable; booking untouched |
| 500 | Unexpected | Generic message, full detail only in logs |

| ID | Rule |
| --- | --- |
| AR-28 | One error-mapping middleware converts domain errors and database errors; handlers never format errors themselves. |
| AR-29 | MongoDB duplicate-key (`E11000`) is mapped to the **domain** conflict it represents — never surfaced raw. |
| AR-30 | Unknown errors log with `traceId` and return a generic body; no stack traces, queries, or PII reach the client. |
| AR-31 | Idempotent replays return the original outcome (including its status), not a new error. |

### 7.2 Logging

| ID | Rule |
| --- | --- |
| AR-32 | Structured JSON logs with `traceId`, `route`, `userId` (hashed), `bookingRef`, `durationMs`, `outcome`. |
| AR-33 | Log **events**, not payloads: state transitions (`held→payment_pending`), IPN receipt/validation outcome, email attempts. |
| AR-34 | Redact tokens, cookies, passwords, gateway credentials, and card-adjacent fields before serialisation. |
| AR-35 | Business counters (hold conflicts, IPN rejections, expiry sweeps, email failures) are emitted as metrics, not only log lines (NFR-OBS-02). |
| AR-36 | No PII in log messages; reference identifiers only. |

---

## 8. Background work

| Job | Trigger | Guard |
| --- | --- | --- |
| Departure materialisation | Daily cron | Idempotent upsert on `(scheduleId, serviceDate)` |
| Hold expiry sweeper | Every few minutes | Conditional per-departure release; skips payment-protected holds |
| Email outbox drain | Every minute + on demand | Unique `dedupeKey`; bounded attempts |
| Payment reconciliation | Every 15 min | Opens exceptions for `unknown`; never confirms silently |
| Drift audit | Daily | Compares seat states to bookings; alerts only |

| ID | Rule |
| --- | --- |
| AR-37 | Jobs are idempotent and safe under overlapping runs; a lease in `job_runs` prevents pile-up. |
| AR-38 | Jobs never depend on being the only instance running. |
| AR-39 | Cron granularity is plan-dependent, so no correctness guarantee depends on job timing — lazy evaluation is authoritative. |

---

## 9. Decisions requiring approval

| ID | Decision | Recommendation | Consequence if deferred |
| --- | --- | --- | --- |
| **AD-14** | **Where does Express run?** Same Vercel project as a single function, or a separate host (Render/Railway/Fly)? | **Separate long-lived Node host** for `api`; Vercel for `web` only | Vercel functions are not designed for a persistent Express server; connection pooling, cold starts, and streaming all degrade |
| **AD-15** | `web` is a pure client of `api` (no direct DB access) | Approve | Otherwise two authorisation surfaces and two data models |
| **AD-16** | Opaque session cookies over JWT | Approve | Immediate revocation (RBAC-04) depends on it |
| **AD-17** | Seat inventory embedded in the departure document | Approve (restates AD-3) | Determines claim atomicity and the schema in DATABASE_DESIGN |
| **AD-18** | Transaction boundaries T1–T5 as specified | Approve | Determines failure modes and recovery |
| **AD-19** | Idempotency key transport: request header on create/initiate endpoints, scoped per user | Approve | API contract; clients must reuse the key |
| **AD-20** | Booking stores **snapshots** (train name, departure time, fare) rather than joining live catalog | Approve | History survives catalog edits; small duplication |
| **AD-21** | Rate limiting needs a shared store (Mongo-based counters or managed KV) | Approve choice | In-memory limits are ineffective on multi-instance |
| **AD-22** | Email provider + outbox retry policy (attempts, backoff) | Approve provider | Blocks FR-EML-01…06 |
| **AD-23** | `job_runs` lease strategy and cron cadence | Approve | Overlapping sweeps are otherwise possible |
| **AD-24** | Seat array shape depends on Q20 (flat 1–100 vs coach/row) | Resolve Q20 first | Schema change if decided later |

**Ordering:** AD-14 blocks any deployment work. AD-17 and AD-24 block schema creation. AD-18 and AD-19 block the booking/payment implementation.

---

## 10. Trade-offs, stated plainly

1. **Two deployables for a "simple" project.** Justified only by AD-14 being answered honestly. If the team wants a genuinely single deployable, fold the modules into Next route handlers and delete `api` — but then re-run the AD-14 analysis, because serverless constraints do not disappear.
2. **Database-backed sessions** cost a read per request and buy instant revocation. For a system where an admin can suspend an account mid-flow, that is the right trade.
3. **Embedded 100-seat inventory** makes the atomic guarantee trivial at the cost of a per-departure write hotspot. At MVP volume this is a feature: contention is how correctness is enforced.
4. **Transactions only where two records must agree** keeps the failure surface small. The trade is slightly more application code (compensating release on T1 failure) in exchange for not depending on transactions for the core guarantee.
5. **Snapshotting booking data** duplicates catalog values but makes history immutable, which is required because bookings can never be edited (FR-BKG-07) and the catalog can.
6. **Module boundaries in one process** cost import discipline and buy reviewability. Without them, this codebase becomes a set of Express handlers sharing a database handle within a month.
