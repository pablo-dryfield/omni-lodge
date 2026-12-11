import type { ConfigDefinition } from "./appConfigRegistry.js";

export const MESSAGE_CENTER_CONFIG: ConfigDefinition[] = [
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
