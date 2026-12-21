# Counter departures

New counters belong to a product, local experience date and departure time. The setup catalog exposes the product storefront start times. A single time is selected automatically; multiple times require a choice. Products without configured times require manual HH:mm entry. The timezone comes from the product, falling back to Settings / Control Panel `COUNTER_DEFAULT_TIMEZONE`; it is saved with the counter so later configuration changes cannot move its bookings.

Each departure has its own manager, staff, metrics and venue report. Reopening uses its counter ID. Creation cannot replace another counter's manager. Historical counters retain NULL departure fields and their original daily scope. A database range exclusion prevents duplicates and daily/timed overlap, including concurrent creation. Rollback refuses to remove populated departure history.

Counter manifests, searches, scans, attendance updates, absent-guest finalization, deletion resets, balance collection, inventory settlement, staff-free qualification and venue revenue use the saved scope. Timed bookings are matched by the stored timezone's UTC minute window. Missing booking times are not guessed into a departure. Bookings Summary reads each booking once; Channel Numbers sums metrics by counter ID across departures.

Automatic reconciliation keeps one durable queue per date/product and validates all departures before writing any. Source snapshots include booking start timestamps, so a change of time reprojects both departures. Manual reconciliation of only some departures does not consume sibling updates. Existing attendance conflicts still require review. The daily published roster is not rewritten from a timed counter: a work shift can start before both departures. Counter teams remain independently editable.

Assistant-manager base salary already records distinct calendar dates per person. Two managers can each earn their own daily credit; multiple counters for the same manager do not multiply that credit. Existing daily flat compensation and NYE eligibility are unchanged.

Validation includes the PostgreSQL departure constraint/trigger/concurrency/rollback test in `be/integration-tests/counter-departures.test.mjs`, registry/controller/reconciliation/inventory tests, and a Channel Numbers aggregation regression. Local runtime verification uses a freshly migrated synthetic database with outbound email and background jobs disabled.
