# Personal cart-recovery follow-up

The final follow-up ships with the success page, product groups and confirmation emails.
Installing the feature leaves follow-ups disabled and the audience empty.
The migration creates no coupons and queues no messages.

## Configuration

Settings → Control Panel → **Cart recovery: personal discount follow-up**
(`STOREFRONT_CART_FOLLOWUP_RULES`) uses the normal configuration service, permissions,
actor/reason history, validation and live refresh. Its default is **disabled**.
The original abandoned-cart switch must also be enabled before delivery is possible.

The form configures:

- First-reminder date boundary. Earlier reminders are excluded unless their cart IDs
  are explicitly selected. This is not a historical backfill.
- Experiences: every experience in a cart must be in the selected scope; empty means all.
- Optional explicit cart audience, delay after the **first** reminder (default 1,440 minutes),
  and minimum guests using the **largest group on one experience**.
- Percentage or fixed discount in the cart currency; default **10% of the entire booking,
  including add-ons**. Discounts do not stack and an equal or better existing discount is kept.
- Personal code pattern, default `{customerFirstName}-DISCOUNT`. For example,
  `PABLO-DISCOUNT`. Names are normalized and a suffix resolves collisions.
- Whether the recovery link applies the code automatically (default on).
- Expiry at the selected start (default), hours after sending, or a fixed instant.
  Every generated offer is capped at the earliest activity start.
- Subject, headline, introduction and button label, with `{customerFirstName}`
  and `{experience}` text variables. Text and labels are HTML-escaped.
- Optional experience highlight video and introduction beside its button. The video
  comes from the same verified product-video projection used by the storefront.
- Configurable closing note, default: "We won't send you any more automated reminders
  about this cart." This refers only to the same cart's automatic recovery sequence.

An NYE cart selecting **17:00** expires at **17:00 Europe/Warsaw** on its selected date;
a cart selecting **19:30** expires at **19:30**. The product's default time is not substituted.
Missing or invalid times prevent delivery. A cart containing multiple experiences uses
the earliest selected departure, so the offer cannot outlive an included activity.

Existing manual cart overrides remain authoritative: **no offer** suppresses this follow-up;
a **specific coupon** uses that coupon and its existing conditions rather than creating a
personal coupon. A shared manual coupon's own validity and redemption limits are not rewritten.

## Preview and delivery

The Control Panel editor can preview unsaved settings against a cart. Previews never mint
coupons, reserve inventory, create a delivery record, change the cart, or send mail.
Email Preview Settings also includes **Storefront personal discount follow-up**.
Its sample illustrates the saved configuration without issuing a real coupon.

Ongoing Carts has a personal-follow-up preview action and **Discount Follow-ups** history.
History includes status, code, provider ID, errors and the saved rendered email. Previewing a
saved delivery does not regenerate the offer. An administrator/owner with company-wide cart
access is required. Selected manual batches require a reviewed version and code for every cart;
stale cart/configuration/price previews are rejected. The normal worker runs every five minutes.
Its maximum carts per run is configurable through **Cart recovery: follow-up batch size**
(`STOREFRONT_CART_FOLLOWUP_BATCH_SIZE`), default 25, range 1–100.

The headline appears first, followed by the greeting and short introduction, discount and code,
then the recovery button. Experience details come afterwards. The code is plain selectable text; no clipboard script or copy button is included.
The offer heading uses the actual quoted coupon: **10% OFF**, **PLN 10.00 OFF per guest**,
or **PLN 100.00 OFF your booking**. Manual coupon overrides retain their own rate and basis.
Ticket-only percentage/booking offers say experience tickets. Fixed offers capped by the eligible
total say "Up to"; the saved total shows the actual reduction. Guest-count changes recalculate
percentage and per-person offers at checkout. Generated follow-up coupons use the entire-booking
basis; per-person coupons can be assigned through the existing manual cart override.
The email explains automatic application. Coupon expiry and eligibility-disclaimer lines are
omitted from this follow-up's customer-facing copy; expiry still applies at checkout.
The existing versioned recovery-link mechanism
applies the sent code without changing attribution or opt-in choices.

Both the original recovery email and this follow-up tag their booking links with
`utm_source=omnilodge`, `utm_medium=email` and `utm_campaign=cart_recovery`.
Their `utm_content` values are `first_recovery_email` and `personal_discount_followup`.
Five normal Control Panel settings (`STOREFRONT_RECOVERY_UTM_SOURCE`,
`STOREFRONT_RECOVERY_UTM_MEDIUM`, `STOREFRONT_RECOVERY_UTM_CAMPAIGN`,
`STOREFRONT_RECOVERY_FIRST_UTM_CONTENT`, `STOREFRONT_RECOVERY_FOLLOWUP_UTM_CONTENT`)
configure these tags for the next preview/send without restarting. Existing recovery
and coupon tokens remain intact; URL values are encoded once. Tracking changes also
invalidate reviewed offer previews.

The saved sent-link campaign and its version identify a genuine recovery click. A
matching emailed token and tags are required before recording `recoveryEmailTouch`.
The cart's acquisition snapshot is retained in `recoveryAcquisitionAttribution`.
Cart saves and checkout keep the primary original acquisition, including ad click,
keyword and creative identifiers, while the order metadata records
`recoveryEmailAttribution` and `originalAcquisitionAttribution` separately.
An actual later external campaign can still update acquisition; a tag alone is not
proof of an email-assisted purchase. Only a paid order represents a purchase.

The storefront forwards the four email tags with the recovery token for server
verification, then restores saved acquisition when the verified recovery link opens
on another device. Its own acquisition capture excludes recovery-link campaigns.
The backend independently protects cart saves and checkout if other site scripts
refresh browser tracking values. The UTM-tagged URL remains available to the existing consent-controlled
analytics. No analytics, marketing or consent choices are changed and no new provider
event is sent. Deploy the small KTK recovery-attribution source change together with
the backend to get this behavior in the browser as well as at checkout.

When enabled, the linked video preview appears directly after the automatic-code instructions.
It uses the product photo and an ordinary link to its existing 720p highlight film. Neither the
video nor the image is attached or base64-embedded; there is no inline player, iframe or script.
The video loads only after a click. A hidden/unready product video is omitted, repeated video
URLs are shown once, and unsafe URLs are rejected. Product/media details are included in the
reviewed preview version and encrypted delivery snapshot.

## Reliability and checkout

Migration `202612210006-storefront-cart-followups.ts` adds one durable delivery row per cart.
The worker locks the cart, checks merged-cart delivery history, and claims the unique row
transactionally. Generated coupons use the existing promotion/redemption/reservation engine,
with a single redemption and restrictions to the original customer and selected departures.
They are not eligible for Ecwid synchronization.

Immediately before sending, the worker rechecks configuration, sender access, email opt-out,
cart selection, unpaid state and activity/offer expiry. A processing or completed Stripe payment
blocks issuing an offer. Both recovery and Message Center sender permissions must be available.
Only eligible ongoing carts with a first reminder are considered; no delivery rows are generated
for past/ineligible carts. The scan is bounded and advances through eligible carts.

Rendered content, recipient and configuration snapshot use the existing encrypted payload
storage helper. A provider timeout or interrupted send is **unknown**, never automatically
retried. Stale claims become unknown after 30 minutes and release the cart's editing lock.
Check Gmail and the saved preview before resolving an unknown attempt. Known pre-provider
failures can retry; unused generated coupons are disabled. Delivery is not claimed to be an
email-open or purchase event.

Before contacting the mail provider, the cart receives a durable `recoveryAutomationClosedAt`
marker. After this final follow-up, reopening or editing the cart does not restart its automatic
reminders; merging cart history carries the marker forward. Unknown sends also remain closed
to prevent duplicate contact. The first reminder worker and follow-up eligibility both enforce
the marker. This does not disable booking confirmations, experience reminders or deliberate
manual staff messages. Stale delivery maintenance still runs if this follow-up is paused.

`DISABLE_OUTBOUND_EMAIL=true` blocks real mail while preserving previews.
`DISABLE_BACKGROUND_JOBS=true` skips the scheduler; `DISABLE_OUTBOUND_MESSAGES=true`
also blocks follow-up delivery. No new environment-only business settings were introduced.

## Combined release handoff

Keep both existing `success-picks` worktrees and all their uncommitted changes. This feature
requires the OmniLodge migration and backend/UI artifact together. KTK's existing recovery
flow already consumes the versioned coupon offer; its additional recovery-attribution helper
preserves primary attribution when the newly tagged first/follow-up links are opened.
Preserve the existing KTK product groups, receipt, confirmation, barcode, meeting-point,
attribution and consent changes in the combined release.

The release agent must run current required CI and the normal immutable release/deployment
workflow when the owner authorizes that agent to release. Deploying code does not enable this
follow-up. Do not select real carts or enable delivery as part of this local handoff.
