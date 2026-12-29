# Message Center

`/message-center` is the staff workspace for Gmail and the existing Meta WhatsApp Business integration. The former Bookings Emails panel is available under **Emails → Booking imports**, including its processing diagnostics and reprocessing tools. Older booking-email links redirect there. Booking-specific email history remains available in booking details.

## Access and conversations

The `message-center` page and `message-center-conversations` module use the existing Access Control system. Initial grants go to active administrator, owner, manager and assistant-manager roles. Existing revoked grants are preserved. The company-wide inbox is denied to product-scoped accounts, partners and other users without explicit page and module permissions. Queued messages recheck the sending user's active account, role and permissions before delivery.

Emails use the existing primary and backup Gmail connections. Replies retain the original mailbox, Gmail thread ID, subject, Message-ID references and reply headers. Reply-all excludes the sending mailbox and its available aliases. Forwarding creates a new conversation and includes the original content and supported attachments. New individual emails support Cc and Bcc; broadcasts use separate private messages.

Gmail search and pagination run against the provider. Opening a conversation imports its recent messages within a bounded download budget. Large content is explicitly marked and can be opened in its owning Gmail mailbox. HTML rendering uses a sandbox and restrictive content policy, with remote tracking resources blocked. Attachments are retrieved only after an authorized request for that conversation.

### Booking email history

The booking-details Emails tab reads saved history and starts a separate Gmail lookup against the configured primary and backup mailboxes. Gmail matches the customer's email address or platform booking reference, with a paginated **More matching mail** action. Shared platform notification addresses are excluded from customer-address searches. Provider failures remain visible without removing saved messages or rerunning a booking parser.

The archive query resolves matching imported emails once, then joins their mailbox-scoped thread/message identities to stored conversations. An imported message already archived under the same mailbox and Gmail message ID is shown through its conversation only. An uncached message in the same thread remains available as a retained import; identical IDs in different mailboxes remain separate. Parser status and errors stay attached to messages. The collapsed **Booking ingestion history** section retains the original preview and explicit reprocessing controls.

WhatsApp incoming messages, quoted context, edits, revocations and delivery updates flow through the existing verified webhook queue. Conversation content and full contact addresses are encrypted using the existing configuration encryption key. The pre-existing masked WhatsApp source keeps its separate short retention. Message Center history starts with newly received webhook events and any provider history included in a valid onboarding; it cannot reconstruct old full phone numbers from masked suffixes.

## Messenger and Instagram

These channels have separate inboxes and reply controls. Enable **Messenger and Instagram Inbox** in the existing Control Panel after connecting the business Page and Instagram account in Social Media → Meta. The switch defaults off. Page credentials, Meta permissions and App Review remain provider requirements; a configured token alone is not a verified connection.

Verified webhooks populate encrypted local conversations. Refresh imports one bounded page of provider history at a time; it never sends a message. Instagram may expose only recent message bodies, so older provider history cannot be promised. Earlier messages already retained in OmniLodge remain available under Message Center retention. Unread badges are local to each staff user. Delivered/read labels require provider receipts; a send acknowledgement alone means **sent**.

Replies require an immutable preview and explicit confirmation. Text and one uploaded attachment are separate sends. A lost or ambiguous response remains **unknown**, is not retried automatically, and blocks an identical new reply until an administrator records their provider checks and acknowledges duplicate risk. Status polling only inspects the saved result. Human-agent support replies beyond 24 hours are separately configurable, default off and limited to the provider's seven-day support window.

With Facebook Login, Instagram replies use the configured linked Page's Send API with `platform=instagram`, while contacts, attachment ownership and resource permissions remain scoped to the Instagram business account. Uploaded attachment IDs must use that Page route. Instagram-account-route previews created by older releases require a new preview before submission; saved sent or uncertain outcomes remain intact.

Attachments are retrieved only when staff open them, through the authenticated backend with fixed provider CDN boundaries and size/type checks. Booking links require an exact reference in a retained customer message, a unique booking match and explicit confirmation. A social account ID or name does not establish a booking match. Linked bookings open the same permission-controlled booking actions used elsewhere.

The legacy email/WhatsApp broadcasts, groups, templates and automation rules do not send through these new channels. Configuration, connection checks and write enablement remain in their existing systems. Reviewers, external and product-scoped accounts do not gain company-wide inbox access. PostgreSQL integration tests use synthetic databases and injected transports, including a two-connection pool concurrency check.

## Groups and broadcasts

Staff can preview recipients using inclusive experience dates, product types, products, local start times, platforms, explicit booking IDs, selected add-ons (any/all), booking/payment statuses and a customer/reference search. Filters combine. Cancelled and no-show bookings are excluded unless explicitly selected. Contacts are deduplicated by normalized email or international phone number, with all matching booking IDs retained. Missing/invalid contact details are counted separately.

Saved groups retain reusable filters. A submitted broadcast freezes its selected recipient snapshot and message, independent of later group edits. If the audience changes between preview and submission, a fresh preview is required. Booking/contact eligibility is rechecked at dispatch, so subsequently cancelled or changed bookings can be skipped. Staff can pause, resume or cancel remaining queued recipients.

Sent & broadcasts shows per-contact delivery, errors, conversations and responses. Email **sent** means Gmail accepted the message; it is not proof of delivery or reading. WhatsApp delivered/read states come from Meta callbacks. A quoted reply is matched to its specific outgoing message; an unquoted reply is attributed only to the most recent preceding dispatch in that conversation and is labelled as a conversation reply.

## WhatsApp restrictions

Free text is allowed only within 24 hours of an inbound customer message. Outside that window, staff must use an approved Meta template. Existing booking-variable template bindings can supply recipient-specific booking details for broadcasts. An initiation requires recorded WhatsApp opt-in. STOP/opt-out preferences survive content cleanup and reconnection; staff must explicitly record renewed opt-in to lift them.

The source's authenticated offboarding event overrides an older completed setup's Connected label. A fresh setup is allowed after confirmed offboarding of the current generation. It creates a new generation and does not replay the previous onboarding's one-time history synchronization.

Provider references: [Meta sending rules](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages), [Gmail threading](https://developers.google.com/workspace/gmail/api/guides/threads).

## Delivery controls

Settings → Control Panel → **Message Center** contains the enable switch, maximum recipients, per-minute send rate, rolling daily email limit, history retention and email download budget. Values refresh at the relevant operation without a restart. Content retention does not remove the minimal hashed opt-out preference.

The queue uses durable request identities, a frozen payload hash, transactional claims and an account/channel rate check. Provider writes are not blindly retried. Unconfirmed delivery and stale in-flight claims remain **unknown** for manual verification. Meta does not offer a send idempotency key. Gmail uses a stable RFC Message-ID for reconciliation. Opening or refreshing Message Center never submits an outgoing message.

Local runs must set `DISABLE_OUTBOUND_MESSAGES=true`, `DISABLE_OUTBOUND_EMAIL=true` and `DISABLE_BACKGROUND_JOBS=true`. Integration tests create an isolated loopback PostgreSQL database with synthetic customers and fake transports; they never send to customers. Live end-to-end testing is restricted to the owner's explicitly authorized test destination.
