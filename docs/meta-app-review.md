# Meta App Review workspace

`/meta-review` is a restricted technical workspace for designated Meta reviewers. It is separate from the owner-only Social Media → Meta Controls screen. Successful provider calls are not Advanced Access approval; submit the native App Review only with current recordings, reproducible instructions and accurate data-handling answers.

## Configuration and accounts

Use the existing administrator Control Panel, category **Meta App Review**. The workspace is disabled by default. Set an explicit UTC expiry, the existing authorized ad-account/catalog IDs if those demonstrations are needed, and the media origin before enabling it. An expiry should cover Meta's requested credential validity period. Disabling or expiring access prevents every reviewer operation, including the fixed public test-image endpoint.

The public Threads profile sample defaults to `threads`, an official Meta account supported with Standard Access. Other public profile lookups need Advanced Access and a public profile with at least 100 followers, as described in [Meta's profile documentation](https://developers.facebook.com/documentation/threads/threads-profiles). Administrators can change the sample in Control Panel; reviewers cannot supply arbitrary profile names, and a change invalidates pending previews.

An administrator/owner with the `meta-review` module's create permission can provision a separate account with `POST /api/meta-review/accounts`, supplying only a `meta-review-` username and a strong 20–64 character password. This creates an approved user in the custom Meta Reviewer role with a non-deliverable technical email, and audits the actor/account/expiry. It does not create a staff profile, onboarding tasks, welcome email or customer permissions. Supply these credentials privately in Meta's reviewer-access field. Never supply an owner's credentials or Meta personal password. The ordinary account administration controls can deactivate the account or reset its password.

The role has only the dedicated page/module. Its global API boundary permits its own bootstrap, technical review operations and logout, and denies staff/customer/configuration/finance APIs even if an unrelated page permission is accidentally granted. Staff notifications, account editing and company-wide mandatory tasks are excluded. Explicit module permission revocations remain effective; deletion requires the delete permission when preparing and executing an action.

## Private message verification

Reviewers can use their own real Facebook/Instagram accounts as test senders. A one-time code is issued per reviewer login session. Send the exact code as a direct message to the configured business account. Only a correctly signed, asset-scoped webhook archived by the ordinary receiver can link the sender. Expired, replaced, echoed or replayed codes cannot relink a conversation. Instagram's destination username comes from the verified gallery profile.

Bindings are encrypted and scoped to the current signed login session. Only messages at or after the linking proof are available; unrelated participants, group chats, old private history and provider pagination are filtered out. A different browser session using the same reviewer login does not inherit the previous person's private results, conversation resources or pending sends. Changing the binding or configuration invalidates pending previews.

The existing webhook receiver remains unchanged: a bounded status poll reconciles only pending challenges against already verified archives. The hourly Meta job reuses the configured operation-history retention for binding/budget state and clears old one-time challenges.

## Technical effects

Every action uses a server-defined workflow and the existing encrypted immutable preview/execution/audit pipeline. There are no arbitrary paths, recipients, credentials, media URLs, budgets or free-form API JSON. Writes use visibly labelled technical content. Instagram uses one fixed synthetic JPEG served only while review access is enabled. Deletion and comment moderation are limited to resources discovered beneath review-created test content; existing production posts cannot be deleted. Advertising campaigns are always created PAUSED and cannot be activated. Catalog writes create/delete a private technical product set without editing products.

The configurable daily creation/reply/moderation attempt limit is serialized per account. Cleanup remains available after the budget is exhausted. An uncertain provider result is retained without automatic retries; an administrator must inspect it through existing Meta Controls. Do not retry an uncertain effect merely to obtain a successful recording.

Clean up temporary public technical resources after verification. Do not record customer messages or account secrets. The review workspace demonstrates the existing business integration with reduced access; it does not grant reviewers access to the owner's full operations UI.

## Validation

Backend policy and API-boundary unit tests cover fixed recipients, resource provenance, paused campaigns, encoded-path denials, expiry and private-history filtering. UI tests cover read-only opening, immutable preview/explicit confirmation, edited-preview invalidation and exact proof-based relinking. `be/integration-tests/meta-review.test.mjs` creates and removes a random loopback PostgreSQL database with synthetic users, encrypted state and injected provider responses; it verifies migrations, account provisioning, signature/asset checks, replay/expiry/inactive users, login-session isolation, configuration changes, concurrency/quota cleanup and uncertain no-retry behavior. CI runs it alongside the existing Meta integration suite.
