jest.mock('../../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn() } }));
jest.mock('../../../models/Partner.js', () => ({ PartnerProfile: { findByPk: jest.fn() }, PartnerAffiliate: { findOne: jest.fn() }, PartnerMember: { findOne: jest.fn() }, PartnerEvent: { create: jest.fn() } }));
jest.mock('../../../models/User.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../../finance/models/FinanceAccount.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../partnerConfig.js', () => ({ loadPartnerConfig: jest.fn(async () => ({ invoiceVatPercent: 23 })) }));
jest.mock('../../configService.js', () => ({ getConfigValue: jest.fn(() => 0) }));
import sequelize from '../../../config/database';
import FinanceAccount from '../../../finance/models/FinanceAccount';
import { PartnerProfile, PartnerEvent } from '../../../models/Partner';
import { assertPartnerBillingAccess, billingSnapshot, emptyPartnerBilling, parsePartnerBilling, platformCompanyDetails, savePartnerBilling } from '../partnerBillingService';
import type { PartnerContext } from '../partnerAccess';

const context = { partner: { id: 9 }, actorId: 3, admin: false, role: 'owner', scopes: null } as PartnerContext;
const transfer = () => ({ ...emptyPartnerBilling(), useBankTransfer: true, individualName: 'Alex Example', bankName: 'Example Bank', accountName: 'Alex Example', accountNumber: 'PL61109010140000071219812874', swift: 'WBKPPLPP' });
beforeEach(() => { jest.clearAllMocks(); (sequelize.transaction as jest.Mock).mockImplementation(fn => fn({ LOCK: { UPDATE: 'UPDATE' } })); });
it('allows a Stripe partner to save preferences without bank details', () => {
  expect(parsePartnerBilling(emptyPartnerBilling())).toMatchObject({ useBankTransfer: false, accountNumber: '' });
});
it('accepts an optional bank address and normalises a valid IBAN', () => {
  expect(parsePartnerBilling({ ...transfer(), accountNumber: 'PL61 1090 1014 0000 0712 1981 2874' })).toMatchObject({ accountNumber: transfer().accountNumber, bankAddress: '' });
});
it.each([{ accountNumber: 'PL61109010140000071219812875' }, { swift: 'BAD' }, { accountName: '' }])('rejects invalid bank transfer details %o', changes => {
  expect(() => parsePartnerBilling({ ...transfer(), ...changes })).toThrow();
});
it('keeps 23 percent VAT inside the agreed gross amount', () => {
  const snapshot = billingSnapshot({ ...transfer(), invoiceRequested: true, companyName: 'Example Ltd', companyAddress: 'Company Street', taxId: 'TAX123' }, 123, 23);
  expect(snapshot).toMatchObject({ gross: 123, net: 100, vat: 23, vatPercent: 23, identity: { name: 'Example Ltd', address: 'Company Street', taxId: 'TAX123' } });
});
it('uses individual details without invoice, retaining company fields for later use', () => {
  const snapshot = billingSnapshot({ ...transfer(), companyName: 'Unused Ltd', taxId: 'UNUSED', individualAddress: 'Home Street' }, 123, 23);
  expect(snapshot).toMatchObject({ gross: 123, net: 123, vat: 0, vatPercent: 0, identity: { name: 'Alex Example', address: 'Home Street', taxId: '' } });
});
it.each([{ role: 'agent' }, { role: 'developer' }, { scopes: ['settings'] }])('protects bank details from non-owner roles and API credentials %o', changes => {
  expect(() => assertPartnerBillingAccess({ ...context, ...changes })).toThrow();
});
it('rejects stale changes before updating or auditing company details', async () => {
  const update = jest.fn(); (PartnerProfile.findByPk as jest.Mock).mockResolvedValue({ billingDetails: { version: 2 }, update });
  await expect(savePartnerBilling(context, emptyPartnerBilling())).rejects.toThrow('another session');
  expect(update).not.toHaveBeenCalled(); expect(PartnerEvent.create).not.toHaveBeenCalled();
});
it('reads labelled company and optional bank addresses from Finance without exposing balances or arbitrary notes', async () => {
  (FinanceAccount.findAll as jest.Mock).mockResolvedValue([{ name: 'Company Account', accountHolderName: 'Example Ltd', accountNumber: '123456', bankName: 'Example Bank', swiftCode: 'TESTPLPP', currency: 'PLN', openingBalanceMinor: 99999,
    bankTransferInstructions: 'NIP/ Tax No: PL6762661275\nBank Address: Bank Street\nCompany Address: Company Street\nPrivate internal note: Do not expose' }]);
  const result = await platformCompanyDetails();
  expect(result).toMatchObject({ companyName: 'Example Ltd', taxId: 'PL6762661275', bankAddress: 'Bank Street', companyAddress: 'Company Street' });
  expect(JSON.stringify(result)).not.toMatch(/99999|Private internal note/);
});
