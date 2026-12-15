import HttpError from '../../errors/HttpError.js';
import type { PartnerContext } from './partnerAccess.js';

export type PartnerCapabilities = { createBookings: boolean; integrations: boolean; packages: boolean };
type AccessContext = Pick<PartnerContext, 'partner' | 'admin' | 'role' | 'scopes'>;

/** Missing permissions are disabled. Internal administration remains available. */
export function partnerCapabilities(context: AccessContext): PartnerCapabilities {
  if (context.admin) return { createBookings: true, integrations: true, packages: true };
  const agreement = context.partner.agreement;
  return {
    createBookings: agreement?.allowBookingCreation === true && context.role !== 'developer'
      && (!context.scopes || context.scopes.includes('book')),
    integrations: agreement?.allowIntegrations === true && context.role !== 'agent',
    packages: agreement?.allowPackages === true,
  };
}

export function assertPartnerCapability(context: AccessContext, capability: keyof PartnerCapabilities): void {
  if (!partnerCapabilities(context)[capability]) {
    const label = { createBookings: 'Booking creation', integrations: 'Integrations', packages: 'Packages' }[capability];
    throw new HttpError(403, `${label} is not enabled for this partner.`);
  }
}
