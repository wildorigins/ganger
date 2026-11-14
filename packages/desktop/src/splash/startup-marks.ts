export type StartupMark = (event: string, details?: Record<string, unknown>) => void;

/**
 * Timing marks for the desktop log, in milliseconds since the process started, so a cold
 * and a warm start can be compared by reading the log.
 */
export function createStartupMarks(input: {
  info: (message: string, details: Record<string, unknown>) => void;
  now?: () => number;
  wallClock?: () => number;
}): { mark: StartupMark; markProcessStart: () => void } {
  const now = input.now ?? (() => performance.now());
  const wallClock = input.wallClock ?? (() => Date.now());
  const mark: StartupMark = (event, details = {}) => {
    input.info(`[startup] ${event}`, { sinceProcessStartMs: Math.round(now()), ...details });
  };
  return {
    mark,
    markProcessStart: () => {
      const elapsed = now();
      input.info("[startup] process start", {
        startedAt: new Date(wallClock() - elapsed).toISOString(),
        sinceProcessStartMs: Math.round(elapsed),
      });
    },
  };
}
