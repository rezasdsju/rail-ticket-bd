# Database Design — MongoDB

**Inputs:** [`ARCHITECTURE.md`](./ARCHITECTURE.md) (AD-14…AD-24), [`REQUIREMENTS.md`](./REQUIREMENTS.md), [`TECHNICAL_DECISIONS.md`](./TECHNICAL_DECISIONS.md).
**Topology:** replica set, majority write concern, primary reads on the booking path (AD-2, AD-5).
**No code.** Field lists are conceptual; exact validator expressions are implementation.

---

## 1. Modelling principles

| ID | Principle | Reason |
| --- | --- | --- |
| DM-01 | **Seats are embedded in the departure.** | The 100-seat array is the unit of atomicity (AD-3/AD-17). |
| DM-02 | **Bookings reference departures and store snapshots** of train name, departure time, and fare. | History must survive catalog edits (AD-20, FR-BKG-07). |
| DM-03 | **Money is `Decimal128` only.** | `double` silently violates BR-18 / NFR-DATA-03. |
| DM-04 | **All timestamps are `Date` in UTC;** display converts to Asia/Dhaka. | NFR-DATA-04, BR-19. |
| DM-05 | **State transitions are append-only events;** a status field is a projection. | NFR-DATA-01, auditability. |
| DM-06 | **No hard deletes** on bookings, payments, or events; only logically expired holds are cleaned. | NFR-DATA-01. |
| DM-07 | **Every document carries `schemaVersion`.** | Enables migration without a rewrite freeze. |
| DM-08 | **References are `ObjectId`; no DB-level joins or cascades exist** — integrity is an application concern. | MongoDB reality; drives the audit job (§8). |

---

## 2. Collections at a glance

| Collection | Purpose | Growth |
| --- | --- | --- |
| `users` | Accounts, roles, status | Per user |
| `sessions` | Server-side login sessions | Per login, TTL |
| `auth_tokens` | Email verification, password reset | Per request, TTL |
| `stations` | Reference data | Small |
| `trains` | Rolling stock definition | Small |
| `routes` | Ordered stops on a line | Small |
| `schedules` | Recurring service template | Small |
| `departures` | **Dated inventory; holds the 100-seat array** | 30 days rolling |
| `bookings` | Booking header + seat ownership | Per booking, permanent |
| `booking_events` | Append-only booking state history | Per transition |
| `payments` | Payment attempts | Per attempt |
| `payment_events` | Raw/validated gateway events | Per notification |
| `payment_exceptions` | Unresolved reconciliation cases | Per incident |
| `email_outbox` | Outbound email queue | Per email, drained |
| `idempotency_keys` | Replay protection for create endpoints | TTL |
| `audit_logs` | Admin and sensitive actions | Per action |
| `job_runs` | Job leases and last-run state | Fixed small |
| `system_flags` | Kill switches (e.g. sales closed) | Tiny |

---

## 3. Entity relationships

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : "authenticates via"
  USERS ||--o{ AUTH_TOKENS : "verifies with"
  USERS ||--o{ BOOKINGS : "places"
  USERS ||--o{ AUDIT_LOGS : "acts in"

  STATIONS ||--o{ ROUTE_STOPS : "appears in"
  ROUTES ||--o{ ROUTE_STOPS : "ordered by"
  ROUTES ||--o{ SCHEDULES : "served by"
  TRAINS ||--o{ SCHEDULES : "runs"

  SCHEDULES ||--o{ DEPARTURES : "materialises"
  DEPARTURES ||--|| SEATS : "embeds 100"
  DEPARTURES ||--o{ BOOKINGS : "sold through"

  BOOKINGS ||--o{ BOOKING_EVENTS : "records"
  BOOKINGS ||--o{ PAYMENTS : "paid by"
  PAYMENTS ||--o{ PAYMENT_EVENTS : "receives"
  PAYMENTS ||--o{ PAYMENT_EXCEPTIONS : "may open"
  BOOKINGS ||--o{ EMAIL_OUTBOX : "notifies"
```

Embedded, not a collection: `SEATS` (inside `departures`) and `route_stops` (inside `routes`). `PAYMENT_EXCEPTIONS` is 1:0..1 per payment in practice, modelled as its own collection for its own lifecycle.

---

## 4. Collection definitions

### 4.1 `users`

| Field | Type | Notes |
| --- | --- | --- |
| `_id` | ObjectId | |
| `email` | string | As entered, for display |
| `emailNormalized` | string | Lowercased/trimmed — **unique index target** |
| `passwordHash` | string | Argon2id encoded string |
| `name` | string | |
| `phone` | string | Normalised E.164 |
| `role` | enum | `passenger` \| `operator` \| `admin` |
| `status` | enum | `pending_verification` \| `active` \| `suspended` |
| `emailVerifiedAt` | Date \| null | |
| `lastLoginAt` | Date \| null | |
| `createdAt`, `updatedAt` | Date | |
| `schemaVersion` | int | |

**Indexes:** `{emailNormalized: 1}` unique; `{role: 1, status: 1}`; `{createdAt: -1}` for admin listing.

### 4.2 `sessions`

| Field | Type | Notes |
| --- | --- | --- |
| `_id` | ObjectId | |
| `tokenHash` | string | SHA-256 of the cookie value; the token itself is never stored |
| `userId` | ObjectId → users | |
| `issuedAt`, `lastSeenAt`, `expiresAt` | Date | |
| `revokedAt` | Date \| null | |
| `ipHash`, `userAgent` | string | Hashed IP; for support, not tracking |

**Indexes:** `{tokenHash: 1}` unique; `{userId: 1, revokedAt: 1}`; `{expiresAt: 1}` TTL (`expireAfterSeconds: 0`).
**Note:** TTL deletion is a cleanup convenience; session validity is still checked against `expiresAt`/`revokedAt` on read.

### 4.3 `auth_tokens`

`_id`, `userId`, `type` (`email_verify` \| `password_reset`), `tokenHash`, `expiresAt`, `usedAt`, `createdAt`.
**Indexes:** `{tokenHash: 1}` unique; `{userId: 1, type: 1}`; `{expiresAt: 1}` TTL.

### 4.4 `stations`

`_id`, `code` (unique, uppercase), `name`, `city`, `active`, `schemaVersion`.
**Indexes:** `{code: 1}` unique; `{name: 1}` for typeahead; default `_id` lookups elsewhere.

### 4.5 `trains`

`_id`, `number` (unique), `name`, `seatCapacity` (int, 1–100), `active`, `createdBy`, `createdAt`, `updatedAt`, `schemaVersion`.
**Indexes:** `{number: 1}` unique; `{active: 1}`.

### 4.6 `routes`

| Field | Type | Notes |
| --- | --- | --- |
| `_id` | ObjectId | |
| `name`, `code` | string | `code` unique |
| `stops` | array | Ordered: `{stationId, sequence, arrivalOffsetMin, departureOffsetMin, distanceKm}` |
| `active` | bool | |
| `createdBy`, `createdAt`, `updatedAt` | | |

**Indexes:** `{code: 1}` unique; `{"stops.stationId": 1}`.
**Why embedded:** a route is always read whole, and its stop order is meaningless split across documents. No query needs an individual stop.

### 4.7 `schedules`

`_id`, `trainId` → trains, `routeId` → routes, `departureTimeOfDay` ("HH:mm", local), `operatingDays` (int[] 0–6), `fareAmount` (Decimal128), `currency` ("BDT"), `active`, `validFrom`, `validTo`, `createdBy`, `createdAt`, `updatedAt`, `schemaVersion`.
**Indexes:** `{trainId: 1}`; `{routeId: 1}`; `{active: 1, validTo: 1}`.

### 4.8 `departures` — the inventory aggregate

| Field | Type | Notes |
| --- | --- | --- |
| `_id` | ObjectId | |
| `scheduleId`, `trainId`, `routeId` | ObjectId | Denormalised for query paths |
| `serviceDate` | string `YYYY-MM-DD` | Local service date |
| `departureAt`, `arrivalAt` | Date (UTC) | |
| `fareAmount`, `currency` | Decimal128, string | Snapshot at materialisation |
| `trainName`, `trainNumber` | string | Snapshot for search/display |
| `status` | enum | `scheduled` \| `departed` \| `cancelled` |
| `seats` | array of 100 | **Authoritative inventory** |
| `inventoryVersion` | int | Incremented on every claim/release; for audit and diagnostics |
| `createdAt`, `updatedAt` | Date | |
| `schemaVersion` | int | |

**`seats[]` element:**

| Field | Type | Notes |
| --- | --- | --- |
| `no` | int | 1–100, unique within the array |
| `label` | string | Display form; depends on ⚠ Q20 |
| `state` | enum | `available` \| `held` \| `sold` |
| `holdId` | ObjectId \| null | Booking that owns the hold |
| `holdExpiresAt` | Date \| null | Deadline; absolute, UTC |
| `bookingId` | ObjectId \| null | Set on sale |
| `soldAt` | Date \| null | |

**Approximate size:** 100 × ~90 B ≈ 9 KB per departure, plus overhead — three orders of magnitude below the 16 MB document limit.

**Indexes:**
- `{scheduleId: 1, serviceDate: 1}` **unique** — one departure per schedule per date.
- `{departureAt: 1, status: 1}` — search and close-of-sales.
- `{trainId: 1, serviceDate: 1}` — operator views.
- `{"seats.holdExpiresAt": 1}` — **single-field multikey**, used by the expiry sweeper.

> Do **not** build a compound index over two seat-array paths (`seats.state` + `seats.holdExpiresAt`): MongoDB forbids compound multikey indexes spanning more than one array field. One array path per index.

### 4.9 `bookings`

| Field | Type | Notes |
| --- | --- | --- |
| `_id` | ObjectId | |
| `reference` | string | Human-readable, unique, non-sequential |
| `userId` | ObjectId → users | |
| `departureId` | ObjectId → departures | |
| `seats` | array | `{no, passengerName?}` — shape depends on ⚠ Q19 |
| `seatCount` | int | 1–4, redundant but indexable |
| `amount`, `currency` | Decimal128, string | |
| `status` | enum | `held` \| `payment_pending` \| `confirmed` \| `failed` \| `expired` \| `released` \| `exception` |
| `holdExpiresAt` | Date \| null | Mirrors the seats for read efficiency |
| `paymentProtected` | bool | Set with payment start; blocks sweeper (FR-PAY-12) |
| `idempotencyKey` | string \| null | Creation key |
| `activeHoldKey` | string \| null | `userId` while held/pending, else null |
| `snapshot` | object | `trainName`, `trainNumber`, `departureAt`, `fromStation`, `toStation`, `fareAmount` |
| `claimedAt`, `confirmedAt`, `closedAt` | Date \| null | |
| `createdAt`, `updatedAt` | Date | |
| `schemaVersion` | int | |

**Indexes:**
- `{reference: 1}` unique.
- `{userId: 1, createdAt: -1}` — history.
- `{departureId: 1, status: 1}` — manifests, audits.
- `{status: 1, holdExpiresAt: 1}` — sweeper scan.
- `{idempotencyKey: 1, userId: 1}` **unique, partial** (`idempotencyKey` exists) — replay safety.
- `{activeHoldKey: 1}` **unique, partial** (`activeHoldKey` exists) — enforces **one active hold per passenger** (BR-13), without depending on `$in` support inside a partial filter.

**Deliberate duplication:** `holdExpiresAt` on the booking mirrors the seat array. The seat array remains authoritative; the booking copy exists so the sweeper and UI never scan 100 seats to answer "when does this expire". A drift audit (§8) reconciles them.

### 4.10 `booking_events` (append-only)

`_id`, `bookingId`, `type` (`created`\|`claimed`\|`payment_started`\|`confirmed`\|`failed`\|`expired`\|`released`\|`exception_opened`\|`exception_resolved`), `fromStatus`, `toStatus`, `actor` (`system`\|`user`\|`admin`), `actorId`, `at`, `meta` (object, no PII).
**Indexes:** `{bookingId: 1, at: 1}`; `{at: -1}`.

### 4.11 `payments`

| Field | Type | Notes |
| --- | --- | --- |
| `_id` | ObjectId | |
| `bookingId` | ObjectId → bookings | |
| `attemptNo` | int | 1..n |
| `provider` | string | `sslcommerz` |
| `providerTranId` | string \| null | Unique when present |
| `providerSessionId` | string \| null | Redirect session |
| `amount`, `currency` | Decimal128, string | Must equal booking amount (BR-11) |
| `status` | enum | `initiated` \| `processing` \| `succeeded` \| `failed` \| `unknown` |
| `initiatedAt`, `settledAt`, `validatedAt` | Date \| null | |
| `failureCode`, `failureReason` | string \| null | Sanitised |
| `rawPayloadRef` | string \| null | Pointer/hash, not the payload itself |
| `schemaVersion` | int | |

**Indexes:** `{bookingId: 1, attemptNo: 1}` unique; `{providerTranId: 1}` unique **sparse**; `{status: 1, initiatedAt: 1}` for reconciliation; `{bookingId: 1, status: 1}`.

### 4.12 `payment_events` (append-only)

`_id`, `paymentId`, `providerTranId`, `eventKey` (deterministic: provider + tranId + status + validation identifier), `receivedAt`, `validatedAt`, `validationResult` (`valid`\|`invalid`\|`unavailable`), `payloadHash`, `rawRef`, `outcome` (`applied`\|`duplicate`\|`rejected`\|`ignored`).
**Indexes:** `{eventKey: 1}` **unique** (the idempotency primitive); `{paymentId: 1, receivedAt: 1}`.

### 4.13 `payment_exceptions`

`_id`, `paymentId`, `bookingId`, `reason` (`unknown_outcome`\|`amount_mismatch`\|`late_success`\|`departure_passed`\|`orphan_charge`), `openedAt`, `status` (`open`\|`resolved`), `resolution` (`confirmed`\|`released`\|`recorded_only`) \| null, `resolvedBy`, `resolvedAt`, `notes`.
**Indexes:** `{status: 1, openedAt: 1}`; `{bookingId: 1}`.
**Depends on ⚠ Q24** — the allowed `resolution` values are a product decision (AD-9).

### 4.14 `email_outbox`

`_id`, `dedupeKey` (e.g. `booking:<ref>:confirmation`), `to`, `template`, `context` (ids only, never a rendered body), `status` (`pending`\|`sending`\|`sent`\|`failed`), `attempts`, `nextAttemptAt`, `providerMessageId`, `sentAt`, `lastError`, `createdAt`.
**Indexes:** `{dedupeKey: 1}` unique; `{status: 1, nextAttemptAt: 1}`; `{providerMessageId: 1}` sparse unique.

### 4.15 `idempotency_keys`

`_id`, `scope` (route identifier), `userId`, `key`, `requestHash`, `responseStatus`, `responseBody`, `createdAt`, `expiresAt`.
**Indexes:** `{userId: 1, scope: 1, key: 1}` unique; `{expiresAt: 1}` TTL (24 h).
**Behaviour:** same key + same `requestHash` → replay stored response; same key + different hash → 422 (key reuse with different intent).

### 4.16 `audit_logs`

`_id`, `actorId`, `actorRole`, `action`, `resourceType`, `resourceId`, `beforeHash`, `afterHash`, `ipHash`, `at`, `meta`.
**Indexes:** `{at: -1}`; `{actorId: 1, at: -1}`; `{resourceType: 1, resourceId: 1, at: -1}`.
Insert-only; no update path exists in code.

### 4.17 `job_runs`

`_id`, `name` (unique), `leaseUntil`, `lastStartedAt`, `lastFinishedAt`, `lastOutcome`, `cursor` (opaque).
**Indexes:** `{name: 1}` unique.

---

## 5. Constraints: what MongoDB will and will not enforce

### 5.1 Enforced by the database

| Constraint | Mechanism | Requirement |
| --- | --- | --- |
| Unique email | unique index on `emailNormalized` | FR-ACC-01 |
| Unique booking reference | unique index | FR-BKG-01 |
| One departure per schedule per date | unique compound index | FR-OPR-04 |
| Unique seat number within a departure | shape + claim filter + validator; array uniqueness is **not** indexable directly | SA-07 |
| One active hold per passenger | partial unique index on `activeHoldKey` | BR-13 |
| One payment per attempt number | unique compound index | LC-2.1 |
| One processing of a given gateway event | unique `eventKey` | FR-PAY-06 |
| One email per dedupe key | unique index | FR-EML-01 |
| Unique train number / station code / route code | unique indexes | — |
| Shape, enums, numeric ranges | `$jsonSchema` validator, `validationLevel: strict` | BR-01, BR-18 |

### 5.2 Enforced in application code (must be tested)

| Rule | Why not the database |
| --- | --- |
| Seats array is exactly 100 elements | `$jsonSchema` cannot express array length |
| `seat.no` values are 1–100 with no duplicates | No intra-array uniqueness constraint |
| Booking `amount` equals sum implied by departure fare | Cross-document |
| `seats[]` in booking matches seats actually claimed | Cross-document, enforced by T1 |
| Cannot edit catalog after a sale | Cross-document (BR-12) |
| Cannot reduce capacity below sold+held | Cross-document (FR-OPR-07) |
| Admin cannot remove the last admin | Query-based (RBAC-05) |
| Booking state transition legality | State machine living in code (LC-1) |
| Money equality checks use Decimal128, not doubles | Type discipline in code (BR-18) |

### 5.3 `$jsonSchema` sketch (conceptual)

Applied per collection with `validationAction: "error"`:
- `users`: `role` enum, `status` enum, required `emailNormalized`, `passwordHash`.
- `bookings`: `status` enum, `seatCount` 1–4, `amount` `bsonType: "decimal"`, required `reference`, `userId`, `departureId`.
- `departures`: `seats` array of objects with `no` int, `state` enum, required `holdExpiresAt` when `state` is `held`.
- `payments`: `status` enum, `amount` decimal, required `bookingId`, `attemptNo`.

**Limit to respect:** validators do not run on existing documents until they are modified, and they cannot reference other documents. They are a safety net against bad writes, not a substitute for domain validation.

---

## 6. Seat reservation strategy

### 6.1 Claim as a single conditional write

The claim is one `findOneAndUpdate` on the departure document, with every precondition in the filter and every effect in the update:

- **Filter:** departure id; `status: "scheduled"`; `departureAt` in the future; none of the requested seat numbers in state `held` or `sold`; the departure's `inventoryVersion` unchanged since the client's read (optional optimistic guard).
- **Update:** set each requested seat to `held` with `holdId` and `holdExpiresAt`; increment `inventoryVersion`.
- **Result:** `matchedCount: 1` means all seats were claimed; `0` means at least one was not.

This is the entire concurrency guarantee. No locks, no read-check-write, no transaction needed for correctness.

**Lazy expiry inside the filter:** a seat whose `holdExpiresAt` is in the past is treated as available by the filter condition, so an expired hold is claimable in the same operation that detects it. This is why the sweeper is a backstop, not a dependency.

### 6.2 Naming the loser's seats (AC-03)

On `matchedCount: 0`, do one follow-up read of the seat states for the requested numbers and return the conflicting ones in the 409 body. This read may itself be stale — it is informational, never authoritative. Correctness was already decided by the write.

### 6.3 Multi-seat atomicity (AC-04)

All requested seats are in **one** filter, so the write is all-or-nothing by construction. There is no loop of per-seat updates anywhere in the system.

### 6.4 Release and sale

- Release: same pattern, filter on `holdId` + `state: "held"`; update to `available`, clear fields.
- Sale: filter on `holdId` + `state: "held"` + `bookingId` match; update to `sold`, set `soldAt`. Conditional on hold still being valid; a sale for an expired hold is refused and routed to an exception.

### 6.5 Contention characteristics

| Property | Value |
| --- | --- |
| Contended unit | One departure document |
| Max seats | 100 |
| Write pattern | Short, single-document, index-free scan of ≤100 array elements |
| Failure mode under load | 409 conflicts, never inconsistency |
| Acceptable ceiling | Low-hundreds concurrent buyers per departure (Q13/Q33) |

**Trade-off accepted:** per-departure serialisation. The alternative — seat documents with unique indexes — scales further but requires a multi-document transaction for every 4-seat claim, and loses the "one write decides everything" property.

---

## 7. Transaction touch-points

| TX | Collections touched | Isolation need | Notes |
| --- | --- | --- | --- |
| T1 claim | `bookings`, `departures` | Booking and inventory must agree | Claim write remains the concurrency primitive |
| T2 payment start | `payments`, `bookings`, `booking_events` | Hold protection must be visible before redirect | Provider call happens **after** commit |
| T3 IPN confirm | `payment_events`, `payments`, `bookings`, `departures`, `email_outbox` | One fact, five effects, exactly once | Unique `eventKey` makes replay a no-op |
| T4 release/expiry | `bookings`, `departures`, `booking_events` | Seats and status must not disagree | Conditional; safe to run concurrently |
| T5 exception resolve | `payment_exceptions`, `bookings`, `departures`, `audit_logs` | Admin action must be atomic and audited | Depends on ⚠ Q24 |

**Write/read concerns:** majority writes on T1–T5; primary reads on anything that gates a decision (availability, booking status, payment state). Secondary reads are acceptable only for listings that tolerate staleness and never feed a write.

**Transaction limits to design within:** 60 s default lifetime, short operations only, no network calls inside, retry on transient errors, no cross-shard operation. All touch-points are single-shard by design.

---

## 8. Integrity audit (daily job)

Because MongoDB enforces nothing across collections, the following are reconciled and alerted on:

| Check | Detects |
| --- | --- |
| Seat `held`/`sold` ↔ booking status | Orphan holds, sold seats without a confirmed booking |
| `bookings.holdExpiresAt` ↔ seat `holdExpiresAt` | Mirror drift |
| Confirmed booking ↔ `succeeded` payment | Booking without money, money without booking |
| Departure seat count = 100, no duplicate `no` | Corrupt materialisation |
| `seats[]` numbers ↔ booking `seats` | Mismatched claims |
| Unresolved `payment_exceptions` older than threshold | Operational backlog |

Audit is read-only except for raising alerts; it never mutates bookings.

---

## 9. Decisions requiring approval

| ID | Decision | Blocking? |
| --- | --- | --- |
| **AD-25** | `seats[]` label/layout shape — depends on **Q20** (flat 1–100 vs coach/row) | Yes, before creating departures schema |
| **AD-26** | Passenger-per-seat vs per-booking — **Q19** determines whether `bookings.seats[].passengerName` exists and whether tickets are per person | Yes, before bookings schema |
| **AD-27** | `activeHoldKey` derived-field pattern for BR-13 (vs `$in` partial filter) | No, but recommended |
| **AD-28** | Seats are embedded, never extracted later without a migration plan | No, but sets a long-term constraint |
| **AD-29** | Snapshot fields duplicated on bookings (AD-20) | No, but affects history rendering |
| **AD-30** | TTL windows: sessions 30 d, idempotency 24 h, auth tokens 1 h | No, but must be chosen |
| **AD-31** | Exception resolution values depend on **Q24** | Yes, before T5 |
| **AD-32** | Audit job cadence and alert thresholds | No |

---

## 10. Residual risks

1. **Hotspot per departure.** Deliberate. Mitigated by low per-departure concurrency; would need re-modelling (seat documents + transactions) if a single departure ever sees thousands of simultaneous buyers.
2. **Validator gaps.** Array length and intra-array uniqueness are application-enforced; a bug can write a 99-seat departure. The audit job catches it, but only after the fact.
3. **No referential integrity.** A deleted or renamed train leaves departures pointing at it — which is why catalog rows are deactivated, never deleted, and bookings keep snapshots.
4. **Transaction dependency.** If the deployment ever runs on a standalone `mongod`, T1–T5 degrade at runtime. AD-2 is not optional.
5. **Document growth.** Departures are immutable in shape; if seat state ever needs a history, it goes to an events collection, not into the seat array.
