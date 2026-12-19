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
