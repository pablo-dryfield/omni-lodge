# GetYourGuide booking API activation

This integration receives reservations, confirmations and cancellations from GetYourGuide. It is not a historical booking-list API. Existing imported bookings remain in the canonical `bookings` table.

## Configuration

Use Settings → Control Panel → GetYourGuide Integration. Changes reload without restart.

- `GYG_API_PRODUCT_MAPPINGS`: live options; empty until explicitly configured. Each GetYourGuide option needs a distinct external product ID. Several options can point to the same OmniLodge product and share its booking/hold counts.
- `GYG_API_TEST_PRODUCT_MAPPINGS`: isolated sandbox options. Test credentials never create canonical bookings, booking events, customer messages or task-planner work.
- `GYG_API_RESERVATION_MINUTES`: defaults to 60. Persisted expiry is stable across retries and survives restarts. Confirmation remains valid through that expiry even after departure cutoff.
- `GYG_API_AVAILABILITY_PUSH_ENABLED`: defaults to false. Enable after provider approval/mapping. The one-minute worker sends changed product/date scopes, not scheduled full catalog dumps.
- `GYG_API_AVAILABILITY_PUSH_BATCH`: defaults to three dates per tick. Source changes are captured transactionally; failed deliveries retain their revision and retry with backoff.
- `GYG_EMAIL_BOOKING_IMPORT_ENABLED`: defaults to true. Disable only after **all selling options** have passed live booking/amendment/cancellation checks. Messages remain in Message Center, marked ignored for booking ingestion. Other channels and Gmail synchronization continue.

Each product mapping requires `externalProductId`, `productId`, `categories`, `startTimes` and `capacity`. Optional `weekdays` uses ISO 1–7, `maxParticipants` defaults to 99 and `cutoffMinutes` defaults to zero. Capacity is guest places per departure, not staff slots or a maximum group size. The count includes existing active bookings from all channels and active API holds. This integration does not add a new capacity limit to other sales channels; use a conservative GetYourGuide allocation unless all channels enforce the same inventory limit.

Start times must match the provider option. Storefront fixed/blocked dates and cutoffs also apply. The effective cutoff is the stricter of the mapping and storefront configuration. Dates do not depend on published staff rosters.

`priceMode: "manual"` leaves existing prices and tier bounds managed in GetYourGuide and sends no invented prices. For opted-in Price over API, use `flat` with `currency` and `prices`, or `tiered` with `currency` and `tieredPrices`. Prices are integer minor units, categories must match exactly, and tiers must be contiguous. Do not opt in or publish tiered prices until the actual option's prices/bounds are verified. GROUP pricing is not implemented; do not advertise GROUP support.

The September support thread identifies regular Pub Crawl option 798406 as Individual/Adult with tiered pricing and external product 28. Confirm current option settings before connecting. Guest capacity and per-booking maximum need an operator decision. NYE and any other selling options require their own verified mappings before disabling email fallback globally.

Use distinct incoming sandbox and production credentials. Identical pairs are rejected to prevent sandbox calls being mistaken for real bookings. Existing encrypted Control Panel secrets remain in the existing credential store.

## Booking behavior

Reservations create durable holds, not confirmed bookings. Repeated reserve calls preserve the reference and expiry. `/1/book/` persists date/time, `bookingItems` guest counts, lead-traveller contact data, retail total and paid status. A collective QR ticket contains the GYG booking reference understood by the counter scanner.

Delivery retries return the same supplier booking reference without another booking/event. Amendments create another supplier confirmation version while updating one canonical booking. The subsequent cancellation of the old version does not cancel the replacement. Reservation cancellation never cancels a confirmed booking. A cancelled confirmed version is never resurrected by a delivery retry.

API and email deliveries use the same GYG identity lock. An API confirmation can reuse a booking imported earlier by email. Later emails are retained with an audit event but cannot overwrite an API-owned booking. Retail-price metadata errors do not reject a confirmed payment; missing financial data remains missing rather than fabricated. A changed gross total clears stale net/commission amounts so reporting can use current channel commission rules.

## Tests and release

Run from the repository root:

```text
npm --prefix be run check
npm --prefix be test -- --runInBand
node --test scripts/release/release-workflow-hardening.test.mjs
```

Run the PostgreSQL contract test from `be`, using loopback database connection settings or `GYG_TEST_ENV_FILE` pointing to an existing private local environment file:

```text
node --import tsx --test integration-tests/getyourguide-contract.test.mjs
```

The PostgreSQL test creates and removes only `omnilodge_gyg_test_<pid>`, uses synthetic data and a loopback mock provider, and disables email/background jobs except its explicit isolated queue check. It covers concurrent reservations, stable retries, amendments, late emails, rollback, hold expiry and source changes arriving during delivery. No customer/provider production calls occur in that test. CI runs it alongside migration/runtime validation.

Production releases must use the immutable GitHub Actions release/deploy workflow. No live-host builds or direct release-directory edits.

## Provider verification and cutover

1. Keep email fallback enabled. Confirm option IDs, Individual/Adult configuration, departure times, capacity and booking maximum. Keep manual provider pricing unless verified Price over API is required.
2. Deploy the reviewed backend and migration. Populate sandbox mappings with synthetic test options. Point the Integrator Portal's testing configuration at the correct public HTTPS API path, using sandbox credentials.
3. Rerun availability, reserve, book, retry and both cancellation tests. Refresh expired capability tests only for capabilities actually supported. Do not run generic production self-tests against currently selling products.
4. Coordinate final live testing with GetYourGuide ticket 21989135. Its portal still showed **In Progress** on 19 December 2026. A provider project manager must connect an option and verify booking, rescheduling, cancellation and availability notifications. Do not deactivate a selling/NYE option without a coordinated window.
5. Add each approved live option mapping. Enable availability push. Compare received bookings, amendments, cancellations, guests and prices with the provider and ensure one canonical record per GYG reference.
6. Only after every intended option is verified, disable `GYG_EMAIL_BOOKING_IMPORT_ENABLED`. Keep Message Center mail synchronization operating.

Administrators/owners/managers can inspect pending availability changes and safe errors at authenticated `GET /api/gyg/outbound/status`. Source changes made during a request remain pending; leases expire after two minutes if a worker stops. Held inventory expires in availability calculations even if the worker is disabled. Delivery failures are retained, not silently discarded.

Rollback preserves holds, confirmation identities and availability delivery state. Pause the provider connection before rolling back an active booking API, then restore email fallback if needed; never delete confirmation history to recover.
