import { externalPortalPageAllowed } from './externalPortalAccess';

it.each(['/bookings', '/counters', '/venueNumbers', '/channelNumbers', '/marketing', '/message-center', '/social-media', '/notifications', '/settings/permissions'])('blocks direct internal page %s for both external roles', path => {
  expect(externalPortalPageAllowed('affiliate', path, true)).toBe(false);
  expect(externalPortalPageAllowed('partner', path, false)).toBe(false);
});
it('gives a standalone affiliate its own portal', () => {
  expect(externalPortalPageAllowed('affiliate', '/affiliates', false)).toBe(true);
  expect(externalPortalPageAllowed('affiliate', '/partners', false)).toBe(false);
});
it('allows linked affiliates into Partners and keeps their old URL available for redirection', () => {
  expect(externalPortalPageAllowed('affiliate', '/partners', true)).toBe(true);
  expect(externalPortalPageAllowed('affiliate', '/affiliates', true)).toBe(true);
});
it('gives partner-only users Partners without a standalone affiliate page', () => {
  expect(externalPortalPageAllowed('partner', '/partners', false)).toBe(true);
  expect(externalPortalPageAllowed('partner', '/affiliates', false)).toBe(false);
});
it('does not restrict ordinary staff who also earn affiliate commission', () => {
  expect(externalPortalPageAllowed('guide', '/bookings', false)).toBe(true);
  expect(externalPortalPageAllowed('admin', '/marketing', true)).toBe(true);
});
