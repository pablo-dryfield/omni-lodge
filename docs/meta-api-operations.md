# Meta connection operations

Meta App Review is outside this change. Token grants and successful API calls do not establish Advanced Access. The existing WhatsApp integration and its webhooks are separate.

## Maintenance

The five-minute background tick reads the live Control Panel settings. Configured credentials are checked at the selected interval (60 minutes by default). A durable cluster-wide lease prevents overlapping workers without holding a database transaction during provider calls. No customer message, public post, campaign activation or financial operation is created by maintenance.

`META_API_AUTO_RENEW_ENABLED` defaults off. When enabled, only unexpired Threads and direct Instagram tokens are refreshed automatically, within `META_API_RENEW_BEFORE_DAYS` of expiry and at least 24 hours after authorization/renewal. Facebook user/Page data-access expiry requires reauthorization and is never represented as automatically solved. Unknown token issue times require a manual check/reconnect. A refresh response cannot overwrite a concurrently replaced credential. A running/uncertain renewal blocks another renewal until reconnect establishes a new credential. Failed definitive renewals are limited to one attempt per day.

Active approved administrator/owner accounts receive in-app notifications for expiring tokens/data access, failed checks and renewal problems. Alerts are deduplicated per connection/problem for 24 hours and reset after recovery. No alert email or WhatsApp is sent. Connections shows the last completed run and issues; **Check Connections Now** requests an immediate run. Operational thresholds and switches are in the existing Control Panel.

Threads checks use the separate Threads app credential with `/debug_token` to verify granted scopes, app binding and expiry. A successful profile read with an unavailable debugger remains explicitly unverified for permissions. This does not imply Meta review approval.

The documented Threads debugger response omits `app_id`. Its app access token authenticates the call and Meta rejects inspected tokens from another app. OmniLodge verifies the returned user against the separate profile read and records `app_authenticated_debugger` as the binding source. An explicitly returned mismatched app ID or a mismatched user is rejected. See [Meta's debugger contract](https://developers.facebook.com/documentation/threads/troubleshooting/debug-access-token).

## Dedicated webhook

Configure `https://omni-lodge.com/api/meta-api/webhook` and `META_API_WEBHOOK_VERIFY_TOKEN` in Meta for each selected object. App-level subscription and Page/account installation are separate provider steps. Challenge verification and last receipt timestamps appear in Webhooks. Rotating the verification token invalidates the displayed verification timestamp. Receipts require the appropriate app signature; only configured assets or the verified current Threads subject are accepted. Events are encrypted and deduplicated. Instagram receipts request a later gallery refresh; no message or publication occurs automatically.

Use the native Meta test-event control to verify provider-to-OmniLodge receipt. Synthetic signed local fixtures prove validation and deduplication but do not prove native subscription delivery. A test badge does not prove real customer delivery or permission approval.

Threads also sends a native `app_id` / `topic` / `values` envelope. Its signature and exact configured Threads app ID are verified independently. These events are saved under that app, retaining the original target and subscription IDs; a target can be a media ID and never grants resource access. [Meta's Threads webhook documentation](https://developers.facebook.com/documentation/threads/webhooks) requires Advanced Access/App Review for full live notifications. Configuring callbacks or passing synthetic tests does not remove that provider restriction.

## Confirmed actions and eligibility

`META_API_WRITES_ENABLED` enables saved request preparation/confirmation for authorized administrators; it does not schedule an action. Paused campaign creation explicitly disables ad-set budget sharing by default, as required by the provider for campaigns without a campaign budget. Individual operations remain audited and uncertain writes are not retried.

App Promotion requires an actual registered mobile application. Audience Network requires an eligible monetization property plus reporting permission. A Meta developer app is not evidence of either. Fundraisers remain unavailable for EEA charities. Feature cards show setup requirements distinctly from a verified connection.

## Gallery consumers

Publish the selected feed in Social Gallery and configure exact website origins in `SOCIAL_GALLERY_PUBLIC_ORIGINS` for browser retrieval. The public contract remains `GET /api/public/social-feeds/:slug`; no credentials are sent to browsers. The KTK gallery integration is a separate website release. Keep private-source state, token values and customer data out of its HTML and caches.

For a verified website release, administrators can inspect `GET /api/meta-api/gallery/cache-plan?environment=staging` (or `production`) and confirm `POST /api/meta-api/gallery/cache-purge` with that environment, a new UUID `requestId` and `confirmed:true`. This uses the existing encrypted KTK cache token and refreshes only the sixteen exact Gallery host/slash/device objects. The request outcome is durable; repeating the same request ID never repeats the provider call, including after a lost response. No global, product, homepage, rule or DNS change is possible through this endpoint. Native Gallery cache clearing remains the website publisher's responsibility.
