import { DEFAULT_BOOKING_QR_RULES } from '../services/messageCenter/bookingQrPolicy.js';
import type { ConfigDefinition } from "./appConfigRegistry.js";
import { DEFAULT_WHATSAPP_RATE_CARDS, WHATSAPP_RATE_CARDS_KEY } from './whatsappPricingConfig.js';
import { DEFAULT_STAFF_INVITES, STAFF_WHATSAPP_INVITES_KEY } from './staffWhatsAppInvites.js';

export const MESSAGE_CENTER_CONFIG: ConfigDefinition[] = [
  {key:'META_INBOX_ENABLED',label:'Messenger and Instagram inbox enabled',category:'Message Center',valueType:'boolean',defaultValue:false,impact:'high',description:'Enables the connected Facebook Page and Instagram professional-account inbox. Imports verified messages and delivery events into encrypted Message Center history. Sending always requires a staff preview and explicit confirmation. Provider access and App Review restrictions still apply. Changes apply on the next request or worker tick.'},
  {key:'META_INBOX_IMPORT_BATCH_SIZE',label:'Meta inbox webhook batch size',category:'Message Center',valueType:'number',defaultValue:50,validation:{required:true,integer:true,min:1,max:100},impact:'medium',description:'Maximum signed archived webhook entries normalized per worker tick. Duplicate events are idempotent. Does not change email or WhatsApp processing.'},
  {key:'META_INBOX_SYNC_PAGE_SIZE',label:'Meta inbox provider page size',category:'Message Center',valueType:'number',defaultValue:25,validation:{required:true,integer:true,min:1,max:100},impact:'low',description:'Maximum conversations or messages requested per explicit provider refresh. Provider cursors remain scoped to the connected account; refresh never sends a message.'},
  {key:'META_INBOX_UPLOAD_MB',label:'Messenger and Instagram upload limit (MiB)',category:'Message Center',valueType:'number',defaultValue:25,validation:{required:true,integer:true,min:1,max:25},impact:'high',description:'Maximum staff media upload size. Supported file types and provider-specific limits still apply. Media uploads do not send a customer message.'},
  {key:'META_INBOX_MEDIA_TIMEOUT_MS',label:'Meta inbox media timeout (ms)',category:'Message Center',valueType:'number',defaultValue:60000,validation:{required:true,integer:true,min:5000,max:120000},impact:'medium',description:'Timeout for a bounded media upload or attachment download. Credentials stay on the server. Does not enable automatic retries of a message send.'},
  {key:'META_INBOX_HUMAN_AGENT_ENABLED',label:'Meta inbox human-agent replies',category:'Message Center',valueType:'boolean',defaultValue:false,impact:'high',description:'Allows explicitly confirmed manual staff support replies with the HUMAN_AGENT tag between 24 hours and seven days after the customer message, subject to Meta availability. Never used for automated, marketing or broadcast messages. The normal reply window remains 24 hours.'},
  {key:'MESSAGE_CENTER_EMAIL_READ_TIMEOUT_MS',label:'Message Center Gmail read timeout (ms)',category:'Message Center',valueType:'number',defaultValue:10000,validation:{required:true,integer:true,min:1000,max:30000},impact:'low',description:'Timeout per Gmail history, profile or thread-content request. Reads do not retry automatically. Saved conversations remain available while a mailbox refresh fails or times out. Refreshes on the next read; does not change email sending.'},
  {key:STAFF_WHATSAPP_INVITES_KEY,label:'Staff WhatsApp group invitations',category:'Message Center',valueType:'json',defaultValue:JSON.stringify(DEFAULT_STAFF_INVITES),validation:{required:true,maxLength:20000,format:'staff-whatsapp-invites'},impact:'high',description:'Staff-only onboarding messages after the arrival date at a local calendar time. Includes active, approved staff profiles only, from an explicit arrival start date. Uses an approved static template matching these groups and existing WhatsApp opt-in or documented staff onboarding consent. Sends through the Message Center queue, with one delivery per staff approval. Never exposes these links as booking variables. Changes apply on the next evaluation; already submitted sends are never replayed.'},
  {key:WHATSAPP_RATE_CARDS_KEY,label:'WhatsApp estimated-cost rate cards (EUR)',category:'Message Center',valueType:'json',defaultValue:JSON.stringify(DEFAULT_WHATSAPP_RATE_CARDS),validation:{required:true,maxLength:250000,format:'whatsapp-rate-cards'},impact:'medium',description:'Dated Meta per-delivered-message rates, ISO recipient markets and inclusive volume tiers. Reporting estimates only; never changes Meta billing. Cards expire on through; add the next verified card before expiry. Other is the published fallback market for known ISO countries. Applies to the next report.'},
  {key:'MESSAGE_CENTER_WHATSAPP_NBP_URL',label:'WhatsApp cost-report NBP URL',category:'Message Center',valueType:'string',defaultValue:'https://api.nbp.pl/api/exchangerates/rates/a',validation:{required:true,format:'https-url',maxLength:300},impact:'low',description:'NBP Table A endpoint for reporting-only EUR/PLN quotes. Must remain on https://api.nbp.pl. Uses the latest published rate on or before each reporting date, with a seven-day holiday lookback. Does not change finance exchange rates.'},
  {key:'MESSAGE_CENTER_WHATSAPP_FX_TIMEOUT_MS',label:'WhatsApp cost-report FX timeout (ms)',category:'Message Center',valueType:'number',defaultValue:5000,validation:{required:true,integer:true,min:1000,max:15000},impact:'low',description:'Timeout per NBP request. Verified dated quotes use the cost-report cache duration; missing quotes remain unpriced. Applies to the next report.'},
  {key:'MESSAGE_CENTER_WHATSAPP_COST_CACHE_MINUTES',label:'WhatsApp cost report cache (minutes)',category:'Message Center',valueType:'number',defaultValue:60,validation:{required:true,integer:true,min:1,max:1440},impact:'low',description:'Reuses successful Meta pricing-analytics reports and dated NBP quotes for this duration. Manual refresh bypasses the Meta report cache. Native costs stay separate from rate-card estimates; EUR/PLN uses dated NBP quotes.'},
  {key:'MESSAGE_CENTER_BOOKING_QR_RULES',label:'Booking QR identifier by platform',category:'Message Center',valueType:'json',defaultValue:JSON.stringify(DEFAULT_BOOKING_QR_RULES),validation:{required:true,maxLength:20000,format:'booking-qr-rules'},impact:'high',description:'Select id or platform_booking_id for each booking platform. Unmapped platforms use default. fallbackToId controls missing external references. Affects newly generated QR images and previews; existing sent tickets keep their original code. The counter scanner accepts both internal IDs and exact platform references.'},
  {key:'MESSAGE_CENTER_WHATSAPP_GROUPS',label:'WhatsApp groups by experience weekday',category:'Message Center',valueType:'json',defaultValue:JSON.stringify({groups:[],weekdays:{},products:{}}),validation:{required:true,maxLength:50000,format:'whatsapp-weekday-groups'},impact:'high',description:'Group invite links for booking messages. Configure groups [{id,name,url}], weekdays {monday:groupId,...}, and optional products {productId:{monday:groupId,...}} overrides. Uses the booked experience day in Europe/Warsaw. Available as whatsapp_group_url, whatsapp_group_code and whatsapp_group_name. An unconfigured day remains missing, never another day’s group. Applies to the next preview/send.'},
  {key:'MESSAGE_CENTER_WHATSAPP_UPLOAD_MB',label:'WhatsApp media upload limit (MiB)',category:'Message Center',valueType:'number',defaultValue:16,validation:{required:true,integer:true,min:1,max:100},impact:'high',description:'Maximum team media upload size. Meta limits for each file type also apply. Refreshes on the next upload.'},
  {key:'MESSAGE_CENTER_WHATSAPP_UPLOAD_TIMEOUT_MS',label:'WhatsApp media upload timeout (ms)',category:'Message Center',valueType:'number',defaultValue:60000,validation:{required:true,integer:true,min:5000,max:120000},impact:'medium',description:'Timeout for a Meta media transfer. Does not change send-message retry behavior. Refreshes on the next upload.'},
  {key:'MESSAGE_CENTER_MEDIA_DRIVE_FOLDER',label:'Message Center media Drive folder',category:'Message Center',valueType:'string',defaultValue:'Message Center/Media',validation:{required:true,maxLength:500},impact:'medium',description:'Private Google Drive folder for reusable WhatsApp media. Existing saved files keep their Drive IDs when the folder changes. Uses the configured Drive connection.'},
  {
    key: "MESSAGE_CENTER_ENABLED",
    label: "Message Center enabled",
    category: "Message Center",
    valueType: "boolean",
    defaultValue: true,
    impact: "high",
    description:
      "Enables the team email/WhatsApp inbox and explicitly submitted messages. Opening the page never sends a message. Uses existing Gmail and WhatsApp connections.",
  },
  {
    key: "MESSAGE_CENTER_MAX_RECIPIENTS",
    label: "Maximum broadcast recipients",
    category: "Message Center",
    valueType: "number",
    defaultValue: 1000,
    validation: { required: true, integer: true, min: 1, max: 5000 },
    impact: "high",
    description:
      "Maximum unique addresses or phone numbers in a frozen broadcast audience. Duplicate booking contacts receive one message. Applies on the next preview/send.",
  },
  {
    key: "MESSAGE_CENTER_SENDS_PER_MINUTE",
    label: "Message Center send rate",
    category: "Message Center",
    valueType: "number",
    defaultValue: 12,
    validation: { required: true, integer: true, min: 1, max: 120 },
    impact: "high",
    description:
      "Maximum Message Center submissions per channel/account in a rolling minute. Provider limits may be lower. Explicitly queued messages wait when this limit is reached. Applies on the next worker tick.",
  },
  {
    key: "MESSAGE_CENTER_EMAIL_DAILY_LIMIT",
    label: "Message Center daily email limit",
    category: "Message Center",
    valueType: "number",
    defaultValue: 300,
    validation: { required: true, integer: true, min: 1, max: 10000 },
    impact: "high",
    description:
      "Maximum Message Center email submissions per mailbox in a rolling 24 hours, leaving room for booking notifications. Does not change provider quotas. Applies on the next worker tick.",
  },
  {
    key: "MESSAGE_CENTER_RETENTION_DAYS",
    label: "Message Center history retention (days)",
    category: "Message Center",
    valueType: "number",
    defaultValue: 180,
    validation: { required: true, integer: true, min: 7, max: 730 },
    impact: "high",
    description:
      "Retention for encrypted conversation content, dispatch records and broadcast recipient history. The existing private WhatsApp source keeps its separate short retention. Applies on the next daily cleanup.",
  },
  {
    key: "MESSAGE_CENTER_EMAIL_RENDER_MB",
    label: "Email conversation download limit (MiB)",
    category: "Message Center",
    valueType: "number",
    defaultValue: 8,
    validation: { required: true, integer: true, min: 1, max: 16 },
    impact: "high",
    description:
      "Maximum estimated Gmail message bytes downloaded per conversation refresh. Larger messages retain their headers and a visible full-content warning. Protects backend memory. Applies on the next conversation refresh.",
  },
];

export const MESSAGE_CENTER_CONFIG_KEYS = MESSAGE_CENTER_CONFIG.map(
  (entry) => entry.key,
);
