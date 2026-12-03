# KTK automatic public product cache refresh

Public product edits previously reached OmniLodge immediately while WordPress transients, WP Rocket HTML and Cloudflare could retain an older photo, Product schema or social preview. This worker synchronizes those cache layers without adding browser scripts or changing booking behavior.

## Runtime and scope

The existing application background-job policy starts one once-per-minute task. Successful product create/update/delete requests request an asynchronous check; product saves do not wait for WordPress or Cloudflare. Scheduled checks also detect effective dated-price changes and edits made through other paths. Ordinary add-on inventory quantities are excluded from the editorial digest. Public product details, effective prices, configuration, media and add-on descriptions remain included.

Each enabled target has one durable PostgreSQL queue row. It retains only public IDs/slugs/digests, not enquiry/order/customer data. Semantic changes advance a generation. Repeated observations do not. New changes coalesce while a delivery is running, and remain pending after an older generation completes. A 120-second fenced lease prevents competing workers from acknowledging the same work; progress renews the lease.

Delivery order is signed WordPress native refresh, scoped edge requests, signed WordPress acknowledgement, then database acknowledgement. Successful phases and the edge cursor survive failures/restarts. Five failures by default pause that revision, with 1–30 minute exponential backoff; a new actual public revision or an administrator retry unlocks pending work. A lost lease stops its old worker. A dropped response can require retrying an idempotent cache operation; exactly-once remote HTTP execution is not claimed.

WordPress clears its public catalogue transient, changed-product transients, exact catalogue index-file variants and changed product directories. It retains old/new paths for renames and unacknowledged generations. It never gives the catalogue directory itself to WP Rocket because that would recursively clear all products. Cloudflare receives only canonical/www product prefixes and exact catalogue URL/device objects. The initial synchronization clears the current catalogue and all currently public product pages once; later deliveries use the changed subset. Home, content pages, cart, checkout, orders, stock writes, enquiries, consent, DNS and Cloudflare rules are outside scope.

## Configuration and activation

Use the existing administrator Settings → Control Panel category **Website cache refresh**. Settings are refreshed without restart. Both targets default disabled.

| Key | Purpose |
| --- | --- |
| `STOREFRONT_CACHE_STAGING_SIGNING_SECRET` | Dedicated random staging HMAC key, also sealed in staging WordPress |
| `STOREFRONT_CACHE_PRODUCTION_SIGNING_SECRET` | Separate production HMAC key, also sealed in production WordPress |
| `STOREFRONT_CACHE_CLOUDFLARE_TOKEN` | Cache Purge permission for KTK's exact Cloudflare zone only |
| `STOREFRONT_CACHE_STAGING_ENABLED` | Independently enable staging after receiver preview |
| `STOREFRONT_CACHE_PRODUCTION_ENABLED` | Independently enable production after staging acceptance |
| `STOREFRONT_CACHE_POLL_SECONDS` | Minimum scheduled check interval, default 60; saves request an immediate check |
| `STOREFRONT_CACHE_MAX_FAILURES` | Failed attempts per public revision before pausing, default 5 |

Preserve the existing secret encryption, password-confirmation and actor/reason audit flow. No enquiry/payment credential is reused. WordPress keeps its key AES-256-GCM sealed using its authentication salt and environment as associated data. A copied staging option cannot authenticate production. Do not copy secrets into source, docs, logs or chat.

Deploy the backend with switches disabled and the same receiver bytes to the two installations. Verify signed read-only `preview` first; this verifies the native API and its filesystem plan without purging or advancing state. Then configure the three secrets through the normal password-confirmed Control Panel and enable staging first. Verify its first durable native/edge/ack delivery and normal cached HTML/schema/social preview, then enable production and repeat. Do not call an installed but disabled worker delivered.

WordPress accepts only HTTPS POST at its fixed `/wp-json/ktk-storefront-cache/v1/refresh` route (with `/staging` for staging). The body is signed as HMAC-SHA256 of `timestamp + '.' + exactBody` with a five-minute timestamp window. Generation/revision, sorted product identities and allowed paths are independently validated. Native WP Rocket source is pinned to the reviewed installed function; plugin upgrades require explicit source review before refreshing resumes.

## Operations and rollback

Administrator-authenticated `GET /api/config/storefront-cache/status` shows generation/acknowledged generation, working phase, last HTTP status, failure count and delivery time, without secrets. `POST /api/config/storefront-cache/retry` with `{ "environment": "staging" }` or `production` schedules pending work and preserves an active lease. Completed generations are not purged again merely by requesting retry.

Disable the target switch to stop claiming new work; an already running bounded delivery may finish. Retain the queue, WordPress state and encrypted keys across normal code rollback, redeployment and credential rotation. The migration refuses to drop a populated queue because WordPress retains a generation high-watermark. Never reset one side independently. If the original queue is lost, coordinate a separately reviewed recovery before activation. Restore only this receiver file if necessary; do not restore customer/booking/database snapshots or rerun previous successful purges.

## Verification

Local protocol/pipeline tests cover public-change detection, inventory exclusion, exact scope, signatures, retry cursors, uncertain acknowledgement and lease loss. Real PostgreSQL tests create and drop only a random loopback database, exercising concurrent claims, coalescing, fencing, durable failure limits and protected migration rollback. WordPress synthetic tests use a separate temporary cache tree to prove catalogue files cannot widen into a recursive whole-store purge. CI repeats these checks on PostgreSQL 16/17 and Linux PHP.

Current implementation/readiness evidence is maintained in the website repository's `docs/seo/automatic-product-cache-refresh-2026-12-03/README.md`. Runtime acceptance is a separate checkpoint from passing local tests.
