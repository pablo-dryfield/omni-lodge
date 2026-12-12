# WhatsApp formats, booking tickets and usage

Message Center supports text/link previews; image, video, audio, document and WebP sticker messages; contacts, locations and reactions; reply buttons, lists, link buttons, location requests, catalog/product messages, Flows, address requests and call buttons. Common media/contact/location fields have dedicated controls. Advanced JSON retains the complete supported provider content. Reply to message quotes the selected message; Mark read in WhatsApp sends an explicit provider read receipt.

Ordinary messages still require an open 24-hour customer-service window. Outside it, use an approved Meta template and recorded customer opt-in. Provider-specific commerce, Flow, calling and country eligibility still apply. Template creation supports text, image, video, document and location headers, plus complete advanced definition and send-time component JSON. Authentication template definitions remain configurable, but booking sends do not generate or invent authentication codes.

## Media and templates

Uploads are validated against the configured and provider limits, saved privately in the existing Google Drive connection, and referenced by an encrypted asset record. A send uploads or refreshes the Meta media ID as needed; it does not rely on an expired URL. A URL or an existing Meta media ID can also be used. Media templates need a sample file/handle for Meta approval. For a booking QR, approval uses a synthetic ticket; real sends use the selected booking. Previewing never sends.

Reusable media/header defaults live in the template's Delivery configuration. Changing delivery defaults or booking bindings without changing the Meta definition preserves approval. Advanced send components replace matching type/subtype/index components. Review the rendered result and JSON for advanced provider formats; WhatsApp rendering and account eligibility remain provider-controlled. Accepted sends retain their actual parameter snapshot in the encrypted conversation archive. Uncertain sends are never automatically replayed.

## Booking QR and counter scanner

Control Panel → Message Center → Booking QR identifier by platform selects `id` or `platform_booking_id` per platform. The default uses internal IDs, with explicit external-reference mappings for Viator, GetYourGuide, Airbnb, Civitatis, Xperience and FreeTour. Missing platform references fall back to the internal ID only when configured. The generated PNG encodes that exact reference; it does not impersonate a provider's opaque ticket token.

The existing reservation scanner recognizes internal IDs and exact platform references. Numeric Viator barcodes retain BR- handling, and ambiguous matches remain an alert. Scanning does not check anyone in or switch the staff-selected reservation filter.

## Pickup and weekday groups

New/updated blank pickup fields use the booked product's configured meeting-point name/address. Provider-supplied pickup values are preserved. The migration fills only missing current/upcoming locations with a configured product meeting point and records an audit entry; it does not guess historical addresses.

Configure Message Center → WhatsApp groups by experience weekday with:

```json
{"groups":[{"id":"monday","name":"Monday crawl","url":"https://chat.whatsapp.com/REPLACE_WITH_REAL_INVITE"}],"weekdays":{},"products":{"28":{"monday":"monday"}}}
```

Use a global `weekdays` mapping only when all products should share it. Product overrides are keyed by actual product ID. The booked experience date in Europe/Warsaw selects the weekday, independently of send date. Unconfigured days remain missing and block sends requiring that variable. Available variables: `whatsapp_group_url`, `whatsapp_group_code`, `whatsapp_group_name`, plus meeting-point fields. A Meta dynamic URL button can use `https://chat.whatsapp.com/{{1}}` mapped to `whatsapp_group_code`; Meta review examples use a configured real group when available.

## Usage and costs

Message Center → WhatsApp → Usage & costs reads Meta pricing analytics by date, country, pricing category and billing type, with sorting and pagination. Successful provider responses are persisted and cached; manual refresh bypasses the configured cache duration. Stale data retains its last successful timestamp and error. The provider lookback is one year. Delivery callbacks are deduplicated by business phone and provider message ID; old callbacks cannot overwrite newer classifications. Accepted/sent/failed messages are not billed-delivery counts.

Meta reports approximate costs in the WABA account currency, not the final invoice. PLN is a separate estimate using a recorded historical exchange rate with its source/date. Missing costs or exchange rates stay unavailable. Local template/broadcast usage reflects callbacks captured since deployment and is separate from Meta's account totals; no exact per-template costs are invented.

The live pre-release check on 12 December 2026 confirmed EUR as the WABA currency, but both documented pricing endpoint forms returned Meta code 10/subcode 2388184: application lacks permission. Cost reporting must show this access error until Meta grants the app pricing-analytics access to this WABA. Check WhatsApp Business Management access and WABA assignment in Meta; do not treat rejected access as zero spending. A read-only follow-up confirmed volume-only analytics are allowed. The client therefore retries the denied cost query as VOLUME-only, retains real counts and displays unavailable spending. This does not block delivery tracking or message sending.

Operational values use the existing audited Control Panel: QR rules, weekday groups, upload size/timeout, private Drive folder and cost cache duration. Media buffers are bounded, transfers time out, and large operations use a bounded per-process queue. No credentials or real group invite links are committed.
