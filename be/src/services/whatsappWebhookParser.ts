import { createHmac, timingSafeEqual } from 'node:crypto';

import type { WhatsAppConfig } from '../config/whatsappConfig.js';
import type {
  NormalizedWhatsAppAccountStateEvent,
  NormalizedWhatsAppHistorySyncEvent,
  NormalizedWhatsAppMessageEvent,
  NormalizedWhatsAppStatusEvent,
  NormalizedWhatsAppTemplateEvent,
  NormalizedWhatsAppWebhookEvent,
  WhatsAppMessageDirection,
  WhatsAppTemplateWebhookSource,
  WhatsAppWebhookBatch,
  WhatsAppWebhookParserOptions,
  WhatsAppWebhookSource,
} from '../types/whatsapp.js';

type UnknownRecord = Record<string, unknown>;
const MAX_NORMALIZED_TEXT_LENGTH = 4_000;
const MAX_DELIVERY_ERROR_CODE_LENGTH = 32;
const MAX_DELIVERY_ERROR_TITLE_LENGTH = 256;
const MAX_DELIVERY_ERROR_DETAILS_LENGTH = 512;
const DELIVERY_ERROR_UNSAFE_CONTROLS =
  /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const DELIVERY_ERROR_SECRET_ASSIGNMENT =
  /(\b(?:authorization|appsecret[_ -]?proof|client[_ -]?(?:secret|token)|app[_ -]?secret|access[_ -]?token|refresh[_ -]?token|api[_ -]?key|secret|password)\b["']?\s*[:=]\s*)(?:(["'])(?:bearer\s+)?[^"']*\2|["']?(?:bearer\s+)?[^\s,;}\]"']+["']?)/gi;
const DELIVERY_ERROR_EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const DELIVERY_ERROR_PHONE = /(?<!\d)\+?\d(?:[\s()./-]*\d){7,14}(?!\d)/g;
const DELIVERY_ERROR_URL = /https?:\/\/\S+/gi;

export class WhatsAppWebhookSignatureError extends Error {
  constructor() {
    super('Invalid WhatsApp webhook signature');
    this.name = 'WhatsAppWebhookSignatureError';
  }
}

export type WhatsAppWebhookValidationCode =
  | 'INVALID_JSON'
  | 'INVALID_OBJECT'
  | 'MISSING_WABA_ID'
  | 'UNEXPECTED_WABA_ID'
  | 'MISSING_CHANGE_VALUE'
  | 'MISSING_PHONE_NUMBER_ID'
  | 'UNEXPECTED_PHONE_NUMBER_ID';

export class WhatsAppWebhookValidationError extends Error {
  readonly safeCode: WhatsAppWebhookValidationCode;

  constructor(safeCode: WhatsAppWebhookValidationCode, message: string) {
    super(message);
    this.name = 'WhatsAppWebhookValidationError';
    this.safeCode = safeCode;
  }
}

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const records = (value: unknown): UnknownRecord[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

const nonEmptyString = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
};

const providerId = (value: unknown): string | null => {
  const stringValue = nonEmptyString(value);
  if (stringValue && /^\d{1,64}$/.test(stringValue)) return stringValue;
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : null;
};

const contentString = (value: unknown): string | null =>
  typeof value === 'string' ? value.slice(0, MAX_NORMALIZED_TEXT_LENGTH) : null;

const nestedRecord = (record: UnknownRecord, key: string): UnknownRecord | null => {
  const value = record[key];
  return isRecord(value) ? value : null;
};

const normalizeDeliveryErrorCode = (value: unknown): string | null => {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0
      ? String(value).slice(0, MAX_DELIVERY_ERROR_CODE_LENGTH)
      : null;
  }
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  return /^\d{1,32}$/.test(normalized) ? normalized : null;
};

const sanitizeDeliveryErrorText = (value: unknown, maxLength: number): string | null => {
  if (typeof value !== 'string') return null;
  const normalized = value
    .replace(DELIVERY_ERROR_UNSAFE_CONTROLS, ' ')
    .replace(DELIVERY_ERROR_SECRET_ASSIGNMENT, '$1[redacted]')
    .replace(DELIVERY_ERROR_EMAIL, '[email redacted]')
    .replace(DELIVERY_ERROR_PHONE, '[number redacted]')
    .replace(DELIVERY_ERROR_URL, '[link redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized ? normalized.slice(0, maxLength) : null;
};

type NormalizedDeliveryError = {
  deliveryErrorCode: string | null;
  deliveryErrorTitle: string | null;
  deliveryErrorDetails: string | null;
};

const normalizeSingleDeliveryError = (error: UnknownRecord): NormalizedDeliveryError => {
  const deliveryErrorCode = normalizeDeliveryErrorCode(error.code);
  const deliveryErrorTitle = sanitizeDeliveryErrorText(
    error.title,
    MAX_DELIVERY_ERROR_TITLE_LENGTH,
  );
  const errorData = nestedRecord(error, 'error_data');
  const normalizedDetails =
    sanitizeDeliveryErrorText(errorData?.details, MAX_DELIVERY_ERROR_DETAILS_LENGTH)
    ?? sanitizeDeliveryErrorText(error.message, MAX_DELIVERY_ERROR_DETAILS_LENGTH)
    ?? sanitizeDeliveryErrorText(error.details, MAX_DELIVERY_ERROR_DETAILS_LENGTH);

  return {
    deliveryErrorCode,
    deliveryErrorTitle,
    deliveryErrorDetails: normalizedDetails === deliveryErrorTitle ? null : normalizedDetails,
  };
};

const deliveryErrorUsefulness = (error: NormalizedDeliveryError): number => {
  const hasCode = Boolean(error.deliveryErrorCode);
  const hasTitle = Boolean(error.deliveryErrorTitle);
  const hasDetails = Boolean(error.deliveryErrorDetails);
  const hasText = hasTitle || hasDetails;

  // Prefer an actionable code paired with provider context, followed by a
  // code-only entry, then text-only context. Detail text wins otherwise-equal
  // candidates, and the first provider entry wins an exact tie.
  const category = hasCode && hasText ? 3 : hasCode ? 2 : hasText ? 1 : 0;
  return (category * 10) + (hasDetails ? 2 : 0) + (hasTitle ? 1 : 0);
};

const normalizeDeliveryError = (status: UnknownRecord, statusName: string): {
  deliveryErrorCode: string | null;
  deliveryErrorTitle: string | null;
  deliveryErrorDetails: string | null;
} => {
  if (statusName.toLowerCase() !== 'failed') {
    return {
      deliveryErrorCode: null,
      deliveryErrorTitle: null,
      deliveryErrorDetails: null,
    };
  }

  let bestError: NormalizedDeliveryError | null = null;
  let bestUsefulness = -1;
  for (const error of records(status.errors)) {
    const normalized = normalizeSingleDeliveryError(error);
    const usefulness = deliveryErrorUsefulness(normalized);
    if (usefulness > bestUsefulness) {
      bestError = normalized;
      bestUsefulness = usefulness;
    }
  }

  return bestError ?? {
    deliveryErrorCode: null,
    deliveryErrorTitle: null,
    deliveryErrorDetails: null,
  };
};

const parseTimestamp = (value: unknown): Date | null => {
  let numericValue: number;

  if (typeof value === 'number') {
    numericValue = value;
  } else if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) {
    numericValue = Number(value.trim());
  } else {
    return null;
  }

  if (!Number.isFinite(numericValue) || numericValue < 0) return null;

  // Meta normally sends epoch seconds, while accepting milliseconds makes replay/import
  // handling deterministic without treating either numeric representation as text.
  const epochMilliseconds = numericValue >= 100_000_000_000 ? numericValue : numericValue * 1_000;
  const timestamp = new Date(epochMilliseconds);
  return Number.isNaN(timestamp.getTime()) ? null : timestamp;
};

const parseInteger = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
};

const extractMessageText = (message: UnknownRecord, allowDirectBody = false): string | null => {
  const text = nestedRecord(message, 'text');
  if (text) {
    const body = contentString(text.body);
    if (body !== null) return body;
  }

  for (const contentType of ['image', 'video', 'document'] as const) {
    const content = nestedRecord(message, contentType);
    if (content) {
      const caption = contentString(content.caption);
      if (caption !== null) return caption;
    }
  }

  const button = nestedRecord(message, 'button');
  const buttonText = button && (contentString(button.text) ?? contentString(button.payload));
  if (typeof buttonText === 'string') return buttonText;

  const interactive = nestedRecord(message, 'interactive');
  if (interactive) {
    const buttonReply = nestedRecord(interactive, 'button_reply');
    const listReply = nestedRecord(interactive, 'list_reply');
    const replyText = buttonReply
      ? contentString(buttonReply.title) ?? contentString(buttonReply.id)
      : listReply
        ? contentString(listReply.title)
          ?? contentString(listReply.description)
          ?? contentString(listReply.id)
        : null;
    if (replyText !== null) return replyText;
  }

  const reaction = nestedRecord(message, 'reaction');
  if (reaction) {
    const emoji = contentString(reaction.emoji);
    return emoji ? `[Reaction] ${emoji}` : '[Reaction removed]';
  }

  const location = nestedRecord(message, 'location');
  if (location) {
    const label = [contentString(location.name), contentString(location.address)]
      .filter((value): value is string => Boolean(value))
      .join(' — ');
    return label ? `[Location] ${label}` : '[Location shared]';
  }

  const sharedContacts = records(message.contacts)
    .map((contact) => contentString(nestedRecord(contact, 'name')?.formatted_name))
    .filter((value): value is string => Boolean(value));
  if (sharedContacts.length > 0) {
    return `[Contact shared] ${sharedContacts.slice(0, 3).join(', ')}`;
  }

  return allowDirectBody ? contentString(message.body) : null;
};

const inferNestedMessageType = (message: UnknownRecord): string | null => {
  const explicitType = nonEmptyString(message.type);
  if (explicitType) return explicitType;
  if (nestedRecord(message, 'text') || typeof message.body === 'string') return 'text';
  for (const contentType of ['image', 'video', 'document'] as const) {
    if (nestedRecord(message, contentType)) return contentType;
  }
  return null;
};

interface MessageContext {
  source: WhatsAppWebhookSource;
  direction: WhatsAppMessageDirection;
  wabaId: string;
  phoneNumberId: string;
  contactName: string | null;
}

const normalizeMessage = (
  message: UnknownRecord,
  context: MessageContext,
): NormalizedWhatsAppMessageEvent | null => {
  const messageId = nonEmptyString(message.id);
  const timestamp = parseTimestamp(message.timestamp);
  if (!messageId || !timestamp) return null;

  const outerType = nonEmptyString(message.type) ?? 'unknown';
  let action: NormalizedWhatsAppMessageEvent['action'] = 'create';
  let targetMessageId: string | null = null;
  let messageType = outerType;
  let text = extractMessageText(message);
  let contextMessageId = nonEmptyString(nestedRecord(message, 'context')?.id);

  if (outerType === 'reaction') {
    contextMessageId = nonEmptyString(nestedRecord(message, 'reaction')?.message_id) ?? contextMessageId;
  }

  if (outerType === 'edit') {
    action = 'edit';
    const edit = nestedRecord(message, 'edit');
    targetMessageId = nonEmptyString(edit?.original_message_id);
    const editedMessage = edit && nestedRecord(edit, 'message');
    if (editedMessage) {
      messageType = inferNestedMessageType(editedMessage) ?? outerType;
      text = extractMessageText(editedMessage, true);
      contextMessageId =
        nonEmptyString(nestedRecord(editedMessage, 'context')?.id) ?? contextMessageId;
    }
  } else if (outerType === 'revoke') {
    action = 'revoke';
    const revoke = nestedRecord(message, 'revoke');
    targetMessageId = nonEmptyString(revoke?.original_message_id);
    text = null;
  }

  return {
    kind: 'message',
    source: context.source,
    direction: context.direction,
    action,
    wabaId: context.wabaId,
    phoneNumberId: context.phoneNumberId,
    messageId,
    targetMessageId,
    senderWaId: nonEmptyString(message.from),
    recipientWaId: nonEmptyString(message.to),
    contactName: context.contactName,
    messageType,
    text,
    ...(action==='create'&&['image','audio','video','document','sticker','location','contacts','reaction','interactive','button'].includes(messageType)&&message[messageType]&&JSON.stringify(message[messageType]).length<=100000?{content:message[messageType] as Record<string,unknown>|Record<string,unknown>[]} :{}),
    contextMessageId,
    timestamp,
  };
};

const normalizeStatus = (
  status: UnknownRecord,
  wabaId: string,
  phoneNumberId: string,
): NormalizedWhatsAppStatusEvent | null => {
  const messageId = nonEmptyString(status.id);
  const statusName = nonEmptyString(status.status);
  const timestamp = parseTimestamp(status.timestamp);
  if (!messageId || !statusName || !timestamp) return null;

  const deliveryError = normalizeDeliveryError(status, statusName);
  const pricing=nestedRecord(status,'pricing');
  const safePrice=(v:unknown)=>typeof v==='string'&&/^[a-zA-Z0-9_]{1,64}$/.test(v)?v:null;

  return {
    kind: 'status',
    source: 'messages',
    wabaId,
    phoneNumberId,
    messageId,
    recipientWaId: nonEmptyString(status.recipient_id),
    status: statusName,
    conversationId: nonEmptyString(nestedRecord(status, 'conversation')?.id),
    timestamp,
    ...deliveryError,
    ...(pricing?{pricing:{billable:typeof pricing.billable==='boolean'?pricing.billable:null,category:safePrice(pricing.category),type:safePrice(pricing.type),model:safePrice(pricing.pricing_model),subtype:safePrice(pricing.subtype)}}:{}),
  };
};

const buildContactNameIndex = (value: UnknownRecord): Map<string, string> => {
  const names = new Map<string, string>();
  for (const contact of records(value.contacts)) {
    const waId = nonEmptyString(contact.wa_id);
    const name = nonEmptyString(nestedRecord(contact, 'profile')?.name);
    if (waId && name) names.set(waId, name);
  }
  return names;
};

const historyDirection = (
  message: UnknownRecord,
  threadId: string | null,
  businessDisplayPhone: string | null,
): WhatsAppMessageDirection => {
  const from = nonEmptyString(message.from);
  const to = nonEmptyString(message.to);
  if (threadId && from === threadId) return 'inbound';
  if (threadId && to === threadId) return 'outbound';

  const businessDigits = normalizedDigits(businessDisplayPhone);
  if (businessDigits && normalizedDigits(from) === businessDigits) return 'outbound';
  if (businessDigits && normalizedDigits(to) === businessDigits) return 'inbound';

  const historyStatus = nonEmptyString(nestedRecord(message, 'history_context')?.status)?.toUpperCase();
  if (historyStatus === 'RECEIVED') return 'inbound';
  if (historyStatus) return 'outbound';
  return 'inbound';
};

const normalizedDigits = (value: string | null): string | null => {
  const digits = value?.replace(/\D/g, '') ?? '';
  return digits || null;
};

const historyMediaDirection = (
  message: UnknownRecord,
  businessDisplayPhone: string | null,
): WhatsAppMessageDirection => {
  const businessDigits = normalizedDigits(businessDisplayPhone);
  const fromDigits = normalizedDigits(nonEmptyString(message.from));
  return businessDigits && fromDigits === businessDigits ? 'outbound' : 'inbound';
};

const parseMessagesChange = (
  value: UnknownRecord,
  wabaId: string,
  phoneNumberId: string,
): NormalizedWhatsAppWebhookEvent[] => {
  const events: NormalizedWhatsAppWebhookEvent[] = [];
  const contactNames = buildContactNameIndex(value);

  for (const message of records(value.messages)) {
    const senderWaId = nonEmptyString(message.from);
    const normalized = normalizeMessage(message, {
      source: 'messages',
      direction: 'inbound',
      wabaId,
      phoneNumberId,
      contactName: senderWaId ? contactNames.get(senderWaId) ?? null : null,
    });
    if (normalized) events.push(normalized);
  }

  for (const status of records(value.statuses)) {
    const normalized = normalizeStatus(status, wabaId, phoneNumberId);
    if (normalized) events.push(normalized);
  }

  return events;
};

const parseHistoryChange = (
  value: UnknownRecord,
  wabaId: string,
  phoneNumberId: string,
): NormalizedWhatsAppWebhookEvent[] => {
  const events: NormalizedWhatsAppWebhookEvent[] = [];
  const metadata = nestedRecord(value, 'metadata');
  const businessDisplayPhone = nonEmptyString(metadata?.display_phone_number);

  for (const historyChunk of records(value.history)) {
    const chunkMetadata = nestedRecord(historyChunk, 'metadata');
    const progress = parseInteger(chunkMetadata?.progress);
    const errors = records(historyChunk.errors);
    const errorCode = errors.length > 0
      ? String(errors.map((error) => error.code).find((code) => code !== undefined) ?? 'history_sync_failed')
      : null;
    const syncEvent: NormalizedWhatsAppHistorySyncEvent = {
      kind: 'history_sync',
      source: 'history',
      wabaId,
      phoneNumberId,
      status: errorCode === '2593109'
        ? 'declined'
        : errorCode
          ? 'failed'
          : progress === 100
            ? 'complete'
            : 'in_progress',
      progress,
      phase: parseInteger(chunkMetadata?.phase),
      chunkOrder: parseInteger(chunkMetadata?.chunk_order),
      errorCode,
    };
    events.push(syncEvent);

    for (const thread of records(historyChunk.threads)) {
      const threadId = nonEmptyString(thread.id);
      for (const message of records(thread.messages)) {
        const direction = historyDirection(message, threadId, businessDisplayPhone);
        const messageWithConversation = {
          ...message,
          ...(direction === 'inbound' && !nonEmptyString(message.from) && threadId
            ? { from: threadId }
            : {}),
          ...(direction === 'outbound' && !nonEmptyString(message.to) && threadId
            ? { to: threadId }
            : {}),
        };
        const normalized = normalizeMessage(messageWithConversation, {
          source: 'history',
          direction,
          wabaId,
          phoneNumberId,
          contactName: null,
        });
        if (normalized) events.push(normalized);
      }
    }
  }

  // History media enrichment is delivered as value.messages[] under field=history.
  // Retain only its normalized type/caption; never persist Meta media identifiers.
  for (const message of records(value.messages)) {
    const normalized = normalizeMessage(message, {
      source: 'history',
      direction: historyMediaDirection(message, businessDisplayPhone),
      wabaId,
      phoneNumberId,
      contactName: null,
    });
    if (normalized) events.push(normalized);
  }

  return events;
};

const parseMessageEchoesChange = (
  value: UnknownRecord,
  wabaId: string,
  phoneNumberId: string,
): NormalizedWhatsAppMessageEvent[] => {
  const events: NormalizedWhatsAppMessageEvent[] = [];

  for (const message of records(value.message_echoes)) {
    const normalized = normalizeMessage(message, {
      source: 'smb_message_echoes',
      direction: 'outbound',
      wabaId,
      phoneNumberId,
      contactName: null,
    });
    if (normalized) events.push(normalized);
  }

  return events;
};

type SupportedWebhookField =
  | WhatsAppWebhookSource
  | WhatsAppTemplateWebhookSource
  | 'account_update'
  | 'smb_app_state_sync';

const supportedField = (
  value: string | null,
): value is SupportedWebhookField =>
  value === 'messages'
  || value === 'history'
  || value === 'smb_message_echoes'
  || value === 'smb_app_state_sync'
  || value === 'account_update'
  || value === 'message_template_status_update'
  || value === 'message_template_quality_update'
  || value === 'message_template_components_update'
  || value === 'template_category_update';

const TEMPLATE_WEBHOOK_FIELDS = new Set<WhatsAppTemplateWebhookSource>([
  'message_template_status_update',
  'message_template_quality_update',
  'message_template_components_update',
  'template_category_update',
]);

const isTemplateWebhookField = (value: SupportedWebhookField): value is WhatsAppTemplateWebhookSource =>
  TEMPLATE_WEBHOOK_FIELDS.has(value as WhatsAppTemplateWebhookSource);

const safeWebhookDetails = (value: UnknownRecord): Record<string, unknown> => {
  const allowedKeys = [
    'event',
    'reason',
    'reason_info',
    'recommendation_info',
    'title',
    'description',
    'disable_date',
    'correct_category',
    'current_category',
    'new_category',
    'previous_category',
    'category_update_timestamp',
    'new_quality_score',
    'previous_quality_score',
  ] as const;
  const details: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    const candidate = value[key];
    if (typeof candidate === 'string') {
      details[key] = contentString(candidate);
    } else if (
      (typeof candidate === 'number' && Number.isFinite(candidate))
      || typeof candidate === 'boolean'
      || candidate === null
    ) details[key] = candidate;
  }
  const rejectionInfo = nestedRecord(value, 'rejection_info');
  if (rejectionInfo) {
    const nestedReason = contentString(rejectionInfo.reason);
    const nestedRecommendation = contentString(rejectionInfo.recommendation);
    if (details.reason_info === undefined && nestedReason !== null) {
      details.reason_info = nestedReason;
    }
    if (details.recommendation_info === undefined && nestedRecommendation !== null) {
      details.recommendation_info = nestedRecommendation;
    }
  }
  return details;
};

const parseTemplateChange = (
  field: WhatsAppTemplateWebhookSource,
  value: UnknownRecord,
  wabaId: string,
  entryTimestamp: unknown,
): NormalizedWhatsAppTemplateEvent[] => {
  const templateId = providerId(value.message_template_id)
    ?? providerId(value.template_id)
    ?? providerId(value.id);
  if (!templateId) return [];
  const rawTimestamp = value.timestamp
    ?? value.webhook_trigger_timestamp
    ?? value.category_update_timestamp
    ?? entryTimestamp;
  const occurredAt = parseTimestamp(rawTimestamp) ?? new Date();
  const event = nonEmptyString(value.event);
  const qualityValue = nonEmptyString(value.new_quality_score);
  const categoryValue = nonEmptyString(value.new_category)
    ?? nonEmptyString(value.correct_category)
    ?? nonEmptyString(value.category);
  return [{
    kind: 'template',
    source: field,
    wabaId,
    templateId,
    templateName: nonEmptyString(value.message_template_name)
      ?? nonEmptyString(value.template_name)
      ?? nonEmptyString(value.name),
    language: nonEmptyString(value.message_template_language)
      ?? nonEmptyString(value.message_template_language_and_locale_code)
      ?? nonEmptyString(value.template_language)
      ?? nonEmptyString(value.language),
    event,
    value: field === 'message_template_quality_update'
      ? qualityValue
      : field === 'template_category_update'
        ? categoryValue
        : event,
    previousValue: field === 'message_template_quality_update'
      ? nonEmptyString(value.previous_quality_score)
      : field === 'template_category_update'
        ? nonEmptyString(value.previous_category) ?? nonEmptyString(value.current_category)
        : null,
    category: nonEmptyString(value.message_template_category) ?? categoryValue,
    occurredAt,
    details: safeWebhookDetails(value),
  }];
};

const parseAccountUpdateChange = (
  value: UnknownRecord,
  wabaId: string,
  expectedPhoneNumberId: string,
): NormalizedWhatsAppAccountStateEvent[] => {
  const metadataPhoneNumberId = nonEmptyString(nestedRecord(value, 'metadata')?.phone_number_id);
  if (metadataPhoneNumberId && metadataPhoneNumberId !== expectedPhoneNumberId) {
    throw new WhatsAppWebhookValidationError(
      'UNEXPECTED_PHONE_NUMBER_ID',
      'WhatsApp webhook has an unexpected phone number id',
    );
  }

  const event = nonEmptyString(value.event)
    ?? nonEmptyString(nestedRecord(value, 'account_update')?.event);
  if (!event) return [];
  return [{
    kind: 'account_state',
    source: 'account_update',
    wabaId,
    // Meta's account_update payload may omit metadata.phone_number_id. This
    // connector intentionally supports one configured number per WABA, so such
    // account-level events are scoped to that configured number.
    phoneNumberId: metadataPhoneNumberId ?? expectedPhoneNumberId,
    event,
    unavailable: /(partner_removed|partner_app_uninstalled|offboarded|removed|disabled|blocked|banned|deleted|disconnected)/i.test(event),
  }];
};

const validateEntryWabaScope = (
  entryId: string,
  options: WhatsAppWebhookParserOptions,
): string => {
  if (entryId !== options.expectedWabaId) {
    throw new WhatsAppWebhookValidationError(
      'UNEXPECTED_WABA_ID',
      'WhatsApp webhook has an unexpected WABA id',
    );
  }
  return options.expectedWabaId;
};

const validateAccountUpdateWabaScope = (
  entryId: string,
  value: UnknownRecord,
  options: WhatsAppWebhookParserOptions,
): string => {
  // Meta's account_update lifecycle events are not uniform with message
  // events: entry.id can be the Business Portfolio ID while the affected WABA
  // is carried in value.waba_info.waba_id. Never trust the portfolio ID as the
  // WABA. If a nested WABA is present, it must exactly match this connector;
  // older events without waba_info retain the strict entry.id check.
  const nestedWabaId = nonEmptyString(nestedRecord(value, 'waba_info')?.waba_id);
  if (nestedWabaId) {
    if (nestedWabaId !== options.expectedWabaId) {
      throw new WhatsAppWebhookValidationError(
        'UNEXPECTED_WABA_ID',
        'WhatsApp webhook has an unexpected WABA id',
      );
    }
    return options.expectedWabaId;
  }
  return validateEntryWabaScope(entryId, options);
};

const validateChangeScope = (
  value: UnknownRecord,
  options: WhatsAppWebhookParserOptions,
): string => {
  const metadata = nestedRecord(value, 'metadata');
  const phoneNumberId = nonEmptyString(metadata?.phone_number_id);
  if (!phoneNumberId) {
    throw new WhatsAppWebhookValidationError(
      'MISSING_PHONE_NUMBER_ID',
      'WhatsApp webhook is missing its phone number id',
    );
  }
  if (phoneNumberId !== options.expectedPhoneNumberId) {
    throw new WhatsAppWebhookValidationError(
      'UNEXPECTED_PHONE_NUMBER_ID',
      'WhatsApp webhook has an unexpected phone number id',
    );
  }
  return phoneNumberId;
};

export const parseWhatsAppWebhookPayload = (
  payload: unknown,
  options: WhatsAppWebhookParserOptions,
): NormalizedWhatsAppWebhookEvent[] => {
  if (!isRecord(payload) || payload.object !== 'whatsapp_business_account') {
    throw new WhatsAppWebhookValidationError(
      'INVALID_OBJECT',
      'Webhook object must be whatsapp_business_account',
    );
  }

  const events: NormalizedWhatsAppWebhookEvent[] = [];
  for (const entry of records(payload.entry)) {
    const wabaId = nonEmptyString(entry.id);
    if (!wabaId) {
      throw new WhatsAppWebhookValidationError(
        'MISSING_WABA_ID',
        'WhatsApp webhook entry is missing its WABA id',
      );
    }

    for (const change of records(entry.changes)) {
      const field = nonEmptyString(change.field);
      if (!supportedField(field)) continue;

      const value = nestedRecord(change, 'value');
      if (!value) {
        throw new WhatsAppWebhookValidationError(
          'MISSING_CHANGE_VALUE',
          'WhatsApp webhook change is missing its value',
        );
      }
      if (field === 'account_update') {
        const accountWabaId = validateAccountUpdateWabaScope(wabaId, value, options);
        events.push(...parseAccountUpdateChange(
          value,
          accountWabaId,
          options.expectedPhoneNumberId,
        ));
        continue;
      }
      validateEntryWabaScope(wabaId, options);
      if (isTemplateWebhookField(field)) {
        events.push(...parseTemplateChange(field, value, wabaId, entry.time));
        continue;
      }
      const phoneNumberId = validateChangeScope(value, options);

      if (field === 'smb_app_state_sync') {
        // Coexistence requires this subscription. Validate its account scope, but
        // intentionally retain no address-book data: the morning brief only needs
        // messages and contact sync payloads contain personal data we do not use.
        continue;
      }
      if (field === 'messages') {
        events.push(...parseMessagesChange(value, wabaId, phoneNumberId));
      } else if (field === 'history') {
        events.push(...parseHistoryChange(value, wabaId, phoneNumberId));
      } else {
        events.push(...parseMessageEchoesChange(value, wabaId, phoneNumberId));
      }
    }
  }

  return events;
};

export const verifyWhatsAppWebhookSignature = (
  rawBody: Buffer,
  signatureHeader: unknown,
  appSecret: string,
): boolean => {
  if (!Buffer.isBuffer(rawBody)) {
    throw new TypeError('WhatsApp webhook signature verification requires a raw Buffer');
  }
  if (!appSecret) {
    throw new Error('WhatsApp app secret is required for webhook signature verification');
  }
  if (typeof signatureHeader !== 'string') return false;

  const match = /^sha256=([a-f0-9]{64})$/.exec(signatureHeader);
  if (!match) return false;

  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const supplied = Buffer.from(match[1], 'hex');
  return supplied.length === expected.length && timingSafeEqual(expected, supplied);
};

export const verifyMetaWebhookSignature = (
  rawBody: Buffer,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean => verifyWhatsAppWebhookSignature(rawBody, signatureHeader, appSecret);

export const parseMetaWebhook = (
  rawBody: Buffer,
  expectedIds: { wabaId: string; phoneNumberId: string },
): WhatsAppWebhookBatch => {
  if (!Buffer.isBuffer(rawBody)) {
    throw new TypeError('WhatsApp webhook parsing requires a raw Buffer');
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody.toString('utf8')) as unknown;
  } catch {
    throw new WhatsAppWebhookValidationError(
      'INVALID_JSON',
      'WhatsApp webhook body is not valid JSON',
    );
  }

  return {
    events: parseWhatsAppWebhookPayload(payload, {
      expectedWabaId: expectedIds.wabaId,
      expectedPhoneNumberId: expectedIds.phoneNumberId,
    }),
  };
};

export const parseSignedWhatsAppWebhook = (
  rawBody: Buffer,
  signatureHeader: unknown,
  config: Pick<WhatsAppConfig, 'metaAppSecret' | 'wabaId' | 'phoneNumberId'>,
): NormalizedWhatsAppWebhookEvent[] => {
  if (!verifyWhatsAppWebhookSignature(rawBody, signatureHeader, config.metaAppSecret)) {
    throw new WhatsAppWebhookSignatureError();
  }

  return parseMetaWebhook(rawBody, {
    wabaId: config.wabaId,
    phoneNumberId: config.phoneNumberId,
  }).events;
};
