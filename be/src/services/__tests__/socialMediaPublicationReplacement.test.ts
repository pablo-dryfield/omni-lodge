jest.mock('../../models/AssistantManagerTaskLog.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), findOne: jest.fn() } }));
jest.mock('../../models/AssistantManagerTaskTemplate.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/SocialMediaContent.js', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../../models/AuditLog.js', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../../models/StaffPayoutLedger.js', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../../models/StaffPayoutCollectionLog.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../finance/models/VolunteerFundEntry.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../configService.js', () => ({ getConfigValue: () => 'Europe/Warsaw' }));

import TaskLog from '../../models/AssistantManagerTaskLog';
import Content from '../../models/SocialMediaContent';
import AuditLog from '../../models/AuditLog';
import Ledger from '../../models/StaffPayoutLedger';
import Collections from '../../models/StaffPayoutCollectionLog';
import Fund from '../../finance/models/VolunteerFundEntry';
import UserStub from '../../__mocks__/sequelizeModelStub';
import { replaceWithdrawnSocialMediaPublication } from '../socialMediaPublishTaskService';

const tx = { LOCK: { UPDATE: 'UPDATE', SHARE: 'SHARE' } };
const oldAt = new Date('2026-12-19T17:00:00.000Z');
const now = new Date('2026-12-19T18:00:00.000Z');
const links = { instagram: 'https://instagram.com/p/replacement', tiktok: 'https://tiktok.com/@test/video/2' };
const record = (values: Record<string, unknown>) => {
  const row = { ...values, update: jest.fn() };
  row.update.mockImplementation(async patch => Object.assign(row, patch));
  return row;
};
const fixture = (status = 'completed') => {
  const previous = record({ id: 301, title: 'Withdrawn video', status: 'archived', publishedTaskLogId: 71,
    publishedAt: oldAt, publishedBy: 7, archivedAt: now, platformLinks: { instagram: 'old', tiktok: 'old' } });
  const content = record({ id: 302, title: 'Replacement video', status: 'ready', targetPlatforms: ['instagram', 'tiktok'],
    idea: 'Replacement', hashtags: [], onVideoCaptions: '', platformCaption: '', scheduledAt: '2026-12-19' });
  const log = record({ id: 71, templateId: 12, userId: 7, taskDate: '2026-12-19', status,
    completedAt: status === 'completed' ? oldAt : null, notes: 'Keep my own note.',
    meta: { points: 2, completeOnSocialMediaPublish: true, completedBySocialMediaPublish: true,
      socialMediaContentId: status === 'pending' ? 302 : 301,
      socialMediaPublicationSnapshot: { contentId: 301, publishedAt: oldAt.toISOString(), title: 'Withdrawn video' } },
    template: { scheduleConfig: { completeOnSocialMediaPublish: true } } });
  (TaskLog.findByPk as jest.Mock).mockResolvedValue(log);
  const params = { previousContent: previous as unknown as Content, content: content as unknown as Content,
    actorId: 7, publishedAt: now, platformLinks: links, transaction: tx as never,
    expectedPublishedAt: oldAt.toISOString(), reason: 'Manager requested removal of unsuitable clips.' };
  return { previous, content, log, params };
};

beforeEach(() => {
  jest.clearAllMocks();
  (UserStub as { findByPk?: jest.Mock }).findByPk = jest.fn().mockResolvedValue({ id: 7 });
  (Content.findOne as jest.Mock).mockResolvedValue(null);
  (TaskLog.findOne as jest.Mock).mockResolvedValue(null);
  (Ledger.findOne as jest.Mock).mockResolvedValue(null);
  (Collections.findAll as jest.Mock).mockResolvedValue([]);
  (Fund.findAll as jest.Mock).mockResolvedValue([]);
});

it.each(['completed', 'pending'])('reuses one %s task, preserving withdrawn evidence, publisher and points', async status => {
  const { previous, log, params } = fixture(status);
  await expect(replaceWithdrawnSocialMediaPublication(params)).resolves.toMatchObject({ taskLogId: 71, userId: 7, status: 'completed' });
  expect(previous).toMatchObject({ status: 'archived', publishedTaskLogId: null, publishedAt: oldAt, publishedBy: 7,
    publicationWithdrawal: { replacementContentId: 302, taskLogId: 71 } });
  expect(log).toMatchObject({ status: 'completed', userId: 7, meta: { points: 2, socialMediaContentId: 302,
    socialMediaPublicationSnapshot: { contentId: 302 }, socialMediaWithdrawnPublications: [expect.objectContaining({ contentId: 301 })] } });
  expect(log.notes).toContain('Keep my own note.');
  expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'social_media.publication_replaced',
    metaJson: expect.objectContaining({ previousTask: expect.objectContaining({ status }) }) }), { transaction: tx });
});

it('cannot replace another person’s publication without manager permission', async () => {
  const { previous, log, params } = fixture();
  await expect(replaceWithdrawnSocialMediaPublication({ ...params, actorId: 8 })).rejects.toThrow('authorized manager');
  expect(previous.update).not.toHaveBeenCalled(); expect(log.update).not.toHaveBeenCalled();
  await expect(replaceWithdrawnSocialMediaPublication({ ...params, actorId: 8, allowCrossUserCompletion: true })).resolves.toMatchObject({ userId: 7 });
});

it.each(['stale', 'withdrawn', 'mismatched-proof', 'settled', 'waived', 'short-reason', 'independent-completion'])('rejects %s replacement without changing history', async scenario => {
  const { previous, log, params } = fixture();
  if (scenario === 'stale') params.expectedPublishedAt = '2026-12-19T16:00:00.000Z';
  if (scenario === 'withdrawn') Object.assign(previous, { publicationWithdrawal: { replacementContentId: 303 } });
  if (scenario === 'mismatched-proof') Object.assign(log, { meta: { socialMediaPublicationSnapshot: { contentId: 999 } } });
  if (scenario === 'settled') (Ledger.findOne as jest.Mock).mockResolvedValue({ id: 1 });
  if (scenario === 'waived') Object.assign(log, { status: 'waived' });
  if (scenario === 'short-reason') params.reason = 'no';
  if (scenario === 'independent-completion') Object.assign(log, { meta: { ...(log.meta as object), socialMediaPublicationDateCompletionBaseline: { status: 'completed' } } });
  await expect(replaceWithdrawnSocialMediaPublication(params)).rejects.toThrow();
  expect(previous.update).not.toHaveBeenCalled(); expect(log.update).not.toHaveBeenCalled();
  expect(AuditLog.create).not.toHaveBeenCalled();
});
