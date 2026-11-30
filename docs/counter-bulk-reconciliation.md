# Bulk booking/counter reconciliation

Bookings Summary and Channel Numbers share the same selection controls in **Bookings & counters**. Select individual eligible count differences or every eligible difference in the current filter, including all pages. Selection is cleared when the date, product scope or status filter changes. Missing counters and rows with attendance/source warnings are unavailable for selection.

**Preview selected** lists every selected counter and its channel/add-on changes. A common reason is required. The server independently checks the authenticated management permission, each counter's product scope and fresh preview fingerprint. It locks and validates all selected counters before applying changes in one database transaction. Any stale preview, duplicate counter, attendance conflict or denied scope aborts the whole batch. A write failure also rolls back the transaction.

The existing projection preserves recorded attendance, cash, Walk-Ins and payments. Each corrected counter keeps its normal reconciliation audit entry with the actor, reason, before/after values and a shared batch ID. Queue revisions are acknowledged in the same transaction. Repeating an unchanged result creates no duplicate correction.

`COUNTER_RECONCILIATION_BULK_LIMIT` in Control Panel / Counters controls request size (default 100, allowed 1–200), refreshed on each request. If the selection exceeds it, refine the filter or deselect counters before submitting. This limit controls manual batches independently of the automatic booking synchronization worker.
