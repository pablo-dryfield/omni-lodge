# Meta controls and Instagram gallery

## Scope and release boundary

OmniLodge provides guided administrator workflows and a protected advanced API workbench for all fourteen Meta use cases below, plus a separate gallery editor for managers. This change contains **no Krawl Through Krakow website changes or deployment**. Connecting `/gallery/` is a later release by the website owner/agent. See [the setup and review handoff](meta-api-setup-review.md) for the dated evidence and external prerequisites.

The workbench provides editable presets, arbitrary supported relative Graph resources/query parameters/bodies within the authorized asset scope, official Ads MCP tool discovery/calls, saved previews, explicit execution and encrypted operation history. It is not a replacement SDK for a mobile app or a grant of provider permissions. Meta remains the authority for supported endpoints, account/region eligibility, messaging windows, use-case approval and App Review. Unknown/outdated fields are rejected by the provider and preserved as failed results rather than guessed.

| Use case | OmniLodge controls | Provider boundary |
| --- | --- | --- |
| Ads Management | Campaigns, ad sets, ads, object updates/deletion; editable request bodies | `ads_management`; new campaign/ad-set presets start paused |
| Ads Reporting | Insights, daily data, attribution parameters, activity logs, paging and result export | `ads_read` or applicable management permission; provider attribution differs from bookings |
| Lead Ads | Forms and lead retrieval | `leads_retrieval`, asset access and Meta lead-access configuration |
| App Promotion | App discovery and paused app campaigns | Eligible registered app, platform/store configuration and any required SDK remain external |
| Threads | Profile, posts, creation/publishing, replies, moderation, insights | Separate Threads authorization and permissions |
| Ads MCP | Official tool discovery, schema-derived input forms, confirmed calls | Official Meta endpoint only; `ads_mcp_management` plus tool-specific permissions. User tokens are supported; system-user tokens must have the Employee role, not Admin |
| Audience Network | App discovery and API monetization reporting | Eligible supported mobile app and provider reporting access; does not monetize this website |
| Products & Catalogs | Catalogs, products, feeds, uploads, resource/batch operations | Catalog permissions and assigned business assets |
| Messenger | Conversations, messages and replies | Page messaging permissions and applicable messaging window/tags |
| Fundraisers | Fundraiser details, goal/end-date updates and ending, plus custom supported operations | Operating country and Meta eligibility must be configured; EEA charities remain blocked even with a token permission |
| Instagram | Profile/totals, media, image/Reel creation and publishing, comments, moderation, messages, insights | Facebook-linked Page authorization or optional separate Instagram Login; additional permissions needed per action |
| Live Video | Live resources, scheduling/custom fields, end-live action | Provider live eligibility and permissions; stream credentials encrypted and revealed only after password confirmation |
| Embeds | Official Facebook/Instagram/Threads presentation data and static sandboxed preview | Standard public oEmbed is token-free and needs no App Review; public embeddability still applies. No analytics use of oEmbed metadata |
| Facebook Page | Posts, albums, photos, comments, moderation and insights | Some publishing/moderation/insights permissions require additional authorization and App Review |

An enabled use case in the Meta dashboard is not proof of granted permissions. Feature cards describe the base connection; write-specific permissions are checked separately when known and always enforced by Meta. Follower/following totals are available; complete lists of follower/following identities are not offered by these API controls.

**Manage** offers an action selector and typed fields, including explicitly labelled minor currency units, validated custom reporting dates, media/container selection and official MCP tool input schemas. New advertising resources start paused. Browse the authorized parent before selecting child IDs. Result tables support search, column sorting, paging and CSV export of loaded records, with a separate provider continuation button. The reporting chart describes the loaded rows, not an invented whole-account total. The advanced workbench remains available for supported endpoints and parameters beyond the guided presets; it cannot administer credentials or permissions.

## Configuration and authorization

Use the existing **Settings → Control Panel**, categories **Meta API** and **Social Gallery**. Credentials stay encrypted in the existing configuration system, cannot be revealed through the normal config API and retain actor/reason history. No new environment-based settings store is introduced. `CONFIG_ENCRYPTION_KEY` remains the existing infrastructure bootstrap secret.

1. Configure the Meta app ID/secret. Either securely set a suitable user/Page/system credential or configure the exact HTTPS callback in both Control Panel and Meta, then use **Social Media → Meta Controls → Connections → Connect**.
2. The callback must be exactly `https://YOUR-OMNILODGE-HOST/api/meta-api/oauth/callback` without query/hash. OAuth requires a current Administrator/Owner session; state is hashed, actor-bound, configuration-bound, expires after ten minutes and is single-use. Codes/tokens never enter frontend URLs after completion.
3. Facebook authorization exchanges the code and attempts a long-lived user credential. Choose **Discover Assets**, then **Connect Page & Instagram** to privately obtain the Page credential and linked Instagram ID. Additional assets are explicitly enabled by ID. Discovery may report a provider continuation; additional verified IDs can be entered in the scope.
4. Threads and direct Instagram Login use their own app ID/secret and login. Their supported renewal buttons use Meta's renewal endpoints; Facebook user renewal uses its exchange endpoint. Page/system credentials have their separate renewal/reconnection process. No credential is described as permanent: even no-fixed-expiry tokens remain revocable and data-access expiry may apply.
5. Grant missing permissions only through Meta's authorization/review process. This release does not change WhatsApp credentials, subscription or API version. Tokens from different Meta apps cannot silently pass gallery connection checks.

Shared graph versions, allowed assets, scopes, history retention and write switch are live Control Panel settings. Configure `META_API_BUSINESS_COUNTRY`, confirmed fundraiser eligibility, the promoted mobile app ID and eligible Audience Network property IDs separately. They do not create an app, install its SDK or establish provider eligibility. Credentials/settings refresh before relevant requests. A changed credential or API execution configuration invalidates a prepared request. Account connection checks are explicit read-only actions; gallery synchronization independently rechecks its credential at the start of a scan. Health is dated and becomes expired when its recorded expiry passes.

## API execution safety

Only Administrator/Owner plus `meta-api-control` module permissions can use `/api/meta-api`. Gallery management has its own `social-gallery` module (initially Administrator/Owner/Manager/Assistant Manager). External portals and product-scoped accounts remain denied by the existing API boundaries. A module permission alone does not grant an external user the administrator API role.

The workbench accepts only fixed official Meta graph/MCP hosts and relative resource paths. It never accepts a caller's access token, app secret, absolute destination or arbitrary proxy URL. Parent assets must be enabled. Child IDs must have recent provenance from a successful parent query; arbitrary child IDs are rejected. Known nested target IDs, including message recipients and media containers, are rechecked at execution. Official MCP tools must first be discovered with the same credential, and their arguments must identify the selected parent. The sole parent-omission exception is a provider-declared read-only tool with no arguments and no required input. Provider-side asset permissions remain mandatory.

Direct Instagram Login uses its own API host and resource provenance; it cannot borrow the Facebook-linked discovery cache. Permission families use an explicit supported mapping, not a prefix guess. Guided actions without a known direct-Login permission use the Facebook-linked connection and say so in the interface. Switching to direct Instagram selects its own `me` account without changing the configured Facebook gallery source.

Writes are disabled by default. To execute one in **Manage**: enable the existing Control Panel switch, select an action, enter its reason, **Review Action**, inspect the immutable saved request, then **Confirm Action** before the preview expires. The advanced flow uses **Preview Request** and **Confirm & Execute**. Execution rechecks actor, credential, digest, scope and permissions. API request/result content is encrypted; UI/result export redact credentials and streaming secrets. Generic response data is rendered as text. Optional static embed previews are sanitized server-side and shown in an empty-sandbox iframe with a restrictive CSP; they execute no provider scripts. Stream credentials have a separate password-confirmed, audited reveal.

External writes have no automatic transport retries. A timeout, indeterminate failure or process interruption preserves an uncertain/running operation. A matching effect cannot be submitted again until its outcome is checked and explicitly reviewed. Concurrent or older previews cannot both submit the same effect. A deliberately new preview after a completed operation is a new user-requested action; the system does not promise provider-global idempotency. Provider writes and the local database cannot form one transaction, so uncertain outcomes must be reconciled in Meta.

Operation history, webhook payloads and OAuth/resource metadata are retained for the configured time. Unresolved writes are never removed by retention. Long-lived audit records contain action metadata rather than message/lead payloads. SQL diagnostics omit all Meta/gallery content tables.

## Webhooks

Configure the dedicated webhook URL `https://YOUR-OMNILODGE-HOST/api/meta-api/webhook` and dedicated verification token in Meta. Select required Page/Instagram/Threads subscriptions there; selecting a use case does not subscribe an account automatically. This does not replace the WhatsApp webhook.

Challenge verification is constant-time. POST payloads are byte-exact, size-bounded and require a valid SHA-256 signature with a configured app secret. Only enabled assets are stored. Events are deduplicated and encrypted before acknowledgment. Events for the linked Instagram account request a later bounded gallery sync; webhook receipt never blocks on a provider request. The private Webhook Inbox shows decrypted, sanitized event details to administrators. It does not automatically reply to customers or publish content.

Application diagnostics omit URL query values. Configure upstream proxy/access logs to record the path without query parameters for the OAuth callback and webhook verification routes as well, so short-lived authorization codes and verification tokens are not retained there.

## Gallery setup and operation

1. Configure/authorize the linked Instagram professional account and enable `SOCIAL_GALLERY_ENABLED`. It is disabled by default, independently of Meta write actions.
2. Check the connection and **Sync Media**. Scans fetch metadata and original provider media URLs, not a local copy of all media files. A database lease prevents overlapping workers. Each minute performs bounded work and resumes its durable cursor. A manual sync runs one bounded tick even when automatic jobs are disabled; use **Continue Sync** for another tick in such a local environment.
3. Create a gallery. **Curated** includes only chosen posts; **Automatic** includes eligible source posts except explicit exclusions. Product labels and tags can restrict a feed. Global hiding excludes a post from every public feed. Per-gallery inclusion, pinning, manual positions, caption overrides and alternative text survive provider refreshes.
4. Configure media type, order, maximum items/page size, captions/dates, responsive columns, aspect ratio and photo/Reel click behavior. Preview mobile/tablet/desktop, then publish. Drafts are unavailable publicly. Archiving unpublishes a feed.

Transient failures retain the last successful data up to the configured stale limit. Only a **completed** scan marks unseen posts unavailable and clears their source media URLs/content. Incomplete/failed scans do not infer deletion. Meta's newest-10,000-parent-post window is treated conservatively; truncated scans do not imply older posts were deleted. Licensed-audio Reels may omit `media_url`; their post link/official embed remains the fallback. No missing audio or restricted media is reconstructed.

An invalid cursor or malformed page contract clears the incomplete scan cursor/run after recording the failure. The next eligible tick starts a fresh scan. Cached posts, curation and the last successful timestamp remain intact until a later full scan completes, so a poisoned cursor cannot keep retrying forever or incorrectly remove unseen posts.

## Public website contract (for the later website task)

Public routes are separate from private controls:

```text
GET /api/public/social-feeds/:slug?limit=12&cursor=OPAQUE_CURSOR
GET /api/public/social-feeds/:slug/items/:id/embed
```

The first returns `schemaVersion: 1`, gallery `slug/name/username`, source update time, revision, responsive `display` settings, eligible `items`, `total`, `nextCursor`. Each item has provider ID, kind, plain-text caption/alt text, permalink, optional media/thumbnail URL, carousel children, click `action` and optional relative `embedPath`. It excludes tokens, private source state, hidden/unavailable posts and internal moderation fields. It performs **no Meta request**. Render text safely, supply alt attributes, lazy-load thumbnails, reserve the chosen aspect ratio and provide keyboard-accessible lightboxes/controls. Do not fetch a Reel video merely to display its thumbnail. Always provide the Instagram link if a provider CDN URL fails.

Use ETags/conditional GET and the bounded Cache-Control policy. Cursors are revision-bound and validated; if a 409 says the gallery changed, restart from page one. Never combine pages from different revisions. Unpublished/missing feeds return 404; disabled/revoked/too-stale sources return 503. Existing downstream cached responses can remain valid until their short configured cache lifetime; no cache purge beyond this service is promised.

For browser fetches, configure exact HTTPS origins under `SOCIAL_GALLERY_PUBLIC_ORIGINS`; credentials are never permitted across origins. Server-to-server retrieval needs no CORS allowlist. Public endpoints have request limits; a website server should cache/conditionally request rather than proxy every visitor request uncached.

Official embeds are optional and disabled by default. The embed endpoint only serves a post eligible in that feed, sanitizes/caches official presentation HTML, returns fixed `https://www.instagram.com/embed.js` and rechecks curation after a network fetch. It never changes selection. A future website should request an embed only after the visitor chooses it and the website's relevant consent controls permit third-party loading; preserve the website's independent consent behavior. Do not inject a script URL from arbitrary provider/caller data, extract oEmbed metadata for analytics, or promise embeds for private/age-restricted/disabled posts. The OmniLodge admin preview opens the original Instagram post for embed actions rather than injecting third-party scripts into the administration page.

## Verification and release

The isolated PostgreSQL test suite uses real migrations and synthetic accounts with injected provider responses; it never sends customer messages or publishes to Meta. It checks rollback protection, narrow permissions, sync lease/resume/failure, curation preservation, complete-only removal, public DTOs/filtering/pagination/revision invalidation, encrypted operations, actor/digest/credential checks, concurrent previews, uncertain writes, OAuth replay, webhook signatures/deduplication, real HTTP CORS/ETags/anonymous denial and sanitized embed caching.

```text
npm --prefix be run check
npm --prefix be test -- --runInBand
cd be && node --import tsx --test integration-tests/meta-gallery.test.mjs
npm --prefix ui run check
CI=true npm --prefix ui test -- --watchAll=false
```

Local integration tests require an explicitly configured loopback PostgreSQL admin URL (`WORKSPACE_TEST_ADMIN_URL`) or a local test environment file (`WORKSPACE_TEST_ENV_FILE`). They create/drop only a validated random synthetic database. Never point them at production. CI runs this suite on its existing PostgreSQL version matrix. Preserve first-run failures as evidence; do not weaken safety assertions to obtain green results.

Production uses the existing immutable GitHub Actions release/deploy path. Both migrations are additive and leave the gallery/write switches disabled. Roll back application code by the normal immutable release process if needed; destructive schema rollback is blocked after any synchronized, curated, operation or audit data exists. Do not delete live release directories or rebuild UI on the host. A production activation requires its own credential configuration, read-only connection check, completed gallery sync and chosen feed publication. No website integration is part of this release.
