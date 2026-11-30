# Social Media production media

The Production files dialog accepts multiple final photos and videos in a single selection. Staff can add more files later. Photos are stored privately in the project's **Final Photos** Drive folder; existing **Final Video**, **Raw Material** and **Project Files** folders continue to work.

- Photo-only posts need at least one final photo. Raw material and project files are optional.
- Posts with any final video, including mixed photo/video posts, need raw material and project files as well.
- Removing the last final media file returns a Ready post to Production. Removing one file keeps it Ready when its remaining files meet the requirements.
- Adding a video to a Ready photo-only post returns it to Production if the video editing files are missing.
- Thumbnails are separate from the final photos. Publishing still uses the existing platform links and Task Planner completion flow.

The existing upload permissions, private Drive receipts, interrupted-upload recovery and published-content immutability remain enforced. Common raster and phone-photo formats are supported, including JPEG, PNG, WebP, GIF, AVIF and HEIC/HEIF. Browser-empty photo MIME types and compatible Drive photo MIME aliases are handled without relaxing file receipt ownership or size checks.

Migration `202611300001-social-media-final-photos` adds the final-image asset kind and retires the single-final-video index so mixed carousels can contain multiple videos. It preserves existing files and the unique Drive-file identity constraint. Rollback refuses to remove photo support while final photos or multiple-video posts exist, rather than deleting or truncating media. The original workflow migration's unique-video index requirement is superseded by this migration.

Validation commands and delivery evidence are recorded in the PR. The PostgreSQL regression test is `be/integration-tests/social-media-final-photos.test.mjs`; it uses a transaction-local schema and rolls back its fixtures.
