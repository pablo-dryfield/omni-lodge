# Booking origin report

Bookings Summary includes an Origin Report before the detailed bookings table. Its date and product scope follow the Summary. Filters support source, medium, campaign, term, content and discount code with AND/OR matching. Combined origins use the existing audited `BOOKING_ORIGIN_REPORT_RULES` Control Panel setting; the default Nomadtable rule matches source `Nomadtable` OR discount code `NOMADTABLE`, case-insensitively. A booking matching both routes counts once.

Revenue follows the Summary's recorded commission-adjusted booking base. Discounts, processing fees, tips and refunds remain separate; currencies are never added together. Missing commission or fee records are labelled rather than assumed to be zero. Cancelled bookings are counted separately from active guests and revenue.

Selecting a group or View Matching Bookings sends a fixed rule/filter snapshot to the bookings table and resets stale table searches and pagination. Summary cards remain unchanged. Table search and column filters start hidden; the title has one count, Reset Table restores defaults, and export controls follow the table. Exports follow the selected scope and visible data columns.

Bookings & Counters is hidden when there are no actionable differences. Future experience dates are always excluded. All rows for today's experience date stay hidden until `COUNTER_RECONCILIATION_REVIEW_TIME` (default `22:20`) in `COUNTER_RECONCILIATION_REVIEW_TIMEZONE` (default `Europe/Warsaw`). These settings refresh per request. Existing counter synchronisation and manual reconciliation protections remain in place. A minute refresh allows the panel to appear when the cutoff is reached, even if it was previously hidden.
