jest.mock('../../../config/database.js', () => ({
  __esModule: true,
  default: { transaction: jest.fn() },
}));
jest.mock('../auditLogService.js', () => ({ recordFinanceAuditLog: jest.fn() }));
jest.mock('../../../services/staffPayoutReceiptProtectionService.js', () => ({
  assertCounterpartyIsNotStaffPayment: jest.fn(),
  assertFinanceTransactionIsNotReceiptProtected: jest.fn(),
}));
jest.mock('../../models/FinanceFile.js', () => ({
  __esModule: true,
  default: { findOne: jest.fn() },
}));
jest.mock('../../models/VolunteerFundEntry.js', () => ({
  __esModule: true,
  default: { findOne: jest.fn() },
}));
jest.mock('../../models/VolunteerFund.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/FinanceTransaction.js', () => ({
  __esModule: true,
  default: { create: jest.fn() },
}));

import sequelize from '../../../config/database.js';
import FinanceTransaction from '../../models/FinanceTransaction.js';
import VolunteerFund from '../../models/VolunteerFund.js';
import { createFinanceTransfer, prepareFinanceTransactionValues, prepareFinanceTransferValues } from '../transactionService.js';
import { recordFinanceAuditLog } from '../auditLogService.js';

describe('createFinanceTransfer transaction ownership', () => {
  const outerTransaction = { LOCK: { UPDATE: 'UPDATE' } } as never;

  beforeEach(() => {
    jest.clearAllMocks();
    (VolunteerFund.findAll as jest.Mock).mockResolvedValue([]);
    let nextId = 50;
    (FinanceTransaction.create as jest.Mock).mockImplementation(async (payload) => ({
      id: ++nextId,
      ...payload,
      toJSON: () => payload,
    }));
  });

  it('prepares exact native values without inserting or auditing a transaction', async () => {
    const values = await prepareFinanceTransactionValues({
      kind: 'income', date: '2026-12-01', accountId: 1, currency: 'EUR', amountMinor: 12345,
      fxRate: '4.25', counterpartyType: 'client', counterpartyId: 10,
    }, 9, { transaction: outerTransaction });
    expect(values).toMatchObject({ amountMinor: 12345, fxRate: '4.25', baseAmountMinor: 52466,
      status: 'planned', counterpartyType: 'client', counterpartyId: 10, createdBy: 9 });
    expect(FinanceTransaction.create).not.toHaveBeenCalled();
    expect(recordFinanceAuditLog).not.toHaveBeenCalled();
    expect(sequelize.transaction).not.toHaveBeenCalled();
  });

  it('prepares both transfer legs without rows, audit, generated IDs or a write transaction', async () => {
    const prepared = await prepareFinanceTransferValues({ fromAccountId: 1, toAccountId: 2,
      amountMinor: 30000, currency: 'PLN', status: 'paid', date: '2026-12-01' }, 9);
    expect(prepared.idsAssignedAtSave).toBe(true);
    expect(prepared.debit).toMatchObject({ accountId: 1, amountMinor: 30000, baseAmountMinor: 30000,
      meta: { direction: 'out', counter_account_id: 2 } });
    expect(prepared.credit).toMatchObject({ accountId: 2, amountMinor: 30000, baseAmountMinor: 30000,
      meta: { direction: 'in', counter_account_id: 1 } });
    expect(prepared.debit.meta).not.toHaveProperty('transfer_group_id');
    expect(prepared.credit.meta).not.toHaveProperty('transfer_group_id');
    expect(FinanceTransaction.create).not.toHaveBeenCalled();
    expect(recordFinanceAuditLog).not.toHaveBeenCalled();
    expect(sequelize.transaction).not.toHaveBeenCalled();
  });

  it('keeps the native fund account refusal in calculation-only preparation', async () => {
    (VolunteerFund.findAll as jest.Mock).mockResolvedValue([{ id: 1, name: 'Synthetic Fund', linkedAccountId: 1 }]);
    await expect(prepareFinanceTransactionValues({ kind: 'expense', date: '2026-12-01',
      accountId: 1, currency: 'PLN', amountMinor: 500, counterpartyType: 'vendor', counterpartyId: 10,
    }, 9)).rejects.toThrow(/fund/i);
    expect(FinanceTransaction.create).not.toHaveBeenCalled();
    expect(recordFinanceAuditLog).not.toHaveBeenCalled();
  });

  it('creates both rows in a supplied outer transaction without nesting a new one', async () => {
    const pair = await createFinanceTransfer(
      {
        fromAccountId: 1,
        toAccountId: 2,
        amountMinor: 30_000,
        currency: 'PLN',
        status: 'paid',
        date: '2026-08-31',
        meta: { source: 'volunteer-fund-allocation' },
      },
      9,
      { transaction: outerTransaction },
    );

    expect(sequelize.transaction).not.toHaveBeenCalled();
    expect(FinanceTransaction.create).toHaveBeenCalledTimes(2);
    expect(FinanceTransaction.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        accountId: 1,
        kind: 'transfer',
        status: 'paid',
        meta: expect.objectContaining({
          source: 'volunteer-fund-allocation',
          direction: 'out',
          counter_account_id: 2,
        }),
      }),
      { transaction: outerTransaction },
    );
    expect(FinanceTransaction.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        accountId: 2,
        kind: 'transfer',
        status: 'paid',
        meta: expect.objectContaining({
          source: 'volunteer-fund-allocation',
          direction: 'in',
          counter_account_id: 1,
        }),
      }),
      { transaction: outerTransaction },
    );
    expect(pair.debit.id).toBe(51);
    expect(pair.credit.id).toBe(52);
    expect(pair.debit.meta?.transfer_group_id).toBe(pair.credit.meta?.transfer_group_id);
  });
});
