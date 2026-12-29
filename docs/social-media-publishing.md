# Planner API publishing

Social Media → Publishing turns a ready Planner idea into a separately approved Instagram, Facebook or Threads publication. The ready card also opens this workflow with its idea selected. TikTok and the existing manual publication/replacement workflow remain available. Recording a verified Instagram URL does not complete a task, change its credit, or silently waive TikTok.

## Prepare and approve

Select one platform, choose final files in publication order, edit the caption and image descriptions, then choose publication after approval or a specific date/time. The picker uses the configured company timezone; the saved preview shows the resolved time and zone. Create Preview validates the private Drive files and saves an encrypted, immutable snapshot. The Social Media producer role may prepare previews; a publishing manager must explicitly approve the actual content and time.

Only ready ideas and their final images/videos are eligible. Photo-only ideas do not require editing files. An idea containing video keeps the existing raw-material and project-file requirements. Instagram supports photos, Reels and mixed carousels; Threads supports images, video and mixed carousels; Facebook supports photos/multi-photo posts or one Reel. A Facebook photo/video mixture requires separate posts. Provider format/encoding, quota and permission restrictions still apply.

Changed source files, content, credentials, account, API version or media origin invalidate the approval. Edit by cancelling the pending preview and preparing a fresh one. An administrator can record a review of an uncertain result and acknowledge possible duplication before preparing another preview; the original result remains Unknown. Cancelling cannot delete an already public post.

## Scheduling and outcomes

The one-minute worker claims approved due jobs with database leases and `SKIP LOCKED`. A job that has not started before its configured lateness limit becomes Missed. Processing may span several passes while Meta prepares video or carousel containers. The provider operation ID is saved before dispatch. Submitted, running and uncertain external writes are never automatically repeated. Completed acknowledgements can reconcile a lost local worker response without a new HTTP write. Provider evidence remains encrypted in publication history beyond ordinary API-operation retention.

The final public files are served through expiring random URLs bound to the approved job, order and original file fingerprint. Raw material, project files and private Drive locators are never exposed. The source and rendered bytes are checked again for every read. Media access stops on cancellation/expiry. Meta Reels uploads use the fixed official `rupload.facebook.com` endpoint, only for a video discovered from the configured Page; a returned arbitrary upload URL is never followed. Deployment robots rules must allow Meta to fetch these final files.

Performance contains timestamped provider observations. Unsupported or unavailable metrics stay null, while a genuine zero stays zero. Instagram supplies views/reach/interactions and likes/comments when available; Threads supplies views/likes/replies/reposts/quotes; Facebook supplies reactions/comments/shares. Facebook view counts are not inferred from other metrics. Previous observations remain visible after a later provider error. Reads and refreshes cannot publish a post.

Facebook Planner Reels upload the approved private video bytes directly, rather than asking Facebook's downloader to fetch a public URL. The saved operation binds the exact byte count and SHA-256. A server-held file binding is mandatory; API JSON cannot name a local path or supply it. The transport hashes and streams the same open descriptor to the fixed official upload host, with the size and offset headers. Interrupted transfers retain their uncertain outcome and are not automatically restarted. The existing generic URL-upload control remains available with its original contract. This change requires no firewall exception and uses the existing Meta request timeout and final-asset size limits.

Facebook's upload-complete state permits the finish action even while encoding is not started: finish starts processing. Its successful acknowledgement is retained separately from public publication. The worker submits finish once, then only reads until Facebook explicitly confirms a ready video with a complete, published phase. A durable confirmation permits local recovery after a crash. Once finalization is accepted, observing its outcome does not submit more writes if the approver loses access. Performance uses the associated owned Page post ID returned by Facebook, or an exact video-permalink match from a bounded Page-post read for older responses; the Video node is not used for post reactions/comments. An unverified or uncertain outcome never triggers another finish or upload.

## Configuration and access

`SOCIAL_PUBLISHER_REEL_POST_LOOKUP_LIMIT` controls the bounded legacy Facebook Reel post lookup (default 100, range 1–100). The existing Control Panel validates and audits changes; the next lookup refreshes it without a restart.

Existing Control Panel settings under Social Media Publishing control enablement (off by default), this deployment's HTTPS media origin, final-file size/time/concurrency limits, caption cap, scheduling horizon, pending-preview lifetime, lateness cutoff, worker batch and performance cache interval. Meta account settings, API versions and write enablement remain in their existing Meta API category. Saving operational settings refreshes the relevant configuration cache. The media origin must match the browser's OmniLodge origin when preparing/approving a post.

Fresh account, role, page and module permissions are checked for approvals and each worker dispatch. External partners/affiliates, restricted Meta reviewers and product-scoped accounts cannot use this company-wide publisher. The reviewer workspace and submitted Meta App Review configuration are unchanged. Meta approval and permission grants remain distinct from a passing local or own-account integration test.

## Verification

The isolated PostgreSQL suite uses synthetic actors/files and intercepted provider transports. It covers approvals, changes, role boundaries, concurrent claims, platform payloads, lost responses, uncertain writes, cancellation, expiry and rollback retention. File tests exercise real JPEG preparation and reject source mutation, raw assets and non-raster content. Interface tests cover actual preview confirmation, producer restrictions, uncertainty review and preparing from a ready idea. No customer test messages or advertising activation are part of this feature.

Provider references: [Instagram publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/), [Threads posts](https://developers.facebook.com/documentation/threads/posts), [Facebook photos](https://developers.facebook.com/docs/graph-api/reference/page/photos/), [Facebook Reels](https://developers.facebook.com/documentation/video-api/guides/reels-publishing).
