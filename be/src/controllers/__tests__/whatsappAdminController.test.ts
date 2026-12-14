jest.mock('bcryptjs', () => ({
  __esModule: true,
  default: { compare: jest.fn() },
}));
jest.mock('../../services/whatsappEmbeddedSignupService.js', () => ({
  getWhatsAppAdminStatus: jest.fn(),
  createWhatsAppEmbeddedSignupAttempt: jest.fn(),
  completeWhatsAppEmbeddedSignupAttempt: jest.fn(),
  repairWhatsAppWebhookSubscription: jest.fn(),
}));
jest.mock('../../services/whatsappOutboundMessageService.js', () => ({
  listWhatsAppMessageTemplates: jest.fn(),
  sendWhatsAppTemplateMessage: jest.fn(),
}));
jest.mock('../../services/whatsappTemplateManagementService.js', () => ({
  archiveManagedWhatsAppTemplates: jest.fn(),
  createManagedWhatsAppTemplate: jest.fn(),
  deleteManagedWhatsAppTemplate: jest.fn(),
  getManagedWhatsAppTemplateEvents: jest.fn(),
  listManagedWhatsAppTemplates: jest.fn(),
  previewManagedWhatsAppTemplate: jest.fn(),
  sendManagedWhatsAppTemplate: jest.fn(),
  syncManagedWhatsAppTemplates: jest.fn(),
  unarchiveManagedWhatsAppTemplates: jest.fn(),
  unpauseManagedWhatsAppTemplate: jest.fn(),
  updateManagedWhatsAppTemplate: jest.fn(),
}));
jest.mock('../../services/whatsappTemplateVariableService.js', () => ({
  listWhatsAppTemplateVariables: jest.fn(() => []),
  searchWhatsAppTemplateBookings: jest.fn(),
  WhatsAppTemplateVariableError: class WhatsAppTemplateVariableError extends Error {},
}));

import bcrypt from 'bcryptjs';
import type { Response } from 'express';
import SequelizeModelStub from '../../__mocks__/sequelizeModelStub';
import HttpError from '../../errors/HttpError';
import {
  completeWhatsAppEmbeddedSignupAttempt,
  createWhatsAppEmbeddedSignupAttempt,
  getWhatsAppAdminStatus,
  repairWhatsAppWebhookSubscription,
} from '../../services/whatsappEmbeddedSignupService';
import {
  listWhatsAppMessageTemplates,
  sendWhatsAppTemplateMessage,
} from '../../services/whatsappOutboundMessageService';
import {
  createManagedWhatsAppTemplate,
  syncManagedWhatsAppTemplates,
} from '../../services/whatsappTemplateManagementService';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest';
import {
  completeWhatsAppEmbeddedSignupAttemptController,
  confirmWhatsAppAdminActor,
  createManagedWhatsAppTemplateController,
  createWhatsAppEmbeddedSignupAttemptController,
  getWhatsAppAdminStatusController,
  getWhatsAppMessageTemplatesController,
  repairWhatsAppWebhookSubscriptionController,
  sendWhatsAppTemplateMessageController,
  syncManagedWhatsAppTemplatesController,
} from '../whatsappAdminController';

const response = () => ({
  set: jest.fn().mockReturnThis(),
  status: jest.fn().mockReturnThis(),
  json: jest.fn().mockReturnThis(),
});

const mockCompare = bcrypt.compare as jest.Mock;
const userModel = SequelizeModelStub as unknown as { findByPk: jest.Mock };
userModel.findByPk = jest.fn();
const mockCreate = createWhatsAppEmbeddedSignupAttempt as jest.Mock;
const mockComplete = completeWhatsAppEmbeddedSignupAttempt as jest.Mock;
const mockStatus = getWhatsAppAdminStatus as jest.Mock;
const mockRepairSubscription = repairWhatsAppWebhookSubscription as jest.Mock;
const mockListTemplates = listWhatsAppMessageTemplates as jest.Mock;
const mockSendTemplate = sendWhatsAppTemplateMessage as jest.Mock;
const mockCreateManagedTemplate = createManagedWhatsAppTemplate as jest.Mock;
const mockSyncManagedTemplates = syncManagedWhatsAppTemplates as jest.Mock;

describe('WhatsApp admin controller', () => {
  it('shares the same password confirmation gate with Message Center staff template submission',async()=>{
    const req={authContext:{id:7},body:{password:'synthetic-confirmation'}} as unknown as AuthenticatedRequest;
    mockCompare.mockResolvedValue(false);const denied=response();
    expect(await confirmWhatsAppAdminActor(req,denied as unknown as Response,'create a WhatsApp template')).toBeNull();
    expect(denied.status).toHaveBeenCalledWith(403);
    mockCompare.mockResolvedValue(true);expect(await confirmWhatsAppAdminActor(req,response() as unknown as Response,'create a WhatsApp template')).toBe(7);
  });
  beforeEach(() => {
    jest.clearAllMocks();
    userModel.findByPk.mockResolvedValue({ id: 7, password: 'password-hash' });
    mockCompare.mockResolvedValue(true);
  });

  it('requires password re-authentication and returns the exact launch contract', async () => {
    const payload = {
      attempt: {
        id: '91f93227-93a5-4e7f-8837-c830d4f22934',
        nonce: 'n'.repeat(43),
        expiresAt: '2026-08-27T10:10:00.000Z',
      },
      launch: {
        appId: '828737393371751',
        configId: '123456789',
        graphApiVersion: 'v25.0',
      },
    };
    mockCreate.mockResolvedValue(payload);
    const req = {
      authContext: { id: 7, roleSlug: 'admin' },
      body: { password: 'confirmed-password' },
    } as unknown as AuthenticatedRequest;
    const res = response();

    await createWhatsAppEmbeddedSignupAttemptController(req, res as unknown as Response);

    expect(userModel.findByPk).toHaveBeenCalledWith(7);
    expect(mockCompare).toHaveBeenCalledWith('confirmed-password', 'password-hash');
    expect(mockCreate).toHaveBeenCalledWith(7, undefined, false);
    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(payload);
  });

  it('forwards an explicit offboarding confirmation after password re-authentication', async () => {
    mockCreate.mockResolvedValue({ attempt: { id: 'attempt-id' }, launch: {} });
    const req = {
      authContext: { id: 7, roleSlug: 'admin' },
      body: { password: 'confirmed-password', reconnectAfterOffboarding: true },
    } as unknown as AuthenticatedRequest;
    const res = response();

    await createWhatsAppEmbeddedSignupAttemptController(req, res as unknown as Response);

    expect(mockCompare).toHaveBeenCalledWith('confirmed-password', 'password-hash');
    expect(mockCreate).toHaveBeenCalledWith(7, undefined, true);
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('does not create an attempt when password confirmation fails', async () => {
    mockCompare.mockResolvedValue(false);
    const req = {
      authContext: { id: 7, roleSlug: 'admin' },
      body: { password: 'wrong' },
    } as unknown as AuthenticatedRequest;
    const res = response();

    await createWhatsAppEmbeddedSignupAttemptController(req, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('returns only the safe status from completion and status endpoints', async () => {
    const safeStatus = { connected: true, businessAccessTokenConfigured: true };
    mockComplete.mockResolvedValue(safeStatus);
    mockStatus.mockResolvedValue(safeStatus);
    const completionReq = {
      authContext: { id: 7, roleSlug: 'admin' },
      params: { id: '91f93227-93a5-4e7f-8837-c830d4f22934' },
      body: { nonce: 'n'.repeat(43), code: 'code', session: {} },
    } as unknown as AuthenticatedRequest;
    const completionRes = response();

    await completeWhatsAppEmbeddedSignupAttemptController(
      completionReq,
      completionRes as unknown as Response,
    );
    expect(completionRes.json).toHaveBeenCalledWith({ status: safeStatus });
    expect(completionRes.set).toHaveBeenCalledWith('Cache-Control', 'no-store');

    const statusRes = response();
    await getWhatsAppAdminStatusController({} as AuthenticatedRequest, statusRes as unknown as Response);
    expect(mockStatus).toHaveBeenCalledWith({ checkWebhookSubscription: true });
    expect(statusRes.json).toHaveBeenCalledWith({ status: safeStatus });
    expect(statusRes.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });

  it('password-gates webhook subscription repair and returns its verified status', async () => {
    const payload = {
      repaired: true,
      status: { connected: true, webhookSubscriptionStatus: 'verified' },
    };
    mockRepairSubscription.mockResolvedValue(payload);
    const req = {
      authContext: { id: 7, roleSlug: 'admin' },
      body: { password: 'confirmed-password' },
    } as unknown as AuthenticatedRequest;
    const res = response();

    await repairWhatsAppWebhookSubscriptionController(req, res as unknown as Response);

    expect(userModel.findByPk).toHaveBeenCalledWith(7);
    expect(mockCompare).toHaveBeenCalledWith('confirmed-password', 'password-hash');
    expect(mockRepairSubscription).toHaveBeenCalledTimes(1);
    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(res.json).toHaveBeenCalledWith(payload);
  });

  it('does not repair the webhook subscription when password confirmation fails', async () => {
    mockCompare.mockResolvedValue(false);
    const req = {
      authContext: { id: 7, roleSlug: 'admin' },
      body: { password: 'wrong' },
    } as unknown as AuthenticatedRequest;
    const res = response();

    await repairWhatsAppWebhookSubscriptionController(req, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith([{
      message: 'Password confirmation is required to repair the WhatsApp webhook subscription.',
    }]);
    expect(mockRepairSubscription).not.toHaveBeenCalled();
  });

  it('does not echo unexpected provider or credential error messages', async () => {
    mockComplete.mockRejectedValue(new Error('provider response contained a secret token'));
    const req = {
      authContext: { id: 7, roleSlug: 'admin' },
      params: { id: '91f93227-93a5-4e7f-8837-c830d4f22934' },
      body: { nonce: 'n'.repeat(43), code: 'code', session: {} },
    } as unknown as AuthenticatedRequest;
    const res = response();

    await completeWhatsAppEmbeddedSignupAttemptController(req, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith([{ message: 'Unexpected server error.' }]);
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('secret token');
  });

  it('whitelists only a syntactically safe error code from HttpError details', async () => {
    mockComplete.mockRejectedValueOnce(new HttpError(502, 'Safe onboarding failure.', {
      code: 'META_400_OAUTHEXCEPTION_190',
      providerBody: 'credential material',
    }));
    const req = {
      authContext: { id: 7, roleSlug: 'admin' },
      params: { id: '91f93227-93a5-4e7f-8837-c830d4f22934' },
      body: { nonce: 'n'.repeat(43), code: 'code', session: {} },
    } as unknown as AuthenticatedRequest;
    const safeRes = response();

    await completeWhatsAppEmbeddedSignupAttemptController(
      req,
      safeRes as unknown as Response,
    );

    expect(safeRes.json).toHaveBeenCalledWith([{
      message: 'Safe onboarding failure.',
      details: { code: 'META_400_OAUTHEXCEPTION_190' },
    }]);
    expect(JSON.stringify(safeRes.json.mock.calls)).not.toContain('credential material');

    mockComplete.mockRejectedValueOnce(new HttpError(502, 'Safe onboarding failure.', {
      code: 'unsafe code: token=value',
    }));
    const unsafeRes = response();
    await completeWhatsAppEmbeddedSignupAttemptController(
      req,
      unsafeRes as unknown as Response,
    );
    expect(unsafeRes.json).toHaveBeenCalledWith([{ message: 'Safe onboarding failure.' }]);
  });

  it('password-gates template sends and returns only the accepted message ID', async () => {
    mockSendTemplate.mockResolvedValue({ messageId: 'wamid.accepted-message-id' });
    const req = {
      authContext: { id: 7, roleSlug: 'admin' },
      body: {
        password: 'confirmed-password',
        recipient: '+48502484066',
        templateName: 'hello_world',
        languageCode: 'en_US',
      },
    } as unknown as AuthenticatedRequest;
    const res = response();

    await sendWhatsAppTemplateMessageController(req, res as unknown as Response);

    expect(mockCompare).toHaveBeenCalledWith('confirmed-password', 'password-hash');
    expect(mockSendTemplate).toHaveBeenCalledWith({
      recipient: '+48502484066',
      templateName: 'hello_world',
      languageCode: 'en_US',
    });
    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({ messageId: 'wamid.accepted-message-id' });
  });

  it('returns only safe approved template metadata', async () => {
    mockListTemplates.mockResolvedValue([{
      name: 'simple_notice',
      language: 'en_US',
      category: 'UTILITY',
    }]);
    const res = response();

    await getWhatsAppMessageTemplatesController(
      {} as AuthenticatedRequest,
      res as unknown as Response,
    );

    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(res.json).toHaveBeenCalledWith({
      templates: [{ name: 'simple_notice', language: 'en_US', category: 'UTILITY' }],
    });
  });

  it('does not send a template when password confirmation fails', async () => {
    mockCompare.mockResolvedValue(false);
    const req = {
      authContext: { id: 7, roleSlug: 'admin' },
      body: {
        password: 'wrong',
        recipient: '+48502484066',
        templateName: 'hello_world',
        languageCode: 'en_US',
      },
    } as unknown as AuthenticatedRequest;
    const res = response();

    await sendWhatsAppTemplateMessageController(req, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith([{
      message: 'Password confirmation is required to send a WhatsApp message.',
    }]);
    expect(mockSendTemplate).not.toHaveBeenCalled();
  });

  it('returns only a safe ambiguity warning for an uncertain template send', async () => {
    mockSendTemplate.mockRejectedValue(new HttpError(
      502,
      'Meta did not confirm whether the WhatsApp message was accepted. Check the destination chat before retrying.',
      {
        code: 'META_TIMEOUT',
        ambiguous: true,
        providerBody: 'secret response material',
      },
    ));
    const req = {
      authContext: { id: 7, roleSlug: 'admin' },
      body: {
        password: 'confirmed-password',
        recipient: '+48502484066',
        templateName: 'hello_world',
        languageCode: 'en_US',
      },
    } as unknown as AuthenticatedRequest;
    const res = response();

    await sendWhatsAppTemplateMessageController(req, res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith([{
      message: 'Meta did not confirm whether the WhatsApp message was accepted. Check the destination chat before retrying.',
      details: { code: 'META_TIMEOUT', ambiguous: true },
    }]);
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('secret response material');
  });

  it('password-gates template synchronization and creation without forwarding the password', async () => {
    const definition = {
      name: 'booking_confirmation',
      language: 'en_US',
      category: 'UTILITY',
      parameterFormat: 'NAMED',
      components: [{ type: 'BODY', text: 'Hi {{guest_first_name}}' }],
    };
    const template = { metaTemplateId: '123456789', ...definition };
    mockSyncManagedTemplates.mockResolvedValue([template]);
    mockCreateManagedTemplate.mockResolvedValue(template);

    const syncRes = response();
    await syncManagedWhatsAppTemplatesController({
      authContext: { id: 7, roleSlug: 'admin' },
      body: { password: 'confirmed-password' },
    } as unknown as AuthenticatedRequest, syncRes as unknown as Response);
    expect(mockSyncManagedTemplates).toHaveBeenCalledWith(7);
    expect(syncRes.json).toHaveBeenCalledWith({ templates: [template] });

    const createRes = response();
    await createManagedWhatsAppTemplateController({
      authContext: { id: 7, roleSlug: 'admin' },
      body: { password: 'confirmed-password', ...definition },
    } as unknown as AuthenticatedRequest, createRes as unknown as Response);
    expect(mockCreateManagedTemplate).toHaveBeenCalledWith(definition, 7);
    expect(createRes.status).toHaveBeenCalledWith(201);
    expect(createRes.json).toHaveBeenCalledWith({ template });
    expect(JSON.stringify(mockCreateManagedTemplate.mock.calls)).not.toContain('confirmed-password');
  });
});
