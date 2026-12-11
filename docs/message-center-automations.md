# Message Center templates and booking automations

Open **Message Center → Templates** to edit the existing email templates or manage the connected Meta WhatsApp templates. WhatsApp administration retains its existing administrator authorization and reauthentication. Numbered body/header parameters can be mapped to booking variables; changing only those mappings preserves the approved Meta content. Content edits still follow Meta's review process.

Open **Message Center → Automations → New rule**. Rules are saved disabled; edit and enable one when its preview is correct. Sending requires the creator's current company-wide Message Center access and send permission. New rules include only bookings created after the configured earliest timestamp unless that timestamp is deliberately changed.

Example: choose **Guests → Greater than → 8**, **Created in OmniLodge at**, offset **60** minutes, and an email or approved WhatsApp template. The anchor is the stored OmniLodge creation timestamp, not an invented platform purchase timestamp. Source receipt, experience start/end, check-in and other stored timestamps are separate choices. Negative offsets mean before the anchor.

Conditions support nested AND/OR groups, numeric/text/date/boolean comparisons, field-to-field comparisons, date ranges and weekdays, relative time windows, missing values and add-on ID/name sets. The advanced JSON editor uses the same bounded, typed condition schema; it never evaluates scripts or constructs SQL from entered field names.

Each rule has a late-message policy and optional maximum lateness. The default permits a late message only while the experience is still upcoming. Cancelled bookings are excluded by default; explicitly include them for a cancellation-specific rule. The preview shows matching, schedule, rendered content and blocking reasons. Missing contact data, template variables, Meta approval or recorded WhatsApp opt-in block delivery.

The worker rechecks booking conditions, timing, contact, template and sender access before the existing Message Center queue calls the provider. Pending reminders follow amendments; accepted, failed or uncertain provider submissions are not automatically replayed. Each rule sends at most once per booking. Pausing or editing cancels unclaimed messages; an already in-flight send cannot be recalled. History links back to the booking, conversation and dispatch.

Evaluation interval, batch sizes and work budget are live Control Panel settings. The existing message rate/day limits and outbound-development kill switches apply. No rules or customer sends are enabled by the deployment itself.
