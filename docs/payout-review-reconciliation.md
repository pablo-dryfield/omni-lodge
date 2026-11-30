# Review payment reconciliation

Closed payout months remain readable when corrected review credits move earnings between staff eligibility periods. A change from 42.50 + 107.50 PLN to 47.50 + 102.50 PLN still totals 150 PLN; an already paid portion must not abort the entire report.

The saved closed ledger continues to show its historical due and actual payments. Its affected staff row shows the existing reconciliation details, and settlement intents remain unavailable until the manager reviews and reconciles the source breakdown. That action records its reason and before/after snapshots; it does not rewrite collection logs or finance transactions. Net paid amounts continue to cap additional compensation. Actual takeover salary overpayment checks remain in force.

`be/integration-tests/payout-review-reconciliation.test.mjs` exercises the real report and reconciliation controllers against a fully migrated disposable PostgreSQL database for September and October. It verifies another staff row remains available, no extra settlement authority is minted, the warning clears after reviewed reconciliation, payment evidence remains unchanged, and an actual compensation reduction still requires review. Run it only with `PAYOUT_REPORT_TEST_DATABASE` equal to a dedicated `omnilodge_ci` or `omnilodge_payout_*` database.
