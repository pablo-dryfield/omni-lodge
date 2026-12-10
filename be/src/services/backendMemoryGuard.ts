import type { Server } from 'node:http';
import { DEFAULT_BACKEND_MEMORY_LIMIT_MB } from '../config/performanceReliabilityConfig.js';

const MIB = 1024 * 1024;
export const MEMORY_CHECK_INTERVAL_MS = 10_000;
export const MEMORY_STARTUP_GRACE_MS = 120_000;
export const MEMORY_DRAIN_TIMEOUT_MS = 15_000;
const REQUIRED_CONSECUTIVE_SAMPLES = 3;

type MemoryPolicy = { enabled: boolean; limitMb: unknown };
type MemoryUsage = Pick<NodeJS.MemoryUsage, 'rss' | 'heapUsed' | 'external'>;
export type MemoryRecoveryEvent = { measuredMb: number; limitMb: number; consecutiveSamples: number };

export class BackendMemoryGuard {
  private readonly startedAt: number;
  private aboveLimitSamples = 0;
  private triggered = false;

  constructor(private readonly options: {
    readPolicy: () => MemoryPolicy;
    onRestart: (event: MemoryRecoveryEvent) => void;
    readMemory?: () => MemoryUsage;
    now?: () => number;
  }) {
    this.startedAt = (options.now ?? Date.now)();
  }

  sample(): void {
    if (this.triggered) return;
    const { enabled, limitMb: configuredLimit } = this.options.readPolicy();
    const limit = Number(configuredLimit);
    const limitMb = Number.isInteger(limit) && limit >= 512 && limit <= 16384
      ? limit : DEFAULT_BACKEND_MEMORY_LIMIT_MB;
    if (!enabled || (this.options.now ?? Date.now)() - this.startedAt < MEMORY_STARTUP_GRACE_MS) {
      this.aboveLimitSamples = 0;
      return;
    }
    // RSS alone misses pages already pushed into swap. arrayBuffers is included
    // in external and must not be added a second time.
    const memory = (this.options.readMemory ?? process.memoryUsage)();
    const measuredMb = Math.max(memory.rss, memory.heapUsed + memory.external) / MIB;
    if (!Number.isFinite(measuredMb) || measuredMb <= limitMb) {
      this.aboveLimitSamples = 0;
      return;
    }
    this.aboveLimitSamples += 1;
    if (this.aboveLimitSamples < REQUIRED_CONSECUTIVE_SAMPLES) return;
    this.triggered = true;
    this.options.onRestart({ measuredMb: Math.ceil(measuredMb), limitMb, consecutiveSamples: this.aboveLimitSamples });
  }
}

export const startBackendMemoryGuard = (options: {
  readPolicy: () => MemoryPolicy;
  refreshConfiguration: () => Promise<void>;
  onRefreshError: (error: unknown) => void;
  onRestart: (event: MemoryRecoveryEvent) => void;
}): (() => void) => {
  let stopped = false;
  let refreshing = false;
  const guard = new BackendMemoryGuard({
    readPolicy: options.readPolicy,
    onRestart: (event) => { stop(); options.onRestart(event); },
  });
  // Memory sampling never waits for a database/configuration refresh.
  const sampleTimer = setInterval(() => guard.sample(), MEMORY_CHECK_INTERVAL_MS);
  const refreshTimer = setInterval(() => {
    if (stopped || refreshing) return;
    refreshing = true;
    void options.refreshConfiguration().catch(options.onRefreshError).finally(() => { refreshing = false; });
  }, 30_000);
  sampleTimer.unref?.();
  refreshTimer.unref?.();
  const stop = (): void => {
    stopped = true;
    clearInterval(sampleTimer);
    clearInterval(refreshTimer);
  };
  return stop;
};

export const drainBackendForMemoryRecovery = (options: {
  server: Pick<Server, 'close' | 'closeIdleConnections'>;
  closeDatabase: () => Promise<void>;
  exit: (code: number) => void;
}): void => {
  let exited = false;
  const exitOnce = (): void => {
    if (exited) return;
    exited = true;
    clearTimeout(deadline);
    options.exit(1); // The managed launcher propagates this to PM2 autorestart.
  };
  const deadline = setTimeout(exitOnce, MEMORY_DRAIN_TIMEOUT_MS);
  options.server.close(() => {
    void options.closeDatabase().then(exitOnce, exitOnce);
  });
  options.server.closeIdleConnections();
};
