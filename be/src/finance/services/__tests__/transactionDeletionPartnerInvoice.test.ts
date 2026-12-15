jest.mock('../../../models/Partner.js', () => ({ PartnerEvent: { count: jest.fn() } }));
jest.mock('../../models/FinanceFile.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), destroy: jest.fn() } }));
jest.mock('../../models/FinanceTransaction.js', () => ({ __esModule: true, default: { count: jest.fn() } }));
jest.mock('../../../config/database.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../../services/staffPayoutReceiptProtectionService.js', () => ({ assertFinanceTransactionIsNotReceiptProtected: jest.fn() }));
jest.mock('../driveService.js', () => ({ deleteFinanceFileFromDrive: jest.fn() }));
import { PartnerEvent } from '../../../models/Partner';
import FinanceTransaction from '../../models/FinanceTransaction';
import FinanceFile from '../../models/FinanceFile';
import { deleteFinanceFileFromDrive } from '../driveService';
import { cleanupInvoiceFileIfOrphan } from '../transactionDeletionService';
it('preserves an invoice still referenced by a partner payment audit', async () => {
  (FinanceTransaction.count as jest.Mock).mockResolvedValue(0);
  (PartnerEvent.count as jest.Mock).mockResolvedValue(1);
  await cleanupInvoiceFileIfOrphan(81);
  expect(FinanceFile.findByPk).not.toHaveBeenCalled();
  expect(FinanceFile.destroy).not.toHaveBeenCalled();
  expect(deleteFinanceFileFromDrive).not.toHaveBeenCalled();
});
