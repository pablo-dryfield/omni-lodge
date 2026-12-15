/** Normalize both the legacy validation response and the common error envelope
 * into displayable text. Never return an object as a React child. */
export function apiErrorMessage(error: unknown, fallback: string): string {
  const extract = (value: unknown, depth = 0): string | null => {
    if (typeof value === 'string') return value.trim() || null;
    if (!value || typeof value !== 'object' || depth > 4) return null;
    if (Array.isArray(value)) return extract(value[0], depth + 1);
    const record = value as Record<string, unknown>;
    return extract(record.message, depth + 1) ?? extract(record.error, depth + 1);
  };
  const body = (error as { response?: { data?: unknown } } | null)?.response?.data;
  return extract(body) ?? (error instanceof Error ? error.message : null) ?? fallback;
}
