export const validTaskDate = (value: unknown): value is string => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString().slice(0, 10) === value;

export const automationTaskDate = (meta: Record<string, unknown>, source: string | null, fallback: string): string =>
  validTaskDate(meta.managerTaskDate) ? meta.managerTaskDate : source ?? fallback;

export const manuallyAssignedTaskUser = (meta: Record<string, unknown>): number | null =>
  typeof meta.managerOwnerId === 'number' && Number.isSafeInteger(meta.managerOwnerId) && meta.managerOwnerId > 0 ? meta.managerOwnerId : null;
