import { assertPartnerCapability, partnerCapabilities } from '../partnerCapabilities';
import { defaultAgreement } from '../partnerPolicy';
import type { PartnerContext } from '../partnerAccess';

const context = (flags = {}, role = 'owner', admin = false, scopes: string[] | null = null) => ({
  partner: { agreement: { ...defaultAgreement, ...flags } }, role, admin, scopes,
}) as PartnerContext;

it('keeps new and legacy partners restricted until capabilities are explicitly enabled', () => {
  expect(partnerCapabilities(context())).toEqual({ createBookings: false, integrations: false, packages: false });
  expect(partnerCapabilities({ ...context(), partner: { agreement: {} } } as PartnerContext)).toEqual({ createBookings: false, integrations: false, packages: false });
});

it.each([
  ['allowBookingCreation', 'createBookings'], ['allowIntegrations', 'integrations'], ['allowPackages', 'packages'],
] as const)('enables %s independently without granting other capabilities', (flag, capability) => {
  const permissions = partnerCapabilities(context({ [flag]: true }));
  expect(permissions[capability]).toBe(true);
  expect(Object.values(permissions).filter(Boolean)).toHaveLength(1);
  expect(() => assertPartnerCapability(context(), capability)).toThrow(/not enabled/);
});

it('retains the restrictions of partner roles and API token scopes', () => {
  const enabled = { allowBookingCreation: true, allowIntegrations: true, allowPackages: true };
  expect(partnerCapabilities(context(enabled, 'agent')).integrations).toBe(false);
  expect(partnerCapabilities(context(enabled, 'developer')).createBookings).toBe(false);
  expect(partnerCapabilities(context(enabled, 'api', false, ['read'])).createBookings).toBe(false);
  expect(partnerCapabilities(context(enabled, 'api', false, ['read', 'book'])).createBookings).toBe(true);
});

it('allows internal administrators to configure disabled features', () => {
  expect(partnerCapabilities(context({}, 'administrator', true))).toEqual({ createBookings: true, integrations: true, packages: true });
});
