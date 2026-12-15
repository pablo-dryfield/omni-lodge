import { compressImageFile } from '../../utils/imageCompression';
import { preparePayoutReceiptPhoto } from './preparePayoutReceiptPhoto';

jest.mock('../../utils/imageCompression', () => ({ compressImageFile: jest.fn() }));

beforeEach(() => jest.clearAllMocks());
it.each([['payment.heic', 'image/heic'], ['PAYMENT.HEIF', 'image/heif'], ['payment.heic', 'image/jpeg']])('preserves %s evidence without starting the blocked decoder', async (name, type) => {
  const file = new File(['original evidence'], name, { type });
  await expect(preparePayoutReceiptPhoto(file)).resolves.toBe(file);
  expect(compressImageFile).not.toHaveBeenCalled();
});
it('retains the existing JPEG optimization for ordinary phone photos', async () => {
  const file = new File(['photo'], 'payment.jpg', { type: 'image/jpeg' });
  const prepared = new File(['optimized'], 'payment.jpg', { type: 'image/jpeg' });
  (compressImageFile as jest.Mock).mockResolvedValue(prepared);
  await expect(preparePayoutReceiptPhoto(file)).resolves.toBe(prepared);
  expect(compressImageFile).toHaveBeenCalledWith(file, expect.objectContaining({ outputMimeType: 'image/jpeg', force: true }));
});
