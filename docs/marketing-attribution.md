# Marketing attribution and product filters

Booking attribution retains `utmSource`, `utmMedium`, `utmCampaign`, `utmTerm`,
`utmContent`, and `googleAdsAdId`. Storefront snake-case inputs map to these
fields; the separate Google ad ID uses `ad_id`. Direct integrations send the
camel-case fields. IDs remain strings. Unexpanded ValueTrack placeholders are
unavailable values, not measured keywords or ads.

`utm_term={keyword}` identifies the matched advertising keyword, not necessarily
the customer's exact search query. `utm_content` is generic content attribution
and may contain a sitelink label. `ad_id={creative}` identifies the Google ad;
this feature does not retain historical copies of its wording or image assets.
For existing Google Ads orders, a numeric `utm_content` can supply the ad ID.

Migration `202612030003-booking-ad-attribution` adds three nullable columns. It
backfills only valid stored order values joined by the immutable storefront
order public ID. It preserves populated booking fields and never matches
customer names or infers missing historical keywords. Retried projections repair
missing attribution while retaining staff amendments. Direct integrations omit
absent new fields so older webhook payloads do not erase saved values; an
explicit null remains a supported correction.

## Campaign product mapping

Settings / Control Panel / Google API / **Google Ads campaign product mapping**
uses `GOOGLE_ADS_PRODUCT_SCOPES`. Its safe default is an empty array:

```json
[
  { "customerId": "1234567890", "campaignId": "123456789", "productIds": [28] },
  { "customerId": "9876543210", "campaignId": "987654321", "productIds": [48, 49] }
]
```

Use the real account and campaign ID strings, including relevant paused or
removed historical campaigns when reporting previous periods. One mapping is
allowed per account/campaign pair. Include every product advertised by a shared
campaign. Administrators save changes with the existing configuration audit,
validation and authorization. Mappings refresh on the next Marketing request,
and the complete filter/configuration signature participates in the report cache
key. No deployment or restart is required to change a mapping.

The unfiltered report preserves the primary Control Panel advertising account
and includes additional explicitly mapped accounts. Product filters intersect
with product-type filters. Product-type selections may include legacy ticket
variants without separate campaigns. Explicit product selections require a
mapping for every selected product. A campaign shared with an unselected product
cannot supply an isolated cost; the report retains booking revenue and shows
cost/click/ROAS availability errors instead of guessing an allocation.

Filtered costs include all configured matching campaign IDs, including campaigns
with no bookings or conversions. Unmapped campaigns are excluded. Mixed account
currencies are not added together. Configure complete mappings before treating
filtered cost coverage as complete. Product-filtered revenue and counts come from
OmniLodge booking records; pre-28-February-2026 Google conversion totals are not
assigned to products. The existing unfiltered historical reporting policy is
preserved.

## Page controls

Google Ads is the default tab. Main Product is selected by default using the
returned catalog ID. Shared URLs override that default. Report dates and filters
are recorded as `preset`, `startDate`, `endDate`, `productTypeIds` and `productIds`
(comma-separated IDs). Explicit empty product filters mean all types/products,
including after refresh. Exact dates are retained for sharing; preset-only URLs
resolve to the current period. Browser back/forward restores the filters.
Visible field labels are omitted while accessible names remain available.

Date/product filters affect the report, charts,
totals and all sections. Every table/card section provides a column selector,
contains/equality/numeric/missing-value filters and ascending/descending sorting.
Bookings include status and attribution, with 10/25/50/100-row pagination applied
after filtering/sorting. Section row filters do not alter report-wide totals.
All original matching rows remain available across pages.

No prices, payment routing, charges, refunds, booking notifications or advertising
bids/budgets are changed by these reporting and attribution fields.
