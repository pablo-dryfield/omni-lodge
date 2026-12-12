# Message Center email designs

Create a reusable design in **Message Center → Emails → Templates → New template**. The visual editor includes the current storefront confirmation colours as a starting design, plus announcement and blank presets. Sections support text formatting, images, buttons, two columns, dividers and spacing. Reorder by dragging or using the up/down controls; duplicate, hide, delete, undo and redo are available. Change fonts, colours, width, alignment, padding and corner radius. Image URLs can use the configured meeting-point photo variable.

The **Editor** selector also offers Custom HTML / CSS, plain text and the existing advanced React Email source editor. Switching modes retains the previous mode's draft in the current editor session. HTML/CSS preview supports inline styles and style blocks, including media queries. External stylesheets, scripts, executable attributes and active embeds are excluded. Email clients support different CSS subsets; critical layout should use tables and inline styles. Advanced React source runs through the existing restricted server renderer and produces static email markup, rather than running JavaScript in the recipient's email or preview browser.

Insert variables at the text cursor, in the subject, or in image/button URLs. The picker includes booking business fields, formatted dates/times and amounts, add-ons and product meeting-point fields. Conditional visibility can hide a section when a selected variable is unavailable. The live preview defaults to clearly labelled sample data; search for a booking to preview actual details. Desktop/mobile, rendered HTML and plain-text views use the same rendering pipeline as sending.

## Composing and sending

In New message, Reply, Reply to all or Forward, choose **Email template**, select a booking when variables are required, and edit the copied design. These edits are a one-off message snapshot; they do not update the saved template. The original conversation/mailbox and email thread headers remain in use for replies. Individual messages are queued with the rendered subject/body and preview fingerprint. If live booking data changes before submission, the server requires a new preview. An accepted request remains idempotent and keeps its queued content after subsequent booking edits.

Broadcasts keep an immutable template draft, but render separately for each eligible recipient at dispatch. The preview booking ID is never reused as another recipient's data. If a recipient has several matching bookings, scalar variables use their earliest selected experience; `bookings_summary` contains all their selected bookings. The existing live audience/access checks and uncertain-send handling remain in effect. Missing required data skips a recipient with a visible error; sample values are never used for sending.

## Storage and validation

The existing `email_templates` table, permissions and actor fields are reused. Visual and HTML documents use versioned body prefixes (`@omnilodge-visual-email:1` and `@omnilodge-html-email:1`) under the existing `react_email` format. This preserves the current schema and existing template consumers; the renderer recognizes these declarative formats before generic interpolation or React source evaluation. No schema migration is required. Saved templates can also be used by existing Message Center automation rules.

Visual documents have bounded sections, validated typography/colours/URLs and allowlisted rich-text nodes. HTML is parsed and sanitized after variable interpolation; variables are escaped as data. Preview iframes are sandboxed, disable scripts/forms/navigation, and allow images for design previews. Custom React source editing retains the existing Update permission check; send-only users can use an unchanged saved source template. Template content, fingerprints and customer-specific output stay in the existing encrypted dispatch/message records.

Validation uses mock transports and a disposable loopback PostgreSQL database. No customer emails or WhatsApp messages are sent by the development checks.

Existing customer templates can keep the manifest aliases `customerName`, `customerEmail`, `customerPhone`, `bookingId`, `bookingReference`, `bookingDateDisplay`, `bookingTime`, `peopleCount` and `quantity`. They resolve from the selected recipient booking; date aliases refer to the experience, not when the order was created. Missing data remains a preview/send error. Supplier details and refund/amendment event-specific context are not inferred from a current booking.
