import {withMediaCapacity} from '../services/messageCenter/mediaCapacity.js';
import { getVerifiedMcpWriteContext } from '../services/mcp/delegation.js';
import { renderEmailDispatchDraft } from '../services/messageCenter/emailBookingQr.js';
import EmailTemplate from '../models/EmailTemplate.js';
import {metaInboxConfig,metaInboxAsset} from '../services/messageCenter/metaInboxStore.js';
import {metaInboxContext,metaInboxConnectionHealth,assertMetaConversation,syncMetaInboxConversations,syncMetaInboxConversation} from '../services/messageCenter/metaInboxRead.js';
import {prepareMetaInboxReply,sendMetaInboxReply,metaInboxReplyResult,reviewMetaInboxReply,metaInboxReplyAttempts} from '../services/messageCenter/metaInboxSend.js';
import {uploadMetaInboxMedia,downloadMetaInboxAttachment} from '../services/messageCenter/metaInboxMedia.js';
import {previewMetaInboxBooking,linkMetaInboxBooking,unlinkMetaInboxBooking} from '../services/messageCenter/metaInboxBookings.js';
import {isMetaInboxChannel,metaAccount} from '../services/messageCenter/metaInboxPolicy.js';
import {readMetaApiConfig} from '../config/metaApiConfig.js';
import {whatsappUsageReport} from '../services/messageCenter/whatsappUsage.js';
import multer from 'multer';
import {storeWhatsAppMedia,readWhatsAppMedia,bookingQrPreview,whatsAppUploadLimit} from '../services/messageCenter/whatsappMedia.js';
import {renderWhatsAppDraft} from '../services/messageCenter/whatsappDraft.js';
import {whatsappConnection} from '../services/messageCenter/whatsapp.js';
import { emailVariableFields, searchEmailTemplateBookings, normalizeEmailDraft } from '../services/messageCenter/emailTemplates.js';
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
  payloadHash,
  channelOf,
  inboxChannelOf,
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
  bookingMailboxContact,
  refreshBookingEmail,
} from "../services/messageCenter/context.js";
import { bookingDeliveryHistory } from '../services/messageCenter/bookingDeliveryHistory.js';
import TaskLog from '../models/AssistantManagerTaskLog.js';
import { assertAutomationLogAccess } from '../services/taskAutomationLogService.js';
import { bookingRuleFields,operators } from '../services/messageCenter/automationPolicy.js';
import { previewAutomation,saveAutomation,listAutomationHistory } from '../services/messageCenter/automationService.js';
import { staffInvitationSettings,saveStaffInvitationSettings,submitStaffInvitationTemplate } from '../services/messageCenter/staffInvitations.js';
import { getTaskAutomationRules } from '../services/taskAutomationService.js';
import { confirmWhatsAppAdminActor } from '../controllers/whatsappAdminController.js';
import { reauthenticationFailureLimiter, templateMutationLimiter } from './whatsappAdminRoutes.js';
import { listEmailTemplates,createEmailTemplate,updateEmailTemplate } from '../controllers/bookingController.js';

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
router.get('/meta/status',route('view',async(_req,res)=>{
  const inbox=await metaInboxConfig(),api=await readMetaApiConfig();
  const health=await metaInboxConnectionHealth(api);
  res.json({enabled:inbox.enabled,humanAgent:inbox.humanAgent,uploadMb:inbox.uploadMb,
    channels:['messenger','instagram'].map(channel=>({channel,configured:Boolean(api.tokens.page&&(channel==='messenger'?api.pageId:api.instagramId)),...health}))});
}));
router.post('/meta/sync',route('view',async(req,res)=>{
  if(!isMetaInboxChannel(req.body.channel))throw new HttpError(400,'Choose Messenger or Instagram.');
  res.json(await syncMetaInboxConversations(req,req.body.channel,req.body.cursor));
}));
router.post('/meta/conversations/:id/refresh',route('view',async(req,res)=>{
  res.json(await syncMetaInboxConversation(req,requireUuid(req.params.id),req.body.cursor));
}));
router.get('/meta/conversations/:id',route('view',async(req,res)=>{
  const {api}=await metaInboxContext(req),id=requireUuid(req.params.id),c=await conversation(id);assertMetaConversation(c,api);
  if(req.query.channel&&req.query.channel!==c.channel)throw new HttpError(404,'Choose a conversation from this channel.');
  const before=req.query.before?textField(req.query.before,40,'Message date'):undefined;
  if(before&&!Number.isFinite(Date.parse(before)))throw new HttpError(400,'Invalid message date.');
  res.json(await conversationDetail(id,before,req.query.beforeId?requireUuid(req.query.beforeId):undefined));
}));
router.get('/meta/conversations/:id/replies',route('view',async(req,res)=>res.json(await metaInboxReplyAttempts(req,requireUuid(req.params.id),offset(req.query.offset)))));
router.post('/meta/replies/prepare',route('create',async(req,res)=>res.status(201).json(await prepareMetaInboxReply(req,req.body))));
router.get('/meta/replies/:id',route('view',async(req,res)=>res.json(await metaInboxReplyResult(req,requireUuid(req.params.id)))));
router.post('/meta/replies/:id/send',route('create',async(req,res)=>res.json(await sendMetaInboxReply(req,requireUuid(req.params.id),req.body.digest,req.body.confirmed))));
router.post('/meta/replies/:id/review',route('update',async(req,res)=>res.json(await reviewMetaInboxReply(req,requireUuid(req.params.id),req.body.reason,req.body.confirmed))));
router.post('/meta/media',route('create',async(req,res)=>withMediaCapacity(async()=>{
  const {inbox}=await metaInboxContext(req,'create');
  const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:inbox.uploadMb*1024**2,files:1}}).single('file');
  await new Promise<void>((resolve,reject)=>upload(req,res,error=>error?reject(new HttpError(400,'The upload exceeds the file limit or is invalid.')):resolve()));
  if(!req.file)throw new HttpError(400,'Choose a media file.');
  res.status(201).json(await uploadMetaInboxMedia(req,req.body.channel,req.file));
})));
router.get('/meta/conversations/:id/messages/:provider/attachments/:index',route('view',async(req,res)=>{
  const file=await downloadMetaInboxAttachment(req,requireUuid(req.params.id),textField(req.params.provider,256,'Message',true),Number(req.params.index));
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
  res.attachment(file.filename);res.type(file.contentType);res.send(file.bytes);
}));
router.post('/meta/conversations/:id/bookings/preview',route('update',async(req,res)=>res.json(await previewMetaInboxBooking(req,requireUuid(req.params.id),req.body))));
router.post('/meta/conversations/:id/bookings',route('update',async(req,res)=>res.json(await linkMetaInboxBooking(req,requireUuid(req.params.id),req.body))));
router.delete('/meta/conversations/:id/bookings/:bookingId',route('update',async(req,res)=>res.json(await unlinkMetaInboxBooking(req,requireUuid(req.params.id),Number(req.params.bookingId)))));
router.get('/staff-invitations',route('view',async(req,res)=>{
  res.json(await staffInvitationSettings(req,offset(req.query.offset)));
}));
router.put('/staff-invitations',route('update',async(req,res)=>{
  res.json(await saveStaffInvitationSettings(req));
}));
router.post('/staff-invitations/template',reauthenticationFailureLimiter,templateMutationLimiter,route('create',async(req,res)=>{
  if (await confirmWhatsAppAdminActor(req,res,'create a WhatsApp template') === null) return;
  res.json(await submitStaffInvitationTemplate(req));
}));
router.get('/automations/fields',route('view',async (_req,res)=>{
  const feedbackTasks=(await getTaskAutomationRules()).filter(r=>r.kind==='booking_review').map(r=>({value:r.id,label:r.name+(r.enabled?'':' (paused)')}));
  res.json({fields:bookingRuleFields.map(({column,...field})=>field),operators,feedbackTasks});
}));
router.get('/automations',route('view',async (req,res)=>{
  const list=await rows(`SELECT r.*,count(d.id)::integer matches,count(d.id) FILTER(WHERE d.status IN('sent','delivered','read'))::integer sent,count(d.id) FILTER(WHERE d.status IN('blocked','failed','unknown'))::integer issues FROM message_automation_rules r LEFT JOIN message_automation_deliveries d ON d.rule_id=r.id GROUP BY r.id ORDER BY r.updated_at DESC,r.id LIMIT 26 OFFSET :offset`,{offset:offset(req.query.offset)});
  res.json({rows:list.slice(0,25),hasMore:list.length>25});
}));
router.post('/automations/preview',route('view',async(req,res)=>{
  const id=Number(req.body.bookingId);
  if(!Number.isSafeInteger(id)||id<1) throw new HttpError(400,'Enter a booking ID.');
  res.json(await previewAutomation(req.body.definition,id,req.body.eligibleFrom));
}));
router.post('/automations',route('create',async(req,res)=>{
  res.status(201).json(await saveAutomation({...req.body,enabled:false},req.authContext!.id));
}));
router.patch('/automations/:id',route('update',async(req,res)=>{
  // Enabling a rule grants actual send authority, so it also requires Create.
  if(req.body.enabled===true) await assertMessageAccess(req,'create');
  res.json(await saveAutomation(req.body,req.authContext!.id,req.params.id));
}));
router.get('/automations/:id/history',route('view',async(req,res)=>{
  res.json(await listAutomationHistory(req.params.id,offset(req.query.offset)));
}));
router.get('/whatsapp/usage',route('view',async(req,res)=>res.json(await whatsappUsageReport(req.query.start,req.query.end,req.query.refresh==='1'))));
router.post('/whatsapp/media',route('create',async(req,res)=>withMediaCapacity(async()=>{
  const mediaUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:await whatsAppUploadLimit(),files:1}}).single('file');
  await new Promise<void>((resolve,reject)=>mediaUpload(req,res,error=>error?reject(new HttpError(400,'The upload exceeds the file limit or is invalid.')):resolve()));
  if(!req.file)throw new HttpError(400,'Choose a media file.');
  res.status(201).json(await storeWhatsAppMedia(req.file,req.authContext!.id));
})));
router.get('/whatsapp/media/:id',route('view',async(req,res)=>withMediaCapacity(async()=>{
 const result=await readWhatsAppMedia(requireUuid(req.params.id));
 res.setHeader('Content-Type',result.metadata.mimeType);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','private, max-age=60');
 res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(result.metadata.filename)}`);res.send(result.buffer);
})));
router.post('/whatsapp/preview',route('view',async(req,res)=>{
 const id=req.body.bookingId===undefined||req.body.bookingId===null?undefined:Number(req.body.bookingId);
 if(id!==undefined&&(!Number.isSafeInteger(id)||id<=0))throw new HttpError(400,'Choose a booking.');
 res.json(await renderWhatsAppDraft(req.body.message,id,!id));
}));
router.get('/whatsapp/meta-media/:id',route('view',async(req,res)=>withMediaCapacity(async()=>{
 const id=textField(req.params.id,64,'Media ID',true);if(!/^\d+$/.test(id))throw new HttpError(400,'Use a valid Meta media ID.');
 const c=await whatsappConnection();
 // The Graph call binds the ID to this business phone; no arbitrary URL is accepted.
 const result=await c.client.downloadMedia(c.token,c.phone,id);
 const inline=['image/jpeg','image/png','image/webp','audio/aac','audio/amr','audio/mpeg','audio/mp4','audio/ogg','video/mp4','video/3gpp'].includes(result.mimeType);
 res.setHeader('Content-Type',result.mimeType);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','private, max-age=60');res.setHeader('Content-Disposition',inline?'inline':'attachment');res.send(result.buffer);
})));
router.get('/whatsapp/bookings/:id/qr',route('view',async(req,res)=>{
 const preview=await bookingQrPreview(Number(req.params.id));res.json({qr:preview.qr,dataUrl:preview.dataUrl});
}));
router.post('/conversations/:id/messages/:provider/read',route('update',async(req,res)=>{
 const c=await conversation(requireUuid(req.params.id)),connection=await whatsappConnection();
 if(c.channel!=='whatsapp'||c.account_key!==connection.account)throw new HttpError(409,'Choose a conversation from the current WhatsApp connection.');
 const provider=textField(req.params.provider,256,'Message',true);
 const[m]=await rows('SELECT id FROM message_center_messages WHERE conversation_id=:id AND provider_message_id=:provider AND direction=\'inbound\'',{id:c.id,provider});
 if(!m)throw new HttpError(404,'Incoming WhatsApp message not found.');
 await connection.client.markMessageRead(connection.token,connection.phone,provider);
 await AuditLog.create({actorId:req.authContext!.id,action:'whatsapp.message.read',entity:'message_center_conversation',entityId:c.id,metaJson:{providerMessageId:provider}});res.json({read:true});
}));
router.get('/templates/email',route('view',async(req,res)=>listEmailTemplates(req,res)));
router.post('/templates/email',route('create',async(req,res)=>createEmailTemplate(req,res)));
router.patch('/templates/email/:templateId',route('update',async(req,res)=>updateEmailTemplate(req,res)));
router.get('/templates/email/variables',route('view',async(_req,res)=>res.json({fields:emailVariableFields()})));
router.get('/templates/email/bookings',route('view',async(req,res)=>res.json(await searchEmailTemplateBookings(textField(req.query.q,100,'Booking search')))));
router.post('/templates/email/preview',route('view',async(req,res)=>{
  let template = req.body.template;
  if (!template && req.body.templateId !== undefined) {
    const id = Number(req.body.templateId);
    if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400,'Choose an existing email template.');
    const saved = await EmailTemplate.findByPk(id);
    if (!saved?.isActive) throw new HttpError(409,'This email template is inactive or missing.');
    template = { templateId: id, templateType: saved.templateType, subjectTemplate: saved.subjectTemplate, bodyTemplate: saved.bodyTemplate };
  }
  const draft=await normalizeEmailDraft(req,{...template,bookingId:req.body.bookingId});
  if (req.body.includeBookingQr !== undefined && typeof req.body.includeBookingQr !== 'boolean') throw new HttpError(400,'Choose whether to include a booking QR.');
  const rendered=await renderEmailDispatchDraft(draft,req.body.includeBookingQr===true,!draft.bookingId);
  res.json({...rendered,previewHash:payloadHash(rendered),sample:!draft.bookingId});
}));
router.post('/templates/email/draft-preview',route('view',async(req,res)=>{
  const draft=await normalizeEmailDraft(req,req.body.draft);
  if (req.body.includeBookingQr !== undefined && typeof req.body.includeBookingQr !== 'boolean') throw new HttpError(400,'Choose whether to include a booking QR.');
  const rendered=await renderEmailDispatchDraft(draft,req.body.includeBookingQr===true,!draft.bookingId);
  res.json({...rendered,previewHash:payloadHash(rendered),sample:!draft.bookingId});
}));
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
router.get('/booking-contact/:id', route('view', async (req,res) => {
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1) throw new HttpError(400,'Invalid booking.');
  res.json(await bookingMailboxContact(id,req.query.includeSourceSnapshot==='1'));
}));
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
        req.query.channel ? channelOf(req.query.channel) : undefined,
      ),
    );
  }),
);
router.post('/booking-conversations/:id/refresh', route('view', async (req,res) => {
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1) throw new HttpError(400,'Invalid booking.');
  res.json(await refreshBookingEmail(id,mailbox(req.body.account),req.body.cursor ? textField(req.body.cursor,2048,'Mailbox page') : undefined));
}));
router.get('/booking-deliveries/:id',route('view',async(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1) throw new HttpError(400,'Invalid booking.');
  res.json(await bookingDeliveryHistory(id,channelOf(req.query.channel),offset(req.query.offset)));
}));
router.get('/task-context/:id',route('view',async(req,res)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<1) throw new HttpError(400,'Invalid task.');
  const log=await TaskLog.findByPk(id);
  if(!log?.meta.automationItemId) throw new HttpError(404,'No booking follow-up is linked to this task.');
  await assertAutomationLogAccess(log.meta,req);
  const [source]=await rows<{booking_id:string|null;meta:Record<string,unknown>}>(
    'SELECT booking_id,meta FROM task_automation_items WHERE task_log_id=:id',{id});
  const receipt=source?.meta.automaticCompletion as Record<string,unknown>|undefined;
  res.json({bookingId:source?.booking_id ? Number(source.booking_id) : null,
    conversationId:typeof receipt?.conversation_id==='string' ? requireUuid(receipt.conversation_id) : null});
}));
router.get(
  "/conversations",
  route("view", async (req, res) => {
    const channel = inboxChannelOf(req.query.channel ?? "email"),
      q = textField(req.query.q, 200, "Search"),
      account = req.query.account
        ? textField(req.query.account, 80, "Account")
        : null;
    const address = normalizeAddress(channel, q);
    let metaAccountKey:string|null=null;
    if(isMetaInboxChannel(channel)){
      const {api}=await metaInboxContext(req);
      const expected=metaAccount(channel,metaInboxAsset(api,channel));
      if(account&&account!==expected)throw new HttpError(409,'Choose the connected business account.');
      // Only current, selected account history is included in this channel view.
      metaAccountKey=expected;
    }
    const where = ["c.channel=:channel"];
    const params: Record<string, unknown> = {
      channel,
      actor: req.authContext!.id,
      offset: offset(req.query.offset),
      q: "%" + q.replace(/[\\%_]/g, "\\$&") + "%",
      key: address ? contactKey(channel, address) : null,
    };
    const selectedAccount=metaAccountKey??account;
    if (selectedAccount) {
      where.push("c.account_key=:account");
      params.account = selectedAccount;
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
    const retained=await conversation(id);
    if(isMetaInboxChannel(retained.channel)){
      const {api}=await metaInboxContext(req);assertMetaConversation(retained,api);
    }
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
    const mcpContext = getVerifiedMcpWriteContext(req, 'messages.send_saved_email');
    const result = mcpContext ? await submitDispatch(req, req.body, mcpContext) : await submitDispatch(req, req.body);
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
