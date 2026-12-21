# Cart recovery follow-up rules

Settings → Control Panel → **Cart recovery: discount follow-up rules** supports
the original rule and up to 24 additional named rules. Each rule has its own
enabled state, first-reminder date boundary, product scope, minimum group size,
delay, offer and email. Every experience in a cart must belong to the rule's
product scope. Group size is the largest group on one experience, not a sum
across different experiences.

Rules are evaluated in displayed order, with the original rule first. The first
matching enabled rule controls the final follow-up. Delivery locking, the unique
cart ledger, merged-cart checks and the final-reminder marker remain shared:
reordering rules or changing a cart cannot generate a second final follow-up.
Provider-uncertain messages are never retried automatically.

## Offer choices

- **Existing discount code:** choose a reusable Storefront Promotions code.
  The code's amount, currency, product scope, dates, redemption limits and
  minimum guests are enforced by the normal quote and checkout engine. The
  follow-up does not create, expire or disable this shared coupon.
- **Generated personal code:** choose a name pattern such as
  `{customerFirstName}-DISCOUNT`, percentage or fixed amount, per booking or
  per guest, and whether extras are eligible. The generated code is single-use
  and restricted to the original customer and selected experience departures.
  Repeated names receive a unique suffix. Its minimum group size is also
  enforced at checkout.

The auto-apply switch controls the recovery link. Existing equal or better
discounts, per-cart overrides and opt-outs remain respected. A shared coupon's
general availability is controlled in Storefront Promotions; a particular
email's offer/link is bounded by the rule's expiry and selected start time.

## Regular Pub Crawl group offer

`GROUP-DISCOUNT-25`: fixed PLN 25, per guest, experience tickets only, product 28,
minimum 8 guests on one eligible experience, unlimited redemptions. This gives
PLN 200 off for 8 guests and PLN 225 off for 9 guests. Reducing the group below
8 makes the coupon ineligible. NYE product 32 is excluded.

Use it in a separate rule scoped to product 28, minimum 8 guests, 1,440 minutes
after the first recovery email. Keep the existing product-32 NYE rule intact.
New rules are created paused and require an explicit start date before enabling.
Previewing a cart never sends an email or issues a coupon. Settings refresh on
the next worker run without a restart; the worker runs every five minutes.
