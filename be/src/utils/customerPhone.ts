/** Accept a usable international/local number without inventing a country code. */
export const normalizeCustomerPhone = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const phone = value.trim().replace(/[\s().-]/g, '').replace(/^00/, '+');
  const valid = phone.startsWith('+') ? /^\+[1-9]\d{6,14}$/.test(phone)
    : /^\d{7,15}$/.test(phone) && /[1-9]/.test(phone);
  return valid ? phone : null;
};
export const shouldPreserveCustomerPhone = (existing: unknown, incoming: unknown): boolean =>
  normalizeCustomerPhone(existing) !== null && normalizeCustomerPhone(incoming) === null;
