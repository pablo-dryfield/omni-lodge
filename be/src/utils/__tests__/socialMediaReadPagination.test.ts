jest.mock('../../services/configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
jest.mock('../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn(), query: jest.fn() } }));
import sequelize from '../../config/database.js';
import { getConfigValue, refreshConfigCacheKeys } from '../../services/configService.js';
import { readSocialMediaPage, socialMediaReadSnapshot } from '../socialMediaReadPagination.js';
const values: Record<string, number> = {};
beforeEach(() => {
  jest.clearAllMocks(); values.SOCIAL_MEDIA_API_PAGE_SIZE = 25; values.SOCIAL_MEDIA_API_MAX_PAGE_SIZE = 100;
  (getConfigValue as jest.Mock).mockImplementation(key => values[key]);
});

test('legacy board requests retain their full native response without refreshing paging settings', async () => {
  expect(await readSocialMediaPage()).toBeNull();
  expect(await readSocialMediaPage({ search: 'party', summaryOnly: 'false' })).toBeNull();
  expect(refreshConfigCacheKeys).not.toHaveBeenCalled();
});
test('each paginated request refreshes live Control Panel limits and caps only its default size', async () => {
  expect(await readSocialMediaPage({ offset: '0' })).toEqual({ offset: 0, limit: 25, summaryOnly: false });
  values.SOCIAL_MEDIA_API_PAGE_SIZE = 12; values.SOCIAL_MEDIA_API_MAX_PAGE_SIZE = 8;
  expect(await readSocialMediaPage({ summaryOnly: 'true' })).toEqual({ offset: 0, limit: 8, summaryOnly: true });
  expect(await readSocialMediaPage({ offset: '14', limit: '7' })).toEqual({ offset: 14, limit: 7, summaryOnly: false });
  await expect(readSocialMediaPage({ limit: '9' })).rejects.toThrow('configured maximum of 8');
  expect(refreshConfigCacheKeys).toHaveBeenCalledTimes(4);
});
test('malformed, duplicate, negative and out-of-range query values fail before metadata queries', async () => {
  for (const query of [{ summaryOnly: 'on' }, { offset: '-1' }, { offset: '1.2' }, { offset: Number.MAX_SAFE_INTEGER+1 },
    { limit: '0' }, { limit: ['5'] }, { limit: {} }, { summaryOnly: ['true','false'] }]) await expect(readSocialMediaPage(query)).rejects.toThrow();
  expect(sequelize.transaction).not.toHaveBeenCalled(); expect(sequelize.query).not.toHaveBeenCalled();
});
test('page/count callbacks use a repeatable read-only database transaction', async () => {
  const transaction = { synthetic: true };
  (sequelize.transaction as jest.Mock).mockImplementation(async (_options, callback) => callback(transaction));
  const read = jest.fn(async () => ({ total: 3 }));
  expect(await socialMediaReadSnapshot(read)).toEqual({ total: 3 });
  expect(sequelize.transaction).toHaveBeenCalledWith({ isolationLevel: 'REPEATABLE READ' }, expect.any(Function));
  expect(sequelize.query).toHaveBeenCalledWith('SET TRANSACTION READ ONLY', { transaction });
  expect(read).toHaveBeenCalledWith(transaction);
});
