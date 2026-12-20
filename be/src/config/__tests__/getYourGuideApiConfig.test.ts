import { parseGygProductMappings } from '../getYourGuideApiConfig.js';
const product = () => ({ externalProductId: 'pubcrawl-adult', productId: 28, categories: ['ADULT'], startTimes: ['21:00'], capacity: 100, maxParticipants: 99 });
it('defaults to no sellable mappings and manual provider pricing', () => {
  expect(parseGygProductMappings('[]')).toEqual([]);
  expect(parseGygProductMappings([product()])[0].priceMode).toBe('manual');
});
it.each([
  { capacity: 0 }, { capacity: '100' }, { capacity: 5001 }, { startTimes: ['24:00'] },
  { categories: ['GROUP'] }, { categories: ['ADULT', 'ADULT'] }, { weekdays: [] },
  { externalProductId: '../../x' }, { cutoffMinutes: -1 }, { priceMode: 'unknown' },
])('rejects invalid mappings %j', patch => expect(() => parseGygProductMappings([{ ...product(), ...patch }])).toThrow());
it('rejects duplicate external option identities', () => expect(() => parseGygProductMappings([product(), product()])).toThrow());
it('validates full Adult-only tier coverage with currency and minor-unit prices', () => {
  const mapping = { ...product(), priceMode: 'tiered', currency: 'EUR', tieredPrices: [{ category: 'ADULT', tiers: [
    { lowerBound: 1, upperBound: 8, price: 2800 }, { lowerBound: 9, upperBound: null, price: 2600 },
  ] }] };
  expect(parseGygProductMappings([mapping])[0].tieredPrices?.[0].tiers).toHaveLength(2);
  mapping.tieredPrices[0].tiers[1].lowerBound = 10;
  expect(() => parseGygProductMappings([mapping])).toThrow('contiguous');
});
it('rejects price/category mismatches instead of inventing prices', () => {
  expect(() => parseGygProductMappings([{ ...product(), priceMode: 'flat', currency: 'EUR', prices: [{ category: 'CHILD', price: 1000 }] }])).toThrow();
  expect(() => parseGygProductMappings([{ ...product(), priceMode: 'flat', currency: 'EUR', prices: [{ category: 'ADULT', price: 28.5 }] }])).toThrow();
});
it.each([{ availabilityMode: 'separate' }, { minParticipants: 100 }, { categoryDefinitions: [] }, { categoryDefinitions: [{ category: 'CHILD' }] },
  { categoryDefinitions: [{ category: 'ADULT', ageFrom: 18, ageTo: 15 }] },
  { addons: [{ addonId: 2, addonType: 'DRINKS', addonDescription: 'Cocktail' }] },
  { addonCurrency: 'PLN', addons: [{ addonId: 2, addonType: 'UNKNOWN', addonDescription: 'Cocktail' }] },
])('rejects inconsistent additional-feature configuration %j', patch => expect(() => parseGygProductMappings([{ ...product(), ...patch }])).toThrow());
it('retains explicit category, catalog and add-on settings', () => {
  expect(parseGygProductMappings([{ ...product(), availabilityMode: 'byCategory', minParticipants: 2, title: 'Regular Pub Crawl', categoryDefinitions: [{ category: 'ADULT', ageFrom: 18, ageTo: 99 }], addonCurrency: 'PLN', addons: [{ addonId: 2, addonType: 'DRINKS', addonDescription: 'Cocktail' }] }])[0]).toMatchObject({ availabilityMode: 'byCategory', minParticipants: 2, categoryDefinitions: [{ category: 'ADULT', minTicketAmount: 1, maxTicketAmount: 99, ageFrom: 18, ageTo: 99 }] });
});
