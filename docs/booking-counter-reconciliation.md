# Booking and counter reconciliation

## Behaviour

Bookings Summary and Channel Numbers share a comparison panel. It uses the same experience dates and product-type selection. A Source received at report explains why it cannot be compared to operational counters. Dates before October 2025 use a legacy ledger and are explicitly unsupported; requests are limited to 366 days.

The panel separates changed saved cells, attendance/source conflicts, and booking dates without a counter. It displays the current expected guests, saved Channel Numbers guests, difference, and missing-counter scopes. Opposite cell or date differences remain visible even if the net guest difference is zero. Photos and other non-attendance add-ons do not add people. Counter-only guests and eligible complimentary attendance remain distinct from online bookings.

Manual reconciliation requires a fresh preview and a recorded reason. A fingerprint protects against a stale preview. It updates booked metrics only, preserves attendance/cash/Walk-Ins, and audits the actor, reason, date/product and before/after cell quantities. Attendance exceeding the proposed booked counts must be reviewed in the counter rather than silently removed. The warning disappears once the saved and current counts match. Counter timestamps are advanced so a stale browser draft can detect the change.

The report is read-only. Product-scoped accounts can see only their assigned products. Manual updates require the existing booking-management update permission and a management role; product scope is checked again inside the transaction. No new role grants are introduced.

## Automatic synchronization

The booking-table trigger captures inserts, deletes and relevant changes, including cancellations, guest quantities, date/product/channel changes, add-ons/refunds, and attendance inputs. Irrelevant payment-field changes do not enqueue work. Old and new date/product scopes are queued for a move. Capturing the queue in the booking transaction prevents a committed source change from being lost during a restart.

Each scope retains the earliest pre-change snapshot for each touched booking until processed. The bounded worker compares saved booked counts to that pre-change source projection, using the existing CounterRegistry calculation. Matching baselines, including finalized counters, update automatically. Already-current counters are a no-op. Pre-existing drift, duplicate counters and attendance conflicts remain visible for manual review. Activation does not blindly rewrite historical counters.

Restricted Database Workspace writers keep their existing booking-write permissions. The installed capture trigger alone uses definer authority to write the internal queue, with a fixed catalog search path and schema-qualified dependencies. PUBLIC execution of both helper functions is revoked; source writers receive neither direct queue writes nor callable privileged functions. Integration coverage checks that temporary objects cannot redirect capture.

The worker locks counters before queue rows, anchors scopes that have no queue row yet, and uses lock/statement timeouts. Repeated workers are idempotent. A change arriving during reconciliation remains queued for the next run. Failures retry up to five times and remain available to the comparison panel; a later source change makes a scope eligible again. No counter is created automatically for a date without one.

The three live Control Panel settings are:

| Key | Default | Meaning |
| --- | --- | --- |
| `COUNTER_BOOKING_SYNC_ENABLED` | `true` | Enable automatic booked-count updates |
| `COUNTER_BOOKING_SYNC_INTERVAL_MINUTES` | `1` | Minimum interval between runs |
| `COUNTER_BOOKING_SYNC_BATCH_SIZE` | `25` | Maximum scopes inspected per run |

Settings refresh on the next scheduler tick. A 45-second admission budget limits work started in a batch. Migration rollback refuses to remove pending source changes. Reconciliation audit entries remain in `audit_logs`.

This process does not charge/refund customers, send emails, alter attendance, finalize counters, reconcile inventory, or rewrite finance/payout ledgers. Existing attendance rules, including staff free-entry exclusions, remain in effect.

## Local verification and release state

Development is isolated on `codex/booking-counter-reconciliation`, based on `8929ab75`. The unrelated Competitors checkout and its database were preserved. A separate local database copy is used; its data is older than production and must not be interpreted as current production counts.

Local UI: `http://localhost:3000/bookings?tab=summary&summaryProductTypes=1%2C2` and the matching Channel Numbers page. The backend runs in candidate mode with outbound email, background jobs and startup mutations disabled. The UI accurately reports that automatic processing is paused in this local runtime. A loopback-only development proxy supplies local CORS without changing application production CORS.

Validation includes backend/UI type checks, UI lint, focused projection/controller/permission/UI tests, full backend and UI suites, and the PostgreSQL trigger/rollback integration test. The integration test is also registered in CI's PostgreSQL migration job. A real-service probe in the isolated local copy verified finalized cancellation, reinstatement, idempotency, stale-preview rejection, manual audit and clearing the warning; its fixture records were removed afterward.

Signed-in local Bookings Summary and Channel Numbers were checked against the existing Channel Numbers API. Responsive component QA used clearly labelled synthetic counts. The initial local migration attempt correctly refused the unrelated database's extra migration lineage; the original database was not changed. Initial test failures and successful repeats are retained privately rather than erased.

Local review is complete and the owner authorized production deployment on 30 November 2026. Release through the pull request, required CI, immutable artifact and managed production deployment workflow. Existing historical differences remain available for reviewed reconciliation; activation does not silently rewrite them.
