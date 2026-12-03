import { normalizeCustomerPhone, shouldPreserveCustomerPhone } from './customerPhone';
describe('captured customer phone preservation', () => {
  it('keeps a usable captured number when a later platform email omits or masks it', () => {
    expect(shouldPreserveCustomerPhone('+48 123 456 789', null)).toBe(true);
    expect(shouldPreserveCustomerPhone('+48123456789', 'hidden')).toBe(true);
    expect(shouldPreserveCustomerPhone('+48123456789', '+XX XXXXXXX')).toBe(true);
  });
  it('allows a usable customer correction and normalizes without adding a guessed country', () => {
    expect(shouldPreserveCustomerPhone('+48123456789', '+449876543210')).toBe(false);
    expect(normalizeCustomerPhone('0048 (123) 456-789')).toBe('+48123456789');
    expect(normalizeCustomerPhone('123456789')).toBe('123456789');
    expect(normalizeCustomerPhone('07810 123456')).toBe('07810123456');
    expect(normalizeCustomerPhone('000000000')).toBeNull();
  });
});
