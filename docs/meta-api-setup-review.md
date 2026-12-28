# Meta setup, verification and review handoff — 28 December 2026

## Release boundary

This branch restores the preserved implementation from closed, unmerged PR #340 and expands it into guided administrator workflows. It is an OmniLodge-only release candidate. No KTK website file is changed and no website integration is deployed. `/gallery/` remains separate. Writes, gallery sync and public feed publication are independently controlled; defaults do not send messages or publish content.

The owner requires notice **before any final Meta review submission**. Draft preparation is not submission. Do not mark undeployed workflows as already available to Meta reviewers, fabricate a successful write test, or accept an allowed-use certification without reviewing the actual claim with the owner.

## Four independent checks

1. **Implementation:** typed workflows, protected advanced requests and isolated tests exist in this branch.
2. **Token grant and asset access:** read-only provider results below establish only the stated calls at the stated time.
3. **App Review / Advanced Access:** use the Meta dashboard as authority; successful calls or `public_profile` do not establish Advanced Access.
4. **Account eligibility:** a scope cannot create a mobile app/property, a Threads account, a valid messaging window or an eligible fundraising organization.

## Acceptance matrix

Live checks used the actual KTK app/linked assets on **28 December 2026**, with GET resource requests and official MCP discovery only. No customer reply, post, ad, budget change, lead form, catalog write, live stream or financial operation was created as a test. No media file was downloaded. Returned customer/message content was not copied into this repository.

| Use case | Guided administrator workflow coverage | Live provider evidence / prerequisite |
| --- | --- | --- |
| Ads Management | Account currency/time zone; campaigns/ad sets/ads/creatives; paused creation; budget/status update and deletion | Campaign read HTTP 200; spend-creating/activation writes deliberately not tested live |
| Ads Reporting | Campaign/ad/country/daily insights, date ranges, activity, loaded-row chart, search/sort/CSV/provider paging | Insights read HTTP 200; provider attribution remains distinct from OmniLodge bookings |
| Lead Ads | Forms/details/leads, form creation and archival | Form list HTTP 200; lead access and permissions remain required |
| App Promotion | Business app discovery, paused app campaign/ad set with app/store targeting | Business app list HTTP 200; this does not verify a mobile app's store/SDK eligibility |
| Threads | Profile/posts, text/image/video/carousel/reply preparation and publication, container status, replies/moderation/deletion, mentions/search/profile lookup, insights and quota | Separate Threads authorization still missing; public account/tester identity must be supplied and accepted |
| Ads MCP | Official paginated tool discovery and schema-derived fields; target-scoped confirmed invocation | Official MCP HTTP 200, **119 tools** discovered; no tool invocation used as a live test |
| Audience Network | Business app discovery and property analytics | Requires an approved supported mobile-app monetization property and reporting access; website is not eligible just by enabling this use case |
| Products & Catalogs | Catalog/product/feed discovery; creation, edits/deletion, schedules, uploads/history and batches | Product list HTTP 200; no catalog data changed |
| Messenger | Conversations/messages, text/image/video reply and seen action | Conversation read HTTP 200; customer replies deliberately not tested live |
| Fundraisers | Details, goal/date updates and ending; protected advanced operations | Unavailable for EEA charities. Country/eligibility gate applies to both surfaces; a granted scope does not bypass it |
| Instagram | Profile/totals/media/details; image/Reel/story/carousel preparation/publication; container status; comments/moderation/deletion; conversations/replies; insights; upcoming events via Facebook Login; quota | Profile/media reads passed: **875 parent posts**, sample **25** (17 Reels, 8 carousels), 2 without a downloadable video URL. No reconstruction of restricted media |
| Live Video | Resources/details/comments; unpublished creation, edits and ending; password-confirmed stream secret reveal | List HTTP 200 with zero live resources; streaming/publication not tested live |
| Embeds | Public Instagram, Facebook post/video and Threads oEmbed, sanitized static preview | Instagram token-free oEmbed HTTP 200. Facebook/Threads variants covered by fixed-host transport/input tests; embeddability depends on each public post |
| Facebook Pages | Details/posts/albums/photos/comments, publication/edits/moderation, insights and webhook subscriptions | Album read HTTP 200; no publication/subscription change made |

This is not a claim that every possible provider endpoint has a bespoke screen. Supported additional endpoints use the protected advanced workbench. Meta may change fields, metrics or endpoint availability; provider errors are recorded rather than silently substituted. The guided presets are versioned source; Graph versions, scopes, credentials, limits and asset/eligibility settings are live Control Panel configuration.

## Permissions and authorization

Use the existing Control Panel **Meta API** category. Configure app ID/secret, callback, requested scopes and explicit asset IDs. Use **Connections** for OAuth, Page selection, health, renewal and revocation. Long-lived does not mean permanent. OAuth state is hashed, actor/configuration-bound, single-use and expires after ten minutes; credentials remain encrypted server-side. Optional direct Instagram Login and Threads use separate app credentials/authorization. They do not replace the existing WhatsApp connection or the Facebook-linked Instagram gallery.

Request only permissions Meta has enabled for the relevant workflow. Examples:

| Workflow | Permission family |
| --- | --- |
| Ads/reporting/app ads | `ads_management`, `ads_read`, `business_management`, assigned ad accounts/apps |
| MCP | `ads_mcp_management` plus each tool's permissions; user token or **Employee** system-user token; Admin-role system-user token is not supported by Meta MCP |
| Page reads/publishing/moderation/insights/subscriptions | `pages_show_list`, `pages_read_engagement`, `pages_read_user_content` where needed, `pages_manage_posts`, `pages_manage_engagement`, `read_insights`, `pages_manage_metadata` |
| Leads | `leads_retrieval`, `pages_manage_ads`, configured lead access |
| Catalog | `catalog_management`, assigned catalog/business |
| Messenger | `pages_messaging` and provider messaging-window restrictions |
| Facebook-linked Instagram | `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_insights`, `instagram_manage_messages`, `instagram_manage_contents`, `instagram_manage_upcoming_events` as applicable |
| Direct Instagram Login | Explicit supported `instagram_business_*` mapping; guided Facebook-only operations require the Facebook-linked path, and discovery records are isolated by API host |
| Threads | `threads_basic` plus content, replies, moderation, insights, deletion, mentions, search and profile-discovery permissions used by the selected action |
| Live video | `publish_video`, Page asset rights and live eligibility |
| Audience Network | Eligible property and provider reporting permission/onboarding |
| Fundraisers | `manage_fundraisers` plus supported country and organization eligibility; disabled for EEA charities |
| Standard public embeds | No credential or App Review needed; post must permit embedding |

The read-only token permission check earlier on 28 December showed 19 grants including `public_profile`; it did **not** include the newly prepared Page/Instagram publishing scopes. Adding a permission to a review draft does not update that token. Owned assets may use available Standard Access; serving other businesses can require Advanced Access, App Review and additional provider verification.

## Prepared Meta draft — not submitted

App `828737393371751`, business `1209628697064166` (business verification checked in the UI). Existing WhatsApp approval remains separate and unchanged. Draft submission ID `1008298828748939` has not been submitted.

Twenty-six additional permission entries were placed in **Ready for testing** status: seven Facebook-linked Instagram, five optional direct-Instagram, four Pages and ten Threads entries. This status is **not approval**. Some entries (for example Threads location/cross-sharing) may be unnecessary for the guided operations selected for the initial review; retain them as unproven/deferred rather than claim they were demonstrated. Review the final request set with the owner.

Before submission prepare and show the owner:

1. Exact requested permission list, which use case needs each, and a verified minimal justification.
2. Reviewer URL and a dedicated safe test account/asset set. Do not expose production secrets or customer data.
3. End-to-end screencasts of the released reviewer-accessible workflows. Synthetic tests are useful engineering evidence but do not replace Meta's required successful API tests.
4. Data handling, privacy/deletion, retention and reviewer instructions checked against the actual deployed release.
5. Account/tester prerequisites, any incomplete API tests and the fact EEA fundraising/mobile monetization cannot be granted by code.
6. Explicit final notice to the owner, then wait for their instruction before **Submit for review**.

Never send a real customer message, activate spend, publish publicly, start a stream or make a fundraising transaction merely to satisfy a test badge. Arrange designated test assets and an explicitly authorized test action if Meta requires a write demonstration.

## Verification commands and interpretation

```text
npm --prefix be run check
npm --prefix be test -- --runInBand
WORKSPACE_TEST_ENV_FILE=<explicit loopback env> node --import tsx --test integration-tests/meta-gallery.test.mjs
npm --prefix ui run check
CI=true npm --prefix ui test -- --watchAll=false --runInBand
```

The PostgreSQL suite creates a random validated synthetic database, uses actual migrations/services/HTTP boundaries, prohibits uninjected external fetches and removes its database afterward. It verifies actor/digest/config binding, resource/recipient isolation at execution, permission gates, encrypted results, OAuth replay, webhook signatures/deduplication, cross-account rejection, duplicate/uncertain writes, gallery sync/cache/curation/filtering and public CORS/ETags. Unit/UI tests cover all fourteen read builders, protected typed inputs, minor currency units, custom dates, fixed paused creation, eligibility, tokenless transport, sanitized preview, explicit confirmation, stale-preview invalidation, lost-response handling and result/provider paging.

Record exact final command/CI results in the PR. Earlier PR #340's CI is historical evidence only. Keep a release-ready PR unmerged, with auto-merge disabled, until the owner requests release. Production still requires the immutable GitHub Actions artifact path; never build on the host. A separate website release is needed to consume the documented public gallery contract.

## Provider references

- [Current permissions](https://developers.facebook.com/documentation/development/permissions)
- [Public token-free oEmbed](https://developers.facebook.com/docs/graph-api/reference/oembed-post/)
- [MCP authentication and setup](https://developers.facebook.com/documentation/ads-commerce/ads-ai-connectors/ads-mcp-server/ads-mcp-server-get-started)
- [Threads profile lookup](https://developers.facebook.com/documentation/threads/threads-profiles)
- [Threads keyword search](https://developers.facebook.com/documentation/threads/keyword-search)
- [Instagram upcoming events](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/upcoming-events)
- [Audience Network onboarding](https://developers.facebook.com/docs/audience-network/get-started/)
- [EEA fundraising availability](https://srt.facebook.com/help/instagram/1584362102405807/)
