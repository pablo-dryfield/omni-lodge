/** Partner-facing responses deliberately exclude customer identity and free-form notes.
 * Apply at the private portal/API boundary; customer-owned checkout stays separate. */
const privateKeys = new Set(['customer', 'guestName', 'customerName', 'customerFirstName', 'customerLastName', 'customerEmail', 'customerPhone',
  'guestFirstName', 'guestLastName', 'guestEmail', 'guestPhone', 'firstName', 'lastName', 'fullName', 'email', 'phone', 'phoneNumber', 'to', 'toAddresses', 'fromAddress',
  'notifications', 'reason', 'note', 'notes', 'rawPayload']);

export function partnerCustomerView<T>(value: T, admin = false): T {
  if (admin) return value;
  const project = (input: unknown): unknown => {
    if (input == null || typeof input !== 'object' || input instanceof Date) return input;
    if (Array.isArray(input)) return input.map(project);
    const plain = 'toJSON' in input && typeof input.toJSON === 'function' ? input.toJSON() : input;
    return Object.fromEntries(Object.entries(plain).flatMap(([key, item]) => {
      if (privateKeys.has(key)) return [];
      if (key === 'options') {
        // Only numeric participant counts are needed when amending an experience.
        const participants = (item as { participants?: { men?: unknown; women?: unknown } } | null)?.participants;
        return [[key, participants ? { participants: Object.fromEntries(Object.entries(participants).filter(([field, amount]) => ['men', 'women'].includes(field) && typeof amount === 'number' && Number.isFinite(amount))) } : {}]];
      }
      if (key === 'failureReason' || key === 'reconciliationError') return [[key, item ? 'Operations review required.' : null]];
      return [[key, project(item)]];
    }));
  };
  return project(value) as T;
}

/** Redacted read options must not erase saved customer details during amendment. */
export function partnerAmendmentItems(incoming: unknown, previous: unknown, admin: boolean): unknown {
  if (admin || !Array.isArray(incoming)) return incoming;
  return incoming.map((item, index) => {
    if (!item || typeof item !== 'object') return item;
    const old = Array.isArray(previous) ? previous[index] : null;
    const oldOptions = old?.productId === item.productId && old.options && typeof old.options === 'object' ? old.options : {};
    const safeOptions = partnerCustomerView({ options: item.options }).options;
    return { ...item, options: { ...oldOptions, ...safeOptions } };
  });
}

/** Historical sales reports expose the partner's earnings, not customer revenue.
 * Live booking quotes/payment actions remain separate so a partner can still sell. */
export function partnerRevenueView<T>(value: T, admin = false): T {
  if (admin) return value;
  const hidden = new Set(['total', 'currentTotal', 'customerTotal', 'subtotal', 'addonTotal', 'baseAmount', 'priceNet', 'priceGross',
    'discountAmount', 'discountTotal', 'refundedAmount', 'refunded', 'revenue', 'revenueTotal', 'confirmedValue', 'commissionCalculation', 'affiliateBookings']);
  const project = (input: unknown): unknown => {
    if (input == null || typeof input !== 'object' || input instanceof Date) return input;
    if (Array.isArray(input)) return input.map(project);
    return Object.fromEntries(Object.entries(input).filter(([key, item]) => !hidden.has(key) && !(key === 'value' && typeof item === 'number')).map(([key, item]) => [key, project(item)]));
  };
  return project(value) as T;
}

/** Audit records can contain old selections and arbitrary customer text. External
 * activity and webhook payloads therefore expose an allowlist, not the raw data. */
export function partnerEventData(data: Record<string, unknown>): Record<string, unknown> {
  const numbers = ['id', 'bookingId', 'amendmentId', 'amount', 'difference', 'commission', 'previousCommission', 'version'];
  const flags = ['active', 'customerNotification'];
  const enums: Record<string, string[]> = {
    status: ['requested', 'approved', 'confirmed', 'pending_payment', 'cancelled', 'refunded', 'disputed', 'expired', 'rejected', 'completed', 'failed', 'sent', 'skipped', 'active', 'suspended'],
    paymentMode: ['platform', 'partner', 'arrival'], currency: ['PLN'], direction: ['partner_to_platform', 'platform_to_partner'],
    role: ['owner', 'agent', 'developer'],
  };
  return Object.fromEntries(Object.entries(data).filter(([key, value]) => numbers.includes(key) ? typeof value === 'number' && Number.isFinite(value)
    : flags.includes(key) ? typeof value === 'boolean' : typeof value === 'string' && enums[key]?.includes(value)));
}
