# Prepared booking prices and upgrades

Prepared Links accepts an optional **Manual amount before discounts (PLN)**. This replaces the calculated experience/add-on amount using the same pricing logic as bank-transfer bookings. Genuine coupon discounts are calculated afterward. Public checkout requests cannot supply or alter the saved staff price. Creation records the actor, time, calculated amount and override in the existing audit log.

## Merge or upgrade a booking

1. Enable **Merge / Upgrade an existing booking** in the prepared-link creator and find the original booking.
2. Select the original or new principal. The principal retains its own sales channel.
3. Enter the verified gross amount the customer already paid, the original platform commission and the evidence/reason. Imported net receipts must not be mistaken for gross customer payments.
4. Select the complete final experience, departure, guests and add-ons. The new selection replaces the original selection, including removing extras that are no longer included.
5. Review the full final value, earlier payment credit and remaining balance before creating the link. Earlier payments are credits, not discounts.

For example, a PLN 500 final booking with a verified PLN 300 earlier payment and PLN 87 original commission requires a PLN 200 additional payment. The canonical booking reports PLN 500 once and retains the PLN 87 commission. Both payment legs and the original add-ons remain in the audit snapshots. Removed add-ons do not remain in current reporting.

The customer sees the original booking and final selection, the earlier credit and the amount payable. The resulting ticket uses the principal booking ID. Previous internal booking IDs and exact platform references remain scanner/search aliases, with access checked against the principal experience.

## Payment and synchronization behavior

- Only one active upgrade can pledge an original payment. The checkout and settlement paths lock/recheck the original and settle the projection, merge and financial ledger atomically.
- Original changes before payment block checkout. Changes during payment retain the received payment and hold the upgrade for staff review, without counting a second active visit or sending an ordinary confirmation.
- A paid review rechecks the actual additional Stripe receipt, capture, amount, currency, mode and order association. A financial mismatch or refunded receipt cannot be approved by bypassing that check.
- Disabling an unpaid upgrade releases its pledge only after any known unsubmitted Stripe intent is cancelled. Uncertain/submitted payments require reconciliation first. Expiration alone does not release a pledged payment.
- The Payment tab shows the additional Stripe receipt. The booking value includes both payment sources. Stripe fees are retained by receipt and summed once; missing or mixed-currency receipts remain unknown rather than being represented by a partial sum.
- Counter synchronization captures merge membership changes. Pending source follow-ups are waived; completed task credit is preserved. Existing canonical booking filters also protect message audiences and reporting.
- Earlier provider replays cannot restore old add-ons. New provider amendments/cancellations after settlement require manual reconciliation. Automatic manifest and counter refunds are blocked for combined-payment bookings: refund individual receipts, then reconcile the canonical booking.

This initial flow supports one final experience in PLN and an active original without attendance or refunds. Integrated partner orders must use the existing partner amendment workflow, which owns their agreement and payment ledger. If the new total is below the prior payment, reconcile the refund separately before preparing an upgrade.

## Release and recovery

Ship the backend migration and UI through OmniLodge's immutable release workflow, then the matching verified KTK storefront payload through staging and production. Do not send customer upgrade links until both deployments are verified. Ordinary existing links retain their pricing behavior.

The migration refuses rollback if any upgrade ledger row exists, including disabled requests, so financial and audit history cannot be silently discarded. Reverting code must preserve the ledger and existing booking merges. No production booking, receipt or customer message is needed for validation: the integration test uses a fresh random loopback database, synthetic receipts and disabled outbound services.
