# Xperience balance collection and replacement bookings

In Counters → Reservations Check, managers checking in a PLN Xperience cash-on-arrival booking can choose **Cash received** or **Pay by card**. The amount covers only the additional guests arriving now. Cash requires explicit staff confirmation. Card creates a hosted Stripe payment link and QR; **Check payment** verifies the actual payment before applying check-in to the current counter draft. Next/Summary saves attendance as before. Closing the dialog does not erase a received payment.

Card balances do not create another booking or become cash to collect. A pending card must be verified or cancelled with Stripe before cash can be recorded. Retries use the original request identity and frozen checkout parameters. Uncertain payments are never replaced automatically. Refunded or amended payment coverage blocks further collections/check-ins until reconciled; staff can still inspect receipts and cancel a pending link. Existing legacy cash confirmation remains supported, with recorded counter cash imported when switching to this workflow.

## Configuration

Settings → Control Panel → **Booking Payments** controls the card switch, optional fixed/percentage surcharge (both zero by default), link lifetime, public return origin and bounded reconciliation cadence. Changed settings affect new payment links. Existing links retain their original amount and surcharge. Receipt refreshes continue when new card payments are disabled.

Signed Stripe events, the counter's Check payment action and the background worker retrieve provider state. Paid receipts are also checked periodically for external refunds. Stripe card brand/last digits, references, received/refunded amounts and available processing fees are stored with the ledger. Customer-facing result pages contain no customer details. Card numbers are entered only in Stripe Checkout.

## Merge an existing replacement payment

Open the original Xperience booking's shared details dialog from the manifest or Message Center and choose **Merge replacement booking**. Enter the replacement storefront booking ID, review the verified payment and guest totals, and provide a reason before confirming. Exact email or phone matching is preferred; an exact full-name-only match needs explicit identity confirmation.

The supported automatic merge is a single-experience, same-product/date/start-time/party/currency storefront replacement payment, without extra purchases, whose actual captured Stripe amount equals the primary booking's outstanding balance. Multi-experience orders, partial/refunded/unverified payments, active balance links or inconsistent amounts require separate financial reconciliation. These checks prevent assigning unrelated money or a full-price purchase to a balance-only replacement.

For example, a supplier booking with a PLN 120 ticket and PLN 90 remaining balance keeps its original accounting amounts and Xperience channel. Resale imports store the PLN 90 arrival balance as their local booking amount; the supplier deposit is separate. Its verified PLN 90 replacement payment settles that balance; it does not add another PLN 90 ticket or another guest. The payment breakdown combines the explicit PLN 30 supplier deposit from the saved resale-email event with the verified PLN 90 receipt, showing PLN 120 recorded customer payments. It keeps money retained by the supplier separate from revenue received here; it does not infer a deposit from a commission or invent one when the source amounts are missing. Existing attendance is the greater of the two records, never their sum.

The source record, its original order, provider references, events and payment/refund actions remain available by ID. A permanent merge link excludes it from booking summaries, the manifest, counter/venue/channel metrics, marketing booking totals, Message Center audiences and automation delivery. Counter projections update in the merge transaction, preserving Walk-Ins. A subsequently refunded linked payment is recorded against the primary payment ledger without guessing whether the experience itself should be cancelled.

The merge does not send an email, modify a provider booking, collect money or issue a refund. Deployment does not reprocess historical ignored emails or merge historical bookings automatically. Those records retain their original ingestion status until staff deliberately reprocess them.

## Validation and provider contract

- Backend policy and authorization tests; real PostgreSQL integration with fake Stripe transports covering partial arrivals, uncertain retries, mismatches, cash switching, amended/refunded receipts, merge accounting and rollback retention.
- Message Center integration verifies the shared audiences/automation paths with canonical bookings.
- Responsive component browser review uses synthetic data and fake HTTP adapters, with real provider requests disabled. This complements provider-backed production read checks; it is not a live payment test.
- Stripe's [idempotency contract](https://docs.stripe.com/api/idempotent_requests) requires the same parameters on retry and has limited retention. [Checkout session creation](https://docs.stripe.com/api/checkout/sessions/create) supplies the hosted collection page. Uncertain requests outside the safe retry window require manual reconciliation.
