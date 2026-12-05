# Google Ads attribution reconciliation

The existing ad URLs may retain their original UTM parameters. Complete campaign suffixes append Source, Medium, Campaign, matched keyword and ad ID; campaign/ad-group custom parameters preserve the existing readable labels. Both KTK and Food Tour accounts use the existing Google authorization and campaign/product account configuration. No advertising budget, targeting, keywords, assets or destination URLs change.

## Capture and eligibility

Each recognized tag uses the last nonempty, resolved value on the same incoming URL. Empty/unexpanded suffix values fall back to earlier URL values. A new attribution touch replaces the old browser touch; fields are never borrowed from another visit. `utm_source` remains exactly `Google Ads`. Content labels remain separate from ad IDs.

Only bookings created at or after **2026-12-03T15:47:26.694Z** are eligible. A known browser capture before that boundary is also excluded. The immutable boundary is the verified activation of keyword/ad tracking, not an operator tuning value. The migration creates metadata tables only and performs no historical booking updates. A configurable lookback can narrow eligibility further.

## Daily lookup

Settings / Control Panel / Google Ads attribution contains enable, daily time, IANA timezone, booking lookback, retry limit and batch size. Default time: **04:00 Europe/Warsaw**. The one-minute scheduler reloads settings without restart. A durable unique daily claim and one-active-run constraint prevent repeats across restarts, daylight-saving repeated hours and multiple processes. An interrupted worker lease expires after ten minutes; failures remain in run history. The automatic job honors `DISABLE_BACKGROUND_JOBS=true`.

A run has a 45-second work deadline. Pending candidates are processed before retries; failed/unmatched records retry after twenty hours until the configured limit. Remaining candidates wait for the next run. Increasing the retry limit makes exhausted entries eligible again. Run now uses the same durable lock and bounded worker. A failed scheduled run remains in history and retains its daily claim; use Run now after correcting the cause to retry on the same day. Do not delete the failed run to force another scheduled claim.

## Evidence and preservation

Google requests are read-only and use the Control Panel API version. A GCLID lookup queries one day at a time (within Google's 90-day limit), using `click_view.keyword_info.text` for exact matched-keyword evidence. A valid ad ID alone can verify ad/account/campaign/group identity and declared URL tracking labels, but cannot establish a matched keyword. Entity names are not substituted for historical UTM labels. Ambiguous accounts, click/ad conflicts and ambiguous declared URL labels remain unresolved. Braid tokens are not reversibly decoded or guessed.

Under a booking row lock, only still-missing fields are filled. Each change records previous/recovered value, run, API version, account/campaign/group/ad identity, evidence method, click date where available and retrieval time in `booking_attribution_recoveries`. Ad-configuration labels explicitly describe the current declared tracking configuration at retrieval. Raw GCLIDs, OAuth credentials and provider request/error objects are not stored in these diagnostics. Original order/cart attribution remains unchanged.

An exact click without a keyword is recorded as keyword unavailable, rather than repeatedly inventing or requiring a keyword. Content is optional. Existing manual attribution is preserved. Legacy integration retries omit absent fields; explicit API corrections remain supported. Storefront projection retains recovered fields when the frozen order lacks them.

## Operations and UI

Administrators and owners can open Marketing / Google Ads / Attribution checks for incomplete records, attempts, errors, recent recovered fields and run history. Diagnostics are server-paginated. Run now is authenticated, role-restricted and rate-limited. Company/product access boundaries remain in force. Schedule controls use the existing audited Control Panel store.

Reconciliation updates saved bookings and invalidates Marketing caches. It never sends an email, charges a payment or changes an already-delivered email. Original internal notifications use the attribution available when sent; recovery audit evidence is retained in OmniLodge.

## Verification

Focused tests cover duplicate precedence, empty/unresolved suffix values, touch isolation, exact-click versus ad-only evidence, no overwrite after concurrent edits, audit evidence, fixed cutoff, timezone scheduling, worker suppression and locking. PostgreSQL integration checks migration idempotence, historical preservation and durable run constraints. Browser checks cover normal landing URLs, alternative AI landing pages and sitelinks through the same capture/handoff and mocked checkout path; no live orders, payments or emails are needed.
