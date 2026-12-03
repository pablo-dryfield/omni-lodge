import { normalizeBookingAttribution, readBookingAdAttribution } from '../bookingAttribution.js';

it('retains the matched keyword and ad IDs as strings, including IDs above JS safe integer range', () => {
  expect(readBookingAdAttribution({ utm_source: 'Google Ads', utm_term: ' food tour krakow ', utm_content: '9876543210123456789' }))
    .toEqual({ utmTerm: 'food tour krakow', utmContent: '9876543210123456789', googleAdsAdId: '9876543210123456789' });
});
it.each([null, undefined, {}, 123, '', '  ', '{keyword}', '{creative}', 'test {keyword}'])('does not invent attribution for %p', value => {
  expect(normalizeBookingAttribution(value, 512)).toBeNull();
});
it('caps lengths at the booking column limits', () => {
  expect(readBookingAdAttribution({ utm_term: 'a'.repeat(600), utm_content: 'b'.repeat(300) }))
    .toEqual({ utmTerm: 'a'.repeat(512), utmContent: 'b'.repeat(255), googleAdsAdId: null });
});

it('keeps content labels separate from explicit ad IDs and rejects invalid ad IDs', () => {
  expect(readBookingAdAttribution({ utm_content: 'book', ad_id: '1234567890123456789' }))
    .toMatchObject({ utmContent: 'book', googleAdsAdId: '1234567890123456789' });
  expect(readBookingAdAttribution({ utm_content: 'contact', ad_id: '{creative}' }).googleAdsAdId).toBeNull();
});
