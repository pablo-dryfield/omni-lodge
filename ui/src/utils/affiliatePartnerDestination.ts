export function affiliatePartnerDestination(partnerId: number, search: string): string {
  const source = new URLSearchParams(search);
  const section = source.get('section') ?? 'overview';
  const tab = section === 'photos' ? 'photos' : section === 'links' || section === 'assignments' ? 'affiliate-links' : 'bookings';
  const target = new URLSearchParams({ partnerId: String(partnerId), tab });
  if (tab === 'bookings') target.set('bookingSection', section === 'payouts' ? 'statements' : 'overview');
  for (const [from, to] of [['startDate', 'reportStart'], ['endDate', 'reportEnd']]) {
    const value = source.get(from);
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) target.set(to, value);
  }
  return `/partners?${target}`;
}
