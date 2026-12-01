/** The counter ledger moved to structured channel metrics on this date. */
export const LEGACY_COUNTER_CUTOFF = '2025-10-01';

export const legacyChannelSlug = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, '');
export const isLegacyCashProduct = (name: string): boolean => name.toLowerCase().includes('cash');

export const resolveLegacyChannelSlug = (productName: string): string => {
  const normalized = productName.toLowerCase();
  const aliases = [
    ['fareharbor', 'Fareharbor'], ['viator', 'Viator'], ['getyourguide', 'GetYourGuide'],
    ['ecwid', 'Ecwid'], ['topdeck', 'TopDeck'], ['atlantis', 'Hostel Atlantis'],
    ['xperience', 'XperiencePoland'], ['free tour', 'FreeTour'], ['airbnb', 'Airbnb'],
  ];
  return legacyChannelSlug(aliases.find(([match]) => normalized.includes(match))?.[1] ?? 'Walk-In');
};
