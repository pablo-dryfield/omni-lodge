type Config = Record<string, unknown> | null | undefined;
export type CompensationEligibilityPolicy = { excludedUserIds: number[] };

export const validateCompensationEligibilityPolicy = (config: Config): string | null => {
  if (config?.eligibility === undefined) return null;
  const raw = config.eligibility;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'eligibility must be an object.';
  const value = (raw as Record<string, unknown>).excludedUserIds;
  if (value !== undefined && (!Array.isArray(value)
    || !value.every(id => Number.isSafeInteger(id) && Number(id) > 0))) {
    return 'eligibility.excludedUserIds must contain positive user IDs.';
  }
  return null;
};

export const resolveCompensationEligibilityPolicy = (component: Config, assignment: Config): CompensationEligibilityPolicy => {
  for (const config of [component, assignment]) {
    const error = validateCompensationEligibilityPolicy(config);
    if (error) throw new Error(error);
  }
  const raw = { ...(component?.eligibility as Record<string, unknown> ?? {}),
    ...(assignment?.eligibility as Record<string, unknown> ?? {}) };
  return { excludedUserIds: (raw.excludedUserIds ?? []) as number[] };
};

/** Preserve the existing role/date eligibility, omitting only explicit user exceptions. */
export const filterCompensationEligibilityDates = (
  index: ReadonlyMap<number, ReadonlySet<string>>, policy: CompensationEligibilityPolicy,
): Map<number, Set<string>> => new Map([...index]
  .filter(([userId]) => !policy.excludedUserIds.includes(userId))
  .map(([userId, dates]) => [userId, new Set(dates)]));
