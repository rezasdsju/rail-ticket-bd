# Technical Decisions — Risk Review

**Inputs:** [`PROJECT_OVERVIEW.md`](./PROJECT_OVERVIEW.md) (D1–D12), [`REQUIREMENTS.md`](./REQUIREMENTS.md) (FR/NFR/BR/SA/EC/AC).
**Scope:** concurrency, reservation atomicity, expiry, MongoDB transactions, payment verification, idempotency, consistency.
**Not code.** Decisions requiring sign-off are in §4.

---

## 1. Constraint change that precedes everything: MongoDB

The approved baseline names **managed Postgres** (Overview A17, §8) and leans on "real transactions and unique constraints" as the oversell defence. This review assumes **MongoDB**, which is a material change, not a drop-in swap.

| Aspect | Postgres assumption | MongoDB reality |
| --- | --- | --- |
| Cross-collection atomicity | Native, cheap | Requires a **replica set** and multi-document transactions |
| Uniqueness | Table constraint | Unique **index**; errors surface as duplicate-key |
| Exact money | `numeric` | `Decimal128` only — `double` silently breaks BR-18 |
| Availability counters | Derived or constrained | Must be derived or guarded; drift is silent |
| Migrations | Mature tooling | Application-managed; no schema enforcement |
| Serverless | Pooled connections | Pooling still required; Atlas recommended |

**Consequence:** every "database guarantees it" claim in REQUIREMENTS.md must be re-proven against an index or a transaction, not assumed. Where MongoDB cannot guarantee something, the requirement must be enforced in an idempotent application step with a reconciliation job behind it.

---

## 2. Risk register

Severity = business damage if it occurs. Likelihood at MVP volume.

| # | Risk | Severity | Likelihood |
| --- | --- | --- | --- |
| R1 | Two passengers confirmed into the same seat | Critical | Medium |
| R2 | 4-seat booking partially applied | Critical | Medium |
| R3 | Expired hold still redeemable (or blocks a seat forever) | High | High |
| R4 | MongoDB transactions unavailable (standalone) → silent inconsistency | Critical | High |
| R5 | Forged or replayed IPN confirms a booking | Critical | Medium |
| R6 | Duplicate submit / duplicate IPN creates two bookings, charges, or emails | High | High |
| R7 | Availability counter drifts from real seat state | Medium | High |
| R8 | Payment settles but booking stays `held`/`expired` | Critical | Medium |
| R9 | Write acknowledged without majority durability, lost on failover | High | Low |

---

## 3. Analysis by area

### 3.1 Double booking and concurrent requests

**Risk.** Two requests read "seat available", both proceed, both write. Classic check-then-act. MongoDB has no read locks and no serialisable default, so a read-then-write pattern is guaranteed to fail under concurrency (SA-11, AC-03, NFR-REL-01).

**Impact.** Sold-twice seat: the single worst outcome for a booking product, unfixable in-product because refunds are out of scope (D5). Requires manual intervention and destroys trust.

**Mitigation.**
1. Never read-then-write availability. All claims must be a **single conditional write** whose filter encodes the precondition, so the database decides under a write lock.
2. Keep the claimable unit narrow: **one document per departure** holding the 100 seat states. MongoDB serialises writes per document, which is exactly the mutual exclusion needed.
3. Map the failure to a domain conflict (409) naming the seat — AC-03 requires the loser to be told which seat.
4. Never retry a conflict automatically on the client's behalf; a retry must re-read availability.
5. Prove it with a concurrency test that fires N parallel claims at the last seat and asserts one success (AC-03, AC-04).

**Residual risk.** Throughput per departure is limited by single-document write contention. At 100 seats and low-hundreds concurrency (Q13) this is not a bottleneck; it would be at thousands of simultaneous buyers on one departure.

### 3.2 Atomic seat reservation

**Risk.** A 1–4 seat claim (BR-02, D4) is all-or-nothing. A loop of per-seat writes yields partial holds when the third seat loses a race. Multi-document transactions give atomicity but add a second failure mode (transaction aborted mid-flight) and a session requirement.

**Impact.** Partial holds violate FR-SEAT-03 and ACS-04; a booking then references seats it does not own, or holds seats it never sells.

**Mitigation.**
- **Preferred: single-document claim.** The departure document holds a fixed 100-element seat array. The claim is one atomic update whose filter requires *every* requested seat to be `available`; the update flips them to `held` with the booking's ID and expiry. One document means one atomicity boundary and no transaction needed for correctness.
- **Booking record is a second write.** Create the booking first (or in the same transaction) so a crash cannot leave orphan holds with no owner. Preferred order: insert booking (status `held`, no seats) → claim seats → mark booking claimed. If the claim fails, the booking is marked `failed` and is inert.
- **Alternative considered and rejected:** one document per seat. Cleaner indexing and unlimited scaling, but requires a multi-document transaction per claim and makes "all four or none" depend on transaction retry semantics.
- Enforce seat-number validity and count (1–4, unique within request) at the application edge, since MongoDB will not validate array contents (BR-02, BR-01).

**Residual risk.** The departure document is a hotspot and grows with seat count; at 100 seats it stays far under the 16 MB limit. Historical departures could be archived, but no archiving is needed for MVP.

### 3.3 Booking expiration

**Risk.** Holds must release at a deadline (BR-07, AC-07/AC-08). Two naive options both fail: MongoDB TTL indexes run on a ~60 s background cycle and only *delete* — they cannot flip a seat from `held` to `available` inside the departure document, and they cannot be trusted as a correctness mechanism. Conversely, relying only on a cron job gives a window where a seat looks held past its deadline.

**Impact.** Either stolen capacity (seats never return, trains look sold out — SA-04 violated) or a seat sold after its hold expired, which is the double-sale path (EC-06).

**Mitigation.**
1. **Lazy expiry is authoritative.** Every availability read and every claim first treats any hold whose `expiresAt` is in the past as released. Because expiry is evaluated inside the same conditional filter, an expired seat is claimable in one operation — no timing dependency.
2. **Cron is a sweeper, not the guarantee.** A scheduled job clears stale holds and is the backstop for reads that never happen. Its granularity must not be assumed (Vercel plan limits).
3. **Payment protection (FR-PAY-12, SA-10).** A booking with an in-flight payment must be excluded from expiry — enforced by a flag written in the same operation that starts payment, not by a timing assumption.
4. Single clock source: store UTC `expiresAt`, compare server-side only; never trust client time.
5. TTL index, if used at all, is for physical cleanup of abandoned `held` documents that are already logically expired — never for inventory.

**Residual risk.** Seat state and booking state can transiently disagree if the sweeper dies. A daily audit that compares held seats against booking expiry closes that gap.

### 3.4 MongoDB transaction requirements

**Risk.** Multi-document transactions are the obvious answer to "booking + seats + payment must agree", but they are conditional infrastructure:
- They **require a replica set**. A standalone local `mongod` (the common dev default) throws at runtime, so code that works in a developer's head fails on first run — or worse, developers "fix" it by removing the transaction.
- Default transaction lifetime is 60 s; retries must be driven by the driver's retryable-write signals.
- A transaction cannot span collections atomically with unique indexes across them; uniqueness is still per-index.
- Writes need majority write concern to survive failover (R9).
- Reads inside a transaction must be from the primary.

**Impact.** Either runtime failures in dev, or — far worse — transactions silently degraded to sequential writes, removing the atomicity the whole design claims.

**Mitigation.**
1. **Infrastructure decision:** MongoDB must run as a replica set in every environment, including local (Atlas, or a single-node replica set for dev). This is non-negotiable if transactions are used at all.
2. **Minimise what needs a transaction.** With the single-document claim (§3.2), only two writes need to agree: booking creation and seat claim. That is one small, short transaction rather than a wide one.
3. Use driver-managed retry, treat transient transaction errors as retryable, and make the enclosed operations idempotent so a retry cannot double-apply.
4. Set write concern to majority and read preference primary for all booking-path operations.
5. A transaction must never contain a network call to the gateway or email provider — those belong after commit (this also preserves FR-EML-03).
6. Integration tests must run against the same topology as production; a standalone test database invalidates the concurrency tests.

**Residual risk.** Transient failures under load need observability; a transaction that aborts repeatedly looks like "random 500s" to the user without counters (NFR-OBS-02).

### 3.5 Payment verification and webhook security

**Risk.** SSLCommerz IPN is an unauthenticated HTTP POST. Anyone who learns the endpoint can post a fabricated success. The browser return URL is even weaker and must never be trusted (FR-PAY-04, BR-10). Amount, currency, and reference can also be tampered with if any of them originate client-side (FR-PAY-02, EC-09).

**Impact.** Free tickets, or confirmation of a booking that was never paid. Because refunds do not exist in MVP, an incorrect confirmation cannot be economically reversed through the product.

**Mitigation.**
1. **Server-side validation is mandatory, not optional.** On every IPN, call the gateway's validation endpoint with the transaction identifier and require an authoritative success response before any state change. The IPN body is a *trigger*, not evidence.
2. Re-verify **amount, currency, booking reference, and status** against the stored booking; reject mismatch and record it (BR-11, AC-15).
3. Ignore all client-supplied amounts; compute from the booking (FR-PAY-02).
4. Treat IPN as at-least-once: unique key on gateway transaction ID + append-only event log; duplicate delivery is a no-op with a 2xx (AC-13).
5. Reject IPNs for bookings in a terminal state, unknown references, or past departures — log and count, never mutate (EC-14, EC-25).
6. Respond fast and process idempotently; a timeout causes the gateway to retry, which is safe by construction.
7. Store raw payloads for forensics, excluding secrets.
8. Optional hardening: source-IP allow-list and a shared secret, if the gateway supports them — defence in depth, never a substitute for validation.

**Residual risk.** Validation API downtime makes confirmation impossible; bookings must sit in `unknown` rather than fail closed into a lost sale (FR-PAY-09).

### 3.6 Idempotency

**Risk.** Every write surface is exposed to duplication: double-clicked hold, retried POST, refreshed return page, gateway retry, cron overlap, email retry. Without keys, each duplicate is a new document.

**Impact.** Double bookings (two holds, two charges), duplicate confirmation emails, and — worst — two payments for one seat set, unrefundable (AC-05, AC-06, AC-19).

**Mitigation.**
1. **Client idempotency key** on booking/hold creation, supplied once per user intent (not per click) and echoed on retry. Enforce with a unique index on (`userId`, `idempotencyKey`), returning the original result on repeat.
2. **One active hold per passenger** (BR-13) enforceable with a partial unique index on `userId` where status is `held` — a MongoDB strength; reuse it rather than adding a lock.
3. **Payment attempts** keyed by (`bookingId`, attempt number) with a unique gateway transaction ID; only one attempt may be `processing` (LC-2.2).
4. **IPN events** keyed by gateway transaction + event identity; processing is a state-machine transition guarded by the expected current state — a second identical transition fails harmlessly.
5. **Email outbox** unique on (`bookingId`, template); provider message ID stored on send (FR-EML-03, AC-19).
6. **Cron sweeper** must be idempotent and safe to run concurrently with itself.

**Residual risk.** Idempotency keys only work if the client reuses them. The API must define and document that contract (ADR-6); a client that regenerates keys defeats it.

### 3.7 Data consistency

**Risk.** MongoDB is not relational: no foreign keys, no cascades, no joins across collections, no multi-document constraints. Denormalised availability counters — the obvious performance shortcut — drift silently the moment one code path forgets to update them.

**Impact.** Search shows seats that cannot be booked (FR-SRC-03, SA-05), or hides seats that can. Both are user-visible and trust-destroying, and neither raises an error.

**Mitigation.**
1. **Derive, don't cache.** Availability is read from the seat states themselves. Any counter must be updated in the *same atomic operation* as the seat state change, never in a second write.
2. **Embed what must be atomic** (seats inside the departure), reference what is independent (booking ↔ payment) with explicit application-level enforcement.
3. **Append-only event log** for booking/payment transitions (NFR-DATA-01, NFR-OBS-01); never overwrite history. Status field is a projection of events, reconciled by replay.
4. **Decimal128 everywhere** for money, with a lint/review rule: no `double` in financial fields (BR-18, NFR-DATA-03).
5. **Scheduled reconciliation** comparing: availability vs seat states, bookings vs payment outcomes, held seats vs expiry. Any mismatch alerts (NFR-REL-02).
6. Read consistency on the booking path from the primary; accept secondary reads only for non-critical listings.
7. No hard deletes on bookings/payments; TTL cleanup limited to logically expired holds (§3.3).

**Residual risk.** Reconciliation detects drift after the fact. Mitigation is prevention (single writer per invariant) plus alerting, not detection alone.

---

## 4. Decisions requiring approval

| ID | Decision | Recommendation | Why it blocks |
| --- | --- | --- | --- |
| **AD-1** | **MongoDB as system of record** — replaces the Postgres baseline (Overview A17, §8) and its stated rationale | Approve explicitly with the trade-offs in §1, or revert to Postgres | Changes every guarantee in REQUIREMENTS.md; cannot be "assumed later" |
| **AD-2** | **Replica set in all environments** (Atlas; local single-node replica set) | Approve | Without it, no transactions and no majority writes |
| **AD-3** | **Inventory model:** one document per departure holding 100 seat states (vs one document per seat) | Single departure document | Determines claim atomicity, contention, and test strategy |
| **AD-4** | **Transaction boundary:** booking creation + seat claim in one short transaction; no network calls inside | Approve | Directly affects failure modes and latency |
| **AD-5** | **Write concern majority + read preference primary** on the booking path | Approve | R9 durability vs latency trade-off |
| **AD-6** | **Idempotency contract:** client-supplied key on creation endpoints; key scope and lifetime | Define and publish | FR-ACC/BKG/PAY depends on it; wrong scope = duplicates |
| **AD-7** | **IPN trust model:** gateway validation API is mandatory; IP allow-list only additive | Approve | Security-critical; also a latency budget item |
| **AD-8** | **Enforce one active hold per passenger** via partial unique index (BR-13) | Approve | Product rule currently only stated, not enforced |
| **AD-9** | **Exception resolution powers** (open Q24): record-only, force-confirm, force-release | Needs product decision | FR-ADM-05 cannot be built without it |
| **AD-10** | **Reconciliation window** before `unknown → exception` (Q22) and its scheduled job cadence | Propose 30 min, sweep every 5 min | Determines manual workload and EC-11 handling |
| **AD-11** | **Counter policy:** no denormalised availability; derive from seat state | Approve | Prevents R7 and removes a whole class of bugs |
| **AD-12** | **Data access layer:** native driver vs ODM (e.g. Mongoose), and migration ownership | ODM for schema ergonomics + explicit transaction helper | Affects how transactions, indexes, and audits are written |
| **AD-13** | **Concurrency test environment** must mirror production topology (replica set) | Approve | Otherwise AC-03/AC-04 pass locally and fail in production |

---

## 5. Conflicts found in the existing documents

| # | Conflict | Action |
| --- | --- | --- |
| X1 | Overview A17/§8 mandate Postgres + SQL ORM; this review assumes MongoDB | Resolve via AD-1; update Overview §8 and A17 if MongoDB wins |
| X2 | NFR-DATA-03 says "exact decimals" without naming a type; MongoDB's default numeric is a double | Amend to `Decimal128` explicitly |
| X3 | NFR-MNT-02 says "pooled connections" but not **which** connection model; MongoDB serverless needs explicit pooling | Amend with Atlas/driver pooling requirement |
| X4 | BR-13 (one active hold) reads as a product rule but is unenforceable without AD-8's index | Make enforcement explicit |
| X5 | AC-03/AC-04 assume database-level conflict detection, truer under AD-3's single-document claim | Keep ACs; note the mechanism |
| X6 | EC-06 (expiry racing payment) is mitigated by FR-PAY-12, but only if the flag is written atomically with the payment start | Tighten FR-PAY-12 wording |

---

## 6. Open technical questions (non-blocking)

1. **Q31** — Is a station-verification flow in scope at all (Q29)? If yes, QR must be a signed token, and verification becomes a new read path with its own access rules.
2. **Q32** — Retention of raw gateway payloads: how long, and does it fall under the same retention rule as bookings (Q30)?
3. **Q33** — Expected peak concurrency on a *single departure* (not platform-wide). This decides whether single-document contention is acceptable long-term.
4. **Q34** — Is a read replica desirable for search once volume grows, given availability must be consistent?
5. **Q35** — Local development topology: Atlas free tier vs containerised single-node replica set; affects onboarding time and CI cost.

---

## 7. Summary judgement

The design is sound **only if** three things hold: claims are single conditional writes on one departure document (AD-3), the database runs as a replica set with majority writes (AD-2, AD-5), and every external event — IPN, retry, cron — is idempotent (AD-6, AD-7). If any of those is dropped for convenience, REQUIREMENTS.md's guarantees become aspirational: the ACs will pass in a single-threaded test run and fail the first busy morning.

MongoDB is viable here precisely because capacity is capped at 100 seats per departure — the data set is small enough for one document to be the atomic unit of inventory. That advantage disappears if inventory is ever sharded or split across documents.
