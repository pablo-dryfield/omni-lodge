import type { Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import { PartnerAffiliate, PartnerEvent, PartnerMember, PartnerProfile } from '../../models/Partner.js';
import User from '../../models/User.js';
import HttpError from '../../errors/HttpError.js';
import type { PartnerContext } from './partnerAccess.js';
import { loadPartnerConfig } from './partnerConfig.js';
import { money } from './partnerPolicy.js';
import FinanceAccount from '../../finance/models/FinanceAccount.js';
import { getConfigValue } from '../configService.js';
import type { VerifiedMcpWriteContext } from '../mcp/delegation.js';
import { recordMcpBusinessReceipt } from '../mcp/businessReceipts.js';
import { lockedPartnerMutation, partnerMutationReason } from './partnerMutationGuard.js';

export type PartnerBillingDetails = {
  version: number; invoiceRequested: boolean; useBankTransfer: boolean; individualName: string; individualAddress: string;
  companyName: string; taxId: string; companyAddress: string;
  bankName: string; bankAddress: string; accountName: string; accountNumber: string; swift: string;
};
export type PartnerBillingSnapshot = {
  version: number; invoiceRequested: boolean; identity: { name: string; address: string; taxId: string };
  bank: { name: string; address: string; accountName: string; accountNumber: string; swift: string };
  gross: number; net: number; vat: number; vatPercent: number;
};
export const emptyPartnerBilling = (): PartnerBillingDetails => ({ version: 0, invoiceRequested: false, useBankTransfer: false, individualName: '', individualAddress: '', companyName: '', taxId: '', companyAddress: '', bankName: '', bankAddress: '', accountName: '', accountNumber: '', swift: '' });
const textFields = { individualName: 200, individualAddress: 1000, companyName: 200, taxId: 64, companyAddress: 1000, bankName: 200, bankAddress: 1000, accountName: 200, accountNumber: 64, swift: 11 } as const;

export function parsePartnerBilling(input: Record<string, unknown>): PartnerBillingDetails {
  if (!Number.isSafeInteger(input.version) || Number(input.version) < 0 || typeof input.invoiceRequested !== 'boolean' || typeof input.useBankTransfer !== 'boolean') throw new HttpError(400, 'Reload the company details before saving.');
  const result = { ...emptyPartnerBilling(), version: Number(input.version), invoiceRequested: input.invoiceRequested, useBankTransfer: input.useBankTransfer };
  for (const [field, max] of Object.entries(textFields) as Array<[keyof typeof textFields, number]>) {
    if (typeof input[field] !== 'string' || (input[field] as string).trim().length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(input[field] as string)) throw new HttpError(400, `Enter a valid ${field.replace(/[A-Z]/g, c => ` ${c.toLowerCase()}`)}.`);
    result[field] = (input[field] as string).trim();
  }
  if (result.useBankTransfer && (!result.individualName || !result.bankName || !result.accountName || !result.accountNumber)) throw new HttpError(400, 'Individual name, bank name, account name and account number are required for bank transfers.');
  result.accountNumber = result.accountNumber.replace(/[\s-]/g, '').toUpperCase();
  result.swift = result.swift.replace(/\s/g, '').toUpperCase();
  if (result.accountNumber && !/^[A-Z0-9]{4,40}$/.test(result.accountNumber)) throw new HttpError(400, 'Enter a valid IBAN or account number.');
  if (/^[A-Z]{2}\d{2}/.test(result.accountNumber)) {
    const iban = result.accountNumber;
    const numeric = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55));
    let remainder = 0;
    for (const digit of numeric) remainder = (remainder * 10 + Number(digit)) % 97;
    if (iban.length < 15 || iban.length > 34 || remainder !== 1) throw new HttpError(400, 'Check the IBAN. Its checksum is invalid.');
  }
  if (result.swift && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(result.swift)) throw new HttpError(400, 'BIC / SWIFT must have 8 or 11 characters.');
  return result;
}

export function assertPartnerBillingAccess(ctx: PartnerContext): void {
  if (ctx.scopes || !ctx.admin && ctx.role !== 'owner') throw new HttpError(403, 'Only the partner owner and internal management can access company and bank details.');
}

export async function getPartnerBilling(ctx: PartnerContext) {
  assertPartnerBillingAccess(ctx);
  const details = { ...emptyPartnerBilling(), ...ctx.partner.billingDetails };
  if (!details.individualName) {
    const owner = await PartnerMember.findOne({ where: { partnerId: ctx.partner.id, role: 'owner', active: true }, order: [['id', 'ASC']] });
    const user = owner ? await User.findByPk(owner.userId, { attributes: ['firstName', 'lastName'] }) : null;
    details.individualName = user ? `${user.firstName} ${user.lastName}`.trim() : '';
  }
  return { details, vatPercent: (await loadPartnerConfig(false)).invoiceVatPercent, platform: await platformCompanyDetails() };
}

export async function savePartnerBilling(ctx: PartnerContext, input: Record<string, unknown>, context?: VerifiedMcpWriteContext) {
  assertPartnerBillingAccess(ctx);
  const details = parsePartnerBilling(input);
  const reason = partnerMutationReason(input, context);
  return sequelize.transaction(async transaction => {
    const current = await lockedPartnerMutation(ctx, transaction, context, 'settings');
    assertPartnerBillingAccess(current);
    const row = current.partner;
    if ((row.billingDetails?.version ?? 0) !== details.version) throw new HttpError(409, 'Company details changed in another session. Reload them before saving.');
    const next = { ...details, version: details.version + 1 };
    // Bank details are private audit data, never a webhook payload.
    await PartnerEvent.create({ partnerId: row.id, actorId: ctx.actorId, bookingId: null, type: 'company.details.updated', data: { before: row.billingDetails, after: next, ...(reason ? { reason } : {}) } }, { transaction });
    await row.update({ billingDetails: next }, { transaction });
    const result = { details: next, vatPercent: (await loadPartnerConfig(false)).invoiceVatPercent, platform: await platformCompanyDetails() };
    if (context) await recordMcpBusinessReceipt(context, { status: 200, data: result }, transaction);
    return result;
  });
}

export function billingSnapshot(details: PartnerBillingDetails, gross: number, vatPercent: number): PartnerBillingSnapshot {
  const useCompany = details.invoiceRequested && !!details.companyName;
  const net = details.invoiceRequested ? money(gross / (1 + vatPercent / 100)) : money(gross);
  return { version: details.version, invoiceRequested: details.invoiceRequested,
    identity: { name: useCompany ? details.companyName : details.individualName, address: useCompany ? details.companyAddress : details.individualAddress, taxId: useCompany ? details.taxId : '' },
    bank: { name: details.bankName, address: details.bankAddress, accountName: details.accountName, accountNumber: details.accountNumber, swift: details.swift },
    gross: money(gross), net, vat: money(gross - net), vatPercent: details.invoiceRequested ? vatPercent : 0 };
}

export async function recordPartnerBillingSnapshot(ctx: PartnerContext, paymentKey: string, gross: number, bookingId: number, transaction: Transaction): Promise<void> {
  const row = await PartnerProfile.findByPk(ctx.partner.id, { transaction, lock: transaction.LOCK.UPDATE });
  if (!row?.billingDetails) return;
  const snapshot = billingSnapshot({ ...emptyPartnerBilling(), ...row?.billingDetails }, gross, (await loadPartnerConfig(false)).invoiceVatPercent);
  await PartnerEvent.create({ partnerId: ctx.partner.id, actorId: ctx.actorId, bookingId, type: 'payment.billing.snapshotted', data: { paymentKey, snapshot } }, { transaction });
}

export async function affiliatePartnerBillingSnapshot(userId: number, gross: number, transaction: Transaction): Promise<PartnerBillingSnapshot | null> {
  const link = await PartnerAffiliate.findOne({ where: { userId }, transaction });
  if (!link) return null;
  const partner = await PartnerProfile.findByPk(link.partnerId, { transaction, lock: transaction.LOCK.UPDATE });
  return partner?.billingDetails ? billingSnapshot({ ...emptyPartnerBilling(), ...partner.billingDetails }, gross, (await loadPartnerConfig(false)).invoiceVatPercent) : null;
}

export async function platformCompanyDetails() {
  await loadPartnerConfig(false);
  const accountId = Number(getConfigValue('PARTNERS_COMPANY_FINANCE_ACCOUNT_ID')) || 0;
  const accounts = await FinanceAccount.findAll({ where: accountId ? { id: accountId, isActive: true, type: 'bank' } : { name: 'Company Account', isActive: true, type: 'bank' }, attributes: ['id', 'name', 'accountHolderName', 'accountNumber', 'swiftCode', 'bankName', 'currency', 'bankTransferInstructions'] });
  const account = accounts.length === 1 ? accounts[0] : null;
  const labelled = (label: string) => account?.bankTransferInstructions?.split(/\r?\n/).map(line => line.match(new RegExp(`^\\s*${label}\\s*:\\s*(.+)$`, 'i'))?.[1]?.trim()).find(Boolean) || '';
  return { financeAccountId: accountId, accountLabel: account?.name ?? '', companyName: account?.accountHolderName || '',
    taxId: String(account?.bankTransferInstructions?.match(/(?:NIP|Tax\s*(?:No\.?|ID)?|VAT\s*(?:No\.?|ID)?)\s*:\s*([A-Z]{0,2}[\d -]{8,20})/i)?.[1]?.trim() || ''), companyAddress: labelled('Company Address'), bankAddress: labelled('Bank Address'),
    accountName: account?.accountHolderName || '', accountNumber: account?.accountNumber || '', swift: account?.swiftCode || '', bankName: account?.bankName || '', currency: account?.currency || '' };
}
