/** Fixed daily earnings for staff actually recorded on a completed product counter. */
export type CounterStaffFlatPolicy = {
  productIds: number[];
  roles: Array<'guide' | 'assistant_manager'>;
  excludedUserIds: number[];
  excludedRoles: Array<'guide' | 'assistant_manager'>;
  replaceGuideCommission: boolean;
};

export type CounterStaffFlatAssignment = {
  id: number;
  targetScope: string;
  isActive: boolean;
  effectiveStart: string | null;
  effectiveEnd: string | null;
  baseAmount: number | string;
};

export type CounterStaffFlatComponent = {
  id: number;
  calculationMethod: string;
  config: Record<string, unknown> | null;
  assignments?: CounterStaffFlatAssignment[];
};

export type CounterStaffFlatCounter = {
  id: number;
  date: string;
  productId: number | null;
  productName: string;
  status: string;
  customers: number;
  staff: Array<{ userId: number; role: string }>;
};

export type CounterStaffFlatEarning = {
  date: string;
  amount: number;
  counterId: number;
  productId: number;
  productName: string;
};

export type CounterStaffFlatEarnings = Map<number, Map<number, CounterStaffFlatEarning[]>>;

export const validateCounterStaffFlatConfig = (
  config: Record<string, unknown> | null | undefined,
): string | null => {
  if (config?.counterStaffFlat === undefined) return null;
  const raw = config.counterStaffFlat;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return 'counterStaffFlat must be an object.';
  }
  const record = raw as Record<string, unknown>;
  const positiveIds = (value: unknown): value is number[] => Array.isArray(value)
    && value.every(id => Number.isSafeInteger(id) && Number(id) > 0);
  if (!positiveIds(record.productIds) || record.productIds.length === 0) {
    return 'counterStaffFlat.productIds must contain positive integer product IDs.';
  }
  if (!Array.isArray(record.roles) || record.roles.length === 0
    || !record.roles.every(role => role === 'guide' || role === 'assistant_manager')) {
    return 'counterStaffFlat.roles must contain guide and/or assistant_manager.';
  }
  if (record.excludedUserIds !== undefined && !positiveIds(record.excludedUserIds)) {
    return 'counterStaffFlat.excludedUserIds must contain positive integer user IDs.';
  }
  if (record.excludedRoles !== undefined && (!Array.isArray(record.excludedRoles)
    || !record.excludedRoles.every(role => role === 'guide' || role === 'assistant_manager'))) {
    return 'counterStaffFlat.excludedRoles must contain guide and/or assistant_manager.';
  }
  if (record.replaceGuideCommission !== undefined && typeof record.replaceGuideCommission !== 'boolean') {
    return 'counterStaffFlat.replaceGuideCommission must be a boolean.';
  }
  return null;
};

export const counterStaffFlatPolicy = (component: CounterStaffFlatComponent): CounterStaffFlatPolicy | null => {
  if (component.config?.counterStaffFlat === undefined) return null;
  const error = validateCounterStaffFlatConfig(component.config);
  if (error) throw new Error(error);
  if (component.calculationMethod !== 'flat') {
    throw new Error('counterStaffFlat requires the flat calculation method.');
  }
  const raw = component.config.counterStaffFlat as Record<string, unknown>;
  return {
    productIds: raw.productIds as number[],
    roles: raw.roles as CounterStaffFlatPolicy['roles'],
    excludedUserIds: (raw.excludedUserIds ?? []) as number[],
    excludedRoles: (raw.excludedRoles ?? []) as CounterStaffFlatPolicy['excludedRoles'],
    replaceGuideCommission: raw.replaceGuideCommission === true,
  };
};

const assignmentCoversDate = (assignment: CounterStaffFlatAssignment, date: string): boolean =>
  assignment.isActive && Boolean(assignment.effectiveStart && assignment.effectiveEnd)
  && assignment.effectiveStart! <= date && assignment.effectiveEnd! >= date;

/** A bounded global replacement explicitly suppresses the entire old counter pool. */
export const replacesCounterGuideCommission = (
  components: readonly CounterStaffFlatComponent[], productId: number | null, date: string,
): boolean => productId !== null && components.some(component => {
  const policy = counterStaffFlatPolicy(component);
  return policy?.replaceGuideCommission && policy.productIds.includes(productId)
    && component.assignments?.some(assignment => assignment.targetScope === 'global'
      && assignmentCoversDate(assignment, date));
});

/** One amount per person per day, even across two start times or duplicate counter rows. */
export const calculateCounterStaffFlatEarnings = (
  components: readonly CounterStaffFlatComponent[],
  counters: readonly CounterStaffFlatCounter[],
  eligibilityDates: ReadonlyMap<number, ReadonlyMap<number, ReadonlySet<string>>>,
): CounterStaffFlatEarnings => {
  const result: CounterStaffFlatEarnings = new Map();
  const sortedCounters = [...counters].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  for (const component of components) {
    const policy = counterStaffFlatPolicy(component);
    if (!policy) continue;
    for (const assignment of component.assignments ?? []) {
      const amount = Number(assignment.baseAmount);
      if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(Math.round(amount * 100))) {
        throw new Error('Counter staff flat amount must be a valid non-negative monetary amount.');
      }
      if (amount === 0 || !assignment.isActive) continue;
      const eligibleUsers = eligibilityDates.get(assignment.id);
      if (assignment.targetScope !== 'global' && !eligibleUsers) continue;
      const byUser = new Map<number, CounterStaffFlatEarning[]>();
      for (const counter of sortedCounters) {
        if (counter.status !== 'final' || counter.customers <= 0 || counter.productId === null
          || !policy.productIds.includes(counter.productId) || !assignmentCoversDate(assignment, counter.date)) continue;
        for (const staff of counter.staff) {
          if (!Number.isSafeInteger(staff.userId) || staff.userId <= 0
            || !policy.roles.includes(staff.role as CounterStaffFlatPolicy['roles'][number])
            || policy.excludedUserIds.includes(staff.userId)
            || (assignment.targetScope !== 'global' && !eligibleUsers?.get(staff.userId)?.has(counter.date))) continue;
          if (policy.excludedRoles.length > 0 && sortedCounters.some(other => other.date === counter.date
            && other.status === 'final' && other.customers > 0 && other.productId !== null
            && policy.productIds.includes(other.productId) && other.staff.some(person => person.userId === staff.userId
              && policy.excludedRoles.includes(person.role as CounterStaffFlatPolicy['roles'][number])))) continue;
          const entries = byUser.get(staff.userId) ?? [];
          if (entries.some(entry => entry.date === counter.date)) continue;
          entries.push({ date: counter.date, amount: Math.round(amount * 100) / 100,
            counterId: counter.id, productId: counter.productId, productName: counter.productName });
          byUser.set(staff.userId, entries);
        }
      }
      result.set(assignment.id, byUser);
    }
  }
  return result;
};
