export type WhatsAppWebhookSource = 'messages' | 'history' | 'smb_message_echoes';
export type WhatsAppMessageDirection = 'inbound' | 'outbound';
export type WhatsAppMessageAction = 'create' | 'edit' | 'revoke';

export interface WhatsAppWebhookScope {
  wabaId: string;
  phoneNumberId: string;
  timestamp: Date;
}

export interface NormalizedWhatsAppMessageEvent extends WhatsAppWebhookScope {
  kind: 'message';
  source: WhatsAppWebhookSource;
  direction: WhatsAppMessageDirection;
  action: WhatsAppMessageAction;
  messageId: string;
  targetMessageId: string | null;
  senderWaId: string | null;
  recipientWaId: string | null;
  contactName: string | null;
  messageType: string;
  text: string | null;
  contextMessageId: string | null;
  content?:Record<string,unknown>|Record<string,unknown>[];
}

export interface NormalizedWhatsAppStatusEvent extends WhatsAppWebhookScope {
  kind: 'status';
  pricing?:{billable:boolean|null;category:string|null;type:string|null;model:string|null;subtype:string|null};
  source: 'messages';
  messageId: string;
  recipientWaId: string | null;
  status: string;
  conversationId: string | null;
  deliveryErrorCode: string | null;
  deliveryErrorTitle: string | null;
  deliveryErrorDetails: string | null;
}

export interface NormalizedWhatsAppHistorySyncEvent {
  kind: 'history_sync';
  source: 'history';
  wabaId: string;
  phoneNumberId: string;
  status: 'in_progress' | 'complete' | 'declined' | 'failed';
  progress: number | null;
  phase: number | null;
  chunkOrder: number | null;
  errorCode: string | null;
}

export interface NormalizedWhatsAppAccountStateEvent {
  kind: 'account_state';
  source: 'account_update';
  wabaId: string;
  phoneNumberId: string | null;
  event: string;
  unavailable: boolean;
}

export type WhatsAppTemplateWebhookSource =
  | 'message_template_status_update'
  | 'message_template_quality_update'
  | 'message_template_components_update'
  | 'template_category_update';

export interface NormalizedWhatsAppTemplateEvent {
  kind: 'template';
  source: WhatsAppTemplateWebhookSource;
  wabaId: string;
  templateId: string;
  templateName: string | null;
  language: string | null;
  event: string | null;
  value: string | null;
  previousValue: string | null;
  category: string | null;
  occurredAt: Date;
  details: Record<string, unknown>;
}

export type NormalizedWhatsAppWebhookEvent =
  | NormalizedWhatsAppMessageEvent
  | NormalizedWhatsAppStatusEvent
  | NormalizedWhatsAppHistorySyncEvent
  | NormalizedWhatsAppAccountStateEvent
  | NormalizedWhatsAppTemplateEvent;

export interface WhatsAppWebhookBatch {
  events: NormalizedWhatsAppWebhookEvent[];
}

export interface WhatsAppWebhookParserOptions {
  expectedWabaId: string;
  expectedPhoneNumberId: string;
}
