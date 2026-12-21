export type GuideRateConfig = {
  defaultRate: number | null;
  entries: Array<{ productId: number | null; rate: number }>;
  effectiveStart?: string | null;
  effectiveEnd?: string | null;
};
export type GuideRateComponent = {
  config: GuideRateConfig | null;
  assignments: Array<{ id: number; isActive: boolean; effectiveStart: string | null;
    effectiveEnd: string | null; config: GuideRateConfig | null }>;
};

export const validCompensationDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T12:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

export const validateGuideRateDates = (candidate: Record<string, unknown> | null): string | null => {
  for (const key of ['effectiveStart', 'effectiveEnd']) {
    if (candidate?.[key] != null && !validCompensationDate(candidate[key])) {
      return `guideCommission.${key} must be a valid YYYY-MM-DD date.`;
    }
  }
  if (candidate?.effectiveStart && candidate?.effectiveEnd
    && String(candidate.effectiveEnd) < String(candidate.effectiveStart)) {
    return 'guideCommission.effectiveEnd must not precede effectiveStart.';
  }
  return null;
};

const covers = (range: { effectiveStart?: string | null; effectiveEnd?: string | null }, date: string) =>
  (!range.effectiveStart || range.effectiveStart <= date) && (!range.effectiveEnd || range.effectiveEnd >= date);

/** Counter experience dates, rather than the report end or today's date, select the rate. */
export const buildDatedGuideRateLookup = (components: readonly GuideRateComponent[], date: string, fallback: number) => {
  if (!validCompensationDate(date)) throw new Error('Invalid guiding earning date.');
  const ratesByProduct = new Map<string, number>();
  let defaultRate = fallback;
  const apply = (config: GuideRateConfig | null) => {
    if (!config) return;
    const error = validateGuideRateDates(config as unknown as Record<string, unknown>);
    if (error) throw new Error(error);
    if (!covers(config, date)) return;
    if (config.defaultRate !== null && Number.isFinite(config.defaultRate)) defaultRate = config.defaultRate;
    config.entries.forEach(entry => {
      if (Number.isFinite(entry.rate)) ratesByProduct.set(entry.productId === null ? '__null__' : String(entry.productId), entry.rate);
    });
  };
  components.forEach(component => {
    apply(component.config);
    // Undated legacy overrides retain their original order. Dated successors apply oldest to newest.
    const assignments = [...component.assignments].sort((a, b) =>
      (a.effectiveStart ?? '').localeCompare(b.effectiveStart ?? '')
      || (a.effectiveStart || b.effectiveStart ? a.id - b.id : 0));
    assignments.forEach(assignment => {
      if (assignment.isActive && covers(assignment, date)) apply(assignment.config);
    });
  });
  return { ratesByProduct, defaultRate };
};
