# GetYourGuide add-on fulfilment

GetYourGuide add-ons are independent entitlements. Their quantities and actual provider prices are saved in the booking add-on ledger; they never add guests. Existing GetYourGuide tier prices remain provider-owned. Importing the API catalog does not continuously overwrite prices in GetYourGuide.

In **Control Panel → GetYourGuide Integration → Live product mappings**, an add-on can explicitly select a channel policy:

```json
{
  "addonCurrency": "PLN",
  "addons": [
    {"addonId": 3, "addonType": "OTHERS", "addonDescription": "Instant Photos", "retailPrice": 2200, "fulfillment": "entitlement"},
    {"addonId": 2, "addonType": "OTHERS", "addonDescription": "Pub Crawl T-shirt", "retailPrice": 6000, "fulfillment": "size-follow-up"},
    {"addonId": 1, "addonType": "DRINKS", "addonDescription": "Unlimited Cocktails", "retailPrice": 4000, "fulfillment": "entitlement"}
  ]
}
```

The IDs above correspond to the existing Kraków Pub Crawl catalog and must be checked before configuring another environment. Prices are currency minor units. These regular-option prices were read in the Supplier Portal on 20 December 2026: photos 22/19/17/14 PLN per unit for quantities 1/2–3/4–5/6–10, shirts 60 PLN and cocktails 40 PLN. The exported photo price is the first tier; each booking retains its actual provider price. This example does not configure unrelated products or NYE options.

`entitlement` allows the channel's quantity-based offering independently of storefront weekdays or bundles. It still refuses stock-backed items. `size-follow-up` is restricted to T-shirts and explicitly accepts fulfilment after purchase, including a staff-arranged alternative or later delivery if a size is unavailable. Neither policy edits storefront configuration or removes inventory mappings. Without an explicit policy the original strict stock/date/bundle validation remains.

## Size requests

**Collect GetYourGuide T-shirt sizes** is off by default. An administrator enables it after confirming customer consent and selecting the approved template name/language. It applies only to new canonical API events with a mapped `size-follow-up` add-on; no job scans historical bookings.

The approved template needs five quick replies in order: S, M, L, XL, XXL. The initial template asks for the first shirt. Further shirts use a size list inside the customer's reply window. Every prompt has its own nonce and is bound to the booking, WhatsApp account and phone. Repeated taps or replies to an earlier prompt cannot add another shirt. Preferred sizes appear in the existing booking details and add-on snapshot; they do not reserve or deduct stock. Check-in and existing inventory fulfilment remain separate.

Delivery uses Message Center's existing queue, opt-out checks, provider statuses, spending records and conversation archive. The booking's WhatsApp Delivery History also shows a request blocked before any message could be submitted. Pending approval or missing-phone preflight failures can be reevaluated without resending; failed or uncertain provider submissions require staff review. Staff can request sizes by email using the existing email composer/template facility when WhatsApp is unavailable.

Paid booking amendments preserve collected preferences up to the revised purchased quantity. Extra shirts need another selection. A cancelled or merged source booking cannot receive a prompt or accept a size change. A changed phone/account requires staff review. Customer replies and preference updates retain provider-message and booking-event audit evidence.

The API connection and WhatsApp template approval are separate. Passing integration certification does not connect a selling option. Keep email ingestion enabled until each live option is connected and its complete booking/amendment/cancellation journey has been verified.
