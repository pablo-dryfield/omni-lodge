import { Router, type Response, type NextFunction } from "express";
import { randomUUID } from "node:crypto";
import authMiddleware from "../middleware/authMiddleware.js";
import type { AuthenticatedRequest } from "../types/AuthenticatedRequest.js";
import HttpError from "../errors/HttpError.js";
import AuditLog from "../models/AuditLog.js";
import { assertMessageAccess } from "../services/messageCenter/access.js";
import {
  rows,
  conversationDetail,
  conversation,
  publicConversation,
} from "../services/messageCenter/store.js";
import {
  channelOf,
  requireUuid,
  normalizeCriteria,
  textField,
  normalizeAddress,
  contactKey,
} from "../services/messageCenter/policy.js";
import { audience, options } from "../services/messageCenter/audience.js";
import {
  audienceFingerprint,
  submitDispatch,
  campaignList,
  campaignDetail,
  changeCampaign,
} from "../services/messageCenter/dispatch.js";
import {
  emailInbox,
  syncEmailThread,
  mailbox,
  emailAttachment,
  emailOriginalUrl,
} from "../services/messageCenter/email.js";
import { whatsappTemplates } from "../services/messageCenter/whatsapp.js";
import { getWhatsAppSourceStatus } from "../services/whatsappMessageService.js";
import { hasBackupGmailAccount } from "../services/bookings/gmailClient.js";
import type { ConversationRow } from "../services/messageCenter/types.js";
import {
  ingestionDetails,
  inboxProcessing,
  importInbox,
  importPreview,
  conversationBookings,
  bookingConversations,
} from "../services/messageCenter/context.js";

const router = Router();
type Handler = (req: AuthenticatedRequest, res: Response) => Promise<unknown>;
const route =
  (action: string, handler: Handler) =>
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    void assertMessageAccess(req, action)
      .then(() => handler(req, res))
      .catch(next);
  };
const offset = (value: unknown) => {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n) || n < 0 || n > 100000)
    throw new HttpError(400, "Invalid page.");
  return n;
};
const audit = async (
  req: AuthenticatedRequest,
  action: string,
  id: string,
  meta: Record<string, unknown> = {},
) =>
  AuditLog.create({
    actorId: req.authContext!.id,
    action,
    entity: "message_center",
    entityId: id,
    metaJson: meta,
  });
router.use(authMiddleware, (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});
router.get(
  "/options",
  route("view", async (_req, res) => {
    res.json({
      ...(await options()),
      mailboxes: ["primary", ...(hasBackupGmailAccount() ? ["backup"] : [])],
      whatsapp: await getWhatsAppSourceStatus(),
    });
  }),
);
router.get(
  "/whatsapp/templates",
  route("view", async (_req, res) => {
    res.json(await whatsappTemplates());
  }),
);
router.get(
  "/email/imports",
  route("view", async (req, res) => {
    res.json(
      await importInbox(
        mailbox(req.query.account ?? "primary"),
        textField(req.query.q, 200, "Search"),
        req.query.cursor
          ? textField(req.query.cursor, 1024, "Import page")
          : undefined,
        textField(req.query.status, 32, "Processing status"),
      ),
    );
  }),
);
router.get(
  "/email/imports/:id",
  route("view", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1)
      throw new HttpError(400, "Invalid stored email.");
    res.json(await importPreview(id));
  }),
);
router.post(
  "/email/open",
  route("view", async (req, res) => {
    const result = await syncEmailThread(
      mailbox(req.body.account),
      textField(req.body.threadId, 128, "Thread", true),
    );
    if (!result)
      throw new HttpError(404, "No readable email in this conversation.");
    res.json({ id: result.id });
  }),
);
router.get(
  "/conversations/:id/bookings",
  route("view", async (req, res) => {
    res.json(
      await conversationBookings(
        requireUuid(req.params.id),
        offset(req.query.offset),
      ),
    );
  }),
);
router.get(
  "/booking-conversations/:id",
  route("view", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1)
      throw new HttpError(400, "Invalid booking.");
    res.json(
      await bookingConversations(
        id,
        req.query.refresh === "1",
        offset(req.query.offset),
      ),
    );
  }),
);
router.get(
  "/conversations",
  route("view", async (req, res) => {
    const channel = channelOf(req.query.channel ?? "email"),
      q = textField(req.query.q, 200, "Search"),
      account = req.query.account
        ? textField(req.query.account, 80, "Account")
        : null;
    const address = normalizeAddress(channel, q);
    const where = ["c.channel=:channel"];
    const params: Record<string, unknown> = {
      channel,
      actor: req.authContext!.id,
      offset: offset(req.query.offset),
      q: "%" + q.replace(/[\\%_]/g, "\\$&") + "%",
      key: address ? contactKey(channel, address) : null,
    };
    if (account) {
      where.push("c.account_key=:account");
      params.account = account;
    }
    if (q)
      where.push(
        "(c.display_name ILIKE :q OR c.subject ILIKE :q OR c.contact_key=:key)",
      );
    if (req.query.unread === "1")
      where.push("(r.read_at IS NULL OR r.read_at<c.last_inbound_at)");
    const found = await rows<ConversationRow>(
      `SELECT c.*,(c.last_inbound_at IS NOT NULL AND (r.read_at IS NULL OR r.read_at<c.last_inbound_at)) unread FROM message_center_conversations c LEFT JOIN message_center_reads r ON r.conversation_id=c.id AND r.user_id=:actor WHERE ${where.join(" AND ")} ORDER BY c.last_message_at DESC,c.id DESC LIMIT 26 OFFSET :offset`,
      params,
    );
    res.json({
      rows: found.slice(0, 25).map(publicConversation),
      hasMore: found.length > 25,
    });
  }),
);
router.post(
  "/email/sync",
  route("view", async (req, res) => {
    const result = await emailInbox(
      mailbox(req.body.account ?? "primary"),
      textField(req.body.query, 500, "Gmail search"),
      req.body.cursor
        ? textField(req.body.cursor, 2000, "Next page")
        : undefined,
    );
    const found = result.ids.length
      ? await rows<ConversationRow>(
          "SELECT c.*,(c.last_inbound_at IS NOT NULL AND (r.read_at IS NULL OR r.read_at<c.last_inbound_at)) unread FROM message_center_conversations c LEFT JOIN message_center_reads r ON r.conversation_id=c.id AND r.user_id=:actor WHERE c.id IN(:ids) ORDER BY c.last_message_at DESC",
          { ids: result.ids, actor: req.authContext!.id },
        )
      : [];
    let processing: Awaited<ReturnType<typeof inboxProcessing>> = [];
    const warnings: string[] = [];
    let processingAvailable = true;
    try {
      processing = await inboxProcessing(
        String(req.body.account ?? "primary"),
        found.map((c) => c.provider_thread_id),
      );
    } catch {
      processingAvailable = false;
      warnings.push(
        "Booking ingestion history is unavailable. Mailbox messages are still shown.",
      );
    }
    res.json({
      ...result,
      warnings,
      rows: found.map((c) => ({
        ...publicConversation(c),
        processingAvailable,
        imports: processing
          .filter(
            (e) => e.threadId?.replace(/^backup:/, "") === c.provider_thread_id,
          )
          .map((e) => e.get({ plain: true })),
      })),
    });
  }),
);
router.get(
  "/conversations/:id",
  route("view", async (req, res) => {
    const id = requireUuid(req.params.id);
    const warnings: string[] = [];
    if (req.query.refresh === "1") {
      const c = await conversation(id);
      if (c.channel === "email")
        try {
          const synced = await syncEmailThread(
            mailbox(c.account_key),
            c.provider_thread_id,
          );
          if (synced?.providerHasOlderMessages)
            warnings.push(
              "Showing the latest 100 messages from Gmail. Open the original conversation for its older messages.",
            );
        } catch (error) {
          warnings.push(
            `Mailbox refresh failed; showing the retained conversation. ${error instanceof Error ? error.message : "Provider unavailable"}`,
          );
        }
    }
    const before = req.query.before
      ? textField(req.query.before, 40, "Message date")
      : undefined;
    if (before && !Number.isFinite(Date.parse(before)))
      throw new HttpError(400, "Invalid message date.");
    const detail = await conversationDetail(
      id,
      before,
      req.query.beforeId ? requireUuid(req.query.beforeId) : undefined,
    );
    let ingestion: Awaited<ReturnType<typeof ingestionDetails>> = [];
    let processingAvailable = true;
    if (detail.channel === "email") {
      try {
        ingestion = await ingestionDetails(
          detail.account,
          detail.messages.map((m) => m.providerId),
        );
      } catch {
        processingAvailable = false;
        warnings.push(
          "Booking ingestion history is unavailable. The retained email is still shown.",
        );
      }
    }
    let gmailUrl: string | null = null;
    if (detail.channel === "email") {
      try {
        gmailUrl = await emailOriginalUrl(
          mailbox(detail.account),
          detail.providerThreadId,
        );
      } catch {
        if (!warnings.length)
          warnings.push(
            "The mailbox is unavailable; showing the retained conversation.",
          );
      }
    }
    res.json({
      ...detail,
      warnings,
      messages: detail.messages.map((m) => ({
        ...m,
        ...(detail.channel === "email" && processingAvailable
          ? {
              processing:
                ingestion.find((e) => e.providerId === m.providerId) ?? null,
            }
          : {}),
      })),
      gmailUrl,
    });
  }),
);
router.post(
  "/conversations/:id/read",
  route("view", async (req, res) => {
    const id = requireUuid(req.params.id);
    await conversation(id);
    await rows(
      "INSERT INTO message_center_reads(conversation_id,user_id,read_at) VALUES(:id,:actor,now()) ON CONFLICT(conversation_id,user_id) DO UPDATE SET read_at=now() RETURNING conversation_id",
      { id, actor: req.authContext!.id },
    );
    res.json({ read: true });
  }),
);
router.patch(
  "/conversations/:id/contact",
  route("update", async (req, res) => {
    const id = requireUuid(req.params.id),
      c = await conversation(id);
    if (
      c.channel !== "whatsapp" ||
      !["opt_in", "opt_out"].includes(req.body.action)
    )
      throw new HttpError(400, "Choose an opt-in or opt-out action.");
    await rows(
      `INSERT INTO message_center_contact_preferences(channel,contact_key,${req.body.action === "opt_in" ? "opted_in_at" : "opted_out_at"},updated_by) VALUES('whatsapp',:key,now(),:actor) ON CONFLICT(channel,contact_key) DO UPDATE SET ${req.body.action === "opt_in" ? "opted_in_at=now(),opted_out_at=NULL" : "opted_out_at=now()"},updated_by=:actor,updated_at=now() RETURNING contact_key`,
      { key: c.contact_key, actor: req.authContext!.id },
    );
    await rows(
      `UPDATE message_center_conversations SET ${req.body.action === "opt_in" ? "opted_in_at=now(),opted_out_at=NULL" : "opted_out_at=now()"},updated_at=now() WHERE channel='whatsapp' AND contact_key=:key RETURNING id`,
      { key: c.contact_key },
    );
    await audit(req, "contact." + req.body.action, id);
    res.json({ saved: true });
  }),
);
router.get(
  "/conversations/:id/attachments/:messageId/:attachmentId",
  route("view", async (req, res) => {
    const a = await emailAttachment(
      requireUuid(req.params.id),
      textField(req.params.messageId, 256, "Message", true),
      textField(req.params.attachmentId, 2048, "Attachment", true),
    );
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(a.filename)}`,
    );
    res.send(a.bytes);
  }),
);
router.post(
  "/audience/preview",
  route("view", async (req, res) => {
    const result = await audience(
      normalizeCriteria(req.body.criteria ?? {}),
      channelOf(req.body.channel),
    );
    res.json({
      ...result,
      audienceHash: audienceFingerprint(result.recipients),
    });
  }),
);
router.get(
  "/groups",
  route("view", async (req, res) => {
    res.json(
      await rows(
        "SELECT id,name,channel,criteria,created_at,updated_at FROM message_center_groups WHERE channel=:channel ORDER BY name,id",
        { channel: channelOf(req.query.channel) },
      ),
    );
  }),
);
router.post(
  "/groups",
  route("create", async (req, res) => {
    const id = randomUUID(),
      name = textField(req.body.name, 120, "Group name", true),
      channel = channelOf(req.body.channel),
      criteria = normalizeCriteria(req.body.criteria ?? {});
    await rows(
      "INSERT INTO message_center_groups(id,name,channel,criteria,created_by) VALUES(:id,:name,:channel,CAST(:criteria AS jsonb),:actor) RETURNING id",
      {
        id,
        name,
        channel,
        criteria: JSON.stringify(criteria),
        actor: req.authContext!.id,
      },
    );
    await audit(req, "group.created", id);
    res.json({ id });
  }),
);
router.put(
  "/groups/:id",
  route("update", async (req, res) => {
    const id = requireUuid(req.params.id),
      name = textField(req.body.name, 120, "Group name", true),
      criteria = normalizeCriteria(req.body.criteria ?? {});
    const result = await rows(
      "UPDATE message_center_groups SET name=:name,criteria=CAST(:criteria AS jsonb),updated_at=now() WHERE id=:id RETURNING id",
      { id, name, criteria: JSON.stringify(criteria) },
    );
    if (!result.length) throw new HttpError(404, "Group not found.");
    await audit(req, "group.updated", id);
    res.json({ id });
  }),
);
router.delete(
  "/groups/:id",
  route("delete", async (req, res) => {
    const id = requireUuid(req.params.id);
    await rows("DELETE FROM message_center_groups WHERE id=:id RETURNING id", {
      id,
    });
    await audit(req, "group.deleted", id);
    res.json({ deleted: true });
  }),
);
router.get(
  "/campaigns",
  route("view", async (req, res) => {
    const found = await campaignList(
      channelOf(req.query.channel),
      offset(req.query.offset),
    );
    res.json({ rows: found.slice(0, 25), hasMore: found.length > 25 });
  }),
);
router.get(
  "/campaigns/:id",
  route("view", async (req, res) => {
    res.json(await campaignDetail(requireUuid(req.params.id)));
  }),
);
router.post(
  "/campaigns",
  route("create", async (req, res) => {
    const result = await submitDispatch(req, req.body);
    await audit(req, "dispatch.submitted", result.id, {
      status: result.status,
    });
    res.status(202).json(result);
  }),
);
router.post(
  "/campaigns/:id/action",
  route("update", async (req, res) => {
    const id = requireUuid(req.params.id),
      result = await changeCampaign(id, String(req.body.action));
    await audit(req, "dispatch." + req.body.action, id);
    res.json(result);
  }),
);
export default router;
