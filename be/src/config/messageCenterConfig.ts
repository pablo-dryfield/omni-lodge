import { DEFAULT_BOOKING_QR_RULES } from '../services/messageCenter/bookingQrPolicy.js';
import type { ConfigDefinition } from "./appConfigRegistry.js";

export const MESSAGE_CENTER_CONFIG: ConfigDefinition[] = [
  {key:'MESSAGE_CENTER_WHATSAPP_COST_CACHE_MINUTES',label:'WhatsApp cost report cache (minutes)',category:'Message Center',valueType:'number',defaultValue:60,validation:{required:true,integer:true,min:1,max:1440},impact:'low',description:'Reuses successful Meta pricing-analytics reports for this duration. Manual refresh bypasses the cache. Native costs are Meta-reported estimates; PLN conversions use the recorded currency rates.'},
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
