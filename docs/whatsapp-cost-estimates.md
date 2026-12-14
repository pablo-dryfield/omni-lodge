# WhatsApp reporting estimates

Message Center keeps Meta-reported amounts separate from locally calculated PLN estimates. A denied COST API response does not imply free delivery. Counts come from Meta pricing analytics; local delivery-history rows are a separate view and are never added to those counts.

The estimate is `delivered volume × EUR rate × dated EUR/PLN quote`. It excludes taxes, provider fees and invoice adjustments. Only Meta-classified `FREE_*` buckets receive a zero estimate. Unknown billing/category/market, unmatched tiers, expired cards or missing FX remain unpriced. The UI shows coverage and row-level provenance.

## Rates

Control Panel → Message Center → **WhatsApp estimated-cost rate cards (EUR)** holds ordered, non-overlapping cards. Each card has inclusive `from`/`through` dates, source/verification dates, ISO country mappings, category list rates and inclusive volume tiers. The seeded October–December 2026 card was verified against Meta's official EUR workbooks on 14 December 2026. SHA256 identities are recorded in `whatsappRateCardDefaults.ts`.

Add a verified subsequent card before the current one expires; the default deliberately stops on 31 December 2026. Preserve historical cards when adding a new period. Configuration edits retain the existing actor/reason audit trail and apply on the next report. Missing tier metadata uses the published list rate with an explicit label; it does not infer a discounted tier from a filtered report's volume. An unrecognized reported tier remains unpriced.

## FX

The report uses NBP Table A's latest published EUR quote on or before each reporting date, with a seven-day holiday lookback. The quote includes its publication date and table number. Reporting quotes are cached separately in the existing Message Center report cache; they never overwrite finance's currency-exchange ledger. Successful quotes may be reused during an outage only within their own dated coverage.

The NBP endpoint and request timeout use the existing Control Panel. The endpoint must remain HTTPS on `api.nbp.pl`. Long periods are split into requests of at most 93 days. Provider reports retain their existing cache/refresh behavior; FX snapshots use the same configurable cost-report cache duration (60 minutes by default).

## Affiliates

The redesigned page separates Overview, Bookings, Payouts and Assignments. The directory and assignments default to active accounts, with inactive/all options. Historical assignments retain their saved owners even if those accounts are inactive. Missing/deleted identities are labelled explicitly instead of showing an empty selector. Filtering does not remove rules from the saved payload or change the accounting totals. Directory identities are returned only to assignment managers. Staff payout routing, commission eligibility and payout/undo operations retain their existing behavior.

Each table supports independent search, combined column filters, ascending/descending sorting and pagination. Numeric filters compare raw numbers, while date columns use ISO values. Unknown sort values remain last in either direction.
