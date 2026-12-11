// Small fixed-window limiter held in process memory. It is best-effort: each
// server instance keeps its own counts, so it slows a single client down
// rather than enforcing an exact global cap.
const MAX_TRACKED_KEYS = 10_000;

export function createRateLimiter(options: { limit: number; windowMs: number }) {
  const windows = new Map<string, { count: number; resetAt: number }>();

  return {
    // Records one attempt for the key; false once the key is over its limit.
    take(key: string, now = Date.now()): boolean {
      const current = windows.get(key);
      if (!current || current.resetAt <= now) {
        if (windows.size >= MAX_TRACKED_KEYS) {
          for (const [trackedKey, window] of windows) {
            if (window.resetAt <= now) {
              windows.delete(trackedKey);
            }
          }
          if (windows.size >= MAX_TRACKED_KEYS) {
            windows.clear();
          }
        }
        windows.set(key, { count: 1, resetAt: now + options.windowMs });
        return true;
      }

      if (current.count >= options.limit) {
        return false;
      }

      current.count += 1;
      return true;
    },
  };
}
