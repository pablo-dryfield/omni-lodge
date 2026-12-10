import type { Server } from 'node:http';
import { BackendMemoryGuard, drainBackendForMemoryRecovery, startBackendMemoryGuard, MEMORY_STARTUP_GRACE_MS, MEMORY_DRAIN_TIMEOUT_MS } from '../backendMemoryGuard';

const MIB = 1024 * 1024;
const setup = () => {
  let now = 0;
  let memory = { rss: 1200 * MIB, heapUsed: 900 * MIB, external: 10 * MIB };
  let policy = { enabled: true, limitMb: 1024 as unknown };
  const onRestart = jest.fn();
  const guard = new BackendMemoryGuard({ now: () => now, readMemory: () => memory, readPolicy: () => policy, onRestart });
  return { guard, onRestart, advance: (ms: number) => { now += ms; }, memory: (next: typeof memory) => { memory = next; }, policy: (next: typeof policy) => { policy = next; } };
};

describe('backend memory recovery', () => {
  afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

  it('allows startup, requires sustained pressure, and requests recovery only once', () => {
    const x = setup();
    for (let i = 0; i < 10; i += 1) x.guard.sample();
    expect(x.onRestart).not.toHaveBeenCalled();
    x.advance(MEMORY_STARTUP_GRACE_MS);
    x.guard.sample(); x.guard.sample();
    expect(x.onRestart).not.toHaveBeenCalled();
    x.guard.sample(); x.guard.sample();
    expect(x.onRestart).toHaveBeenCalledTimes(1);
    expect(x.onRestart).toHaveBeenCalledWith({ measuredMb: 1200, limitMb: 1024, consecutiveSamples: 3 });
  });

  it('detects heap pressure hidden by swapping and includes external buffers once', () => {
    const x = setup(); x.advance(MEMORY_STARTUP_GRACE_MS);
    x.memory({ rss: 600 * MIB, heapUsed: 1000 * MIB, external: 100 * MIB });
    x.guard.sample(); x.guard.sample(); x.guard.sample();
    expect(x.onRestart).toHaveBeenCalledWith(expect.objectContaining({ measuredMb: 1100 }));
  });

  it('resets after a temporary peak or a live disable and honors live threshold changes', () => {
    const x = setup(); x.advance(MEMORY_STARTUP_GRACE_MS);
    x.guard.sample(); x.guard.sample();
    x.memory({ rss: 400 * MIB, heapUsed: 200 * MIB, external: 10 * MIB }); x.guard.sample();
    x.memory({ rss: 1200 * MIB, heapUsed: 900 * MIB, external: 10 * MIB }); x.guard.sample();
    x.policy({ enabled: false, limitMb: 1024 }); x.guard.sample();
    x.policy({ enabled: true, limitMb: 2048 });
    x.guard.sample(); x.guard.sample(); x.guard.sample();
    expect(x.onRestart).not.toHaveBeenCalled();
    x.policy({ enabled: true, limitMb: 1024 }); x.guard.sample(); x.guard.sample();
    expect(x.onRestart).not.toHaveBeenCalled(); x.guard.sample();
    expect(x.onRestart).toHaveBeenCalledTimes(1);
  });

  it('uses a safe threshold if an invalid value is returned', () => {
    const x = setup(); x.advance(MEMORY_STARTUP_GRACE_MS); x.policy({ enabled: true, limitMb: 1 });
    x.guard.sample(); x.guard.sample(); x.guard.sample();
    expect(x.onRestart).toHaveBeenCalledWith(expect.objectContaining({ limitMb: 1024 }));
  });

  it('keeps sampling when configuration refresh hangs and does not overlap refreshes', () => {
    jest.useFakeTimers();
    const memory = jest.spyOn(process, 'memoryUsage').mockReturnValue({ rss: 1200 * MIB, heapUsed: 1100 * MIB, external: 0, arrayBuffers: 0, heapTotal: 1200 * MIB });
    const refresh = jest.fn(() => new Promise<void>(() => {}));
    const onRestart = jest.fn();
    const stop = startBackendMemoryGuard({ readPolicy: () => ({ enabled: true, limitMb: 1024 }), refreshConfiguration: refresh, onRefreshError: jest.fn(), onRestart });
    jest.advanceTimersByTime(MEMORY_STARTUP_GRACE_MS + 30000);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(onRestart).toHaveBeenCalledTimes(1);
    stop(); memory.mockRestore();
  });

  it('drains current HTTP requests and closes the database before restarting', async () => {
    jest.useFakeTimers();
    let drained: () => void = () => {};
    const server = { close: jest.fn((callback: () => void) => { drained = callback; }), closeIdleConnections: jest.fn() };
    const closeDatabase = jest.fn(async () => {}); const exit = jest.fn();
    drainBackendForMemoryRecovery({ server: server as unknown as Server, closeDatabase, exit });
    expect(server.closeIdleConnections).toHaveBeenCalled();
    expect(closeDatabase).not.toHaveBeenCalled(); expect(exit).not.toHaveBeenCalled();
    drained(); await Promise.resolve();
    expect(closeDatabase).toHaveBeenCalled(); expect(exit).toHaveBeenCalledWith(1);
    jest.advanceTimersByTime(MEMORY_DRAIN_TIMEOUT_MS);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('forces a nonzero exit if an in-flight request or database close never finishes', () => {
    jest.useFakeTimers();
    const server = { close: jest.fn(), closeIdleConnections: jest.fn() };
    const exit = jest.fn();
    drainBackendForMemoryRecovery({ server: server as unknown as Server, closeDatabase: jest.fn(), exit });
    jest.advanceTimersByTime(MEMORY_DRAIN_TIMEOUT_MS);
    expect(exit).toHaveBeenCalledTimes(1); expect(exit).toHaveBeenCalledWith(1);
  });
});
