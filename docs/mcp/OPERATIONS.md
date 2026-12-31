# Application MCP operation and release guide

## Control Panel

The `settings.*` contracts expose bounded setting search, current details,
masked history, existing seed catalog/history/previews, pure value validation
and reviewed edits of editable non-credential values. Seeds are not run or marked
by these reads. Unsupported native seed previews retain their explicit flag.
Provider listeners, seed mutation and other pending Control Panel operations are
not implied by these adapters; they remain pending in the coverage matrix.

`settings.update_config` uses the ordinary registry validators and Control Panel
authorization. A transaction-bound source includes the current override, native
definition/editability, stored/default state and metadata. The setting and its
definition stay locked through native history and encrypted receipt commit.
Concurrent first saves cannot overwrite an unseen override. A missing receipt
keeps an uncertain result non-retryable; the process cache changes only after
commit, including on recovered/lost acknowledgements. Operational jobs may react
to the new configuration on their normal schedule, as shown in the setting's
description; the save itself runs no seed, provider action or customer send.

Null saves an explicit-unset tombstone and suppresses environment/default
fallbacks. It does not restore defaults, and required native settings still reject
null. Credential edits retain native password confirmation and are not accepted
as MCP input. Static credential definitions remain masked even if legacy database
metadata is incorrect; defaults, fallbacks and old/new value fields cannot expose
them through MCP. The existing native UI remains the way to re-enable write access
after the emergency switch is turned off. This adapter cannot enable its own
suspended writes.

## Reviewed wristband preassignment

`counters.prepare_event_routes` reviews all missing wristband assignments for
one existing counter departure, in booking creation order. Its pure preview
shows the exact booking IDs, whole-booking guest counts, venues, colours and
bookings needing manual review. Existing colours and reservations stay intact.
Native counter and all event-product permissions apply. The model cannot supply
an actor, arbitrary route, assigned colour or approval record.

Execution checks the reviewed booking/configuration/counter source under the
shared event lock and holds the configuration, counter and booking sources
through the transaction. Assignments, append-only routing history and encrypted
recovery receipt commit together. A lost response can be recovered without
allocating twice; a missing receipt remains uncertain. This reserves capacity,
but does not mark attendance, release held bands, send messages or change WhatsApp.

The native reservation screen prepares missing assignments when opened through
an explicit POST. Each card displays its saved colour and venue, with a matching
background tint and no wristband popup. GET reads never allocate. Configured
non-overlapping departures use separate capacity pools; existing event-wide
rules keep their shared limit. The NYE 17:00 group therefore does not consume
19:30 Coco places when `capacityScope: "departure"` is enabled after release.

## Customer Enquiries

The eight `enquiries.*` contracts reuse all authenticated inbox/template routes:
bounded summary search (legacy content excluded by default), exact saved details,
minimal removal preview, form templates, a native sample-only template render,
and reviewed follow-up/template/contents-removal writes. Every request retains
the existing page/module permissions, company-wide scope and external-account
boundary. Text and rendered HTML are data, never agent instructions.

The three writes recheck native versions/fingerprints and record a recovery
receipt in their native business transaction. Receipt failure rolls back the edit
and native audit; a lost acknowledgement is recovered without replay. Follow-up
status stays separate from email delivery. No write sends, retries or reclaims an
email, and saved notification snapshots are not rewritten by a template update.

Contents removal additionally requires the separate delete permission and an
existing saved `STAGING_CUSTOMER_ENQUIRY_REMOVAL_ENABLED=true` row, locked until
commit, plus a closed confirmed-sent staging enquiry and exact reviewed activity/
delivery fingerprint. It preserves deduplication identity and minimal audit.
Gmail, backups, exports and prior encrypted MCP previews/action history are not
removed. This is a bounded contents-removal action, not cross-system erasure.
No website production integration, historical Gmail import, sender/provider
setting or booking email template is changed. The actual OAuth/native-API fixture
uses only disposable local data, with jobs and outbound messages disabled.

## Reviewed bank-transfer booking creation

`bank_transfer.quote` uses the native price preview with the same create
permission as the staff form. It quotes at most 20 experience lines and returns
the normalized cart, currency, discounts, manual pre-discount amount and selected
receiving-account instructions. It creates no booking, stock/promotion hold,
message or payment.

`bank_transfer.create` reviews the customer, experiences, departures, guests,
add-ons, receiving account and exact native quote. Both confirmation notification
choices must be explicit. They are saved for a later paid-order workflow; this
creation action sends neither bank instructions nor confirmation emails or
WhatsApp messages. The native workflow creates pending, unpaid operational
bookings and reserves applicable inventory and promotion uses. These staff
reservations have no automatic payment-expiry date and stay open until paid or
manually cancelled. Payment receipt, cancellation and instructions remain
separate actions rather than implied effects of creation.

The actor and native request identity come from the verified delegation and
approved operation, never from tool input. The duplicate-intent guard uses the
normalized quoted cart and receiving account, so changing the reason or
confirmation preferences or switching connections does not create an independent
attempt at the same reservation. The reviewed quote and destination account are
compared again inside a serializable business transaction. A shared
account lock prevents destination changes through commit; normal pricing,
product scope, promotion and inventory checks still run. The order, items,
pending bookings, holds, native audit/events and sixth supported encrypted
business-receipt adapter commit together. Serialization verifies the linked
booking IDs before commit. A receipt failure rolls back the transaction.
Recovery returns a verified committed result without creating another order;
missing evidence stays uncertain and never authorizes an automatic retry.

The disposable PostgreSQL fixture uses real OAuth, permissions, native pricing,
order projection, receiving-account foreign keys and transactions. It checks
discount/FX/manual quotes, read-only previews, approval and permission boundaries,
price/account races, duplicate execution, lost-response recovery, rollback,
account lock fencing and competing claims on the last promotion use. Outbound
delivery and background jobs are disabled. This is not a production payment or
real-client write acceptance test. Ordinary staff requests retain their native
idempotency, transaction call shape and response behaviour.

## Reviewed counter creation and opening

`counters.create_or_load` requires an exact product, date, departure, target
manager and reason. Its pure source review uses the same native departure
validation as the normal counter form, including configured times, canonical
booking times, product timezone and legacy daily-counter overlap rules. The
target account must be active and approved, with an active role. Existing
Counters page permissions and normal API product/external boundaries apply.

The preview distinguishes creating a draft counter from opening the same
manager's existing counter. Opening preserves the stored manager, departure,
timezone, status and notes; supplied new notes are ignored. Another manager's
counter is refused. This action never changes attendance, assigns guides or
wristbands, finalizes a counter, submits a Night Report or waives tasks. Its
minimal response deliberately avoids the ordinary registry payload's automatic
empty-finalized-counter report workflow.

The approved source is compared again in a serializable business transaction.
Shared source locks protect the manager, role, product, relevant bookings,
existing counter and any saved fallback timezone through commit. If the product
has no explicit timezone, save the default counter timezone in Control Panel
before using this reviewed action. The existing database exclusion constraint
still prevents duplicate/overlapping counters, including ordinary concurrent UI
creates. A per-date/product transaction lock also serializes reviewed creates.
Changing only the reason or notes cannot bypass the business-intent duplicate
guard. Counter/audit and encrypted recovery receipt commit together; lost-response
recovery never creates a second counter. Missing evidence remains uncertain.

The disposable PostgreSQL fixture installs the actual historical departure
constraint migration and actual manager/product foreign keys. It tests configured
and booked departure choices, merged/cancelled booking exclusion, explicit
approval, external/product-scoped refusal, existing final-state preservation,
two separate departures, source races, actual source/overlap lock fencing,
concurrent creation, lost-response recovery and receipt rollback. It also checks
the normal UI API's rich registry response without creating an MCP receipt.
Background jobs and outbound delivery are disabled. This is not a production
counter, check-in or real-client write acceptance test.

## Current acceptance state

The authenticated MCP foundation and focused NYE routing have passed initial immutable-release and public-artifact verification. Additional capability delivery and full application acceptance remain in progress. Use the actual release metadata and Control Panel switches to establish current availability; inventory and contract registration alone do not enable an operation. `coverage.csv` and `ui-and-native-surfaces.csv` retain pending semantic and module verification. Full acceptance still requires all eligible operations, provider-specific workflows, permission tests and an actual authenticated ChatGPT connection. SDK and synthetic protocol tests do not establish that client connection.

## Authentication and client setup

The server uses the existing account login only in OmniLodge's browser. The MCP client receives resource-bound opaque tokens, never an application password or internal API JWT. Configure a stable company UUID, exact public HTTPS origin and the intended client's callback allowlist in Control Panel. Keep that identity stable across normal releases and server migrations; a new company deployment needs its own identity, database and secrets.

The endpoint is `<origin>/api/mcp`. OAuth metadata is available at `/.well-known/oauth-authorization-server/api/mcp/oauth`, and protected-resource metadata at `/.well-known/oauth-protected-resource/api/mcp`. The `WWW-Authenticate` challenge advertises the latter. The implementation uses public-client DCR, authorization codes and S256 PKCE. It does not advertise CIMD or issuer-identification support. Both callback-specific and stable ChatGPT callbacks have configurable defaults; verify and allow the exact callback shown by the actual client. [OpenAI authentication contract](https://developers.openai.com/plugins/build/auth).

Advertised `offline_access` enables rotating refresh tokens. User approval, active account/role, granted scopes, company/resource identity and emergency switches are checked again for requests and internal delegation. Reusing a consumed refresh token revokes its grant. Unused registered clients may be removed by auth retention; clients referenced by a connection are preserved.

Use the actual account/workspace's custom MCP connection screen, complete OmniLodge consent, then test discovery, permitted reads, denied access, an explicitly approved controlled write, idempotent repetition and disconnection. The present published custom-server guide describes workspace/plan restrictions and web-only connection setup. Native mobile/voice operation is a separate client acceptance test and is not established by server transport tests. Do not promise support for an unavailable client surface. [Current connection and testing guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).

## Actions and uncertain outcomes

### Native booking-detail reads

Booking capabilities also expose saved Combined Origin rules, retained merge
history, scoped replacement-product choices, paginated pending external refunds,
the native payment panel and native Ecwid/partial-refund previews. Each binding is
a fixed GET with normal Bookings page/module, exact product and native
role/provider policies. Replacement-product choices require native update access.
Read availability never authorizes a merge, amendment, refund or reconciliation.
Provider previews retain unavailable/unsupported states and do not invent a
payment. Payment event reads accept the native bounded cursor for older pages.

The disposable native-router fixture verifies permitted data, restricted product
scopes, denied external users, action/page permission changes, existing unsupported
platform/provider refusals and unchanged business records with MCP writes disabled.
It does not claim successful live Stripe/Ecwid pagination or execute a refund.

The safety layer distinguishes the required numeric `PaymentMethod.id` catalog
foreign key from provider payment credentials. Only the exact `paymentMethodId`
key (including its snake-case spelling) with a positive PostgreSQL INTEGER value
is preserved in business bodies/results. Strings, provider-prefixed keys, invalid
IDs, card credentials and credential-bearing URLs remain protected. Native input
schemas and foreign-key validation still apply.

### Reviewed staff and guide assignments

`schedules.assign_staff` is a manager-only action using the scheduling page, builder view/create permissions and the normal assignment API. A preview is limited to one existing, unpublished week and includes the exact people, roles, dates, times and existing assignments. `SCHED_ASSIGNMENT_REVIEW_LIMIT` is a live Control Panel limit (default 100, maximum 1,000). Neither preview nor execution publishes a schedule or notifies staff.

Execution compares the reviewed source digest inside the assignment transaction, with parent and row locks covering the week, staff, shifts, assignments, role definitions, availability and relevant templates. It retains the normal active-profile, role, volunteer-stay, overlap, availability and slot validations. Assignment and override audit records share the transaction; a rejected row rolls back the complete batch. Existing slot counts deduplicate persisted and in-batch assignment IDs. The separate real PostgreSQL API test also verifies that parent foreign-key locks fence a newly inserted availability record.

This is creation of a reviewed assignment batch. Atomic reassignment, removal, schedule publication/reopening, notification delivery and verified recovery of unknown assignment outcomes remain separate pending workflows. Do not describe two independent operations as an atomic reassignment.

### Reviewed shift change requests

The four `schedules.*_change_request` actions cover creation (swap, takeover and drop), the affected participant's accept/decline response, participant cancellation, and a different manager's approve/deny decision. Each uses the existing scheduling page and swap module view plus create/update permissions. Actor identities come from authentication; a tool cannot supply requester, participant or manager identities. Existing active/stay/role/overlap restrictions and consent transitions remain enforced.

Read-only review endpoints plan the same workflow without inserting a request, modifying a roster or dispatching notifications. The immutable preview shows current and original assignments, names, local departure times, timezone, status transitions and stored manager role-bundle policies. Reviewed execution locks relevant source rows and compares the source digest inside a serializable business transaction. Audit records for reviewed mutations are in that transaction. Existing normal UI calls retain their prior transaction and audit behaviour.

Manager approval preserves assignment identities for swaps/takeovers, applies the saved task and salary bundle policy, and synchronizes event task owners on their original dates. An approved drop removes only the requested assignment. The normal post-commit notifications and approval acknowledgements still run; the action result does not establish their delivery. Uncertain actions must not be repeated automatically; verified capability-specific recovery receipts remain pending.

Discovery returns compiled capability schemas. A read cannot become an arbitrary URL or HTTP-method proxy. A write creates an encrypted immutable preview and a durable idempotency record. The person approves the exact preview in their own account; approval is not an MCP capability. Execution rechecks source, request and capability versions. Existing service validation, object scope and transactions still run.

One internal delegation binds the exact actor, grant, resource, method, path and body. It cannot authorize another request, and the token is never returned to the client. A mutation's delegation is unique to its operation. A repeated execute call returns the existing result rather than another attempt. The duplicate-intent guard also works across the same person's connections.

Timeout, lost response or unexpected failure after an attempt begins means `unknown`, not failure or rollback. The five-minute default maintenance interval also marks abandoned `running` actions as unknown after the configured threshold. It never retries the business action or calls a provider. A genuine late response from that same attempt can still record its result. Investigate existing application/provider audit history, using the operation and error references. Recovery must use a capability-specific verified result; do not mark a send, payment or post unsuccessful merely because it was not immediately visible.

### Verified database-action recovery

The twelve Add-Ons, Venues, Payment Methods and Product Types create/update/delete
capabilities also write an encrypted outcome receipt in the same transaction as
the native catalog edit. Their recovered results retain the existing API's record
arrays (201/200) and empty deletion response (204). Record revisions remain
mandatory for delegated updates and deletions, with the source row locked until
the receipt commits. Ordinary UI requests retain their API behavior and do not
manufacture MCP receipts. A receipt failure rolls back the edit; missing evidence
leaves the operation uncertain and never authorizes replay. Native validation,
foreign-key behavior and page/module/account boundaries remain authoritative.

The isolated catalog fixture loses acknowledgements after all twelve business
commits, recovers each without repeating its mutation, and proves rollback on
receipt failure for each action in each catalog. It also checks in-flight
operation/source locks and the normal UI response. These reliability checks do
not establish complete catalog lifecycle or destructive-dependency preview
coverage; those audit rows remain pending their own verification.

Currency capabilities cover filtered lists, exact ISO-code details, inline CSV,
active form choices, paginated rate history, deletion impact and reviewed
create/update/delete. Currencies uses the existing Product Prices settings page
and administrator policy; active options retain the Finance/Product Prices form
access and native account boundaries. No new role grants are added.

A currency and its manual rate history now commit atomically for both native UI
and MCP writes. Delegated actions also commit an encrypted business receipt.
Stored six-decimal rate changes, including a one-unit change at the last decimal,
record history; PLN remains 1. Unspecified fields survive MCP edits. Rates are
manual values for existing business calculations, not a live market-rate feed or
a conversion of historical bookings/payments.

Deletion previews disclose the exact cascading rate-history count and restricting
finance-account/product-price counts. PLN and referenced currencies remain
blocked. A delegated deletion rechecks both the record revision and dependency
snapshot under the parent lock. Recovery proves the committed result without
deleting again; it cannot recreate deleted history. History pages expose
hasMore/nextOffset instead of silently stopping at the newest 200 entries.

The disposable PostgreSQL fixture uses the native cascade/restrict constraints,
tests all three lost-response recoveries and receipt-failure rollback, preserves
native UI response shapes, verifies six-decimal rate history, checks permissions
and rejects record/dependency races. No production currency/rate is a test.

`schedules.assign_staff` stores an encrypted receipt, request binding and outcome hash in the same transaction as the staff assignments and audit records. A receipt can only be written with an attested, consumed internal delegation context; a supplied operation identifier, request header or body cannot create that context. The business transaction locks its operation row before mutation. Normal UI requests retain their existing call shape and do not manufacture MCP receipts.

`omnilodge_recover` checks the same active connection, account, company, approved operation and current capability permissions, then reconciles only supported committed receipts. A verified receipt can recover a lost successful API response without running the assignment workflow again. An in-flight transaction returns immediately as in-flight. Missing, mismatched, unsupported or unverifiable evidence never establishes rollback or authorizes another attempt. The original error reference and independent audit history remain available.

Receipt adapters cover internal staff assignments, queued saved-template emails, event wristband assignment/release, incoming-staff follow-up reassignment, unpaid bank-transfer booking creation and reviewed counter creation/opening database commits. A queued-email receipt does not prove provider delivery. These adapters do not claim a charge, public-post or provider rollback outcome. Other capabilities remain under their own pending recovery requirements. Receipt history is retained, and the migration refuses destructive rollback when receipts exist.

## Reviewed wristband releases and recovery

`counters.release_event_route` reviews the existing reservation, colour,
departure, guest count and reason. A manager must explicitly confirm that no
wristbands remain with the guests. The existing API refuses release while any
guests remain checked in and rechecks the current assignment revision under the
shared event lock. Cancelled or moved bookings retain their capacity until this
explicit release; cancellation itself never recycles issued wristbands.

Both assignment and release record the successful API outcome in the same
transaction as routing history. Receipt failure rolls back the routing change.
An acknowledged or recovered result proves only the wristband reservation state,
not attendance, actual band handover or a customer notification. Recovery never
repeats either workflow. Normal reservation checks keep their existing API call
shape and do not manufacture MCP receipts. Coco capacity is still shared across
departures and whole reservations stay together. The 17:00 group has its one
configured colour; 19:30 uses Yellow for Coco and Pink for Aura.

The real PostgreSQL fixture uses synthetic bookings and normal authenticated
counter routes. It verifies whole-booking capacity, protected early places,
colour selection, permission boundaries, confirmation, checked-in refusal,
atomic history/receipt rollback and recovery after a lost response. It creates
no production bookings, attendance records, staff shifts or messages.

`counters.event_overview` also returns the configured per-departure colour names,
hex values and fixed-route mapping before any counter is created. This is a read
of current configuration; it neither assigns a route nor promises a capacity
reservation. Shared-event product permissions still apply to the entire result.

## Maintenance, monitoring and retention

`MCP_MAINTENANCE_INTERVAL_MINUTES`, `MCP_STALE_OPERATION_MINUTES` and `MCP_AUTH_RETENTION_DAYS` live in the existing Control Panel. A fixed UTC minute heartbeat rereads these values; changing them does not require restart. The heartbeat is scheduler infrastructure, not an alternative settings store. `DISABLE_BACKGROUND_JOBS=true` suppresses it in isolated local verification.

Maintenance uses a database advisory lock and bounded batches of 1,000. It records expired approvals, detects interrupted actions and removes expired authorization requests/delegations/tokens. Consumed refresh-token evidence is retained while its grant is active. Business operations, connections and audit history are not deleted by authentication cleanup. Its audit counts contain no token material. Application logs report a maintenance failure without credentials or customer content.

Monitor unknown/running outcomes, grant expiration/revocation, denied operations and maintenance errors. Changing role/account status or suspending MCP affects subsequent requests. Disabling writes does not grant, alter or remove normal application permissions. Retain the protected production read connector and its independent restrictions.

## Release and recovery

The host accepts an explicit UI-server runtime file list. Public MCP metadata forwarding lives in the existing `reportingSecurity.js` runtime module. A helper merely being present in the repository does not ship it. Packaging now parses every shipped UI-server module with Node's static ESM parser and verifies that relative imports/reexports resolve inside the actual payload. It neither links nor executes that source. Dynamic runtime imports and external package resolution still require their own runtime verification. Adding a new fixed runtime path also requires a reviewed host-policy upgrade; do not broaden the host policy or copy files into a live release to repair a missing helper.

1. Complete missing capability and UI mappings, schemas and provider verification; regenerate audit and classification with an explicit developer review.
2. Run the required backend/UI checks, complete unit suites, fresh PostgreSQL 16/17 protocol/action/maintenance tests, parser/classification tests and any affected runtime/release tests.
3. Use a same-repository `codex/*` PR and all required prospective-merge checks. Deploy only the immutable trusted-master release through managed production deployment. Never build on the production host or copy generated output into source control.
4. Verify the exact public backend/UI release identity and expected migration state. Enable MCP and writes separately only for the verified deployment/configuration and allowed client.
5. Complete actual ChatGPT acceptance, including denied cross-account/product access, source-change rejection, disconnect and uncertain-outcome handling. Static schemas and SDK tests are not live ChatGPT evidence.

Emergency suspension uses `MCP_INTEGRATION_ENABLED=false` or the separate write switch. Preserve state while investigating; no automatic replay is part of recovery. The migration refuses rollback if connection, operation or audit history exists. Database restore and host rollback remain in the separately authorized management workflow, never an AI SQL/shell capability.

## Finance read capabilities

Finance adapters use the existing `/api/finance` controllers through single-use
delegation. They retain the Finance page, finance-role restrictions, separate
transaction/recurring/report view permissions and the existing product-scoped
API boundary. A scoped account can use its restricted report; it cannot read
company bank accounts or the unrestricted ledger. Discovery is not authorization.

Reports accept `startMonth` and `endMonth` in `YYYY-MM` format because the existing
ledger report uses whole calendar months. `MCP_REPORT_MAX_MONTHS` in Control Panel
limits each request (default 24); changes refresh on the next authenticated
operation. Longer ranges fail explicitly. These are finance-ledger figures, not
combined booking revenue, and amounts retain each handler's units and currency.

Directory `active=true` means active-only; omitting it includes archived records.
The legacy directory handler does not support inactive-only, so the contract
rejects `active=false`. Directory search suggestions return at most 25 results.
Finance Files exposes only the existing latest-50 metadata view; downloading and
uploading documents need their own file adapters. Refund reads always send an
explicit result cap and never issue a refund. `has_more` is the existing cap
indicator, not a verified exact count of remaining records.

Local verification: `mcpFinanceContracts.test.ts` checks every compiled binding,
strict input rejection, report calendar boundaries, section guards and provider
result caps. `integration-tests/mcp-finance.test.mjs` uses real OAuth grants and
Finance API middleware/controllers in a fresh disposable PostgreSQL database to
verify pagination, permission revocation, redaction, product-scoped reporting and
absence of business writes. This does not claim live ChatGPT acceptance or
coverage of Finance write workflows.

## Message Center reads and reviewed individual email

Retained conversation, ingestion, delivery, group, automation and invitation reads
use the existing company-wide Message Center permission boundary. They do not
mark messages read, change opt-in, import Gmail history or refresh Meta inboxes.
Provider refresh, files, replies, broadcasts and automation mutation still need
their corresponding reviewed adapters; the new reads are not those workflows.

`messages.preview_saved_email` renders one active saved template for one actual
booking without a campaign or provider send. The tool input cannot contain React
source. `messages.send_saved_email` prepares an immutable review showing the real
recipient, subject, rendered message and optional existing booking QR. The
browser preview uses an isolated sandbox and a policy blocking external resources
and scripts. Human approval remains separate from execution.

`includeBookingQr` is optional and defaults to false. When enabled, the existing
platform-specific QR policy generates the image locally. Preview and submission
check the same rendered hash; a PNG with a verified digest is frozen in the
encrypted campaign and sent as a related inline MIME attachment. Nothing is
uploaded to Meta. This does not change WhatsApp reminders or their scheduling.

The reviewed queue transaction locks/rechecks the booking, contact, product and
saved-template snapshots and stores the queue result receipt in the same commit.
Normal UI requests retain their previous call shape and do not manufacture MCP
receipts. A recovered result proves **queued**, never sent/delivered/read. The
existing queue retains its provider restrictions, unique message identity and
non-retry behaviour for ambiguous sends.

For capabilities with a compiled business-intent projection, `input_hash` stores
that intent while the encrypted canonical input binds exact idempotency-key
reuse. The saved-email intent includes the normalized recipient, account, booking
and rendered-content hash, excluding generated dispatch IDs and internal labels.
Changing only those IDs/labels cannot bypass pending/unknown or recent-completion
duplicate protection. Existing capabilities keep their prior complete-input hash.

Local verification uses synthetic bookings, actual OAuth and Message Center API
middleware, local QR generation and a simulated lost acknowledgement after queue
commit. It checks read access, immediate permission revocation, source races,
duplicate identities, exact approval, unchanged read state and receipt recovery.
Provider sends and background jobs remain disabled in that fixture.

## Retained reviews and staff credit reads

`reviews.archive`, `reviews.trends`, `reviews.month_lock` and
`reviews.credit_summary` use the normal review archive routes. Every request
requires the Reviews page and review-counter-management view permission; the
normal API also denies external portal and product-scoped accounts from these
company-wide records. An ordinary internal reader with these permissions does
not need administrator privileges.

Archive pagination is explicit (page and pageSize), and text search preserves
the saved Civitatis language variants. A platform slug may be a configured custom
source. Deleted review references, manual categories, shared staff credit and
existing month locks keep their normal semantics. These reads do not refresh
providers, start sync runs, assign reviews, mark deletions, lock months or settle
payouts. Review comments and raw provider text remain untrusted data.

Credit-summary dates use the existing Warsaw attribution. Its separate
trendSnapshots context still covers the API's recent 90 days; it is not a second
filter of the selected credit period. Daily trend source totals and archive
fallbacks remain distinguishable; an unavailable provider total stays null.

Local real-PostgreSQL verification uses actual OAuth, middleware and review
controllers with synthetic data. It checks pagination, language-variant search,
custom sources, shared/manual/deleted credit, lock reads, credential redaction,
immediate permission revocation and unchanged review/assignment/snapshot records.
It does not claim a new provider sync or live ChatGPT acceptance.

## Search Console reads

`search_console.properties`, `search_console.performance`,
`search_console.actions` and `search_console.inspect_url` reuse the existing
Search Console controllers and services. They require the Search Console page
and the API's administrator, owner or manager role. The normal external-portal
and product-scope boundaries still run; granting a menu permission alone cannot
open company-wide reports. There is no separate Search Console module grant in
the existing page, so the adapter does not invent one.

Performance preserves the independent native summary, identical summary/detail
filters, lookahead pagination, Pacific reporting dates, retained-history
warnings and live Control Panel page-size limit. Follow coverage.nextStartRow
when hasMore is true. Historic requested dates remain visible with coverage
warnings. Detail-row totals must not replace the independently requested summary.

URL Inspection uses Google's read-only index-inspection API via the existing
POST controller. It consumes inspection quota but does not request indexing or
fetch the supplied page directly. SEO action history is retained data only;
creating an action and paid SERP analysis are separate pending write workflows.
Neither this adapter nor its tests change Google settings, advertising or website
content.

The isolated PostgreSQL fixture uses real OAuth, middleware, controllers,
reporting logic and configuration refresh with a fake Google client and
synthetic data. It verifies permissions and immediate revocation, provider
denial, pagination, independent summary, live limits, historical warnings,
inspection and unchanged business history. This does not establish a real
Google request or ChatGPT connection.

## Read-only counter snapshots

`counters.list` lists existing counter metadata for one explicit experience date,
including each saved departure and manager. `counters.snapshot` reads a specific
counter registry's metrics, derived attendance summary, staff and configuration.
Both retain the Counters page permission and normal API account/product boundaries.
They do not allocate wristbands or change attendance, payments or counter status.

The normal staff registry payload builder can submit a did-not-operate report
and synchronize task waivers when a finalized empty counter is opened. MCP
snapshots use a dedicated read-only API/service path that omits that side effect.
The existing staff calls retain their prior behaviour. This is a fixed read-only
contract, not an administrator-configurable switch.

The real PostgreSQL fixture uses actual OAuth, middleware and counter services
with synthetic 17:00/19:30 counters. It verifies the date list, metrics and staff,
finalized-empty snapshot, page revocation, denied external/product-scoped
requests and unchanged counter, attendance, night-report, staff-entry and task
records. A separate service regression test preserves the normal staff payload
behaviour. These checks do not create production counters or reports.

## Task Planner retained-data reads

`tasks.stationary` reads the existing follow-up list with zero-based pages of 50
tasks and an inclusive date range of at most 94 days. Status counts cover the
whole selected range, not just the current page. Managers retain their normal
company-wide view; assistant managers see their own and unassigned stationary
tasks. Detailed rule configuration stays administrator/owner-only, and diagnostics
retain the API's manager boundary. Company-wide Task Planner APIs remain denied
to external-portal and product-scoped accounts under the existing middleware.

`tasks.assignments` reads saved template assignments, including inactive entries,
under the API's administrator/owner/manager restriction. The read-only
`tasks.stationary_reassignment_options` provides current date/owner/source revision
and active approved person choices. It additionally requires the existing module
update permission used by the reassignment form. Neither operation reassigns a
task, changes its date or modifies its source booking or schedule.

These reads do not synchronize queues, retry failures, create logs, complete or
waive tasks, generate a schedule or send messages. Mutations need their separate
reviewed adapters and do not become available through a read's input fields.
The real PostgreSQL fixture uses the actual task-automation migrations, OAuth,
middleware and controllers. It verifies a multi-page retained task cohort,
independent counts, assistant-manager visibility, current module/page revocation,
assignment choices and unchanged task, queue, assignment and log history.

## Reviewed incoming-staff task reassignment

`tasks.reassign_staff_followup` changes the person and/or date of one pending
incoming-staff approval task. It retains the existing Task Planner page,
view/update module permissions, manager role and company-wide scope. It requires
an active standard template explicitly included by the enabled staff rule, the
current staff approval and an active approved target person. Booking follow-ups,
completed/waived dashboard tasks and stale source/manual dates are refused.

The preview displays the source person and approval, template configuration,
current responsibility/date and evidence count/points without exposing private
evidence paths. It discloses creation of a dashboard log if one does not yet
exist. Human approval binds the exact review hash and reason. The controller
rechecks the same source inside its business transaction with shared locks on
configuration, people, staff profile, approval and template, followed by task/log
row locks. Saved automation rules and Task Planner timezone are required so
configuration changes cannot race a missing-row fallback. Transactional snapshots
use the existing configuration service and never reveal secrets or change caches.

An existing dashboard log keeps its evidence and points. This action records a
manual person override rather than changing the schedule. Changing the date adds
a manual date override; leaving the date unchanged preserves its existing policy
and a missed dashboard status. It does not complete a task or send email/WhatsApp;
normal Task Planner push reminders may notify the new assignee.

The task change, dashboard log, native audit and fifth supported transactional
business-receipt adapter commit together. Lost acknowledgement recovery checks
that receipt without replaying the change; no receipt leaves an uncertain action
unresolved. Receipt failure rolls back the task/log/audit transaction. Ordinary
non-MCP task actions retain their prior response and behaviour.

The disposable PostgreSQL fixture uses real migrations, OAuth, middleware,
controllers and foreign keys with outbound jobs disabled. It verifies source
races, live permission revocation, actual lock fencing and compatible FK checks,
evidence/points preservation, pending/missed semantics, idempotency, uncertain
response recovery and receipt-failure rollback. It creates no production staff
tasks or assignments and is not real ChatGPT approval evidence.

## Channel Numbers retained reports

`channel_numbers.summary`, `channel_numbers.report` and `channel_numbers.details`
reuse the existing Channel Numbers APIs and require its page permission. Normal
API middleware still denies external-portal and product-scoped accounts from
these company-wide records. No extra administrator role is invented for an
internal user who already has the report page.

Summary dates are explicit and inclusive. The report's trend is different: it
contains the full year containing the selected end date and the previous year,
including dates outside the selected summary range. The bootstrap's unrelated
finance form catalogs are omitted. Product metadata is returned with the summary;
the summary is not silently filtered to one product. Detail rows support the
native channel/product/metric filters; explicit null product selects unassigned
product rows. Add-on metrics need the exact key from returned metadata. Photos
and other non-people extras retain the service's existing guest-count semantics.

These are retained report reads. They do not reconcile counters, create cash
collection logs, change attendance, save snapshots or write ledger records.
The disposable PostgreSQL fixture uses real OAuth, middleware, models and report
controllers/services, checking independent summary/full-year trend scopes,
product/null-product and add-on drill-downs, page revocation, external/product
boundaries, credential exclusion and unchanged business history.

## Venue Numbers read-only reports

`venue_numbers.summary` uses a dedicated summary-snapshot API. The existing
monthly summary computes and persists venue ledger balances when eligible; the
snapshot computes the same opening/due/paid/closing values and collection context
without the persistence step. Existing staff summary calls retain their ledger
behaviour. This is a fixed read contract, not a configurable permission bypass.

`venue_numbers.night_reports` reads the existing Night Reports table for explicit
inclusive dates, status, counter and leader filters. It omits unrelated finance,
counter and manager form catalogs. The shared controller's date predicate now
recognizes Sequelize's symbol keys, fixing the native table's previously ignored
date bounds as well as the MCP read. The summary and table keep their distinct
underlying scope and report semantics. Both operations require the Venue Numbers
page and normal company-wide API boundaries.

The combined disposable PostgreSQL fixture verifies actual report/table values,
date and row filters, access revocation and unchanged ledger/report/counter
history. A controller regression test checks equal canonical summary values
while native persistence remains enabled and snapshot persistence stays disabled.
No venue payment, report submission, task waiver or production record is created.

## Saved Message Center groups and local unread markers

`messages.recipient_group` reads a saved email/WhatsApp selection and its linked
dispatch count. `messages.audience_preview` evaluates the existing booking
criteria, deduplication and exclusion policy without saving a group, sending a
message or changing consent. Saved groups are filter definitions, not frozen
contact lists or WhatsApp group chats. All reads and writes keep the native
company-wide inbox, page and action permissions; external and product-scoped
accounts remain denied even when their page permission is enabled.

`messages.create_recipient_group`, `messages.update_recipient_group` and
`messages.delete_recipient_group` require the connected user's exact human
approval. Updates replace the supplied name and complete criteria, preserving
the channel. Deletion displays the number of existing campaign references that
will be set to null. Existing campaigns retain their own criteria, payloads,
recipients, delivery history and states. Deleting a group does not cancel a
queued broadcast, remove a customer or change opt-in/opt-out status.

Group changes bind a source fingerprint and hold the group row lock through
native before/after audit and transactional receipt commit. FK insertion and
deletion therefore cannot silently detach a campaign absent from the reviewed
dependency count. A stale selection/dependency count requires a new preview.
The fingerprint binds the actual referenced dispatch IDs, so exchanging one
reference for another while keeping the same count also invalidates approval.
Referenced dispatch rows are locked with the group until commit.
Ordinary UI actions use the same service and keep their native JSON responses;
they do not fabricate MCP receipts. Group deletion in the UI remains idempotent
when the group is already absent.

`messages.read_state` and `messages.mark_read` address only the authenticated
user's local unread marker. The reviewed action requires app:write but the same
native view permission as the UI; it does not invent an update-permission gate.
It never calls the provider's read-receipt API. A later incoming message changes
the business intent and permits a new legitimate read action; an unchanged
conversation does not bypass duplicate-action protection. The conversation row
remains locked through marker, audit and receipt commit, and incoming changes
after preview are refused. The guard includes the incoming-message count, so
two provider messages with the same timestamp are still distinguished.

All four mutations have atomic business receipts. Lost acknowledgements recover
the verified committed result without repeating the action. Missing receipts
leave an uncertain result unresolved, and receipt/audit failures roll back the
business change. The disposable native-router PostgreSQL fixture verifies these
boundaries, per-user unread state, source and dependency races, row-lock fencing,
permission revocation and UI compatibility with outbound jobs disabled. It is
not proof of a production write or real ChatGPT approval.

`messages.campaigns` and `messages.campaign` retain their existing tool identities
and now document their native pagination and 5000-recipient detail limit.
`messages.whatsapp_usage` follows the existing Meta analytics and NBP reporting
cache policy; a stale cache can fetch reporting data. This does not update the
finance exchange-rate ledger, change a template or send a message. Provider
availability and estimated costs must not be presented as a billing invoice.

`messages.dispatch_action_preview` reads the exact saved message, audience and
current queued/in-flight/delivered/failed/unknown states. Reviewed
`messages.pause_dispatch`, `messages.resume_dispatch` and
`messages.cancel_dispatch` retain the native update permission, hold the queue
worker's claim lock, and commit native audit and receipt with the state change.
The source fingerprint includes all retained recipient rows and timestamps;
changes after approval require a new review. A pause or cancel can stop future
claims but cannot recall a message already in flight. Resume only permits
remaining queued rows to be claimed under normal sender/provider/consent checks;
unknown and failed outcomes are never reset or retried. Finished campaigns are
refused. These receipts prove queue control, not delivery, recall or customer
receipt. The fixture covers all three lost acknowledgements, atomic receipt
failure, changed recipient states and the actual worker advisory-lock fence.

## Partner portal native reads

Fourteen typed read contracts cover the native company list, selected partner
overview, integration booking list/detail, combined sales report, settlement
statements, monthly payment history, tracking links/destinations, notifications,
payment details, sales-page configuration, Connect readiness and internal audit
activity. They reuse the existing Partners page and native object/membership,
role and feature gates. An upgraded affiliate retains those same boundaries;
the role label does not grant another company's data.

External partner users receive the native redacted customer and revenue view.
Only internal management may use the native read-only partner-preview flags;
these do not impersonate another actor or authorize a write. Internal activity
remains unavailable to external members and previews. Tracking links require an
explicitly enabled company login. Owners/developers need the existing integration
feature enabled; agent membership alone does not grant integration access.

Sales reports use native sale/report dates, not experience dates. Table search,
sort and pagination do not silently shrink the trend. Currency groups stay
separate. Outgoing payment history requires a commission month and includes
payments covering that month even when paid later; its 25-row pagination is
distinct from settlement statements. Invoice entries are metadata, not files.
Missing notification preferences return defaults without creating preferences
or sending email. Connect status can read an already-linked Stripe account but
does not create accounts, onboarding links, transfers or payments.

Disposable PostgreSQL verification exercises actual OAuth and native routes,
including two companies, admin/manager/owner/developer/agent and upgraded
affiliate access, product-scoped non-members, preview redaction, customer-name
search privacy, feature gates, later-payment pagination, permission revocation
and unchanged booking/payment/notification records with MCP writes disabled.
It does not qualify live positive Stripe calls, downloadable files or the
remaining Partner mutations. Booking, payment, agreement, membership, package,
integration credential and file workflows remain explicitly pending.

## Reviewed Partner portal settings

Three reviewed mutations cover per-login email notifications, owner/internal
payment details and booking-page appearance/saved variants. All use the native
Partners page, role, membership and feature gates. Native UI calls reuse the
same transactions and return their normal JSON. An MCP request cannot submit an
actor, partner preview, integration credential or unrestricted field map.

`partners.update_notifications` reviews the target login, actual delivery email,
current preferences and affected pending-email count. External members can only
select themselves. Newly enabled kinds start at the save time without historical
backfill. Disabling skips only pending rows; sending, failed and unknown outcomes
are preserved. The preference, account email and exact pending IDs/kinds are
bound to the preview. Commit locks the same preference-before-pending order as
the worker, so changed queues require a fresh review and new FK inserts wait.

`partners.update_payment_details` preserves unsupplied identity and banking
fields, applies native IBAN/SWIFT checks and binds the billing-detail version.
It records preferences only. It never transfers money, changes commission,
generates an invoice or alters an earlier payment's billing snapshot. VAT remains
inside the agreed gross value. Owners and internal management retain their
native access; agent/developer membership does not grant bank-detail access.

`partners.save_sales_page` patches supplied defaults and optionally replaces the
complete saved booking-page variant list. Preview explicitly shows removed
variants; removing/disabling a variant makes that link unavailable. Existing
variant IDs/codes are preserved. New MCP variants require stable UUID draft IDs
and receive deterministic native-length public link codes, so fresh-preview
validation and recovery do not create another variant. The native UI continues
to generate its own IDs/codes; ordinary callers cannot enable this MCP identity
adapter. These are public booking-page variants, not API credentials or affiliate
tracking assignments. Native approved-product and integrations gates still apply.
The preview also discloses an active partner event webhook's origin. Its exact
configuration/signing-key revision is bound without exposing credentials. The
save locks existing webhook rows and the parent FK boundary; destination or key
changes require another preview. Native event-webhook queuing commits with the
change and receipt. Recovery does not repeat that enqueue, and the receipt does
not claim remote webhook delivery. Customer email/WhatsApp sends are not created.
Complete-form replacements containing credential masking markers require the
native settings form; an undisclosed value is never overwritten by a marker.

Each adapter locks the partner/current membership, rechecks applicable mutable
authority and commits its before/after native audit and business receipt together.
The route also records its authenticated account role and product-scope identity.
The transaction rechecks that identity after locking the actor, active role and
existing scope rows, before locking the partner and current membership. Interactive
native UI calls use the same user-before-partner order as native tracking activation,
affiliate upgrades and payouts. Actor and target-user rows are locked in sorted ID
order with `FOR NO KEY UPDATE`: account changes remain blocked while native audit
and created-by foreign-key checks can acquire their compatible key-share locks.
Role FK locks still fence new scope rows through commit. A cached
administrator flag cannot survive an in-flight account demotion, role change,
deactivation or scope restriction. Native UI response and permission contracts stay
unchanged. Disposable tests include concurrent native tracking activation with both
owner and internal-management MCP saves, using the real audit-actor foreign key.
Lost acknowledgements recover an attested result without replay. Receipt or
native-audit failure rolls back the setting change. Missing receipts remain
uncertain and are not retried. Disposable native-router verification includes
all three adapters, concurrent source/queue changes, held operation/partner/
membership/preference locks, queue FK insertion, permission revocation, per-user
and upgraded-affiliate access, native UI compatibility and unchanged bookings,
payments and uncertain/in-flight deliveries. This is not live write acceptance;
other Partner booking, settlement, package, membership, file and credential
lifecycles remain pending in the full application goal.

Partner settings also declare an independent stored-action authority check.
Returning a saved preview/result, browser review, approval, execution, recovery
and exact idempotency-key reuse all recheck current native company membership,
field-level role, notification-recipient and integration-feature access. This
check does not rerun the old business preview or require that a completed action
remain executable. A former owner cannot retrieve an old bank-settings snapshot
after demotion merely because the Partners page remains visible. Removing one
company membership cannot expose its saved snapshots through another membership.
Restored legitimate access permits history reads again without replaying a write.
All stored write actions additionally recheck the current native external-portal,
restricted-reviewer and product-scope API boundaries before returning data. A
page/module grant cannot retain a company-wide inbox or setting snapshot after
the account becomes restricted. Product-scoped actions require native passthrough
policy and an explicit current-record adapter; a new adapter cannot silently
fall back to company-wide history. These checks do not call provider APIs or
rerun business eligibility.

Current writer authority classifications are:

| Family | Retained-data authority |
| --- | --- |
| Catalog, currencies, Control Panel and enquiries | Current page/module/action/role plus native company-wide API isolation |
| Message Center, schedules assignment, staff follow-up tasks and event/counter management | Current page/module/action/role plus native company-wide API isolation |
| Prepared links and bank-transfer creation | Current page/module/action/role plus native company-wide API isolation; no caller-selected identity |
| Participant shift changes | Current page/module/action/manager requirements where applicable and native API isolation; the originating actor and immutable participant identities stay bound to the saved action |
| Local booking amendment/cancellation | Current native booking-management role and current booking, original snapshot product and proposed target product access; channel/status execution eligibility is separate |
| Partner settings | Current native exact-company/member/field/recipient/feature access, including product-restricted membership handling |

The native PostgreSQL regressions cover all saved-data entry points after product
scope, external/reviewer-role or management-role changes without removing page
and module grants. They also cover source/target booking-product access changes,
restored legitimate access and history reads when a source is already cancelled.
No booking action or customer send is executed by those history checks. Other
business lifecycles, provider recovery adapters, data-retention policies and the
wider full application acceptance goal remain separate work.

## Partner package configuration

`partners.package_preview` is a pure native-owner/configuration preview.
`partners.save_package` creates, replaces, archives or restores one exact partner
package after human approval. A stable UUID draft identifies a new package;
existing packages retain their IDs and generated codes. There is no hard-delete
adapter because the native package workflow has no such lifecycle. Retired
referral-voucher records cannot be overwritten by this adapter.

Packages group approved experiences, their order, quantity metadata and optional
configured times. Customers still select actual dates and guest counts, and the
normal booking quote determines current prices and availability. These actions
create no fixed package price, discount code, customer booking, charge, refund or
customer message. Archiving leaves existing booking/order/payment records intact.

The preview binds the current company, agreement, offering and configured event
webhook revision. The mutation shares the native UI service, locks current
authority and source rows, and commits the before/after event, optional existing
webhook queue record and verified business receipt together. A lost response
recovers the committed result without creating another offering or event. A
missing receipt stays uncertain. A source change or an unchanged replacement is
refused rather than generating an unnecessary update event.

Only an owner or internal company manager with the existing packages capability
can manage packages. Integration destination metadata remains hidden from package
owners without integration access. If an old saved preview contained such
metadata, its history also requires current integration access; a preview that
never contained it does not gain that extra requirement. Native UI callers retain
their ordinary generated identities and do not manufacture MCP receipts.

The disposable native fixture covers stable creation, replacement, archive and
restore, source and webhook races, lost acknowledgements, audit/receipt rollback,
company/role/feature/voucher boundaries, retained-data authority, account demotion
during the actual transaction, native UI compatibility and unchanged bookings,
payments and notifications. Provider delivery and a live human-approved write
remain separate acceptance work.

## Partner company, agreement and team administration

Native company-wide managers can preview and enable an existing Channel as a
partner company, update every agreement field, suspend/reactivate a company and
add/change/deactivate/restore one existing login's team membership. External
partner owners, developers, agents and product-restricted users remain outside
the native company-administration boundary. Member changes do not create or
approve logins, change their account types/passwords or upgrade affiliates.

Creation uses a stable draft identity and the native approved-product checks.
It does not create memberships, bookings, API credentials or outgoing messages.
Agreement changes retain the native effective-history event shape used by
affiliate commissions; saved booking snapshots and past transfers are untouched.
Team changes resolve a user ID or exact email to the reviewed immutable user ID.
The target's current account and membership state are rechecked at commit.

All three reviewed mutations share the native route services and lock current
account/role/scope identity, source rows and applicable event-webhook revision.
Their audit events, configured webhook queue entries and business receipts commit
together. Recovery attests the committed result instead of creating another
company, agreement event or membership. An uncertain result without a receipt is
not retried. Stored previews/results require current company-wide administration
authority even after a completed action is no longer executable.

The native PostgreSQL fixture covers read-only previews, normalized defaults and
all agreement fields, exact user resolution, native effective affiliate history,
duplicate creation, lost acknowledgements, stale channel/user/webhook revisions,
in-flight account demotion, stored-data access revocation/restoration, native UI
compatibility and transaction rollback. Its injected audit and receipt failures
must leave business rows, event queues and receipts unchanged. No production
business/provider mutation is claimed by this local verification.

## Partner tracking eligibility and tag checks

`partners.tracking_activation_preview` validates an exact existing login and
partner company without writing an association or event. `partners.enable_tracking`
uses that preview for human-approved activation under native company-wide
administration. It requires an active, approved Partner/Affiliate login with an
active owner/agent membership in the selected active company. Existing attribution
to another company cannot be transferred. External partner owners, developers,
agents, API credentials, previews and product-restricted management accounts do
not acquire company-administration authority.

Activation preserves the same login/account type, earlier attribution and saved
booking/payment records. The durable association makes the existing partner portal
the login's destination and applies the native agreement from its effective time.
It does not create an actual tracking URL, invite a user or pay commission. The
native event, any configured existing webhook queue entry and recovery receipt
commit atomically. The receipt proves that database commit, not webhook delivery.
A lost response recovers the association without another event. Missing receipts
remain uncertain, and a new idempotency key cannot retry the same uncertain intent.

Account/role/scope identity, target account and target role are locked before the
partner. Membership, existing attribution and exact agreement/webhook revisions
are checked under the transaction. This preserves the user-before-partner order
and prevents a target-role/partner cycle with another owner's settings save.
Retained activation previews and outcomes require current company-wide management
access on every stored-data entry point, independently of execution eligibility.

`partners.check_tracking_link` is a pure native availability/hint check for one
source/medium/campaign combination. It preserves current enabled-account and own-
link boundaries and hides other affiliates' identities, even for an administrator
using the partner projection. A check does not reserve tags or save a link.
Affiliate upgrades, binary photo downloads and remaining Partner payment/booking/
integration workflows are still separate work.

## Reviewed Partner tracking-link saves

`partners.tracking_link_preview` validates a new or edited link and renders the
exact URL without saving. `partners.save_tracking_link` uses the same native
affiliate assignment service after human review. External owners/agents manage
only their own enabled login; company-wide managers can choose an active enabled
member. Existing link ID/version or a stable new UUID draft ID is required.
Approved website origins, tag conflicts and the native rule that tags with
matching bookings cannot change are preserved. Ownership and the earlier
attribution start time cannot be transferred. New links start at commit time.

Configuration serialization fences both assignments and approved destinations.
The delegated transaction locks its operation, sorted account identities/current
role/scope, partner, attribution and memberships before rechecking the exact
assignment/destination/agreement/webhook source. The setting/history, native
partner event, optional existing webhook queue and business receipt commit
together. The process cache publishes the assignment only after commit. Audit or
receipt failure rolls everything back; lost acknowledgement recovers that saved
link without another rule/event. Missing evidence stays uncertain, with no retry.
Stored previews/outcomes recheck current ownership and company membership on
every entry point. Protected credential URLs cannot be written back as masked
values. No booking, price, commission agreement, payment or customer message is
created or changed. Standalone affiliate administration has separate adapters;
this capability covers the Partner portal's native create/edit operation.

Disposable native-router tests cover pure reads, cross-company and role refusals,
lost-response recovery, duplicate/uncertain-intent protection, membership/account/
webhook changes after approval, existing foreign attribution, audit and receipt
rollback, current actor demotion, account/target-role lock fencing, management
identity, retained-history revocation/restoration and native UI compatibility.
Booking/payment/order/notification/credential records stay unchanged. These tests
do not establish a production human-approved write or provider delivery.

## Retained Meta API control reads

Seven read contracts cover native configuration/connection status, retained child
resources, operation history/details, webhook history/details and the fixed KTK
Gallery cache plan. They require the Social Media page, Meta API control view
action and the native company-wide administrator/owner role. External portals,
management roles outside that native allowlist and product-scoped accounts do not
gain access through a page grant. Current page/module/role/scope changes take
effect on subsequent reads.

Status reports configured flags and stored health, renewal and receipt metadata;
it does not probe Meta or prove Advanced Access approval. The resource registry
retains the native authorized-parent check, credential-host selection, 30-day
window and 500-row limit. It does not discover or fetch provider resources.
Operation and webhook lists retain native filters, date ordering, pagination and
total counts. Detail reads use the native sanitized request/result or decrypted
event projection, retaining secret and stream-credential redaction. Provider text,
messages and HTML remain untrusted data. The separate password-gated stream reveal
operation is not exposed.

Reading does not execute or retry a saved operation, expire an old prepared row,
review an uncertain result, replay/acknowledge a webhook, refresh a connection,
renew a token, start OAuth, submit App Review, publish, message or purge a cache.
The cache plan only returns fixed staging/production URL/device variants. No
arbitrary URL, provider request body, credential or caller identity is accepted.

The source coverage review now distinguishes authenticated webhook history and
configuration from public provider callbacks. Current affected management routes
stay eligible and pending where no adapter exists; the public callbacks retain
their protocol classification. Registered mutation risk is never reported below
its declared high-impact/destructive level. These audit decisions do not enable
any additional API permission or write action.

Disposable native-router tests cover all seven reads, owner/admin access,
pagination/filter/asset boundaries, expired resources, current permission and
scope revocation, retained operation states, sanitized provider payloads, and
unchanged Meta operations/resources/state/OAuth events/webhooks/audits with no
provider fetch. Provider actions and remaining full-application acceptance are
separate work.

## Reviewed Meta request preparation and provider outcomes

`meta.preparation_preview` and `meta.workflow_preview` validate and normalize the
native relative Graph request or selected workflow without saving or calling a
provider. `meta.prepare_operation` and `meta.prepare_workflow` require a separate
human-approved application operation and commit the exact stable UUID draft,
native preparation audit and encrypted business receipt together. They preserve
native request validation, configured connection, allowed parent/discovered child
resources and provider eligibility. Protected values cannot be saved from a
masked preview. Changing a draft UUID or explanation does not bypass uncertain
or recent duplicate-intent protection. A prepared native draft expires after the
existing ten-minute window; preparation alone never sends or publishes.

`meta.execution_preview` reads an exact unexpired draft belonging to the
connected actor and binds its effect, connection/API fingerprint and allowed
assets. `meta.execute_operation` requires another human approval and uses that
native single-submit workflow. Its destructive risk label reflects that the
native workbench can publish, send, modify ads/catalogs, delete resources and
control live-video resources. The exact method, relative path, selected asset
and sanitized body are part of the approval preview. Native account, role,
product scope, module actions, resource ownership and eligibility are rechecked.
No arbitrary API host, credential, shell/SQL or local file is accepted. OAuth,
App Review, stream credential reveal and binary Reel transfer stay separate.

Before provider I/O, the native operation changes to running and a unique durable
`mcp_provider_attempts` binding commits with its native submission audit. Database
locks are released before network I/O; no transport retry is introduced. Native
completion/resource registration, sanitized encrypted outcome, its hash and
completion audits commit atomically. HTTP 200 with native `failed` is an MCP
failure; native `uncertain` remains unknown. The request-time credentials redact
the result even when a connection rotates while the response is in flight.

`omnilodge_recover` checks only the independently sealed journal and its exact
approved account/grant/company/request/native-operation/digest binding. It never
calls the provider. A verified completed result recovers success, a verified
rejection recovers failure, and missing/pending/uncertain evidence remains
unknown. A write suspension or revocation during I/O cannot erase bookkeeping for
an already claimed action; current authorization still protects returned data.
Native retention may remove old operation rows without deleting sealed recovery
evidence. The new migration refuses destructive rollback if attempts exist.
Recovery does not prove a refund, deletion or provider rollback.

Disposable native-router tests use synthetic encrypted credentials and a fake
provider only. They cover approval, actor/role/scope restrictions, pure previews,
stable drafts, receipt/audit rollback, lost acknowledgements, provider rejection,
uncertain/transport errors, in-flight duplicate requests/recovery, credential
rotation and account changes, corrupted/copied journal evidence, native history
retention and ordinary native UI compatibility. Public publishing or customer
messaging is not performed by this verification. Contract registration, passing
local tests and a source release remain distinct from a production approved
action and the full-application acceptance target.

## Staff payout calculation previews and retained receipts

`staff_payouts.calculation_preview` uses the ordinary Pays earning, commission,
paid-source, correction, fund and carry calculations on an exact inclusive date
range. It calls a separate native calculation-only endpoint. It never creates,
refreshes or reconciles payout ledgers. The response explicitly identifies
`previewOnly=true` and `persistedLedgers=false`; calculated totals are not newly
refreshed settlement authority. Existing native errors remain errors rather than
invented partial balances. The ordinary UI report and bootstrap retain their
existing persistence behaviour. Their GET method does not make them business
reads: coverage classifies both as high-impact financial mutations and rejects
registering them as pure read adapters. A reviewed ledger-refresh action remains
separate work.

Booking Summary now calls both calculation-only staff earnings and the existing
venue-summary snapshot. Night Report detail cost serialization also uses the
calculation-only staff path. Viewing those reports no longer refreshes payroll
or venue ledgers indirectly. The Pays report/bootstrap and the ordinary venue
summary retain their explicit native refresh behaviour. The full-month native
fixture checks Bookings and Night Report details against all business-table
hashes, in addition to the direct payroll preview and receipt reads.

Discovery and each call require the Staff Payment page plus either native All
or Self view permission. The capability registry represents those alternatives
explicitly with `moduleActionsAnyOf`, separately from mandatory action checks.
The native route resolves current scope again; an input cannot promote Self to
All. `onlySelf` narrows an All viewer, and Self results omit settlement execution
intents. Dates are validated without clipping and limited by the existing live
`MCP_REPORT_MAX_MONTHS` setting.

`staff_payouts.receipt_history` and `staff_payouts.receipt` require the native
management role, Pays page and All view permission. History selects one exact
batch, optionally narrowed to a staff user, or one staff user and overlapping
commission period. A payment made in January for December stays in December's
coverage. Native newest-first order, current-batch identity, per-currency totals,
status and evidence-presence flags are retained. The native history is not
paginated; narrow its selector rather than silently discarding rows. Details
include retained acceptance text/version and source labels, not photo/signature
bytes, storage paths, credentials or a receipt-specific access token. Personal
confirmation/signature flows and binary evidence adapters remain separate.

The disposable native-router fixture uses the actual mapped application tables,
OAuth and calculation services. It checks All/Self permission alternatives and
current reductions, private receipt roles, date/batch selectors, later payment
dates, missing rows, evidence metadata and unchanged business-table hashes after
all reads. A control call verifies the original UI report still refreshes its
ledger and returns the same monetary calculation. Provider network access is
blocked; no production payout, receipt, signature or message is created.


## Reviewed finance directory configuration

`finance.accounts`, `finance.categories`, `finance.vendors` and `finance.clients`
retain their native read/detail tools. Each now has `.create`, `.update` and
`.delete` mutations. They require the Finance page and existing finance roles;
current product-scoped, external-portal, reviewer and account restrictions still
apply when preparing, approving, executing or reading saved actions. These are
configuration changes, not payment, invoice, settlement or provider operations.

Typed inputs accept only editable native fields. Account opening balances use
integer minor units; currency, opening balance and bank instructions are shown
with their reporting/payment implications. Updates send only selected fields.
The exact native record revision is reviewed and checked under a row lock inside
the native API transaction, including an editor change after preview refresh.
Native vendor defaults must still reference an expense category; validation and
its category read participate in the MCP transaction.

Create uses a stable UUID draft. The general semantic duplicate check excludes
generated UUID and explanation changes. Migration `202612310002` also records
the original company/user/resource/draft/operation/record identity atomically,
so reusing that draft cannot insert another record even after the duplicate
window or after deleting the original record. This fence stores no credentials
or raw financial payload. Non-empty draft history blocks destructive rollback.

Each MCP mutation commits its record change, native actor/time finance audit,
before/after/reason metadata and encrypted business receipt together. A failed
audit, reference constraint or receipt persistence rolls back the transaction.
Lost-response recovery reads only the original receipt; it never reinserts,
updates or deletes another record. An absent receipt leaves uncertainty visible.
Deleting a referenced record can be refused by existing constraints; use its
active flag when appropriate. No automatic recreation or financial reversal is
promised. Ordinary authenticated UI calls retain their native validation,
responses and audit without needing an MCP revision or creating MCP receipts.

Disposable native-router tests exercise all twelve operations, lost responses,
semantic duplicate keys, durable UUID reuse, reference failures, partial updates,
editor races, receipt fencing and record/audit/draft rollback. They also cover
current page/product-scope/ownership reductions and unapproved operations.
Provider access is blocked; no production finance record or message is changed.
Production deployment, real-client approved mutation acceptance and remaining
full-application functionality remain separately evidenced.

## Reviewed finance ledger calculations and writes

`finance.transactions.create_preview`, `finance.transactions.update_preview`
and `finance.transfers.create_preview` calculate the exact existing native
proposal in a PostgreSQL read-only repeatable-read transaction. The results
include normalized amounts, calculated base amounts, defaults and reference
labels. They create no ledger rows or finance audit records. Create/transfer
requires the native transaction-create action; editing also requires native
transaction-view and update actions. All retain current Finance page, role,
company, product-scope and account boundaries.

The corresponding three reviewed writes use the same native services. Stable
creation UUIDs are retained by migration `202612310003`, extending the existing
finance draft fence. Both transfer legs commit in one transaction. The source
revision includes the reviewed transaction, calculated values and every financial
reference; write execution recalculates and locks those records. A changed source
requires a new review. Ordinary UI routes retain their previous behavior.

Amounts are integer minor units. FX rates permit six fractional digits; base
amount overflow is refused. Server-owned system metadata, approver identity and
fund/receipt bypass flags are excluded. Existing staff-payment, invoice-purpose,
volunteer-fund spend and allocation protections still apply. Editing an existing
transfer changes only that native ledger leg, as the existing UI does.

Ledger entries, native audits, retained before/after/reason metadata, the durable
draft identity and encrypted receipt commit atomically. In-flight recovery cannot
pass the receipt fence; lost-acknowledgement recovery never repeats the business
action. Unexpected write failures remain uncertain rather than being described
as a validation refusal. No bank/provider transfer, customer charge, Stripe
refund or staff payout is performed by these bookkeeping operations.

Native-router fixtures cover all three writes, pure calculations, equivalent
default/FX duplicate proposals, durable draft reuse, partial counterparty edits,
editor/reference races, row/reference locks held through receipt persistence,
receipt-failure rollback, current permission reductions and protected workflow
refusals. Outbound provider access is blocked in disposable local databases.
Ledger deletion remains pending because its native invoice cleanup can delete a
Google Drive resource and needs a separately qualified provider-outcome adapter.
## Reviewed monthly budgets

`finance.budgets.create`, `finance.budgets.update` and
`finance.budgets.delete` use the existing native Finance role/page boundary,
monthly budget model and actor/time finance audit. Inputs contain the month,
category, currency and integer minor-unit target only. They do not post a
transaction or pay an expense. Budget records have no activation field.

Creation uses a stable UUID and the retained finance draft fence extended by
additive migration `202612310004`. The original month/category unique constraint
and category references remain authoritative. Updates and deletion review the
exact current record, recheck it under lock and commit the row change, native
before/after/reason audit and encrypted recovery receipt atomically. A lost
response recovers the original outcome without repeating the action. Non-empty
budget creation history blocks destructive rollback; deletion does not promise
automatic restoration of the original identifier.

Disposable native-router tests cover all three operations, lost responses,
durable draft reuse, partial updates, native editor races, row locks through
receipt persistence, rollback, native duplicate/reference failures, permission
reductions and ordinary UI creation. The shared directory contracts are checked
as well. Final qualification must include the actual ledger merge; deployment
and real-client write acceptance remain separate gates.

## Reviewed recurring finance rules and occurrences

`finance.recurring_rules.preview` calculates a native creation, edit, deletion,
occurrence posting or void proposal inside a PostgreSQL read-only transaction.
It rechecks the exact mode's native recurring and transaction permissions; access
to one mode does not authorize another. No rule, occurrence or audit is saved.

Five corresponding reviewed actions create, update or delete rules and post or
void exact unposted occurrences. They preserve native role, company, page,
product-scope, fund and staff-payment protections. Posting changes the ledger's
status only; it performs no bank transfer, card charge or staff payment. Active
rules can generate planned entries under the existing scheduler's catch-up limits.

Editable templates exclude system metadata, approval identities and execution
cursors. Partial template edits preserve existing server-owned metadata. Pausing
or completing alone retains native failure history and can stop a rule even when
its financial references are stale. A source change after preview requires a new
review. Rule, occurrence and reference locks remain held through the receipt.

Native changes, actor/time before/after/reason audit, encrypted outcome receipt
and stable creation identity commit together. Migration `202612310005` extends
the retained finance draft fence. Deleting a rule leaves its existing ledger
occurrences and audit history intact; retained creation history blocks destructive
migration rollback. Recovery never repeats a business action after a lost response
and uncertain outcomes cannot be replaced with a fresh equivalent proposal.

Disposable native-router tests cover all five actions, scheduling, partial edits,
lifecycle stops, source races, receipt and audit failure rollback, concurrent locks,
permission reductions and original UI behavior with outbound access blocked.
Manual execution of all due rules remains a separate pending operation because
its native per-rule commits require a bounded bulk journal and partial recovery.

## Reviewed compensation-routing configuration

`finance.settlement_rules.preview` calculates a future rule creation, edit,
deactivation or selected bulk update in a PostgreSQL read-only transaction.
Only the native Finance administrator/owner authority can use these operations.
The four corresponding writes retain native monthly effective-date boundaries,
begun/ended period immutability, overlap and staff/component/fund validation.
They change routing configuration only; they do not recalculate existing earnings,
pay staff or transfer money to a fund or provider. Deactivation retains its row.

Bulk previews simulate the existing sequential native loop over virtual rows,
including conflicts between selected changes. Saving follows that same order in
one transaction. A refused row, audit or receipt rolls back the entire batch.
Native UI and MCP writers share a configuration table lock before overlap reads,
closing concurrent insert/edit gaps; read-only previews remain compatible.
Reviewed changes also lock financial references through receipt persistence.

Source revisions cover routing configuration, normalized proposals, safe reference
metadata and the current base currency from Control Panel. That configuration is
refreshed before each preview/write. A changed source requires a new review.
Inputs exclude system IDs, actor identity and privileged service flags. User
references include identifier and name only, never authentication credentials.

Native before/after/reason audits, stable creation identity and encrypted recovery
receipt commit with the rules. Migration `202612310006` extends the retained
finance draft fence and blocks destructive rollback when routing creation history
exists. Uncertain actions must be recovered, not repeated with a new UUID/reason.
Disposable native-router tests cover all four writes, actual sequential conflicts,
whole-batch rollback, protected history, lost acknowledgements, locked references,
permission reductions and original UI creation with external access blocked.

## Reviewed planned-expense quick actions

`finance.planned_expenses.preview` calculates a native planned supplier-expense
action without saving a transaction or audit. Manual and recurring write tools
retain separate permission contracts: transaction view/update for manual rows,
and recurring-update additionally for recurring-derived rows. The native endpoint
checks the exact provenance again; adding recurring metadata cannot weaken access.
The compiled endpoint allowlist accepts only these two verified write contexts.

Actions either record an ordinary expense paid or attribute an eligible staff
payer and mark it awaiting reimbursement. They send no money, reimburse no staff
and do not bypass Pays receipts, Volunteer Funds or other system-owned sources.
The existing UI and MCP reuse native preparation, validation and transaction
services. Selected payer references expose basic identity/status fields only.

The native default payment date is calculated in the configured scheduling zone,
then bound explicitly to the reviewed request. Generated action timestamps do
not make the reviewed proposal stale. The transaction, payer, account/vendor
references, protected-workflow checks and source revision are checked under the
business transaction lock. Native audit, retained before/after/reason evidence
and encrypted outcome receipt commit with the bookkeeping change. Lost responses
recover the original outcome without repeating it.

Disposable native-router tests cover both provenance paths, actual recurring
generation, manual-only managers, default-date duplicate prevention, eligible
staff attribution, receipt/audit rollback, row/reference/payer locks, native edits,
revocation, protected source refusals and original UI behavior with no provider
access. No new creation draft migration is needed because these actions update
an exact existing ledger row rather than creating a business record.


## Social Media Planner metadata reads

Five native read capabilities cover paginated content, complete filtered stage
counts, exact content details, selectable task content and contributor choices.
They preserve current Social Media page/module authority and the native external
portal and product-scoped company-administration restrictions. Contributor
choices additionally retain the native administrator/owner/manager and module
update authority. Discovery does not grant any of those permissions.

Content counts and each page share a PostgreSQL repeatable, read-only snapshot.
Ordering is stable within that snapshot; subsequent pages are fresh snapshots,
so concurrent edits can change later pages. Counts cover the full selection,
including explicit archive/stage/search/platform filters, while an empty result
retains zero counts for every stage. Summary reads do not fetch content/assets.
Existing unpaged UI callers retain their original response and behavior.

Control Panel settings SOCIAL_MEDIA_API_PAGE_SIZE and
SOCIAL_MEDIA_API_MAX_PAGE_SIZE refresh on each paginated request. Inputs reject
malformed or over-limit pages. Briefs, captions and provider links are untrusted
content. Responses use native safe contributor and asset metadata; they never
return credentials, private stored photo paths or downloaded media files.

These reads do not refresh Drive, change stages, publish posts, assign credits,
link or complete tasks, mark messages read or create business audit/receipt rows.
Publishing, remaining workflow actions, uploads and downloads use separate
contracts; the planning and production transitions are described below. Disposable native-router verification covers full pagination,
legacy UI compatibility, safe details, permission reductions, product/external
restrictions, live limits, revoked grants and zero business mutations.


## Reviewed Social Media idea, brief and archive actions

social_planner.preview validates one creation, brief edit or archive in a native
read-only transaction, checking the exact selected action permission dynamically.
The three reviewed writes use the original normalizers, fixed idea defaults and
published-task immutability. Brief edits cover title, idea, captions and hashtags;
workflow fields, attribution and thumbnail replacement use their separate actions.
Unpublished planning dates and production starts are described below. New thumbnail URLs can be provided for idea creation
only when they contain no protected credentials. No provider is contacted.

Native UI and MCP writers share a content-row transaction before reading editable
state, preventing an edit from silently overwriting a concurrent archive or stage
change. A serialization conflict returns a reload/review conflict; it never retries
the business action automatically. Ordinary UI responses and ownership defaults
are preserved. Existing file cleanup remains after a successful UI transaction;
reviewed brief edits cannot enter that provider-cleanup path.

MCP actions compare the exact native content revision under lock. Content changes,
actor/time before/after/reason audit, retained creation identity and encrypted
outcome receipt commit atomically. Migration202612310007 retains creation UUIDs
separately from transient authorization records and blocks rollback when history
exists. Neither a different reason nor another proposal can replay an uncertain
creation. Receipt recovery returns the committed result without running it again.

Archiving retains provider posts/files, task references and audit history. Derived
volunteer progress can change because archived content is excluded. It does not
promise to remove public content, reverse earned task credit or undo a provider
operation. File transfers, published-content dates, attribution and provider
publishing remain explicitly pending contracts.


## Reviewed unpublished planning and production

social_planner.preview also validates plan and start_production modes using a
read-only snapshot and the exact native update permission. social_planner.plan
sets the date-only planning date: an idea needs on-video captions, a platform
caption and hashtags before it becomes Planned. Later active unpublished stages
keep their stage when changing that date. This is a planner date, not a queued
public-provider publication.

social_planner.start_production accepts only a Planned record. The current
connected user becomes the producer and the actual save time becomes the start
time; neither field is selectable in tool input. Its preview shows that the
save-time clock will be generated, instead of binding a stale preview timestamp.
Both stage operations lock and recheck the complete native content revision,
then commit content, actor/time before/after/reason audit and encrypted recovery
receipt together. A lost acknowledgement is recovered without another transition.

Published records, a publication timestamp or a completed publication-task
reference are rejected by these MCP stage contracts. The original native UI's
published-date change and task-evidence synchronization remain available in their
existing workflow; this addition neither changes nor bypasses them. Starting
production does not create Drive folders, upload files, complete a task or call
an external provider. Remaining stages and provider actions require their own
review and recovery contracts.


## Request-local discovery performance and permissions

Discovery shares the native role/module/action map and identical page checks only
within one descriptor-list request. It verifies the OAuth token before collecting
results and again before returning them. Account/role/connection changes refuse
the result. Pagination, search, module filtering and current read/write token
scopes still apply; descriptors are never authorization to perform an operation.
An empty native module-permission map remains empty for that discovery call.

No permission cache or actor object is retained across discovery requests or
passed into business reads, previews, approval, execution, delegation or recovery.
Those paths continue to authenticate and check native current permissions afresh.
The shared role/page/module checking core prevents a separate discovery policy.
A permission edit during an individual list may affect the next list; each actual
operation always checks again. Neither discovery nor its caches save business data.
