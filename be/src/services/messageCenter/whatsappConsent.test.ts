jest.mock('../../config/whatsappConfig.js', () => ({ getWhatsAppEmbeddedSignupConfig: () => ({}), resolveWhatsAppOnboardingGeneration: () => 'generation' }));
jest.mock('../configService.js', () => ({ getConfigValueRaw: (key: string) => ({ WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_BUSINESS_ACCESS_TOKEN: 'test-token' }[key]), refreshConfigCacheKeys: jest.fn(), getConfigValue: jest.fn() }));
jest.mock('../whatsappMetaGraphClient.js', () => ({ WhatsAppMetaGraphClient: jest.fn() }));
jest.mock('../../models/WhatsAppSourceState.js', () => ({ __esModule: true, default: { findByPk: jest.fn(async () => null) } }));
jest.mock('../whatsappOutboundMessageService.js', () => ({ listWhatsAppMessageTemplates: jest.fn(), sendWhatsAppTemplateMessage: jest.fn() }));
jest.mock('../whatsappTemplateManagementService.js', () => ({ listManagedWhatsAppTemplates: jest.fn(), previewManagedWhatsAppTemplate: jest.fn(async () => ({ body: 'Reminder', header: null })), sendManagedWhatsAppTemplate: jest.fn(async () => ({ messageId: 'wamid.fixture', snapshot: {} })) }));
jest.mock('./store.js', () => ({ rows: jest.fn(async () => []), archiveMessage: jest.fn(async () => ({ id: 'conversation' })) }));
jest.mock('./whatsappDraft.js', () => ({ renderWhatsAppDraft: jest.fn(), materializeWhatsAppData: jest.fn(), normalizeTemplateDelivery: jest.fn() }));
jest.mock('./whatsappUsage.js', () => ({ recordWhatsAppUsage: jest.fn() }));
import { sendWhatsApp, whatsappAccount } from './whatsapp.js';
import { rows } from './store.js';
import { sendManagedWhatsAppTemplate } from '../whatsappTemplateManagementService.js';

beforeEach(() => { jest.clearAllMocks(); process.env.CONFIG_ENCRYPTION_KEY = 'synthetic-consent-test'; });
it.each([true, false])('keeps rule-scoped booking consent separate from general contact opt-in: %s', async bookingConsentOnly => {
  await sendWhatsApp({ address: '+48123456789', account: whatsappAccount(), bookingIds: [42], actorId: 1, consent: true, payload: { text: 'Reminder', subject: '', mode: 'new', templateId: '123', bookingConsentOnly } });
  expect(sendManagedWhatsAppTemplate).toHaveBeenCalledTimes(1);
  const consentWrites = (rows as jest.Mock).mock.calls.filter(([sql]) => sql.includes('SET opted_in_at'));
  expect(consentWrites).toHaveLength(bookingConsentOnly ? 0 : 1);
});
it('does not start a template conversation without any confirmed consent', async () => {
  await expect(sendWhatsApp({ address: '+48123456789', account: whatsappAccount(), bookingIds: [42], actorId: 1, consent: false, payload: { text: 'Reminder', subject: '', mode: 'new', templateId: '123' } })).rejects.toThrow('opt-in must be recorded');
  expect(sendManagedWhatsAppTemplate).not.toHaveBeenCalled();
});
