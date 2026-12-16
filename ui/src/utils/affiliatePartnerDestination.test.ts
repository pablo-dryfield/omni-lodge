import { affiliatePartnerDestination } from './affiliatePartnerDestination';

it.each([
  ['photos', 'photos'],
  ['overview', 'bookings&bookingSection=overview'], ['bookings', 'bookings&bookingSection=overview'], ['payouts', 'bookings&bookingSection=statements'], ['links', 'affiliate-links'], ['assignments', 'affiliate-links'],
])('redirects an upgraded affiliate %s link to the partner %s tab', (section, tab) => {
  expect(affiliatePartnerDestination(29, `?section=${section}`)).toBe(`/partners?partnerId=29&tab=${tab}`);
});
it('keeps the approved date filters and ignores a forged affiliate-preview identity', () => {
  const destination = affiliatePartnerDestination(29, '?section=bookings&viewAsAffiliate=999&startDate=2026-12-01&endDate=2026-12-15');
  expect(destination).toBe('/partners?partnerId=29&tab=bookings&bookingSection=overview&reportStart=2026-12-01&reportEnd=2026-12-15');
});
