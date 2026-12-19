jest.mock('../../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn() } }));
jest.mock('../../../models/BookingEmail.js', () => ({ __esModule: true, default: { findOne: jest.fn(), findOrCreate: jest.fn() } }));
jest.mock('../../configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
jest.mock('../../../utils/logger.js', () => ({ __esModule: true, default: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }));
jest.mock('../gmailClient.js', () => ({ fetchMessagePayload: jest.fn(), isGmailRateLimitError: jest.fn(() => false), isGmailCooldownError: jest.fn(() => false) }));
jest.mock('../parsers/index.js', () => ({ getBookingParsers: jest.fn() }));
import database from '../../../config/database.js';
import BookingEmail from '../../../models/BookingEmail.js';
import { getConfigValue } from '../../configService.js';
import { fetchMessagePayload } from '../gmailClient.js';
import { getBookingParsers } from '../parsers/index.js';
import { processBookingEmail } from '../bookingIngestionService.js';

it.each([false, true])('retains the email but stops GYG booking imports after explicit API cutover, force=%p', async force => {
  jest.clearAllMocks();
  const stored: any = { id: 1, messageId: 'api-cutover-email', ingestionStatus: 'pending', save: jest.fn() };
  (BookingEmail.findOne as jest.Mock).mockResolvedValue(null);
  (BookingEmail.findOrCreate as jest.Mock).mockResolvedValue([stored, true]);
  (getConfigValue as jest.Mock).mockImplementation(key => key === 'GYG_EMAIL_BOOKING_IMPORT_ENABLED' ? false : null);
  (fetchMessagePayload as jest.Mock).mockResolvedValue({ sourceAccount: 'primary', message: { id: 'api-cutover-email', internalDate: '1797710400000', payload: { headers: [] } },
    headers: { from: 'noreply@getyourguide.com', subject: 'Synthetic GYG booking' }, textBody: 'Synthetic booking GYG123', htmlBody: null });
  (getBookingParsers as jest.Mock).mockReturnValue([{ name: 'Synthetic GYG parser', canParse: () => true,
    parse: async () => ({ platform: 'getyourguide', platformBookingId: 'GYG123', eventType: 'created', status: 'confirmed' }) }]);
  expect(await processBookingEmail('api-cutover-email', { force })).toBe('ignored');
  expect(stored.ingestionStatus).toBe('ignored');
  expect(stored.failureReason).toContain('API');
  expect(stored.subject).toBe('Synthetic GYG booking');
  expect(database.transaction).not.toHaveBeenCalled();
});
