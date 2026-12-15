# Affiliate partner upgrades

Administrators, owners and company-wide managers can choose **Enable partner** in the affiliate directory. The setup either creates a partner company and Channel, enables an existing Channel, or links the affiliate to an existing partner agreement. The affiliate must have an active, approved account. The same login remains an Affiliate user and gains an explicit owner/agent membership.

An affiliate has one linked partner agreement. Duplicate requests cannot create another relationship. Existing partner agreements use an optimistic version check; upgrades and affiliate payouts serialize on the same user row. The partner activity log records the actor, reason, previous affiliate rate, effective time and agreement.

## Portal

Upgraded affiliates use the partner portal exclusively. The route redirects standalone Affiliates URLs before loading the legacy page. **Bookings** is the main tab, with **Overview** and **Statements & Payouts** inside it. Old overview/bookings URLs open Overview; payout URLs open Statements & Payouts. Links open **Affiliate Links**, which contains only Links & UTM tags. The standalone navigation item is hidden. The primary destination remains a partner account even if its access is suspended; existing partner authorization determines what it can access.

Overview keeps the sales trend and a compact booking table with experience dates/times, guest quantities, statuses, payment arrangement and commission. The partner workspace shows commission/booking activity for every role. Administrators can see Booking Value in the booking table, monthly statements and exports. External partner users cannot see these amounts; their historical API reports also omit customer sales values. The trend shows commission and booking activity for every role. Internal financial API access remains available to authorized administrators. It combines partner sales and attributed affiliate referrals without duplicating partner-managed booking projections. Source, reporting dates, experience, booking status and currency scope the trend and the table. All Statuses explicitly restores every booking status. Booking search, payment filters, column sorting and pagination affect only the table. Each data-column header toggles ascending/descending order over the complete result set before pagination; the trend stays unchanged when using table controls. Search and payment arrangement sit behind a filter icon, off by default. Deactivating it clears those filters. Explicit filter URLs reopen the controls. The top-right CSV export contains only the currently displayed page and visible columns; administrator booking values remain hidden in external exports. Multi-experience bookings export shared financial values only once, matching the table's merged cells.

Statements & Payouts aggregates by booking-created month and currency. Booking value, refunded amounts, earned/settled/outstanding commission and partner balances belong to their booking cohort. Affiliate payout transactions belong to their actual paid month and are shown separately; they are never added to commission earned or counted as a second booking. A date range can show partial months. Internal administrators can open the monthly ledger for existing settlement/refund actions and manage affiliate payouts. Different currencies are never summed together.

All external partner users and API tokens receive booking information without customer names, email addresses, phone numbers, arbitrary customer options or free-form notes. This restriction applies to combined reports, private booking/quote/action responses, upgraded users' legacy affiliate reads and external activity/webhook data. Names cannot be used to search the external report. Internal administrators and company-wide managers retain customer access. Customer-owned storefront checkout endpoints are separate and unchanged. Outbound partner events expose IDs, numeric amounts and supported status fields rather than raw selections/audit text.

Administrators have a **View As Partner** button. It opens a clearly labelled, read-only view using an active partner member (owner preferred) and the same external data restrictions. Returning to administration restores the internal view without changing login sessions. Preview requests reject all writes on the server and cannot create bookings, issue refunds, change team access or integration settings.

New booking is a header button opening a responsive modal, rather than a navigation tab. Successful creation refreshes Bookings while keeping the result and customer payment link visible in the modal. Closing is blocked during submission. Legacy `tab=new` URLs open the modal over Bookings.

The report uses a company/actor-derived affiliate scope, shared source/date filters, search, product/payment/status filters, sorting and server pagination. Affiliate candidates are narrowed in SQL and resolved in one attribution pass. It never trusts a requested affiliate ID as authorization. An ordinary partner membership cannot expose another affiliate's personal history. Administrators retain the company-wide affiliate page.

## Commission and settlement

- Referrals received before the upgrade retain affiliate rules.
- Later referrals use the linked partner agreement, including product-specific fixed/percentage rules per guest, experience or booking. Partner rules replace the standard affiliate discount/repeat/time eligibility rules for those referrals. Unpaid, cancelled/disputed and unapproved-product sales do not earn new commission.
- Agreement snapshots come from the immutable upgrade/partner agreement events at booking receipt time. Later agreement changes apply to later referrals. Booked departures are grouped across all rows in the order before a booking/experience fee is allocated; date filters cannot multiply that fee.
- Percentage commission follows retained payment; fixed commission follows the remaining booked units, matching the existing partner calculation. Unsupported currencies or invalid configurations produce a visible commission reason rather than falling back to an unrelated affiliate rate.
- Referral commissions continue through the affiliate payout ledger. Sales created by the partner booking flow remain in Partner Statements (including their Stripe Connect settlement); their projected booking rows cannot earn an additional affiliate commission from UTM tags.
- New affiliate payouts store exact booking allocations in minor units. Existing payouts retain their prior allocation treatment; saved payouts are not recalculated at a new rate.

Migration `202612150001-partner-affiliates` adds the explicit relationship and nullable payout allocations. Its rollback refuses to remove populated relationships or payout allocation evidence.

The focused policy/service coverage includes fee grouping, rounding, product overrides, partial/full refunds, historical agreement selection, pre-upgrade referrals and duplicate-settlement prevention. The owner has requested the combined automated test run at the end of development; these new suites remain pending until that pass.


### Partner feature access

Internal management configures Create Bookings, Integrations and Packages under
Agreement > Partner Access. Each permission is independent and disabled unless
explicitly enabled, including legacy agreements without these fields. Changes use
the existing version check and agreement audit event; no schema migration is needed.
External partner owners cannot grant their own permissions. Internal management can
still configure a disabled feature; View As Partner respects the external permissions.

Booking creation permission covers new portal/API bookings and public sales. Public
booking links and widgets also require Integrations. Disabling Integrations blocks
existing API credentials and disables pending webhook deliveries before any network
request. Package listings and offering-code selection require Packages. Existing
bookings, affiliate links, statements, paid order processing, and the separate
amend/cancel/refund agreement permissions retain their existing behavior.

### Payment Details and monthly payment history

Partner owners and internal management can edit Payment Details. Company fields and
the bank address are optional. Bank details are required only when bank transfer is
selected; Stripe partners can leave them blank. Invoice VAT defaults to 23% **inside**
the agreed gross amount, with the rate managed in Control Panel. No extra commission
or bank transfer is initiated by these preferences. New manual payments preserve the
selected identity and VAT calculation in an immutable private audit snapshot; tracking
link payouts preserve it in Finance transaction metadata. These snapshots are not
sent to integration webhooks. Existing payments are not assigned a historical tax
preference retroactively.

OmniLodge receiving details come from the selected active Finance bank account (the
single active `Company Account` by default). Only bank fields and explicitly labelled
`NIP/ Tax No:`, `Company Address:` and `Bank Address:` instruction lines are exposed;
balances and unrelated notes remain private. Administrators edit the original Finance
account rather than a second copy of the same company information.

Expanding a monthly statement shows actual **outgoing payments** covering that
month's commissions, including payments made later. Unpaid ledger rows, commission
retained from partner-collected sales and incoming settlements are not payment history.
Mixed-month affiliate payouts use saved per-booking allocations; old partial payouts
without an allocation are labelled unavailable rather than estimated. Paid totals still
come from the established settlement ledgers and are not increased again by payment
logs. Payout-only months do not create an empty commission statement.

Administrators can upload an invoice while recording an outgoing payment or attach
one afterward. Payment Details separately lists actual payments to OmniLodge; a
partner owner can upload invoices only against their own company's incoming payment
records. Files use private Finance storage and authenticated partner-scoped downloads,
never public Drive links. Partner preview is read-only. Migration
`202612150002-partner-billing-details` adds nullable billing details; rollback refuses
to erase populated details. The local backend remains email/job disabled. Automated
suite execution remains deferred until the owner's final combined test pass.

### Partner email notifications

Notifications are opt-in per active partner user, with independent switches for new
confirmed tracking-link bookings, confirmed integration/portal/widget bookings and
actual payments received. An optional secondary mailbox overrides that user's account
email. External users manage only their own preferences; internal management can
select an active member of the chosen company. View As Partner remains read-only.

New opt-ins start at the moment they are enabled. Persisted source cursors and unique
delivery keys prevent an initial historical flood and duplicate emails across worker
ticks. Tracking orders with multiple experience rows produce one notification, and
integration projections cannot earn a second tracking notification. Payment sources
are outgoing Stripe commission transfers, manually recorded outgoing payments and
saved affiliate payouts. Incoming partner payments and retained commission are not
payment-received notifications. Confirmed booking and payment eligibility is checked
again before sending. Emails contain reference/experience/guest counts or the actual
payment amount; customer contact details and booking revenue remain hidden.

The existing one-minute partner job runs the email worker independently of booking
reconciliation. Control Panel provides a delivery switch and bounded worker/source
batch sizes. Local email/job isolation is checked before any queue or send operation.
Provider sends use one attempt and an RFC message identity; uncertain or interrupted
sends become Needs Review and are never automatically resent. Failures before a
provider attempt remain queued. The Notifications tab exposes recent delivery states.
Migration `202612150003-partner-email-notifications` persists preferences and delivery
history and refuses a destructive rollback once preferences exist. Automated tests
for opt-in scope, secondary mailbox fallback, deduplication, source eligibility,
privacy and uncertain delivery are written for the final combined run.

On mobile/tablet, general filters and column controls start collapsed. The labelled
Filters button opens the general filters; the sort icon at the left of the table
title opens its column controls. The export icon balances the title on the right.
Hiding controls retains their selected values. Section menus use centred option
labels with independent checkmarks, and mobile partner/preview headers are centred.

Booking tables, exports and compact mobile cards display canonical booking-table
IDs under Booking. Integration order IDs and external references are preserved for
integration/audit use, but are not substituted for missing booking IDs. Multi-experience
orders remain a single grouped sale and list all associated booking IDs. Mobile
cards have a distinct tinted header and border, one guest count per experience, and
no duplicate guest-total footer. Page arrows sit centred above the footer's two equal
columns for the result count and rows-per-page selector.

Partners use a commission-only Sales Trend with one currency-labelled axis and no
metric selector. The tooltip includes commission, guests and booking count for each
date. Mixed-currency results require the existing currency filter before displaying a
monetary trend. Customer revenue is not plotted or exposed to external partner users.


Packages, Team, Integrations, Agreement and Activity use the same centred field,
heading, action and dropdown alignment as Payment Details and Notifications.
Technical code blocks keep their readable alignment. Mobile package forms and page
previews have balanced modal headers; API credentials and JSON details retain their
existing authorization. Desktop notification choices share one row and stack on
phones. The Partners header no longer includes the distribution-partners tagline.

The header avatar loads the signed-in partner member's stored profile photo through
a private partner-scoped endpoint, falling back to company initials. Internal
administration represents the first eligible active owner, while View As Partner
uses the previewed member. Removed/inactive/unapproved members and API credentials
cannot retrieve photos. Only a photo version is returned in overview metadata;
private storage paths and Drive URLs are never exposed. Agreement is guarded in the
UI for direct URLs as well as by administrator-only backend authorization.

The desktop header uses one aligned row: page title, centred partner selector/photo,
and internal management actions. Smaller screens stack these controls. The mobile
section selector has a stronger border, a bold selected value, and a bold highlighted
selected option in its menu.


External main navigation is limited to Affiliates for standalone affiliate logins,
and Partners for partner logins or upgraded affiliates. Upgraded accounts keep their
Affiliate Links inside Partners and their former affiliate URL redirects there.
Internal page URLs redirect to the appropriate portal. The account menu omits the
internal Notifications inbox and disables its polling for external logins; partner
email preferences remain in the portal's Notifications tab. Ordinary staff who also
earn affiliate commission keep their staff navigation.

JWT authentication now applies an external-portal API boundary before any product
scope or legacy data handlers. Affiliate/partner APIs keep their existing exact
company/user/action checks; session, access-control and own required-profile actions
remain available. Internal bookings, counters, marketing, operations, finance,
settings and the staff notification inbox are denied even if an old route only
required authentication or an internal menu permission was mistakenly assigned.
Automated boundary and direct-link regressions are queued for the final test pass.

Native Partner logins can also receive tracking links without an affiliate upgrade
or a duplicate user. Company administrators open Affiliate Links in Partners and
enable an existing active owner/agent, recording a reason and the current agreement
version. The durable user/company attribution link starts at that moment and saves
the agreement snapshot in the partner event log. Existing links cannot be moved
to another company. No role, password, commission rate or past payout is changed.
Link creation and availability use the same assignment service, collision checks
and Control Panel configuration as affiliates. The partner-scoped endpoints check
company membership, suspension, owner identity and preview mode before every read
or write; they return only that login's links. Removed/inactive members cannot edit
links, while administrators retain access to historical records. Referral reporting,
commission overrides, statements, payouts and notification scans include enabled
native Partner identities and continue excluding duplicate integration commission.


### My Account layout and receipt-photo compatibility

My Account uses centred section cards, direct section links and grouped personal,
contact, emergency, stay, social and dietary fields. The photo/password cards share
a desktop row; the forms use a single column on phones. Footer actions preserve the
existing handlers, dirty-state checks, validation and reset behavior. The duplicate
profile-summary card remains removed for every account. This is a local layout
change; no profile values are automatically saved.

External affiliate and partner accounts, including upgraded affiliates, only see
Profile Photo, Password and Personal Details with Basic Details and Contact
Details. Emergency contacts, stay, social, health, badge, staff and shift sections
remain available to internal staff only. External account data is loaded through
the restricted `/api/session/account` endpoint rather than the staff directory.
It returns an explicit own-account projection, accepts only the permitted profile
fields, validates photos and passwords, and checks the account version before
uploading and again under a row lock. Client-supplied user IDs, staff fields, roles
and storage paths are rejected. Profile-photo storage paths remain private.

Staff payout confirmations now preserve original HEIC/HEIF evidence instead of
invoking the legacy client decoder, which can remain pending when CSP blocks its
worker or dynamic evaluation. The receipt API already validates and accepts these
original file formats. Unsupported local previews show a selected-file description.
General image preparation has a 20-second browser deadline with its existing
original-file fallback. This is a client safety bound before any upload, not a
business threshold or provider configuration. CSP, signature/amount validation,
receipt ownership and immutable completion remain unchanged. No confirmation is
performed on a staff member's behalf. Regression cases are queued for the final
combined test run, per the owner's request.

### Task reassignment and rescheduling

Managers can use Reassign / Reschedule in dashboard task details or a stationary
task to change its date, assigned person or both. The change keeps the same task,
evidence, points and source; source synchronization and schedule publication retain
explicit overrides. Automatic responsibility remains available and continues to
follow published shifts/swaps. Returning to the original source date removes the
date override. A missing published shift leaves an automatic task visibly unassigned.
Only pending/missed work can be moved; completed/waived work must first be reopened.
Phone, screenshot, product-scope and cleaning/attendance evidence safeguards remain.
Every change checks the version and records the actor, reason and before/after date
and assignee. Normal generated tasks retain their existing regeneration marker.
