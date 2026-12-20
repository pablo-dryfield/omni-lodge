# Competitor review tracking

`/competitors` compares Krawl Through Krakow, Animals Crawl (also known as Party Animals Crawl), Krakow Crawl and City Pub Crawl. The stable `party-animals-crawl` identifier is retained so renaming does not split its history. Platform choices come from the existing Review Platforms directory, including inactive platforms with an explicit label. Google is primary, followed by Tripadvisor, GetYourGuide, Airbnb and the remaining platforms alphabetically; collection follows this order too. There is no combined cross-platform rating or claim that summed reviews represent unique people.

## Access

Company-wide Administrators, Owners and Managers receive page/module view access. They may request read-only source checks. Only Administrators and Owners with the corresponding module permissions can change configuration or record manual observations. The existing product-scoped API boundary also applies; Food Tour roles do not gain company-wide access. Ordinary staff and Assistant Managers are not granted this feature.

## Configuration

All operational values use the existing audited Control Panel registry:

- `COMPETITOR_REVIEW_TRACKING`: enable/pause tracking, `checksPerDay` (integer 1–24), anchor `hour` (0–23 in `SCHED_TZ`), competitors and exact listing URLs. The page offers a form for this same configuration key; it is not another settings store.
- `COMPETITOR_REVIEW_PLATFORM_SITES`: public HTTPS website by platform slug, including defaults for the six currently configured platforms. A website explicitly set in Review Platforms takes precedence. New platforms can be added here without changing the collection service.
- `COMPETITOR_REVIEW_TIMEOUT_MS`: per-request timeout, default 12 seconds.
- `COMPETITOR_REVIEW_GOOGLE_TIMEOUT_MS`: Google Maps provider timeout, default 45 seconds. The existing encrypted `SERPAPI_API_KEY` is shared with SEO analysis and refreshed through the same Control Panel cache.

Four daily checks with an 08:00 anchor are scheduled at 02:00, 08:00, 14:00 and 20:00. Frequencies that do not divide 24 hours are spaced to the nearest minute. The existing scheduling timezone controls calendar days and local-clock slots. On a daylight-saving transition, a repeated local-clock slot is not run twice; a skipped slot is not fabricated. A one-minute supervisor refreshes settings. Restarting performs at most the latest due slot, not every missed interval. A PostgreSQL advisory lock prevents duplicate in-flight collection across processes; the slot key prevents another scheduled attempt in the same interval. Manual checks have a one-minute per-listing cooldown.

Use one canonical listing per competitor/platform. Product-level and operator-level pages have different populations; the exact listing title and URL are displayed. Identical listing assignments to different competitors are rejected. Tracking parameters are removed. URL changes create a new source identity and chart history; previous data remains in the database and audit trail rather than being relabelled as the new listing.

## Collection and limitations

Automatic **public-page** collection requests only an approved platform hostname and validated public network address. DNS is pinned for the connection, redirects are revalidated, response sizes/timeouts are bounded, and each destination path is checked against robots rules. No cookies, logged-in sessions, private APIs, review pagination, browser stealth or challenge bypass are used.

Tripadvisor's automatic method uses its published **ratings widget service**, rather than crawling the attraction page. One fixed-host HTTPS request to `/WidgetEmbed-cdsratingsonlywide` supplies the exact configured location ID, English display locale and widget version. The returned JavaScript is never executed: a bounded literal decoder reads only the known widget markup assignments, then verifies the linked listing ID and exact title and extracts its paired overall count and rating. Duplicate layouts must agree. Rounded counts, missing or conflicting metrics, mismatched identities and unsupported markup fail without overwriting an earlier observation. There are no cookies, credentials, proxy rotation, redirects or challenge retries. This dedicated machine endpoint is separate from the generic webpage collector and its robots-path checks; blocked HTTP responses still stop the widget request.

`COMPETITOR_REVIEW_TRIPADVISOR_WIDGET_PATH` configures the widget path in Control Panel. Its host remains fixed to Tripadvisor and its path is restricted to the widget route family. Changes refresh on the next check and require compatible markup. Existing Tripadvisor listings with `public-page` enabled select this adapter automatically; the listing URL/source identity, history, schedule, manual corrections and permissions remain intact. Audit records identify `tripadvisor-rating-widget`, the requested location ID and `overall-listing` scope. The existing generic collection label still means public listing data.

The **Reviews** page uses a separate published-reviews query and database archive. Its totals follow the configured review/language filter, so they must not be substituted for an overall listing count. On 20 December 2026 the read-only verification returned KTK3,067 in that configured review query, versus3,133/4.9 from the public overall widget. The other verified widget pairs were Animals785/5.0, Krakow Crawl2,657/4.9 and City103/4.9. These are timestamped verification observations, not seeded history or permanent constants. Competitors does not import individual reviews or modify Reviews sync, assignments or payroll.

GetYourGuide's automatic method similarly uses its published **activity widget** at `https://widget.getyourguide.com/default/activities.frame`, restricted to one exact `tour_ids` value and the English display locale. The collector reads only the server-rendered ActivityWidget metadata, verifies the activity ID, canonical activity URL and exact title, and validates its numeric `reviewCount` and `stars` together. Recommendations cannot become the requested activity. Scripts, analytics, affiliate links and other widget metadata are not executed or stored, and no supplier credentials, affiliate ID or cookies are sent. `COMPETITOR_REVIEW_GYG_WIDGET_PATH` exposes the restricted frame path in Control Panel; the provider host is fixed. Audit metadata identifies `getyourguide-activity-widget` and `overall-activity` scope. This is separate from the supplier booking API and the individual-review archive. Production verification on20December returned KTK443425:129/4.7, Animals411217:1059/4.7, Krakow Crawl226354:1031/4.4 and City657126:40/4.7. All four links are owner-confirmed and configured; these numbers are observations, not constants.

## Civitatis languages and own-business Reviews tabs (20 December 2026)

The owner corrected the earlier Civitatis attribution: all five language listings belong to KTK, and none belong to the other crawls. Removing an incorrect configured assignment does not delete or rewrite its prior snapshots or audit entries. The approved language URLs are English `/en/krakow/pub-crawl/`, Spanish `/es/cracovia/pub-crawl-cracovia/`, French `/fr/cracovie/pub-crawl-cracovie/`, Italian `/it/cracovia/pub-crawl-cracovia/` and Portuguese `/pt/cracovia/pub-crawl-cracovia/` on `www.civitatis.com`.

Configuration supports one Civitatis listing per language alongside the existing one-listing-per-platform rule. Regional Spanish/Portuguese variants count as the same language, preventing duplicate canonical variants. Each URL retains an independent source key, daily history and audit trail. The language selector is preserved in the URL, cards/tables/CSV identify the language, and charts use separate source series instead of overwriting one competitor's value. Language counts are never summed: the verified five views currently share the same review IDs and each publishes3reviews/9.3 out of10.

The Civitatis Reviews tab uses the existing database archive and its staff assignments, shared credit, flags and credit-month controls. `POST /reviews/archive/civitatis/sync` verifies public server-rendered JSON literals without executing JavaScript, validates the activity URL/title and configured supplier, and upserts one row per native review ID across language views. Original text/language and verified displayed translations are retained on that row. Searches include saved translations. Public dates have day precision and are displayed without an invented time.

Public Civitatis coverage is partial: the current page advertises3 written reviews while its page metadata reports4 items and includes an unresolved component. Sync saves the3 complete verified reviews without claiming a complete provider history. Missing reviews are never marked deleted by this source. Refreshes preserve assignments, flags, credit-month overrides and first-seen dates. A database advisory lock serializes concurrent syncs, and archive updates, the daily archive snapshot and audit are committed atomically. Source failures leave the saved archive readable. The existing daily full-sync worker now includes this non-destructive Civitatis sync at 07:00 Warsaw time; opening the tab or choosing Sync reviews also refreshes it. `CIVITATIS_REVIEW_ARCHIVE_SYNC_ENABLED` in Control Panel pauses saving on the next request without a restart.

FreeTour's redundant Reviews tab is removed; old `tab=freetour` links open Tripadvisor. The two FreeTour competitor listings were paused through audited Control Panel configuration at the owner's request on 20 December 2026. Their previous checks and history remain saved. The other20 sources and the daily08:00 Competitors schedule remain enabled. The legacy read-only FreeTour endpoint remains compatible but is no longer used by the Reviews page. No native FreeTour review importing is claimed.

The main navigation places Message Center immediately after Social Media. Selected navigation follows exact route boundaries, so the homepage and unmatched routes do not highlight the first available section or reuse a stale selection.

Own public review reads share successful results and in-flight requests. `PUBLIC_REVIEW_READ_TIMEOUT_MS`, `PUBLIC_REVIEW_READ_CACHE_SECONDS` and `CIVITATIS_REVIEWS_PROVIDER_ID` are registered in the audited Control Panel; changed settings/listings invalidate the cache on the next request. The verified KTK supplier is54913 (Kraktivity). Failures remain errors rather than successful empty datasets. Approved own-business URLs come from the same existing Competitors configuration; competitor review text is not exposed by these tabs.

Google's **Google Maps / SerpApi** collection method uses the existing SerpApi integration and its official `google_maps` place-result endpoint. It requires an exact Google Maps CID or place ID plus an exact listing title. Search results are used only for initial identification; scheduled checks request the exact configured place, force fresh provider results, validate the returned identity/title and read only its rating and total count. Individual reviews, recommendations, raw provider responses and credentials are not stored in the snapshot or diagnostic. Provider credentials never appear in browser responses. Quota/authentication/network errors receive safe actionable messages.

This method uses one SerpApi search per enabled Google listing and check, sharing the quota with SEO analysis. Four listings once daily are approximately 120 searches per 30 days; four daily checks would be approximately 480. The settings form shows the estimated usage before saving. No additional credits or subscription are purchased automatically. Local setup uses one daily check; background jobs remain disabled during development. Provider access does not by itself settle data licensing; the direct Google Places API remains unused for permanent history under its documented storage restrictions.

The parser accepts explicit `aggregateRating` structured metadata on an identifiable listing entity. The configured exact title must match even when a stable listing ID matches, protecting against reused listings or renamed operators. It ignores individual review objects and recommendation lists, rejects conflicting totals and rounded counts, and checks rating/count ranges. Review text, author names and full HTML are not stored. A platform being configured does **not** guarantee its public pages provide collectable metadata. Some sources will require a suitable data-provider integration or a manual observation; failed collection is never silently replaced with a search-engine snippet or a third-party marketing claim.

Google Business Profile authorization for the company's own listing does not grant access to competitors' business profiles. The Google Places API is not used to build a permanent competitor-history database: its content storage rules need separate consideration. The module does not claim to solve provider licensing or blocked-platform access through generic HTML parsing. See [Places API policies](https://developers.google.com/maps/documentation/places/web-service/policies).

No real listing totals are seeded. Administrators must configure and verify each exact listing before activating its collection. Platform metadata or company names alone must not be used to guess which listing is the correct one.

### Verified local setup (17 November 2026)

The local development database has these Tripadvisor operator listings configured. They were fetched with the actual collector and verified against each listing's website reference. This setup is not a production configuration change or a migration seed.

| Competitor | Exact public listing title | Tripadvisor location ID | Linked operator website |
| --- | --- | --- | --- |
| Krawl Through Krakow | Krawl Through Krakow - Pub Crawl | 2725527 | krawlthroughkrakow.com |
| Animals Crawl | Krakow Tipsy Tour | 17853524 | krakowanimalscrawl.com |
| Krakow Crawl | Krakow Crawl | 10299485 | krakowcrawl.com |
| City Pub Crawl | City Pub Crawl - Krakow | 27599297 | citypubcrawl.pl |

Animals' current Tripadvisor listing title differs from its website branding. Keep the source title visible; do not silently rename the source or assign an unrelated product-level listing.

Airbnb collection succeeded for KTK's experience `6809992` (Krawl Through Krakow Pub Crawl) and City's experience `4698887` (Experience Krakow Nightlife With City Pub Crawl). The other two Airbnb listing links remain unverified.

Historical attribution below was superseded by the owner's 20 December correction above; it must not be used for current configuration:

| Competitor | Listing URL | Observed review count | Rating |
| --- | --- | --- | --- |
| Krawl Through Krakow | https://www.civitatis.com/es/cracovia/pub-crawl-cracovia/ | 8 | 7.3 / 10 |
| Animals Crawl | https://www.civitatis.com/en/krakow/pub-crawl/ | 6 | 5.7 / 10 |

The KTK GetYourGuide product `443425` is configured locally, but the actual listing request returns HTTP 403. Robots HTTP 4xx responses other than rate limiting are handled as an unavailable robots file under RFC 9309 section 2.3.1.3; published disallow rules, HTTP 429, server/network failures and blocked listing responses still stop collection. No challenge bypass is attempted. The existing supplier booking integration does not grant marketplace competitor review access, and the owner confirmed that marketplace/partner access is unavailable. No GetYourGuide count is fabricated.

KTK's FreeTour activity `/krakow/krawl-through-krakow-pub-crawl` currently exposes an empty-rating marker alongside a positive count in another element, without an identifiable aggregate rating. The collector rejects this conflicting markup with an explicit diagnostic rather than recording zero or an unverified total. Other platform/operator listing links still need verification and configuration; a missing configured link does not mean an operator has no listing.

All four Google listings were identified through SerpApi Maps results and matched to the same official operator websites. Their CIDs, preserved as strings, are KTK `13029801561964341792`, Animals `8239070533633893556`, Krakow Crawl `11880959485386218781` and City `9834634870342593428`. The Google provider method has its own snapshot method value and a follow-up migration; rollback refuses to discard existing Google observations.

## Persistence and errors

`competitor_review_snapshots` stores the latest successful observation per source/local calendar day. All successful check results and replacements are audited with method, actor and previous/new figures; `competitor_review_checks` stores the latest attempt, scheduling slot and a sanitized error. Manual observations require a note and apply to today. They are protected from an already in-flight automatic check in the same slot, but a later scheduled slot may collect a newer observation.

Failed checks preserve existing totals and their real observation date. Missing days are chart gaps, not zero or interpolation. Daily change is calculated only when today and yesterday both have observations for the same source. Review deletions can legitimately produce a negative change. Rating scales are preserved in cards/exports; the rating chart explicitly normalizes to five for comparison.

The attention section shows the competitor, platform, listing, attempt time, error and last good observation. Each failed listing can be retried individually without fetching other sources or spending another Google provider search. Copy diagnostics includes these public source details and the source identity, with no credentials, cookies or private review content. Listing URLs containing credential-style query parameters are rejected. Audit logs retain earlier failure attempts after a subsequent successful check.

Each selected platform explains how many enabled competitors have an observation today, which listing links are missing and which checks failed. Administrators and owners can open configuration directly at a missing competitor/platform combination. Older successful observations remain visible with their actual date and are not described as current.

The CSV exports actual observations for the selected platform/period. It does not invent historical totals. Competitor observations are independent of staff review credits, month locks, payroll and review ingestion.

## Local validation

- Focused backend suites cover Google provider, parser, public HTTP fetch, service and authorization. Cases include preserved totals on failure, distributed-lock/slot deduplication, manual cooldown, correction protection, audited replacement, stale source identities, consecutive-day changes, Google-first collection and single-source retries. Provider cases include exact 64-bit identifiers, title/identity mismatches, recommendation exclusion, freshness, quota/authentication errors and credential-safe diagnostics. HTTP cases distinguish unavailable robots files from blocked listings and enforce disallow/rate-limit/server-error handling; the parser rejects FreeTour's conflicting empty-rating/count markup.
- Focused UI page, chart/diagnostic and home registry tests cover manager restrictions, required configuration reasons, traceable server errors, estimated shared Google quota, platform coverage, direct missing-listing configuration and single-listing retries. Final counts and check results are recorded in the task handoff.
- The real PostgreSQL migration test runs in an isolated temporary schema and rolls back its changes. The migration also applied successfully to the local cloned database. An initial incorrect permission-column reference was caught and fixed before that successful application.
- An earlier full backend run passed 376 suites / 3,834 tests, with one existing skip. The final focused repeat covers subsequent hardening changes.
- The full UI run had 1,319 passing tests and one failure in the unchanged `PaymentLinksPage.test.tsx` ongoing-carts loading test. That failure also reproduced in a focused run. It is retained as an unresolved validation result, not reported as a passing full suite.
- Live read-only collection verified all four Tripadvisor listing identities and totals. Desktop and mobile browser checks covered page rendering, persisted filters, the configuration form, saved recurrence and copied real HTTP 403 diagnostics. No production deployment is part of this local handoff.
