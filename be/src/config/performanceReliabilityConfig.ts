import type { ConfigDefinition } from './appConfigRegistry.js';

export const DIAGNOSTIC_GROUP_LIMIT_KEY = 'PERFORMANCE_DIAGNOSTIC_MAX_GROUPS';
export const BACKEND_MEMORY_LIMIT_KEY = 'BACKEND_MEMORY_RESTART_MB';
export const BACKEND_MEMORY_RECOVERY_ENABLED_KEY = 'BACKEND_MEMORY_RECOVERY_ENABLED';
export const DEFAULT_DIAGNOSTIC_GROUP_LIMIT = 1000;
export const DEFAULT_BACKEND_MEMORY_LIMIT_MB = 1024;

export const PERFORMANCE_RELIABILITY_CONFIG: ConfigDefinition[] = [
  {
    key: BACKEND_MEMORY_RECOVERY_ENABLED_KEY,
    label: 'Recover excessive backend memory automatically',
    category: 'Performance & reliability',
    description: 'Enable memory recovery for the actual primary production API process. Other runtimes and background workers are unaffected. Changes apply within 30 seconds without restart.',
    valueType: 'boolean', defaultValue: true, impact: 'high',
  },
  {
    key: DIAGNOSTIC_GROUP_LIMIT_KEY,
    label: 'Maximum retained diagnostic groups',
    category: 'Performance & reliability',
    description: 'Maximum groups per SQL, route and external-call diagnostic collection. Least recently updated groups are discarded; business records are unaffected. Changes apply within 30 seconds without restart.',
    valueType: 'number', defaultValue: DEFAULT_DIAGNOSTIC_GROUP_LIMIT,
    validation: { required: true, integer: true, min: 100, max: 5000 }, impact: 'medium',
  },
  {
    key: BACKEND_MEMORY_LIMIT_KEY,
    label: 'Backend memory recovery threshold (MiB)',
    category: 'Performance & reliability',
    description: 'On the primary production API, gracefully restart after actual backend memory exceeds this threshold for three consecutive 10-second checks. Measures the larger of resident memory and live JavaScript heap plus external memory, including pressure hidden by swapping. Allows 120 seconds for startup and 15 seconds to drain requests. PM2 restarts the existing release. Disable using the recovery switch. Changes apply within 30 seconds without restart.',
    valueType: 'number', defaultValue: DEFAULT_BACKEND_MEMORY_LIMIT_MB,
    validation: { required: true, integer: true, min: 512, max: 16384 }, impact: 'high',
  },
];

// Set after bootstrap, avoiding the database -> diagnostics -> config cycle.
let groupLimitProvider: () => unknown = () => DEFAULT_DIAGNOSTIC_GROUP_LIMIT;
export const setDiagnosticGroupLimitProvider = (provider: () => unknown): void => {
  groupLimitProvider = provider;
};
export const getDiagnosticGroupLimit = (): number => {
  try {
    const value = Number(groupLimitProvider());
    if (Number.isInteger(value) && value >= 100 && value <= 5000) return value;
  } catch { /* Bootstrap and unavailable configuration retain a bounded default. */ }
  return DEFAULT_DIAGNOSTIC_GROUP_LIMIT;
};
