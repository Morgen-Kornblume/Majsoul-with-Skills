export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSec: number;
}

/** In-memory per-key fixed-window limiter. Suitable for a single private-deployment process. */
export class FixedWindowLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  private max: number;
  private windowMs: number;

  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }

  check(key: string, now = Date.now()): RateLimitDecision {
    if (this.max <= 0 || this.windowMs <= 0) return { allowed: true, retryAfterSec: 0 };
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      this.prune(now);
      return { allowed: true, retryAfterSec: 0 };
    }
    if (entry.count >= this.max) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
    }
    entry.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  private prune(now: number): void {
    if (this.hits.size <= 5000) return;
    for (const [key, entry] of this.hits) {
      if (entry.resetAt <= now) this.hits.delete(key);
    }
  }
}
