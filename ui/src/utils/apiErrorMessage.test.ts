import { apiErrorMessage } from './apiErrorMessage';

it.each([
  [{ message: 'Validation failed' }, 'Validation failed'],
  [[{ message: 'Legacy validation' }], 'Legacy validation'],
  [{ error: { message: 'Tracking links are unavailable', reference: 'request-1' } }, 'Tracking links are unavailable'],
  [{ error: 'Session expired' }, 'Session expired'],
  [{ message: { unexpected: true } }, 'Fallback'],
])('returns safe text for API response %j', (data, expected) => {
  expect(apiErrorMessage({ response: { data } }, 'Fallback')).toBe(expected);
});
it('uses a bounded traversal for malformed recursive data', () => {
  const data: { message?: unknown } = {};
  data.message = data;
  expect(apiErrorMessage({ response: { data } }, 'Fallback')).toBe('Fallback');
});
