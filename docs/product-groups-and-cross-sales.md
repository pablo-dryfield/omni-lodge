# Product groups, confirmation emails and success-page cross-sales

## Set up activities

Open **Settings → Products → Product groups** with company-wide catalogue access. Creating and saving groups requires catalogue update permission. Every save records a new configuration version and the editor's user ID. Two editors cannot overwrite the same revision.

1. Choose **New group**, enter a name and add products in the desired order. A product can appear in several groups. Renaming a group keeps its original key.
2. Select **Success page** or **Confirmation email** and choose its **Default group**. The success page starts with Recommended, containing Food Tour Krakow, Shooting Range, Bottomless Brunch and Go-Karting where those catalogue IDs exist. Email starts with no recommendations. Either placement can use any enabled group. Choose **No recommendations** to hide the section outside the guest ranges.
3. Add guest ranges as needed. Both endpoints are inclusive. A blank maximum has no upper limit. Ranges may have gaps and cannot overlap. The largest quantity on one booked activity is the party size. Two experiences for the same eight people count as eight guests.
4. Check **Guest count** and save. For example, an After Purchase group starting at eight guests can put Go-Karting first. This example is local preview data. The initial database migration creates no guest rules.
5. For a WordPress page that processes shortcodes, paste the code displayed in the editor, such as `[ktk_product_group key="recommended"]`. Code-rendered templates need an explicit placement. Clean product links from those placements do not claim a success-page referral.

Enabled groups, their names and membership are public. Use public-facing names. The email placement rules stay in the admin API. Inactive products are filtered out. Unassign a group from both placements before disabling or deleting it. A disabled or missing group leaves its shortcode hidden. Update any external placements before deleting a group.

## Offer a discount on the next booking

Open **Settings → Products → Product groups**, choose **Success page** or **Confirmation email**, then select an existing **Discount code** and save. You need company-wide catalogue editing rights and permission to view storefront promotions. The selections start at **No discount code**. Use the same code in both tabs, choose different codes or leave either tab off. Clearing a selection keeps the recommendations and the promotion itself intact.

Each selection covers that tab’s default group and guest ranges. Check **Guest count** to see how the group and the code’s product restrictions overlap. Customers see the code only when at least one qualifying activity is shown. If only some cards qualify, those cards say **Code applies**. The success page includes a copy button. The HTML and plain-text emails give the code as text. Customers enter it in their next cart.

The current promotion determines the wording, such as **10% off**, **10 zł off per person** or **10 zł off per booking**. Minimum subtotal, add-on exclusions and expiry in Krakow time appear when applicable. Prices on cards remain the catalogue starting prices. The paid order, referral links and email permissions stay unchanged.

The public groups feed carries no code or promotion assignment. The paid confirmation and eligible email each check the promotion when generated. Paused, deleted, out-of-date, exhausted and incompatible offers are omitted. Displaying an offer does not reserve a redemption. An already sent email cannot update, and checkout rechecks the current promotion and cart.

Only a promotion without product restrictions says **all activities in our store**. A restricted code that also covers products outside the recommendations says **selected activities in our store**. Matching every recommended product alone never makes a code storewide. Minimum spend and add-on exclusions still apply.

## Booking confirmation email

The customer email uses the latest saved groups at composition time. Saving a change affects future emails. Messages already delivered keep the activities and prices that were in them. Choosing a different group or guest range for one placement leaves the other placement alone. Editing the products inside a shared group affects every placement using it.

Only confirmed, paid storefront orders qualify. In the new website notice, **ACCEPT ALL** requests activity offers in the next booking confirmation. **Customise** lets customers choose email offers separately from personalised ads, measurement and embeds. The email choice starts unchecked. Previous cookie decisions, ads alone and WhatsApp preferences never request offers. There is no checkout field, newsletter enrolment or additional message.

The website keeps the separate request in the same tab for up to 30 minutes. Customers can withdraw it from the preferences panel before pressing Pay. At Pay, the browser consumes it once and submits it separately from payment. The one-order path covers ordinary direct Stripe bookings. Shared, recovered, free and partner orders do not use that path. The request cannot delay payment. A late or unavailable request may leave just the normal confirmation. A submitted withdrawal can suppress an offer while the order is still awaiting dispatch. An email already being sent cannot be recalled.

The order endpoint checks the existing confirmation token under lock. The server records the version, action source, decision and receipt times, hashed choice identifier, recipient key and checkout attempt. The credential authenticates the checkout session. It does not verify ownership of the mailbox. Changed recipients, replaced attempts and replayed requests do not inherit an earlier grant. An active email opt-out in Message Center or a recorded withdrawal wins. A current standing email opt-in remains eligible independently. A one-booking choice never changes the contact subscription or the anonymous cookie receipts.

The section follows the booking information, barcode, meeting directions, terms and support details. It omits purchased products, inactive offers, expired fixed dates and products without a usable image or price. Each activity links directly to the product. HTML and plain text use the same order and links. Large receipts have priority over extra cards. A failed recommendation lookup, missing preference or empty selection leaves the normal confirmation available. Operator notices, transfer instructions and cancellations do not include offers.

An example product link is `/store2/shooting-range-34/?utm_source=email_confirmation&utm_medium=email&utm_campaign=post_booking&utm_content=shooting-range-34`. The last value identifies the activity. Links contain no customer details, order identifiers or success-page proof. Email clicks remain separate from success-page conversion reporting. The storefront keeps its existing Measurement controls and protects external campaign attribution.

## What a receipt can claim

Recommendations load separately from the booking confirmation. The customer retains access to the receipt when the catalogue or group service is unavailable. Already purchased activities are omitted. The receipt shows each product's minimum party size where applicable. A guest range selects a group, it does not change an activity's own booking rules.

The receipt links use `utm_source=success_page`, `utm_medium=internal`, `utm_campaign=post_booking` and the product slug or `all_activities` in `utm_content`. The URLs contain no order ID, email or confirmation token. A copied URL alone cannot establish an order relationship.

With Measurement enabled, a visible group or a click counts once per eligible receipt. The latest click supplies a one-use proof in the same browser tab. A new external campaign takes precedence. Withdrawal clears the local proof and requests invalidation of the pending link. Without Measurement the cards still work.

The original and subsequent orders must be paid, confirmed storefront orders with the same trimmed email address and currency. The follow-up must include the clicked new activity, or another new activity after **View all activities**, and settle within 24 hours of the preceding payment. One receipt links to at most one paid follow-up. Later receipts can carry the original acquisition forward. Separate tabs, blocked storage, a failed request or a different email can leave a sale unlinked.

## Read the report

**Marketing → Cross-sales** groups orders by original source and currency. Expand the details for campaign, keyword and ad ID. The original acquisition stays on the original order. No extra conversion is submitted to Google Ads by this report.

- Date filters select original storefront order creation dates in UTC. Product filters apply to the original booking lines. Linked follow-up sales can include other activities and later dates.
- Revenue uses eligible paid booking base amounts. Combined revenue adds each linked order once. Unlinked success-page sales appear separately.
- Receipt conversion divides receipts with a linked paid order by receipts with an observed recommendation. It cannot describe visitors who declined Measurement.
- Direct and combined ROAS use the same Google Ads spend for the reporting period in a matching currency. The spend is not allocated to individual products or keywords. Filtered results use the same spend denominator.
- A 120 PLN original booking and 270 PLN linked sale on 30 PLN spend give 390 PLN combined revenue. Direct ROAS is 4× and combined ROAS is 13×. These figures are illustrative.

## Local review boundary

The local preview saves to an isolated file and uses sample orders, sample discounts and an example report. Screenshots and example clicks do not establish live sales or email delivery. A coordinated release requires the five activity-recommendation database migrations, the OmniLodge API and admin changes, and the website's storefront and consent assets. Rollback guards protect saved group revisions, discount selections, email placements, one-booking decisions and recorded referrals.

The combined local work also includes [personal cart-recovery follow-ups](cart-recovery-personal-followup.md), with a sixth migration (`202612210006`). This follow-up remains disabled by default; publishing the combined code must not select real carts or enable sending.
