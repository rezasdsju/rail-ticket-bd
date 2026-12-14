# Railway Ticket Booking — MVP Requirements

**Source of truth for scope:** [`docs/PROJECT_OVERVIEW.md`](./PROJECT_OVERVIEW.md) decisions **D1–D12**.
**Status:** Draft for approval. Open questions are listed in §10 and flagged inline with `⚠ Qnn`.
**Convention:** `FR-*` functional, `NFR-*` non-functional, `RBAC-*` permissions, `BR-*` business rules, `LC-*` lifecycles, `SA-*` seat availability, `EC-*` edge cases, `AC-*` acceptance criteria. Priority: **M**ust / **S**hould / **C**ould. Requirement IDs are stable; do not renumber after approval — supersede instead.

---

## 1. Actors and terminology

| Term | Meaning |
| --- | --- |
| **Passenger** | Self-registered end user who searches and books. |
| **Operator** | Internal staff member who maintains trains, routes, and schedules. |
| **Admin** | Internal staff member who governs accounts and platform operations. |
| **Departure** | A train operating on a specific calendar date. The unit of inventory. |
| **Seat** | A numbered physical seat on a departure. Exactly 100 exist per departure (BR-01). |
| **Hold** | A time-boxed exclusive claim on one or more seats, owned by one booking. |
| **Booking** | Passport/header record covering 1–4 seats under one payment (D4). |
| **Payment session** | A transaction created at the gateway for one booking. |
| **IPN** | Instant Payment Notification — the gateway's server-to-server callback. Source of truth (D10). |

---

## 2. Functional Requirements

### 2.1 Accounts and access

| ID | Requirement | Pri | Notes |
| --- | --- | --- | --- |
| FR-ACC-01 | A visitor can register as a passenger with name, email, phone, and password. | M | Email is the login identifier and must be unique. |
| FR-ACC-02 | Registration sends a verification email; unverified accounts can browse but cannot hold seats or pay. | M | Verification is enforced at hold creation, not at login. |
| FR-ACC-03 | A verified passenger can log in and log out; sessions are server-side and expire after inactivity. | M | Expiry window is an implementation setting, not user-facing. |
| FR-ACC-04 | A passenger can request a password reset by email; the link is single-use and time-limited. | M | |
| FR-ACC-05 | A passenger can view and edit their name and phone number; email changes require re-verification. | M | |
| FR-ACC-06 | An admin can create, view, edit, suspend, and reactivate operator and admin accounts, and suspend passenger accounts. | M | Suspension takes effect immediately, including active sessions. |
| FR-ACC-07 | A suspended account cannot log in, and any existing session is rejected on next request. | M | See AC-22. |
| FR-ACC-08 | The system records who created or changed an account, and when. | S | Supports admin accountability. |

### 2.2 Search

| ID | Requirement | Pri | Notes |
| --- | --- | --- | --- |
| FR-SRC-01 | A visitor (no account required) can search by origin station, destination station, and date. | M | |
| FR-SRC-02 | Search returns only departures where origin precedes destination on the route, the date matches, and departure time is in the future. | M | |
| FR-SRC-03 | Each result shows train name/number, departure and arrival time, travel duration, flat fare (D9), and seats currently available. | M | Available = SA-01. |
| FR-SRC-04 | Search rejects dates outside the booking window (D12) with an explanatory message, not an empty list. | M | Window bounds are 0–30 days ahead. |
| FR-SRC-05 | Search rejects an origin equal to the destination, and unknown station names, with a field-level message. | M | |
| FR-SRC-06 | Results are ordered by departure time ascending. | S | |
| FR-SRC-07 | Empty results distinguish "no trains on this route" from "all trains sold out". | S | |

### 2.3 Seat selection and holds

| ID | Requirement | Pri | Notes |
| --- | --- | --- | --- |
| FR-SEAT-01 | A logged-in verified passenger can open a seat map for a departure showing every seat's number and state (available / held by me / unavailable). | M | Seat numbers assigned per departure. Position/layout ⚠ Q20. |
| FR-SEAT-02 | A passenger can select between 1 and 4 seats for one booking. | M | BR-02; enforced at hold creation, not only in the UI. |
| FR-SEAT-03 | Creating a hold claims **all** selected seats atomically: either every seat is held, or none is, and the response states which. | M | Core of D1/D4; see AC-03, AC-04. |
| FR-SEAT-04 | A hold has a visible countdown and a stated expiry timestamp. | M | Duration ⚠ Q17 (default 10 min). |
| FR-SEAT-05 | A passenger can release their own hold before starting payment, returning seats to availability immediately. | M | |
| FR-SEAT-06 | A passenger can re-enter an existing active hold (reload, second tab, another device) without forfeiting it. | M | Hold is tied to booking + user, not to a browser session. |
| FR-SEAT-07 | Attempting to hold an already-held or sold seat fails with a conflict response that identifies the offending seat(s). | M | Never a silent substitution. |
| FR-SEAT-08 | A passenger may hold only one booking at a time; starting a new hold requires releasing or losing the previous one. | S | ⚠ Q21. |
| FR-SEAT-09 | Expired holds are unavailable to their owner and cannot be paid for. | M | See LC-1. |

### 2.4 Booking

| ID | Requirement | Pri | Notes |
| --- | --- | --- | --- |
| FR-BKG-01 | A booking is created by a successful hold and carries a human-readable reference. | M | Reference must be unique and non-sequential-predictable. |
| FR-BKG-02 | A booking stores the departure, seat numbers, total amount, and the booking owner. | M | Passenger names per seat ⚠ Q19. |
| FR-BKG-03 | A passenger can view a booking's status, seats, departure details, amount, and timestamps. | M | |
| FR-BKG-04 | A passenger can list their own bookings, newest first, with status filters. | M | This is "booking history" (D5). |
| FR-BKG-05 | A booking reference + owner identity can be used to retrieve a booking on a new device. | S | |
| FR-BKG-06 | A passenger cannot view, modify, or pay for another passenger's booking. | M | See AC-24. |
| FR-BKG-07 | A confirmed booking is immutable in content: seats, departure, amount, and owner cannot change. | M | No cancellation (D5), no seat swap, no transfer. |
| FR-BKG-08 | A booking only exists in one state at a time and every state change is recorded with a timestamp and cause. | M | LC-1; supports audit and support. |
| FR-BKG-09 | A booking that never reaches payment is closed automatically and its seats released. | M | LC-1 `expired`. |

### 2.5 Payment

| ID | Requirement | Pri | Notes |
| --- | --- | --- | --- |
| FR-PAY-01 | Payment can only be initiated for a booking in `payment_pending`-eligible state with at least one active hold. | M | Prevents paying for lost seats (D1). |
| FR-PAY-02 | The amount sent to the gateway is computed server-side from the booking, never from client input. | M | See EC-09. |
| FR-PAY-03 | Initiating payment moves the booking to `payment_pending` and protects its hold from expiry for the duration of the payment attempt. | M | See §5.15 hazard, LC-2. |
| FR-PAY-04 | The passenger is redirected to hosted checkout and returns via a return URL that only **reports** state; it never sets a booking to `confirmed`. | M | |
| FR-PAY-05 | The IPN handler validates the notification against the gateway (transaction ID, amount, currency, status, booking reference) before changing any state. | M | |
| FR-PAY-06 | IPN processing is idempotent: repeated or out-of-order notifications for one transaction produce exactly one state transition. | M | AC-13, AC-14. |
| FR-PAY-07 | Every payment attempt is persisted with gateway transaction ID, amount, status, raw response, and timestamps. | M | |
| FR-PAY-08 | A definitive gateway failure moves the booking to `failed` and releases its seats. | M | |
| FR-PAY-09 | A payment whose outcome is unknown after a defined reconciliation window is flagged for manual review and never silently confirmed or silently released. | M | ⚠ Q22 window length. |
| FR-PAY-10 | An admin can view all payments, filter by status, and see reconciliation exceptions. | M | |
| FR-PAY-11 | No refunds, partial refunds, or payment reversals exist in MVP. | M | D5. Gateway-side discrepancies are handled manually (BR-14). |
| FR-PAY-12 | A booking with an in-flight payment cannot be expired by the automated expiry job. | M | Prevents the worst race in EC-06. |

### 2.6 Ticket and email

| ID | Requirement | Pri | Notes |
| --- | --- | --- | --- |
| FR-EML-01 | A confirmed booking triggers exactly one confirmation email to the booking owner. | M | Exactly-once effect; at-least-once delivery with dedupe. |
| FR-EML-02 | The email contains the booking reference, departure details, seat numbers, amount, and a QR code. | M | QR payload ⚠ Q23. |
| FR-EML-03 | Email dispatch failure never changes booking state and is retried automatically a bounded number of times. | M | Outbox pattern. |
| FR-EML-04 | The same QR/booking can be re-sent on request from the booking page. | S | |
| FR-EML-05 | Account emails (verification, password reset) are sent by the same mechanism. | M | |
| FR-EML-06 | Emails contain no seat availability guarantees or links that can mutate a booking without authentication. | M | |

### 2.7 Operator functions

| ID | Requirement | Pri | Notes |
| --- | --- | --- | --- |
| FR-OPR-01 | An operator can create, edit, and deactivate trains (name, number, total seats ≤ 100). | M | BR-01. |
| FR-OPR-02 | An operator can create routes as an ordered list of stops with distances or timings between them. | M | |
| FR-OPR-03 | An operator can create a schedule: a train + route + departure time of day + flat fare + operating days. | M | |
| FR-OPR-04 | The system materialises dated departures from active schedules for the next 30 days, with exactly 100 seats each. | M | D12; see SA-08. |
| FR-OPR-05 | An operator can see, per departure, sold and available seat counts and a manifest of passenger name + seat number. | M | Contact details admin-only (Q18 default). |
| FR-OPR-06 | An operator cannot modify a departure's date, time, route, or fare once it has any sold seat. | M | See EC-17. |
| FR-OPR-07 | An operator cannot reduce a departure's capacity below the number of sold or actively held seats. | M | |
| FR-OPR-08 | Deactivating a train or schedule stops future departure materialisation but does not affect existing departures with sales. | M | |
| FR-OPR-09 | An operator cannot reach admin functions or other users' personal data. | M | RBAC matrix. |

### 2.8 Admin functions

| ID | Requirement | Pri | Notes |
| --- | --- | --- | --- |
| FR-ADM-01 | An admin can list, search, and filter all users by role and status. | M | |
| FR-ADM-02 | An admin can change a user's role, subject to BR-16. | M | |
| FR-ADM-03 | An admin can suspend and reactivate any account. | M | FR-ACC-07. |
| FR-ADM-04 | An admin can view every booking, its state history, and its payment records. | M | |
| FR-ADM-05 | An admin can view and resolve payment reconciliation exceptions. | M | Resolution actions are recorded (⚠ Q24). |
| FR-ADM-06 | An admin can view platform-level counts: bookings per day, revenue, seat utilisation per departure. | S | |
| FR-ADM-07 | Admin actions that change state (role change, suspension, exception resolution) are written to an audit log. | M | |

---

## 3. Non-Functional Requirements

| ID | Requirement | Target | Verification |
| --- | --- | --- | --- |
| NFR-PERF-01 | Search results respond within 1 s at p95 for a route/date query under expected load. | p95 < 1000 ms | Load test. |
| NFR-PERF-02 | Hold creation (atomic 1–4 seat claim) responds within 1.5 s at p95. | p95 < 1500 ms | Load test. |
| NFR-PERF-03 | IPN handling completes within the function timeout and always returns a 2xx quickly; slower work is deferred. | < 5 s | Integration test. |
| NFR-REL-01 | A seat is never sold twice — proven under concurrent attempts on the last seat. | 0 duplications | Concurrency test, AC-03. |
| NFR-REL-02 | No confirmed booking exists without a validated successful payment, and no validated successful payment exists without a confirmed booking or a recorded exception. | 0 orphans | Reconciliation report. |
| NFR-REL-03 | Duplicate client submissions and duplicate IPNs create exactly one booking transition and one email. | Idempotent | AC-12, AC-13. |
| NFR-REL-04 | Hold expiry releases capacity within one minute of the deadline, and never later than the next availability read. | ≤ 60 s or on read | AC-07. |
| NFR-SEC-01 | All traffic is HTTPS; cookies are HttpOnly, Secure, and SameSite. | Enforced | Header checks. |
| NFR-SEC-02 | Passwords are stored with a modern salted KDF; reset tokens are single-use and hashed at rest. | — | Code review. |
| NFR-SEC-03 | Authorisation is enforced server-side on every request, matched to the RBAC matrix; UI hiding is not a control. | 100% of routes | Negative test suite. |
| NFR-SEC-04 | No card data, CVV, or full gateway payloads containing sensitive credentials are stored. | 0 | Schema review. |
| NFR-SEC-05 | Secrets are supplied by environment configuration, never committed. | 0 secrets in repo | Secret scan. |
| NFR-SEC-06 | Secrets/IPN callbacks are verified; a forged IPN cannot confirm a booking. | — | AC-15. |
| NFR-DATA-01 | Bookings, payments, and state transitions are append-only; no hard deletes of financial records. | Enforced | Schema review. |
| NFR-DATA-02 | Backups run daily with a documented restore procedure; RPO ≤ 24 h, RTO ≤ 4 h. | — | Restore drill. |
| NFR-DATA-03 | Monetary values are stored as exact decimals in BDT with 2 dp; no floating point. | — | Schema review. |
| NFR-DATA-04 | All persisted timestamps are UTC; display is in Bangladesh time. | — | Test. |
| NFR-OBS-01 | Every booking state transition and payment event is logged with booking reference and correlation ID. | — | Log inspection. |
| NFR-OBS-02 | Failures of IPN validation, hold conflicts, and email dispatch are counted and alertable. | — | Dashboard. |
| NFR-UX-01 | Core flows work on mobile-width viewports (≥ 360 px) and current Chrome/Safari/Firefox/Edge. | — | Manual matrix. |
| NFR-UX-02 | Every error state tells the user what happened and what to do next, with no dead ends. | — | UX review. |
| NFR-UX-03 | Seat map is operable by keyboard and announces seat state to assistive tech. | WCAG 2.1 AA for core flow | Audit. |
| NFR-MNT-01 | One deployable application and one database; schema changes are migration-based and reversible. | — | Review. |
| NFR-MNT-02 | Database access from serverless uses pooled connections. | — | Config check. |
| NFR-CST-01 | Infrastructure stays within free/low tiers at MVP scale (Q13 default). | — | Cost review. |

---

## 4. Role Permissions (RBAC)

Legend: **✓** allowed · **–** denied · **own** limited to the actor's own records.

| Capability | Passenger | Operator | Admin |
| --- | --- | --- | --- |
| Browse/search departures | ✓ | ✓ | ✓ |
| Register / manage own profile | ✓ | ✓ | ✓ |
| Hold seats / pay / book | ✓ | – | – |
| View own bookings | own | – | ✓ |
| View any booking | – | – | ✓ |
| View departure manifest (name + seat) | – | ✓ | ✓ |
| View passenger contact details | – | – | ✓ |
| Create/edit trains, routes, schedules | – | ✓ | ✓ |
| Deactivate trains/schedules | – | ✓ | ✓ |
| Materialise/view departures | – | ✓ | ✓ |
| Change fares before first sale | – | ✓ | ✓ |
| Change anything after first sale | – | – | – (BR-12) |
| Create/suspend users, change roles | – | – | ✓ |
| View payments / exceptions | – | – | ✓ |
| Resolve payment exceptions | – | – | ✓ |
| View audit log | – | – | ✓ |
| Issue refunds | – | – | – (none in MVP) |

**RBAC rules**

| ID | Rule |
| --- | --- |
| RBAC-01 | A denied action returns an authorisation error, never a silent no-op. |
| RBAC-02 | Admin does not inherit passenger booking rights; an admin account cannot hold or buy seats. |
| RBAC-03 | Operator access is limited to operational resources; no account, payment, or audit access. |
| RBAC-04 | Access is re-evaluated per request, so role changes and suspensions apply immediately. |
| RBAC-05 | Admin cannot demote or suspend the last remaining active admin. |

---

## 5. Lifecycles

### 5.1 Booking lifecycle (LC-1)

```
            hold created                payment initiated
 [none] ───────────────▶ held ────────────────────────▶ payment_pending
                           │                                  │
                           │ TTL elapsed                      ├─ valid success IPN ─▶ confirmed (terminal)
                           ▼                                  ├─ definitive failure IPN ─▶ failed (terminal)
                        expired (terminal)                    └─ no outcome in window ─▶ exception (manual)
                           ▲
                           └── user releases hold ─▶ released (terminal)
```

| From | Event | To | Guard |
| --- | --- | --- | --- |
| — | Hold created | `held` | All seats available; ≤ 4; user verified; no other active hold (FR-SEAT-08) |
| `held` | Payment initiated | `payment_pending` | Hold still active; amount matches booking |
| `held` | TTL elapsed | `expired` | No payment session exists |
| `held` | User releases | `released` | — |
| `payment_pending` | Valid success IPN | `confirmed` | Amount + currency + reference match; hold protected |
| `payment_pending` | Definitive failure IPN | `failed` | Gateway status is terminal-failure |
| `payment_pending` | Reconciliation window elapses | `exception` | No IPN and no definitive result |
| `confirmed` | *anything* | — | Terminal; immutable (FR-BKG-07) |
| `failed` / `expired` / `released` | *anything* | — | Terminal; seats already returned |

### 5.2 Payment lifecycle (LC-2)

| State | Meaning | Allowed next |
| --- | --- | --- |
| `initiated` | Session created at gateway; redirect URL returned. | `processing`, `failed`, `unknown` |
| `processing` | Gateway accepted the attempt; awaiting IPN. | `succeeded`, `failed`, `unknown` |
| `succeeded` | Validated success notification. | terminal |
| `failed` | Validated terminal failure. | terminal |
| `unknown` | No definitive outcome within the window. | `succeeded`, `failed` (late IPN) or manual resolution |

| ID | Rule |
| --- | --- |
| LC-2.1 | A booking may have multiple payment *attempts* only while its hold is active; each attempt is a separate row. |
| LC-2.2 | At most one attempt may be `processing` at a time; a new attempt is blocked while one is in flight. |
| LC-2.3 | A late `succeeded` IPN for an `unknown` attempt wins over manual release, and must be reconciled, not ignored. |
| LC-2.4 | Payment records are never deleted, including failed and abandoned attempts. |

### 5.3 Seat lifecycle (LC-3)

`available → held → sold` is the only forward path. `held → available` occurs on expiry, release, or payment failure. **`sold` never returns to `available`** (no cancellation, D5) except through an admin-only exception process recorded in the audit log (⚠ Q24).

---

## 6. Seat Availability Rules

| ID | Rule |
| --- | --- |
| SA-01 | A seat is **available** iff it belongs to a future departure and has no active hold and no confirmed booking for that departure. |
| SA-02 | A seat is **unavailable** to a passenger while held by another booking or sold. |
| SA-03 | A seat held by the requesting booking is shown as theirs, with its expiry time. |
| SA-04 | Expiry is evaluated lazily at read time: any hold past its deadline is treated as released before availability is computed. |
| SA-05 | Availability counts shown in search and on the seat map derive from the same rule as SA-01; cached counts must never be more optimistic than the truth. |
| SA-06 | A hold claims all selected seats or none; there is no partial hold, and no automatic substitution of a different seat. |
| SA-07 | Exactly 100 seats exist per departure; seat numbers are unique within a departure (BR-01). |
| SA-08 | Seats are created at departure materialisation, not at booking time. |
| SA-09 | Departures whose scheduled departure time has passed are not searchable and accept no holds or payments. |
| SA-10 | A departure with an in-flight payment keeps its seats held; automated expiry must skip it (FR-PAY-12). |
| SA-11 | Platform-wide overbooking is never permitted, regardless of hold state or gateway outcome. |
| SA-12 | Sold seats cannot be re-sold, reassigned, or transferred within MVP. |

---

## 7. Business Rules

| ID | Rule | Source |
| --- | --- | --- |
| BR-01 | A train/departure has exactly 100 seats; capacity cannot be configured higher. | C5 |
| BR-02 | One booking covers 1–4 seats, all on one departure, under one payment. | D4 |
| BR-03 | One payment per booking; no split payments, deposits, or partial payment. | D4 |
| BR-04 | Fare is flat per departure; every seat costs the same. | D9 |
| BR-05 | Currency is BDT, displayed with the symbol and 2 decimals. | D10 |
| BR-06 | Bookings open 30 days ahead and close at scheduled departure time. | D12 |
| BR-07 | A hold lasts 10 minutes by default, is visible to the user, and is not silently extended. | ⚠ Q17 |
| BR-08 | A booked seat is never released; no cancellation, change, exchange, or transfer. | D5 |
| BR-09 | No refunds of any kind are issued by the system. | D5 |
| BR-10 | A booking is confirmed only by a validated IPN, never by the browser return. | D10 |
| BR-11 | The amount charged must equal the booking amount; any mismatch blocks confirmation. | FR-PAY-05 |
| BR-12 | Tickets, seats, departure, and fare are frozen once a departure has one sold seat. | FR-OPR-06 |
| BR-13 | At most one active hold exists per passenger at a time. | ⚠ Q21 |
| BR-14 | If a gateway reports a charge with no confirmable booking, it is recorded as an exception and resolved manually; the system never invents a refund. | FR-PAY-11 |
| BR-15 | Email is the only passenger notification channel in MVP. | D6 |
| BR-16 | A user has exactly one role at a time; role changes require re-authentication and are audited. | A8 |
| BR-17 | Passenger account data is retained for as long as the booking record exists; bookings are never hard-deleted. | NFR-DATA-01 |
| BR-18 | All money amounts are stored and compared as exact decimals, never floats. | NFR-DATA-03 |
| BR-19 | Times are stored in UTC and shown in Asia/Dhaka. | NFR-DATA-04 |
| BR-20 | A departure must be at least 15 minutes in the future to accept a new hold, protecting the close-of-sales boundary. | ⚠ Q25 |

---

## 8. Edge Cases

| ID | Scenario | Required behaviour | Traces |
| --- | --- | --- | --- |
| EC-01 | Two passengers hold the last seat simultaneously. | Exactly one succeeds; the other gets a conflict naming the seat; no overbooking. | FR-SEAT-03, AC-03 |
| EC-02 | A 4-seat request collides with another request on 1 seat. | Whole request fails atomically; no partial hold. | FR-SEAT-03, AC-04 |
| EC-03 | Passenger double-clicks "Hold" / submits twice. | One hold, one booking; second request returns the same booking, not an error or a duplicate. | NFR-REL-03, AC-05 |
| EC-04 | Passenger opens checkout in two tabs. | One payment session; the second tab is either joined to it or refused; duplicate sessions cannot double-charge. | LC-2.2, AC-06 |
| EC-05 | Hold expires while the passenger is on the seat map. | Selection fails at hold time with a clear message; seats cannot be taken from someone else. | FR-SEAT-09, AC-07 |
| EC-06 | Hold expires while the passenger is inside the gateway, then IPN says success. | Never sold to two people: the hold is protected at payment init (FR-PAY-03/12). If it was not, the booking is `exception`, seats stay unsold, and the case is manual. | FR-PAY-03, BR-14 |
| EC-07 | User abandons checkout and never returns. | Hold expires; seats return to availability; booking becomes `expired`; no email. | LC-1 |
| EC-08 | Browser back-button after returning from the gateway. | No state change; page renders current truth; no 404 and no second confirmation. | FR-PAY-04 |
| EC-09 | Client tampers with the amount or seat count. | Server recomputes from the booking; mismatch rejects the request. | FR-PAY-02, AC-11 |
| EC-10 | Gateway is down when payment is initiated. | Booking stays `held`, user sees a retryable error, hold timer continues; no phantom `payment_pending`. | LC-2 |
| EC-11 | Gateway times out after charging. | Payment is `unknown`; reconciliation resolves it; booking never silently released while a charge may exist. | FR-PAY-09, AC-16 |
| EC-12 | IPN arrives twice. | Second delivery is acknowledged without a second transition or a second email. | FR-PAY-06, AC-13 |
| EC-13 | IPN arrives before the user's browser returns. | Booking is already `confirmed` when the return page loads; return page shows truth. | FR-PAY-04 |
| EC-14 | IPN arrives for an unknown or forged reference. | Rejected and logged; no state change. | NFR-SEC-06, AC-15 |
| EC-15 | Email provider is down. | Booking remains `confirmed`; email retried from outbox; user can still view ticket in-app. | FR-EML-03 |
| EC-16 | Seat map is stale (someone booked in between). | Hold attempt fails for the unavailable seat; UI refreshes to real availability. | FR-SEAT-07 |
| EC-17 | Operator edits a schedule that has sold seats. | Edit is refused (BR-12); a new schedule/departure is the only path. | FR-OPR-06 |
| EC-18 | Operator reduces capacity below held+sold. | Refused with the count that blocks it. | FR-OPR-07 |
| EC-19 | Departure time passes while a hold is active. | No new holds; existing hold cannot be paid after departure (SA-09). | BR-20 |
| EC-20 | User's role is changed or account suspended mid-flow. | Next request denied immediately; active hold is released per policy; booking is not confirmed. | RBAC-04, AC-22 |
| EC-21 | All 100 seats are held by abandoned checkouts. | They expire within the TTL; availability recovers without intervention. | SA-04, AC-07 |
| EC-22 | Clock skew between app instances and gateway. | Expiry and timestamps use a single authoritative source; skew cannot create a double-sale or a false expiry. | NFR-DATA-04 |
| EC-23 | Duplicate booking of the same passenger on the same departure. | Permitted unless ⚠ Q26 says otherwise; the system must not silently block a legitimate second trip. | FR-BKG-01 |
| EC-24 | Passenger requests a re-send repeatedly. | Rate-limited; no additional booking or payment records created. | FR-EML-04 |
| EC-25 | Payment succeeds for a booking whose departure has already passed. | Not auto-confirmed; flagged as an exception for manual handling. | BR-14, SA-09 |

---

## 9. Acceptance Criteria

Written as Given/When/Then. Each maps to requirements above.

**AC-01 — Happy path**
Given a verified passenger and available seats, when they search, hold 2 seats, pay successfully, then **exactly one** booking is `confirmed`, both seats are `sold`, exactly one confirmation email with QR is queued, and the booking appears in history.

**AC-02 — Booking limit**
Given a selection of 5 seats or 0 seats, when the hold is requested, then it is rejected with a validation error and no seats are claimed.

**AC-03 — Last-seat race (simultaneous booking)**
Given exactly one available seat, when two passengers request it at the same instant, then exactly one hold succeeds, the other receives a conflict, and the sold count never exceeds 1.

**AC-04 — Atomic multi-seat claim**
Given 4 seats requested of which 1 is taken mid-request, when the hold is attempted, then **zero** seats are held and the response names the unavailable seat.

**AC-05 — Duplicate request**
Given a valid hold request, when the client submits it twice within the same second, then exactly one booking and one set of held seats exist, and both responses reference the same booking.

**AC-06 — Duplicate payment attempt**
Given a booking in `payment_pending`, when a second payment is initiated, then it is refused (or joined to the in-flight session) and no second gateway transaction is created.

**AC-07 — Expired reservation**
Given a hold with 10 minutes TTL, when 10 minutes pass without payment, then the seats are available again, the booking is `expired`, the seat map shows them as available, and no email was sent.

**AC-08 — Expiry boundary**
Given a hold expiring at T, when a payment is initiated at T − 1 s, then the payment is accepted and the hold is protected; when initiated at T + 1 s, it is refused.

**AC-09 — Release**
Given an active hold, when the passenger releases it, then seats are immediately available to others and the booking is `released`, with no payment record.

**AC-10 — Payment only after hold**
Given no active hold for a booking, when payment initiation is attempted, then it is rejected and no gateway transaction is created.

**AC-11 — Amount integrity**
Given a client-supplied amount differing from the booking amount, when payment is initiated, then the server uses its own amount and rejects the tampered request.

**AC-12 — Unconfirmed by return URL**
Given a browser return without a valid IPN, when the return page loads, then the booking is **not** confirmed and shows "awaiting confirmation".

**AC-13 — Duplicate IPN**
Given a confirmed booking, when the same success IPN is delivered 3 more times, then no state changes, no additional email is sent, and all deliveries are acknowledged.

**AC-14 — Out-of-order IPN**
Given a failure IPN followed by a success IPN for the same transaction, then the booking ends `confirmed` only if the success is validated, and the conflict is logged.

**AC-15 — Forged IPN**
Given an IPN with a wrong amount, currency, or reference, when processed, then the booking is unchanged, the event is logged and counted, and the response does not reveal internal details.

**AC-16 — Delayed payment**
Given a success IPN arriving after the reconciliation window opened, when processed, then the booking transitions from `exception` to `confirmed` (if seats are still free) or remains an exception with a recorded reason.

**AC-17 — Failed payment**
Given a definitive failure notification, then the booking is `failed`, seats are released, no email is sent, and the passenger can start a new booking.

**AC-18 — Gateway downtime**
Given the gateway is unreachable, when payment is initiated, then the user sees a retryable error, the booking stays `held` until TTL, and no `payment_pending` orphan exists.

**AC-19 — Email idempotency**
Given a confirmed booking, when the email job retries after a timeout, then exactly one email is delivered (provider-level dedupe or recorded message ID).

**AC-20 — Booking history**
Given a passenger with 3 bookings, when they open history, then all 3 appear with correct statuses, newest first, and each opens a detail page.

**AC-21 — Cross-user access**
Given passenger A's booking reference, when passenger B requests it, then access is denied and nothing about the booking is disclosed.

**AC-22 — Suspension**
Given a logged-in passenger, when an admin suspends them, then their next request is rejected, and any active hold is released.

**AC-23 — Operator boundary**
Given an operator account, when they request admin-only routes or passenger contact data, then access is denied.

**AC-24 — Role separation**
Given an admin account, when booking or holding seats is attempted, then it is denied.

**AC-25 — Capacity guard**
Given a departure with 98 sold and 2 held seats, when capacity is reduced to 99, then the operation is refused.

**AC-26 — Immutable confirmed booking**
Given a confirmed booking, when any field is edited by any role, then the change is refused and the booking is unchanged.

**AC-27 — Search bounds**
Given a date 31 days ahead or in the past, when searched, then the system explains the allowed window and returns no departures.

**AC-28 — Search accuracy**
Given a departure with 99 sold and 1 held, when searched, then available seats show 0, not 1.

**AC-29 — Departure passed**
Given a departure whose time has passed, then it is not searchable and rejects holds and payments.

**AC-30 — Audit completeness**
Given any confirmed booking, when an admin opens its history, then hold, payment initiation, IPN, and confirmation are all present with timestamps.

---

## 10. Unresolved Decisions

Flagged inline as `⚠ Qnn`. Each needs a decision before or early in implementation.

| ID | Question | Impact | Blocking? |
| --- | --- | --- | --- |
| Q13 | Expected scale (trains, departures/day, concurrent bookers)? | Sizing, cron design, cost. | No — default assumed small. |
| Q16 | Exact email content beyond reference/seats/QR? | Template + branding. | No. |
| Q17 | Hold duration — is 10 minutes right? | Conversion vs inventory lock-up. | No — 10 min assumed (BR-07). |
| Q18 | Can operators see passenger contact details? | Privacy + manifest design. | No — default: name + seat only. |
| **Q19** | Are passenger names required **per seat**, or one name per booking? | Schema (booking vs booking-seat), UX, ticket content. | **Yes** — changes the data model. |
| **Q20** | Seat numbering/layout: simple 1–100 grid, or coach/row structure? | Seat map UI and seat identity format. | **Yes** for UI, no for correctness. |
| Q21 | One active hold per passenger, or several? | Availability fairness, abuse surface. | No — default one (BR-13). |
| Q22 | Reconciliation window length before `unknown` → `exception`? | Manual workload vs false alarms. | No — needs a number. |
| Q23 | QR payload: booking reference only, or signed token? | Station verification security. | No — but affects who can verify. |
| **Q24** | What can an admin actually do to resolve a payment exception (force-confirm? force-release? record-only)? | This is the only path that could move money-adjacent state; needs explicit rules. | **Yes** — must be defined before FR-ADM-05 is built. |
| Q25 | Is the 15-minute pre-departure cutoff correct? | Close-of-sales policy. | No — 15 min assumed (BR-20). |
| Q26 | May one passenger book the same departure twice? | Duplicate-ticket policy, refund implications. | No — currently permitted (EC-23). |
| Q27 | Is the UI English-only or English + Bangla? | Copy, layout, fonts. | No, but affects every screen. |
| Q28 | VAT/tax display on the fare — inclusive, exclusive, or none? | Price display, receipts, gateway amount. | **Yes** — affects the amount charged. |
| Q29 | Who scans/verifies the QR at boarding, and what does the verifier see? | Scope boundary; may be out of MVP entirely. | No, if verification is out of scope. |
| Q30 | Retention period for bookings and personal data. | Compliance, NFR-DATA-01. | No for build, yes for launch. |

**Decisions needed before implementation starts:** Q19, Q20 (UI), Q24, Q28.

---

## 11. Traceability summary

| Area | Requirements | Key rules |
| --- | --- | --- |
| Accounts | FR-ACC-01…08 | BR-16, BR-17, RBAC-01…05 |
| Search | FR-SRC-01…07 | SA-01, SA-05, SA-09, BR-06 |
| Holds | FR-SEAT-01…09 | SA-02…08, BR-07, BR-13, BR-20 |
| Booking | FR-BKG-01…09 | BR-02, BR-03, BR-08, LC-1 |
| Payment | FR-PAY-01…12 | BR-10, BR-11, BR-14, LC-2 |
| Email/ticket | FR-EML-01…06 | BR-15 |
| Operator | FR-OPR-01…09 | BR-01, BR-12, RBAC-03 |
| Admin | FR-ADM-01…07 | RBAC-02, RBAC-05, BR-14 |
| Integrity | NFR-REL-01…04 | SA-11, AC-03…21 |
