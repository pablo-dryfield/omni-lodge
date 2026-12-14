import { randomUUID } from "node:crypto";
import sequelize from "../../config/database.js";
import HttpError from "../../errors/HttpError.js";
import { parseTaskAutomationRules } from '../../config/taskAutomationConfig.js';
import AuditLog from "../../models/AuditLog.js";
import { getConfigValue, refreshConfigCacheKeys } from "../configService.js";
import { MESSAGE_AUTOMATION_CONFIG_KEYS } from "../../config/messageAutomationConfig.js";
import { rows } from "./store.js";
import {
  normalizeAddress,
  contactKey,
  seal,
  payloadHash,
  textField,
  requireUuid,
} from "./policy.js";
import { assertMessageAccess, requestForActor } from "./access.js";
import {
  automationBooking,
  normalizeRule,
  renderAutomation,
  type AutomationRule,
  type RuleDefinition,
} from "./automationGuard.js";
import {
  bookingSelectSql,
  evaluateConditions,
  automationTiming,
  timingAnchorField,
  automationExperienceLowerBound,
  type BookingData,
} from "./automationPolicy.js";
type Delivery = {
  id: string;
  booking_id: string;
  rule_version: number;
  status: string;
  anchor_value: string | null;
  discovered_at: string;
  campaign_id: string | null;
};
const terminal = ["sent", "delivered", "read", "failed", "unknown"];
const instant = (v: unknown) => (v ? new Date(String(v)).toISOString() : null);
export async function listAutomationHistory(id: string, offset: number) {
  const list = await rows(
    `SELECT d.*,b.platform_booking_id reference,b.guest_first_name,b.guest_last_name,
      b.experience_date,b.experience_start_at,r.status delivery_status,r.last_error,r.conversation_id,r.replied_at
      FROM message_automation_deliveries d JOIN bookings b ON b.id=d.booking_id
      LEFT JOIN message_center_recipients r ON r.campaign_id=d.campaign_id
      WHERE d.rule_id = :id
      ORDER BY b.experience_date DESC NULLS LAST,b.experience_start_at DESC NULLS LAST,b.id DESC,d.id DESC
      LIMIT 26 OFFSET :offset`,
    { id: requireUuid(id), offset },
  );
  return { rows: list.slice(0, 25), hasMore: list.length > 25 };
}
export async function saveAutomation(
  raw: Record<string, unknown>,
  actorId: number,
  id?: string,
) {
  const definition = normalizeRule(raw.definition),
    name = textField(raw.name, 160, "Rule name", true);
  if (definition.taskPlannerRuleId) {
    await refreshConfigCacheKeys(['TASK_AUTOMATION_RULES']);
    if (!parseTaskAutomationRules(getConfigValue('TASK_AUTOMATION_RULES') ?? []).some(r => r.id === definition.taskPlannerRuleId && r.kind === 'booking_review'))
      throw new HttpError(400, 'Select an existing customer-feedback Task Planner rule.');
  }
  if (typeof raw.enabled !== "boolean")
    throw new HttpError(400, "Choose whether this rule is enabled.");
  const eligibleFrom =
    raw.eligibleFrom instanceof Date
      ? raw.eligibleFrom.toISOString()
      : raw.eligibleFrom
        ? String(raw.eligibleFrom)
        : new Date().toISOString();
  if (
    !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(eligibleFrom) ||
    !Number.isFinite(Date.parse(eligibleFrom))
  )
    throw new HttpError(
      400,
      "Choose a valid earliest booking time, including timezone.",
    );
  return sequelize.transaction(async (tx) => {
    let ruleId = id ? requireUuid(id) : randomUUID();
    if (id) {
      const [old] = await rows<AutomationRule>(
        "SELECT * FROM message_automation_rules WHERE id = :id FOR UPDATE",
        { id },
        tx,
      );
      if (!old) throw new HttpError(404, "Automation not found.");
      if (Number(raw.version) !== old.version)
        throw new HttpError(409, "This rule changed. Reload it before saving.");
      await rows(
        `UPDATE message_automation_rules SET name=:name,enabled=:enabled,definition=CAST(:definition AS jsonb),eligible_from=:eligible,version=version+1,scan_after_id=0,last_scanned_at=NULL,last_error=NULL,updated_by=:actor,updated_at=now() WHERE id = :id RETURNING id`,
        {
          id,
          name,
          enabled: raw.enabled,
          definition: JSON.stringify(definition),
          eligible: eligibleFrom,
          actor: actorId,
        },
        tx,
      );
      // Stop only unclaimed messages; an in-flight provider call remains visible and is never replayed.
      await rows(
        `UPDATE message_center_recipients SET status='cancelled',last_error='Automation rule changed.',updated_at=now() WHERE status='queued' AND campaign_id IN(SELECT campaign_id FROM message_automation_deliveries WHERE rule_id = :id) RETURNING id`,
        { id },
        tx,
      );
      await rows(
        `UPDATE message_center_campaigns SET status='cancelled',updated_at=now() WHERE status='queued' AND id IN(SELECT campaign_id FROM message_automation_deliveries WHERE rule_id = :id) AND NOT EXISTS(SELECT 1 FROM message_center_recipients WHERE campaign_id=message_center_campaigns.id AND status='sending') RETURNING id`,
        { id },
        tx,
      );
    } else
      await rows(
        `INSERT INTO message_automation_rules(id,name,enabled,definition,eligible_from,created_by,updated_by) VALUES(:id,:name,:enabled,CAST(:definition AS jsonb),:eligible,:actor,:actor) RETURNING id`,
        {
          id: ruleId,
          name,
          enabled: raw.enabled,
          definition: JSON.stringify(definition),
          eligible: eligibleFrom,
          actor: actorId,
        },
        tx,
      );
    await AuditLog.create(
      {
        actorId,
        action: id
          ? "message.automation.updated"
          : "message.automation.created",
        entity: "message_automation",
        entityId: ruleId,
        metaJson: { name, enabled: raw.enabled, definition, eligibleFrom },
      },
      { transaction: tx },
    );
    return (
      await rows<AutomationRule>(
        "SELECT * FROM message_automation_rules WHERE id = :id",
        { id: ruleId },
        tx,
      )
    )[0];
  });
}
export async function previewAutomation(
  raw: unknown,
  bookingId: number,
  eligibleFrom?: unknown,
) {
  const def = normalizeRule(raw),
    b = await automationBooking(bookingId),
    conditions = evaluateConditions(def.conditions, b);
  if (eligibleFrom !== undefined) {
    const earliest = Date.parse(String(eligibleFrom));
    if (!Number.isFinite(earliest))
      throw new HttpError(400, "Choose a valid earliest booking time.");
    if (new Date(String(b.createdAt)).getTime() < earliest) {
      conditions.trace = {
        matches: false,
        reason: "Booking was created before the configured earliest time.",
        conditions: conditions.trace,
      };
      conditions.matches = false;
    }
  }
  if (
    !def.includeCancelled &&
    ["cancelled", "refunded"].includes(String(b.status))
  ) {
    conditions.trace = {
      matches: false,
      reason: "Cancelled bookings are excluded.",
      conditions: conditions.trace,
    };
    conditions.matches = false;
  }
  if (b.mergedSource === true) {
    conditions.matches = false;
    conditions.trace = { matches: false, reason: "This is a merged source booking. Use the primary booking.", conditions: conditions.trace };
  }
  const timing = automationTiming(def.timing, b);
  let rendered: Awaited<ReturnType<typeof renderAutomation>> | null = null,
    error: string | null = null;
  try {
    rendered = await renderAutomation(def, b, false);
    await renderAutomation(def, b);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    error = e.message;
  }
  return {
    bookingId,
    reference: b.platformBookingId,
    conditions,
    timing,
    address: rendered?.address ?? null,
    preview: rendered?.preview ?? null,
    error,
  };
}
async function evaluateBooking(r: AutomationRule, b: BookingData, now: Date) {
  await sequelize.transaction(async (tx) => {
    // Same lock serializes overlapping workers for this rule+booking without serializing all providers.
    await rows(
      "SELECT pg_advisory_xact_lock(hashtext(:key))",
      { key: `message-automation:${r.id}:${b.id}` },
      tx,
    );
    const [current] = await rows<AutomationRule>(
      "SELECT * FROM message_automation_rules WHERE id = :id FOR SHARE",
      { id: r.id },
      tx,
    );
    if (!current?.enabled || current.version !== r.version) return;
    let [d] = await rows<Delivery>(
      "SELECT * FROM message_automation_deliveries WHERE rule_id = :rule AND booking_id = :booking FOR UPDATE",
      { rule: r.id, booking: b.id },
      tx,
    );
    if (d?.campaign_id) {
      const [recipient] = await rows<{
        status: string;
        last_error: string | null;
      }>(
        "SELECT status,last_error FROM message_center_recipients WHERE campaign_id = :id LIMIT 1",
        { id: d.campaign_id },
        tx,
      );
      if (recipient && ["sending", ...terminal].includes(recipient.status)) {
        await rows(
          "UPDATE message_automation_deliveries SET status=:status,reason=:reason,updated_at=now() WHERE id = :id RETURNING id",
          { id: d.id, status: recipient.status, reason: recipient.last_error },
          tx,
        );
        return;
      }
      if (recipient?.status === "queued") return; // the dispatch guard rechecks live data before sending
    }
    if (d && terminal.includes(d.status)) return;
    const matches = b.mergedSource !== true &&
      (r.definition.includeCancelled ||
        !["cancelled", "refunded"].includes(String(b.status))) &&
      evaluateConditions(r.definition.conditions, b, now).matches;
    if (!matches) {
      if (d)
        await rows(
          "UPDATE message_automation_deliveries SET status='skipped',reason='Booking does not match the rule.',updated_at=now() WHERE id = :id RETURNING id",
          { id: d.id },
          tx,
        );
      return;
    }
    const anchor = instant(b[timingAnchorField(r.definition.timing)]);
    const discovered =
      d && d.status !== "skipped" && instant(d.anchor_value) === anchor
        ? new Date(d.discovered_at)
        : now;
    const timing = automationTiming(r.definition.timing, b, now, discovered);
    // An initial historical scan is not a delivery attempt. Keep real scheduled
    // deliveries that later expire, but do not materialize already-expired history.
    if (timing.expired) {
      if (d)
        await rows(
          "UPDATE message_automation_deliveries SET status='skipped',reason=:reason,updated_at=now() WHERE id = :id RETURNING id",
          { id: d.id, reason: timing.reason },
          tx,
        );
      return;
    }
    const id = d?.id ?? randomUUID();
    await rows(
      `INSERT INTO message_automation_deliveries(id,rule_id,booking_id,rule_version,anchor_value,due_at,discovered_at,status,reason,task_planner_rule_id) VALUES(:id,:rule,:booking,:version,:anchor,:due,:discovered,'scheduled',:reason,:taskRule) ON CONFLICT(rule_id,booking_id) DO UPDATE SET rule_version=EXCLUDED.rule_version,anchor_value=EXCLUDED.anchor_value,due_at=EXCLUDED.due_at,discovered_at=EXCLUDED.discovered_at,status='scheduled',reason=EXCLUDED.reason,task_planner_rule_id=EXCLUDED.task_planner_rule_id,updated_at=now() RETURNING id`,
      {
        id,
        rule: r.id,
        booking: b.id,
        version: r.version,
        taskRule: r.definition.taskPlannerRuleId ?? null,
        anchor,
        due: timing.dueAt,
        discovered,
        reason: timing.reason,
      },
      tx,
    );
    if (!timing.ready) return;
    let rendered: Awaited<ReturnType<typeof renderAutomation>>;
    try {
      rendered = await renderAutomation(r.definition, b);
    } catch (e) {
      const reason =
        e instanceof HttpError
          ? e.message
          : "Template preview failed. Inspect the template before sending.";
      await rows(
        "UPDATE message_automation_deliveries SET status='blocked',reason=:reason,updated_at=now() WHERE id = :id RETURNING id",
        { id, reason: reason.slice(0, 500) },
        tx,
      );
      return;
    }
    const campaign = randomUUID(),
      recipient = randomUUID(),
      payload = { ...rendered.payload, automationDeliveryId: id };
    await rows(
      `INSERT INTO message_center_campaigns(id,name,channel,account_key,kind,criteria,payload_encrypted,request_hash,status,created_by) VALUES(:id,:name,:channel,:account,'individual','{}',CAST(:payload AS jsonb),:hash,'queued',:actor) RETURNING id`,
      {
        id: campaign,
        name: r.name,
        channel: r.definition.channel,
        account: rendered.account,
        payload: seal(payload),
        hash: payloadHash({
          rule: r.id,
          version: r.version,
          booking: b.id,
          id,
        }),
        actor: r.updated_by,
      },
      tx,
    );
    await rows(
      `INSERT INTO message_center_recipients(id,campaign_id,contact_key,address_encrypted,display_name,booking_ids,status) VALUES(:id,:campaign,:key,CAST(:address AS jsonb),:name,CAST(:bookings AS integer[]),'queued') RETURNING id`,
      {
        id: recipient,
        campaign,
        key: contactKey(r.definition.channel, rendered.address),
        address: seal(rendered.address),
        name: String(b.guestFullName || rendered.address),
        bookings: `{${b.id}}`,
      },
      tx,
    );
    await rows(
      "UPDATE message_automation_deliveries SET campaign_id=:campaign,status='queued',reason=NULL,updated_at=now() WHERE id = :id RETURNING id",
      { id, campaign },
      tx,
    );
  });
}
let evaluating = false,
  lastRun = 0;
export async function processMessageAutomations(now = new Date()) {
  if (
    evaluating ||
    process.env.DISABLE_BACKGROUND_JOBS === "true" ||
    process.env.DISABLE_OUTBOUND_MESSAGES === "true"
  )
    return;
  evaluating = true;
  try {
    await refreshConfigCacheKeys([
      ...MESSAGE_AUTOMATION_CONFIG_KEYS,
      "MESSAGE_CENTER_ENABLED",
    ]);
    if (
      getConfigValue("MESSAGE_AUTOMATION_ENABLED") !== true ||
      getConfigValue("MESSAGE_CENTER_ENABLED") !== true ||
      now.getTime() - lastRun <
        Number(getConfigValue("MESSAGE_AUTOMATION_INTERVAL_SECONDS")) * 1000
    )
      return;
    lastRun = now.getTime();
    const deadline =
      Date.now() +
      Number(getConfigValue("MESSAGE_AUTOMATION_WORK_SECONDS")) * 1000;
    await rows(
      `UPDATE message_automation_deliveries d SET status=r.status,reason=r.last_error,updated_at=now() FROM message_center_recipients r WHERE r.campaign_id=d.campaign_id AND d.status IN('queued','sending') AND r.status IN('sending','sent','delivered','read','failed','unknown') RETURNING d.id`,
    );
    const rules = await rows<AutomationRule>(
      "SELECT * FROM message_automation_rules WHERE enabled ORDER BY last_scanned_at NULLS FIRST,id LIMIT :limit",
      { limit: Number(getConfigValue("MESSAGE_AUTOMATION_RULE_BATCH")) },
    );
    for (const r of rules) {
      if (Date.now() >= deadline) break;
      try {
        await assertMessageAccess(
          await requestForActor(r.updated_by),
          "create",
        );
        const batch = Number(getConfigValue("MESSAGE_AUTOMATION_SCAN_BATCH"));
        const source = await rows<BookingData>(
          `SELECT ${bookingSelectSql} FROM bookings b WHERE NOT EXISTS(SELECT 1 FROM booking_merges m WHERE m.source_booking_id=b.id) AND b.created_at >= :since AND b.id > :after AND (:experienceSince IS NULL OR b.experience_date >= CAST(:experienceSince AS date)) AND NOT EXISTS(SELECT 1 FROM message_automation_deliveries d WHERE d.rule_id = :rule AND d.booking_id=b.id AND d.status IN('sent','delivered','read','failed','unknown')) ORDER BY b.id LIMIT :limit`,
          {
            since: r.eligible_from,
            experienceSince: automationExperienceLowerBound(r.definition.conditions),
            after: r.scan_after_id,
            limit: batch,
            rule: r.id,
          },
        );
        let scanned = 0;
        for (const b of source) {
          if (Date.now() >= deadline) break;
          await evaluateBooking(r, b, now);
          scanned++;
        }
        // Due reminders are independent of the full-scan cursor, so a busy account
        // doesn't delay existing reminders by several scan cycles.
        const due = await rows<{ booking_id: string }>(
          "SELECT booking_id FROM message_automation_deliveries WHERE rule_id = :id AND status IN('scheduled','blocked') AND due_at <= :now ORDER BY updated_at,due_at,id LIMIT :limit",
          { id: r.id, now, limit: batch },
        );
        const seen = new Set(source.slice(0, scanned).map((b) => String(b.id)));
        for (const d of due)
          if (Date.now() < deadline && !seen.has(String(d.booking_id)))
            await evaluateBooking(
              r,
              await automationBooking(Number(d.booking_id)),
              now,
            );
        await rows(
          "UPDATE message_automation_rules SET scan_after_id=:after,last_scanned_at=:now,last_error=NULL WHERE id = :id AND version=:version RETURNING id",
          {
            id: r.id,
            version: r.version,
            after:
              scanned === source.length && source.length < batch
                ? 0
                : scanned
                  ? source[scanned - 1].id
                  : r.scan_after_id,
            now,
          },
        );
      } catch (e) {
        await rows(
          "UPDATE message_automation_rules SET last_error=:error,last_scanned_at=:now WHERE id = :id RETURNING id",
          {
            id: r.id,
            now,
            error:
              e instanceof HttpError
                ? e.message
                : "Automation evaluation failed. Check server diagnostics.",
          },
        );
      }
    }
  } finally {
    evaluating = false;
  }
}
