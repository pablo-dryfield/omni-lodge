import type { ConfigDefinition } from "./appConfigRegistry.js";
export const MESSAGE_AUTOMATION_CONFIG: ConfigDefinition[] = [
  {
    key: "MESSAGE_AUTOMATION_WORK_SECONDS",
    label: "Automation work budget per tick (seconds)",
    category: "Message Center",
    valueType: "number",
    defaultValue: 10,
    validation: { required: true, integer: true, min: 1, max: 60 },
    impact: "high",
    description:
      "Soft time budget between booking evaluations. Cursors persist so a large rule set cannot monopolize the Message Center worker.",
  },
  {
    key: "MESSAGE_AUTOMATION_ENABLED",
    label: "Message automation worker",
    category: "Message Center",
    valueType: "boolean",
    defaultValue: true,
    impact: "high",
    description:
      "Schedules only explicitly enabled rules. New rules are disabled. Rechecks booking conditions and sender permissions before dispatch; does not retry unknown sends.",
  },
  {
    key: "MESSAGE_AUTOMATION_INTERVAL_SECONDS",
    label: "Automation evaluation interval (seconds)",
    category: "Message Center",
    valueType: "number",
    defaultValue: 60,
    validation: { required: true, integer: true, min: 15, max: 3600 },
    impact: "high",
    description:
      "Live evaluation interval; delivery uses the existing Message Center rate limits. Applies on the next tick.",
  },
  {
    key: "MESSAGE_AUTOMATION_SCAN_BATCH",
    label: "Bookings per rule evaluation",
    category: "Message Center",
    valueType: "number",
    defaultValue: 250,
    validation: { required: true, integer: true, min: 10, max: 1000 },
    impact: "high",
    description:
      "Bounded keyset scan per enabled rule per tick; ongoing scans resume and wrap without losing older pending reminders.",
  },
  {
    key: "MESSAGE_AUTOMATION_RULE_BATCH",
    label: "Rules per automation tick",
    category: "Message Center",
    valueType: "number",
    defaultValue: 20,
    validation: { required: true, integer: true, min: 1, max: 100 },
    impact: "high",
    description:
      "Enabled rules selected fairly by their last evaluation time. Limits memory and database work.",
  },
];
export const MESSAGE_AUTOMATION_CONFIG_KEYS = MESSAGE_AUTOMATION_CONFIG.map(
  (x) => x.key,
);
