import sequelize from '../../config/database.js';
import ConfigKey from '../../models/ConfigKey.js';
import ConfigValue from '../../models/ConfigValue.js';
import ConfigHistory from '../../models/ConfigHistory.js';
import StorefrontPromotion from '../../models/StorefrontPromotion.js';
import StorefrontOngoingCart from '../../models/StorefrontOngoingCart.js';
import { DEFAULT_RECOVERY_OFFER_RULES, RECOVERY_OFFER_CONFIG_KEY } from '../../config/storefrontRecoveryOfferConfig.js';
import { updateConfigValue } from '../../services/configService.js';
import { updateCartRecoveryOffer } from '../storefrontOngoingCartController.js';

jest.mock('../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn() } }));
jest.mock('../../models/ConfigKey.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../models/ConfigValue.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), create: jest.fn() } }));
jest.mock('../../models/ConfigHistory.js', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../../models/StorefrontOngoingCart.js', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../../models/StorefrontOrder.js', () => ({}));
jest.mock('../../models/StorefrontPromotion.js', () => ({ __esModule: true, default: { findAll: jest.fn(), findByPk: jest.fn() } }));
jest.mock('../../services/configEncryptionService.js', () => ({}));
jest.mock('../../services/seedRunService.js', () => ({}));
jest.mock('../../services/storefrontOngoingCartService.js', () => ({ parseStorefrontUuid: (id: string) => id }));
jest.mock('../../services/storefrontCommerceService.js', () => ({}));
jest.mock('../../services/storefrontCartRecoveryEmailService.js', () => ({}));
jest.mock('../../services/storefrontOngoingCartListService.js', () => ({}));
jest.mock('../../services/storefrontJourneyService.js', () => ({}));
jest.mock('../../utils/logger.js', () => ({ __esModule: true, default: { info: jest.fn() } }));

const key = RECOVERY_OFFER_CONFIG_KEY;
const save = () => updateConfigValue({ key, actorId: 7, value: {
  ...DEFAULT_RECOVERY_OFFER_RULES,
  rules: [{ id: 'group', name: 'Group', enabled: true, minGuests: 4, promotionId: 9 }],
} });
const override = async () => {
  const json = jest.fn(), next = jest.fn();
  await updateCartRecoveryOffer({
    params: { publicId: '4aee7a5a-1dc8-4ef0-a404-5b0e1bf6af8d' },
    body: { mode: 'coupon', promotionId: 9 }, authContext: { id: 7 },
  } as never, { json } as never, next);
  return { next, json };
};
const update = jest.fn();
const coupon = (metadata: object) => {
  const row = { id: 9, isActive: true, maxRedemptions: 1, metadata };
  (StorefrontPromotion.findAll as jest.Mock).mockResolvedValue([row]);
  (StorefrontPromotion.findByPk as jest.Mock).mockResolvedValue(row);
};

beforeEach(() => {
  jest.resetAllMocks();
  (ConfigKey.findByPk as jest.Mock).mockResolvedValue({ key, isEditable: true });
  (ConfigValue.findByPk as jest.Mock).mockResolvedValue(null);
  (sequelize.transaction as jest.Mock).mockImplementation(fn => fn({ LOCK: { UPDATE: 'update' } }));
  (StorefrontOngoingCart.findOne as jest.Mock).mockResolvedValue({ status: 'active', update });
});

it('blocks direct first-reminder and manual assignments of a personal coupon before any write', async () => {
  coupon({ cartFollowup: { recipientHash: 'secret' } });
  await expect(save()).rejects.toMatchObject({ status: 400 });
  expect(ConfigValue.create).not.toHaveBeenCalled();
  expect(ConfigHistory.create).not.toHaveBeenCalled();
  const { next, json } = await override();
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
  expect(json).not.toHaveBeenCalled();
  expect(sequelize.transaction).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

it('keeps ordinary single-use codes assignable through both paths with normal audit history', async () => {
  coupon({ applicationBasis: 'person' });
  await save();
  expect(ConfigHistory.create).toHaveBeenCalledWith(expect.objectContaining({ key, actorId: 7 }));
  const { next, json } = await override();
  expect(next).not.toHaveBeenCalled();
  expect(json).toHaveBeenCalledWith({ data: { override: { mode: 'coupon', promotionId: 9 } } });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({
    metadata: expect.objectContaining({ recoveryOfferOverride: expect.objectContaining({ actorId: 7, promotionId: 9 }) }),
  }), expect.anything());
});
