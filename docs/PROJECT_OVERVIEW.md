# Railway Ticket Booking System — Project Overview

**Status:** Draft — MVP scope, flow, payments and delivery platform fixed (D1–D12); 4 minor questions remain in Section 6.2
**Document owner:** Product / Engineering
**Last updated:** 2026-12-14

---

## 0. Repository State (as inspected)

| Check | Result |
| --- | --- |
| Working directory | `C:\projects\rail-ticket-bd` |
| Files present | None |
| Git repository | Not initialised |
| Package manifest / lockfile | None |
| Existing code, tests, CI | None |
| Existing docs | None |

**Conclusion:** this is a **greenfield project**. Nothing exists to reverse-engineer, preserve, or migrate. The core booking flow (D1–D4), MVP boundaries (D5), messaging (D6) and delivery platform (D7) are now fixed; the remaining decisions in Section 6.2 are narrow and mostly have a recommended default. Because there is no prior art, settling those *before* scaffolding is significantly cheaper than changing them later.

---

## 1. Project Objectives

### 1.1 Primary objective
Deliver a working, trustworthy **railway ticket booking platform** where passengers can find trains and reserve seats, operators can publish and maintain their inventory, and administrators can govern accounts and platform operations — with paid bookings recorded permanently in booking history.

### 1.2 Business objectives
1. **Sell seats without double-selling them.** Seat allocation under concurrency is the core business risk, not a technical detail.
2. **Give operations staff a self-service inventory tool** so schedule/route changes do not require engineering involvement.
3. **Give admins effective control** over who can use the platform and what happens when something goes wrong.
4. **Produce a durable financial and travel record** — every booking traceable to a payment and to a passenger.
5. **Start narrow, ship fast:** deliberately exclude the hardest domains (cancellation/refunds, waiting lists, fare classes) in v1.

### 1.3 Product objectives (user outcomes)
- *Passenger:* "I can go from `A` to `B` on a given date, see what is actually available, pay, and hold a confirmed seat with a reference I can look up later."
- *Operator:* "I can define my network and timetable, and I can see how my seats are selling."
- *Admin:* "I can onboard/suspend users and operators, and I can investigate any booking or payment."

### 1.4 Success criteria (proposed — needs sign-off)
- A booking attempt under concurrent load never yields more confirmed seats than the train's capacity.
- A booking exists in exactly one state at all times; no "paid but no ticket" or "ticket but no payment" outcomes.
- A passenger can retrieve booking history across sessions and devices.
- An operator can publish a new schedule and have it become bookable without a deploy.
- No role can exercise another role's capabilities: passengers cannot reach operator/admin functions, operators cannot administer accounts.
- Every confirmed booking results in exactly one confirmation email.

### 1.5 Explicit non-goals for v1
Out of scope by decision, not by oversight:
- Cancellation
- Refunds
- Waiting lists
- Seat classes / fare tiers
- Seat *release* / inventory return (a consequence of excluding cancellation)
- Native mobile apps, offline ticketing, loyalty, multi-leg/connecting journeys
- Notifications beyond booking confirmation email

---

## 2. Known Constraints

### 2.1 Hard constraints (given)
| # | Constraint | Implication |
| --- | --- | --- |
| C1 | Three roles: **Passenger**, **Operator**, **Admin** | Role model must be designed day one; retrofitting authorisation is expensive. |
| C2 | Passengers search trains and book tickets | Search is a first-class feature, not a filter on a table. |
| C3 | Operators manage trains, routes and schedules | **Decided:** the platform owns the railway, so "Operator" is an **internal staff role**, not a separate company. No tenant isolation is required; role permissions still are. |
| C4 | Admins manage users and platform operations | Admin is a supervisory role, distinct from operator. |
| C5 | **Maximum 100 seats per train** | Capacity is small and bounded — this makes correctness cheap and contention manageable, and it means "one row per seat per departure" is viable. |
| C6 | Payment integration required | Third-party dependency with real failure modes (timeouts, duplicates, async callbacks). |
| C7 | Booking history required | Bookings must be durable, queryable, and never hard-deleted. |
| C8 | Cancellation, refunds, waiting lists, seat classes **excluded** | Removes the most entangled state machine; keeps money flow one-directional (charge only). |
| C9 | **Email integration required** | Confirmation (and account) emails are a dependency on an external provider; failures must not corrupt booking state. |
| C10 | **Deploy on Vercel** | Serverless functions: no long-lived processes, execution time limits, cold starts, connection pooling constraints, and scheduled work via cron. This materially shapes expiry handling. |
| C11 | **Simple → simple-to-medium scope** | Complexity is a cost to be justified. Favour fewer moving parts over theoretical elegance; no microservices, no separate queue infrastructure unless proven necessary. |

### 2.2 Process constraints (from the current engagement)
- **No application code in this phase.**
- **No dependency installation** in this phase.
- This document is the deliverable; implementation follows an approved plan.

### 2.3 Environmental constraints (observed)
- Development host is Windows (`C:\projects\rail-ticket-bd`).
- Repository is not yet under version control — this should be corrected before any scaffolding.
- Deployment target is **Vercel** (decided, D7).
- No domain, email-provider, payment-provider, or database account is known to be provisioned yet.

### 2.4 Structural constraints implied by the scope
- Capacity of 100 per train means per-departure inventory is a small, fixed set of seat records — good for row-level locking and simple allocation.
- Excluding refunds implies **no reversal of money** in v1. This makes payment idempotency more important, because a mistaken charge cannot be corrected in-product.
- Excluding seat classes implies a **single flat price per departure** (D9).
- Excluding cancellation implies seats, once booked, are permanently consumed; no inventory is ever returned. Any "release" concept is therefore absent.

---

## 3. Missing Information

These are facts we do not have. Each blocks or distorts a design decision.

### 3.1 Commercial / product
- **M1. Geography and market.** Is this a single-country system (the project name suggests Bangladesh), multi-country, or market-agnostic? Currency, tax, and payment rails depend on this.
- ~~**M2. Tenancy model.**~~ **Resolved:** single operator, platform-owned (Section 6, D2).
- **M3. Pricing authority.** Does the operator set fares, the admin, or is pricing derived from distance per route?
- **M4. Segment pricing / partial journeys.** Can a passenger book `A→C` on a train running `A→B→C`, and is the fare `A→C` or the sum of segments?
- **M5. Seat selection.** ~~Is a specific seat number part of the promise?~~ **Resolved:** yes, exact seat (D3).
- **M6. Passenger identity.** Is a ticket tied to a named person (ID/passport required), or is it a bearer token redeemable by anyone holding the reference?
- **M7. Multiple passengers per booking.** ~~One seat per booking, or N seats?~~ **Resolved:** 1–4 seats, one payment, all-or-nothing (D4).
- **M8. Payment provider(s) and settlement.** Which gateway, currency, and does the platform ever hold funds or only pass through?
- **M9. Ticket delivery.** In-app digital ticket, email, PDF, SMS, QR code, or printed at station?
- **M10. Time horizon.** How far in advance can bookings be made, and does booking close at departure?
- **M11. Scale expectation.** Trains, operators, concurrent bookers, and peak sales windows. Even rough magnitudes change the architecture.
- **M12. Availability windows.** 24/7 operation, or maintenance windows? Refunds excluded elsewhere means no-money movement, but payments still need uptime.

### 3.2 Regulatory / operational
- **M13. Compliance.** Data protection regime (e.g. GDPR-like), retention rules for financial and travel records, and whether passenger PII has special handling obligations.
- **M14. Operator onboarding on the platform.** Which entity is legally the seller of the ticket — the platform or the operator?
- **M15. Failure policy.** ~~If a payment succeeds but the seat was just taken?~~ **Resolved:** hold-then-charge, so payment never precedes seat ownership (D1).

### 3.3 Technical
- ~~**M16. Target platform.**~~ **Resolved:** responsive web only (D7).
- **M17. Tech stack.** Hosting is fixed (Vercel, D7); the concrete framework, database, ORM, and email/payment providers are not. A recommended baseline is in Section 8.
- **M18. Existing systems.** Any legacy booking system, timetable source, or operator API this must integrate with or replace?
- **M19. Non-functional targets.** Expected p95 latency for search, uptime target, RPO/RTO for booking data.

---

## 4. Major Assumptions

Stated so they can be challenged. Each is a decision we are making *by default* until told otherwise.

| # | Assumption | Risk if wrong |
| --- | --- | --- |
| A1 | **Single operator, platform-owned railway.** Operators are internal staff accounts; there is no multi-tenant marketplace. *(Decided — D2.)* | Becoming a marketplace later would require tenancy isolation across every table and query. |
| A2 | **Single country, single currency**, one primary payment gateway. | Multi-currency and tax rules become a first-class concern. |
| A3 | **A booking covers 1–4 seats for a single payment**, allocated all-or-nothing. *(Decided — D4.)* | Larger groups need multiple bookings; partial-success handling is explicitly not allowed. |
| A4 | **Seat = a specific physical seat** on a specific dated departure, and that assignment is printed on the ticket. *(Confirmed — D3.)* | — |
| A5 | **Inventory is per dated departure**, materialised ahead of time, and a seat can be temporarily **held** (short TTL) before payment. *(Decided — D1.)* | On-the-fly generation would make holds and capacity much harder to guarantee. |
| A6 | **Flat fare per departure**, one price for every seat on that departure. *(Decided — D9.)* | Segment pricing would pull in a richer pricing/inventory model. |
| A7 | **Payment is attempted only after the seats are held** and is confirmed by a provider callback; **no charge occurs unless the hold succeeded**. *(Decided — D1.)* | If the provider requires charging before allocation, the whole flow inverts and orphaned charges become possible. |
| A8 | **Roles are exclusive per account.** One user is a passenger, or an operator staff member, or an admin — not several at once. | Multi-role accounts affect the entire authorisation model. |
| A9 | **Operator staff accounts are created/invited by an admin**, not self-registered. | Self-service operator signup requires its own approval workflow. |
| A10 | **No seat release, ever** in v1: no cancellation means inventory only decreases. | Any exception path (operator removes service, no-show policy) becomes manual. |
| A11 | **Booking history is the source of truth for "what did this passenger buy"** and is append-only; bookings are never hard-deleted. | Purge/retention requirements could force deletion, conflicting with financial record-keeping. |
| A12 | **Web-first responsive application on Vercel**; no native mobile client in v1. *(Decided — D7.)* | Native apps are a large scope addition. |
| A13 | **Admin is a platform-wide role** with full visibility, not scoped to an operator. | Scoped admin (per-operator staff admin) is a different model. |
| A14 | **Search is route-and-date based** (`origin`, `destination`, `date`), not free-text. | Free-text needs geocoding/normalisation and a different search design. |
| A15 | **The platform does not need to be PCI-DSS scoped** because payment card data never touches our systems (hosted checkout / tokenised flow). | Handling raw card data would force major compliance work. |
| A16 | **Next.js (App Router) + TypeScript deployed to Vercel.** The natural fit for the chosen platform and the simplest path for a single team. | Any other host choice invalidates the serverless constraints in 5.13. |
| A17 | **Managed Postgres** (e.g. Neon/Supabase) accessed through a pooled connection, with a typed ORM and versioned migrations. | Serverless + unpooled connections exhausts the database under trivial load. |
| A18 | **Email is transactional only** — booking confirmation plus account emails (verify/reset) — via one provider. | Marketing/bulk email would add consent and deliverability work. |
| A19 | **Hold TTL ≈ 10 minutes**, enforced by a scheduled job plus a lazy check on booking. | Too short abandons buyers mid-payment; too long strands seats on a 100-seat train. |
| A20 | **Passenger identity = name + phone/email**, one per seat; no national ID or passport. | Identity verification adds collection, validation, and privacy obligations. |

---

## 5. Potential Technical Challenges

Ordered roughly by how much damage they cause if underestimated.

### 5.1 Seat oversell under concurrency — the central challenge
With exact seat numbers (D3) and up to 4 seats per booking (D4), two passengers can contend for the same seat simultaneously; a 4-seat group can partially collide with a 2-seat group. Naive "check availability, then insert" loses these races. The design must claim **all N seats atomically** — either every seat in the request is claimed, or none — via a unique constraint per `(departure, seat)` plus a transactional insert, or conditional updates / `SELECT ... FOR UPDATE`. Capacity of 100 keeps this cheap; that is the advantage to exploit.

**Holds make this harder, not easier** (D1): a held seat must block other passengers, must expire automatically, must be released on failure, and must be promoted to "booked" exactly once. Holds need a TTL, an expiry sweeper, and visibility rules so a hold never looks like a sold seat in search results.

*Watch for:* retries from the client, double-submitted forms, expiry racing with payment success, and stale holds silently reducing sellable capacity.

### 5.2 Payment ↔ booking consistency (distributed transaction problem)
There is no atomic transaction across our database and a third-party gateway. Hold-then-charge (D1) removes the orphaned-charge case, but four failure modes still need a defined answer:
1. Hold succeeds, user abandons checkout — seats must be released on expiry.
2. Hold expires *while* the user is paying — payment must be refused or the hold extended before charging.
3. Gateway times out after charging — the charge must be reconcilable against the booking.
4. Webhook/callback delivered twice or out of order — must be idempotent.

Requires idempotency keys, a recorded payment-intent state machine, reconciliation, and a documented manual-resolution path. With refunds **out of scope**, an orphaned charge has **no in-product remedy** — prevention and detection matter more than usual.

### 5.3 Booking state machine discipline
Even without cancellation, a booking moves through several states (pending payment, confirmed, failed, expired). Every state must be reachable by exactly one legitimate transition, and every transition must be auditable. Ad-hoc boolean flags (`is_paid`, `is_confirmed`) will produce contradictory records quickly.

### 5.4 Authorisation boundaries between roles
With a single platform-owned operator (D2), cross-tenant leakage is off the table, but the boundary that matters is **passenger vs operator vs admin**: an operator must not be able to act as an admin (manage accounts, platform settings), and a passenger must never reach operator screens or another passenger's booking. Authorisation belongs in the data-access layer, not the UI. Needs a negative test per role per endpoint.

### 5.5 Role and permission modelling
Three roles look simple until "Admin can manage operations" is unpacked: suspend a user, take a train off sale, inspect a booking, view revenue. Each is a distinct permission. Needs an explicit capability list rather than `if (role === 'admin')` scattered through the code.

### 5.6 Timetable and route modelling
`Route` (ordered stops) vs `Train` (physical service) vs `Schedule`/`Departure` (a train on a date) is easy to model wrongly. Time zones, overnight journeys (arrival next day), and repeated daily services all bite later. The decision about whether inventory exists *per schedule* or *per dated departure* must be made before any table is written.

### 5.7 Concurrent operator edits vs live sales
An operator editing a route or removing a train while passengers are booking creates inconsistent states (booked seats on a deleted schedule). Needs edit rules: what is mutable after first sale, and what requires a new version of the departure.

### 5.8 Search correctness and performance
Search must reflect *actual remaining capacity*, not a cached count. A cheap-looking `COUNT(seats) - COUNT(bookings)` on every keystroke degrades with volume and races with bookings. Needs a deliberate design (indexed availability projection, cache with invalidation on commit) and honest staleness tolerance.

### 5.9 Identity, sessions, and account lifecycle
Passenger self-registration, operator invite flows, admin suspension, password reset, session expiry — all standard but easy to under-scope. Suspension must take effect immediately, including for live sessions.

### 5.10 Booking history integrity
History must survive schema evolution and remain readable years later. Financial records and travel records have different retention rules. Append-only history with no hard deletes constrains how "cleanup" and test-data seeding can ever work.

### 5.11 Testing non-determinism
The hardest bugs here are race conditions and webhook replays. They require concurrency tests and deterministic gateway fakes (success, timeout, duplicate callback, late callback) from the start — not integration tests written afterwards.

### 5.12 Deliberate future-proofing pressure
Cancellation, refunds, waiting lists, and seat classes are all explicitly out of scope — but their absence must not be *designed in*. Specifically, do not adopt a schema where a seat can only ever be sold once and never released, or where money can only flow one way, unless we accept a rewrite to add refunds. A small amount of foresight here (status values, ledger-style payment records) is cheap now.

### 5.13 Serverless constraints from the Vercel target
Vercel-shaped deployment (D7) conflicts with the obvious implementation of several requirements:
- **No background worker.** Hold expiry cannot rely on a resident process. It needs a scheduled job (Vercel Cron) *and* a lazy check at the moment of booking, because cron granularity — especially on lower plans — is coarse.
- **Execution time limits.** Payment callbacks must acknowledge quickly and do their work in a bounded number of queries; email sending must not sit inside the request path.
- **True parallelism.** Many concurrent function instances mean in-process locking or module-level state is worthless. Correctness must come from database constraints, not application locks.
- **Connection limits.** Each instance opens connections; without a pooled connection (or an HTTP-based driver) the database becomes the bottleneck long before traffic does.
- **Cold starts.** Keep the route handlers lean and avoid loading heavyweight dependencies into the booking path.

### 5.14 Email delivery without corrupting state
Sending email is an external call that can fail, be retried, or be duplicated. It must never sit inside the booking transaction: a confirmation email failure must not roll back a successful, paid booking, and a retry must not send the same ticket twice. The simple reliable pattern is an outbox table written in the same transaction as the booking, drained asynchronously with a provider message ID recorded for idempotency. Practical concerns also include domain verification (SPF/DKIM) and keeping the confirmation content authoritative — the email must reflect the committed booking, not the intended one.

### 5.15 Gateway-specific pitfalls (SSLCommerz redirect + IPN)
A hosted redirect gateway introduces failure modes that a pure API charge does not:
- **The user leaves our origin.** State must be recoverable from the booking ID alone; a browser back-button, reload, or abandoned tab must not lose the booking or create a second one.
- **IPN is unauthenticated by default.** The callback body cannot be trusted; it must be validated against the gateway (amount, currency, transaction ID, status) before a booking is confirmed.
- **Amount tampering.** The amount used to initialise the session must come from the server-side booking, and the IPN amount must be compared with it; never trust a client-supplied total.
- **Duplicate IPN deliveries.** The same transaction may be posted more than once; confirmation must be idempotent and keyed on the gateway transaction ID.
- **IPN arrives before or after the browser returns.** Either path must independently be able to confirm a booking; the user-facing return page can only *report* state, never *set* it.
- **Holds versus slow payment.** If a hold expires while the user is inside the gateway, the IPN may confirm a payment for seats already released — the single most dangerous ordering. The rule must be: a hold is extended or honoured once a payment session is initialised for it, or the expiry job must skip bookings with an in-flight payment.

---

## 6. Product Decisions

### 6.1 Decided

| ID | Decision | Consequence for design |
| --- | --- | --- |
| **D1** | **Hold seats, then charge.** Seats are reserved (held) before any payment is attempted; no charge happens unless the hold succeeded. | Requires a hold entity with a TTL, an expiry sweeper, release-on-failure, and hold-aware availability queries. Inverts the usual flow: *claim → pay → confirm*. |
| **D2** | **Single operator, platform-owned railway.** "Operator" is an internal staff role, not an external company. | No tenant isolation. Simplifies auth and schema considerably; reserves the option to become a marketplace later only at real cost. |
| **D3** | **Exact seat number is part of the ticket.** | One row per physical seat per dated departure (max 100). Atomic per-seat claiming; seat map or seat list in the booking flow; seat printed on the ticket. |
| **D4** | **A booking covers 1–4 seats under one payment, allocated all-or-nothing.** | Booking is a header + N seat allocations. Claim must be transactional across the whole group; partial success is forbidden. One payment record per booking. |
| **D5** | **MVP scope locked:** search/book, accounts, payments, booking history. Excluded: cancellation, refunds, waiting lists, seat classes. | Scope is fixed; new ideas go to a post-MVP list rather than into the build. |
| **D6** | **Email integration is in scope** (booking confirmation + account emails). | Requires a transactional email provider, verified sending domain, and an outbox so email failure cannot affect booking state (5.14). |
| **D7** | **Deploy to Vercel; responsive web only.** | Serverless constraints apply (5.13); no native apps; cron + lazy expiry replaces a worker. |
| **D8** | **Simplicity is a design constraint** (simple → simple-to-medium). | One deployable app, server-rendered pages, one database, no microservices, no separate queue unless proven necessary. |
| **D9** | **Flat fare per departure.** Every seat on a given departure costs the same. | One price field per schedule/departure. No pricing table, no segment logic, no fare classes. |
| **D10** | **SSLCommerz, BDT.** Hosted redirect checkout, webhook/IPN as source of truth. | Adds a redirect round-trip and IPN verification; amount must be re-verified server-side against the stored booking. |
| **D11** | **Passenger chooses specific seats** from an availability map before paying. | Seat map UI reads live availability; the chosen set is claimed atomically at hold time. |
| **D12** | **Bookings open 30 days ahead and close at departure.** | Limits how much inventory must be materialised in advance (≈30 dated departures per schedule). |

### 6.2 Still open — narrow, each with a recommendation

| ID | Question | Recommended default |
| --- | --- | --- |
| Q16 | What the confirmation email contains | **Booking reference + seat(s) + QR code**, plus a link to booking history. No PDF attachment in v1. |
| Q13 | Scale target | **Order of 10–50 trains, a few hundred departures/day, low hundreds of concurrent bookers.** Validate before launch. |
| Q17 | Hold duration | **10 minutes**, with the timer surfaced in the UI and a "start over" path on expiry. |
| Q18 | Operator visibility of passenger data | **Name + seat only** on manifests; full contact details admin-only. |

> All earlier questions (Q1–Q12, Q14, Q15) are now decided as D1–D12.

---

## 7. Suggested Next Steps

1. Confirm or override Q13, Q16–Q18 in Section 6.2.
2. Approve or replace the technical baseline in Section 8.
3. Produce a domain model (entities, relationships, invariants) — no code — covering: train, route, stop, schedule, dated departure, seat, seat-hold, booking, booking-seat, payment, email-outbox.
4. Produce the hold → pay → confirm state machine, including expiry and idempotent callbacks.
5. Produce a role/capability matrix for Passenger / Operator / Admin.
6. Only then initialise git, choose concrete packages, and scaffold.

---

## 8. Proposed Technical Baseline (needs approval, no code written)

Chosen to satisfy D7 (Vercel) and D8 (simplicity). One app, one database, one provider per external need.

| Area | Proposal | Why | Cost/limitation |
| --- | --- | --- | --- |
| Framework | **Next.js (App Router) + TypeScript** | First-class Vercel target; server rendering + route handlers in one deployable. | Ties the project to Next.js conventions. |
| UI | **Tailwind CSS** + a small component set | Fast, consistent, no separate design system to maintain. | — |
| Database | **Managed Postgres** (Neon or Supabase) | Relational fit for seats/bookings; real transactions and unique constraints, which the oversell guarantee depends on. | Needs pooled connections from serverless. |
| Data access | **Typed ORM with migrations** (e.g. Drizzle or Prisma) | Schema versioning and type safety; migrations run in CI, not at runtime. | Learning cost if unfamiliar. |
| Auth | **Email + password with server-side sessions**, or a hosted auth library | Three roles, no social login requirement; simpler than full IdP. | Must implement reset/verify flows. |
| Payments | **SSLCommerz hosted checkout (BDT)** + IPN webhook | Keeps card data out of scope (A15); IPN is the source of truth; amount re-verified server-side. | Sandbox approval lead time; redirect flow must survive back-button and reload. |
| Email | **Transactional provider** (e.g. Resend) + outbox table | Reliable delivery without a queue service. | Domain verification, deliverability. |
| Scheduled work | **Vercel Cron** for hold expiry + outbox drain, plus lazy expiry on read | No worker processes available. | Cron granularity is plan-dependent. |
| Testing | Unit + integration tests against a real Postgres, plus concurrency tests for seat claiming | The risky behaviour is database-level. | Slower CI than mocked tests. |

### Accounts/provisioning needed before implementation
Vercel project · Postgres instance · payment gateway (test credentials) · transactional email provider with a verified domain · a domain name.

---

## 9. Definition of Done for MVP

A passenger can register, verify, log in, search a route for a date, see real remaining seats, choose 1–4 seats, hold them, pay, receive a confirmation email with reference and QR, and see the booking in history — while an operator manages trains/routes/schedules and an admin manages accounts, and the system provably never sells a seat twice.

---

## Appendix A — Scope boundaries at a glance

| Capability | v1 | Deferred |
| --- | --- | --- |
| Role-based access (Passenger / Operator / Admin) | ✅ | |
| Train / route / schedule management by operators | ✅ | |
| Search by origin, destination, date | ✅ | |
| Seat booking, max 100 per train | ✅ | |
| 1–4 seats per booking, one payment, all-or-nothing | ✅ | |
| Payment (charge only) | ✅ | |
| Booking history | ✅ | |
| Booking confirmation email + QR | ✅ | |
| Responsive web, Vercel deployment | ✅ | |
| Cancellation | | ❌ excluded |
| Refunds | | ❌ excluded |
| Waiting lists | | ❌ excluded |
| Seat classes / fare tiers | | ❌ excluded |
| Seat release / inventory return | | ❌ excluded (consequence) |
| Native mobile app / SMS notifications | | ❌ excluded |
