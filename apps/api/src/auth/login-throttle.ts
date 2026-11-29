/**
 * In-memory brute-force guard for the login endpoint. Failures are counted per
 * normalised email inside a sliding window; once the limit is reached further
 * attempts are refused until the window expires. State is per API instance,
 * which is adequate for a single-instance deployment; a multi-instance
 * deployment needs a shared store.
 */
export class LoginThrottle {
  private readonly failures = new Map<string, number[]>();

  constructor(
    private readonly maxFailures = 5,
    private readonly windowMs = 15 * 60_000,
    private readonly maxTrackedKeys = 10_000,
    private readonly now: () => number = Date.now,
  ) {}

  isBlocked(key: string): boolean {
    return this.recent(key).length >= this.maxFailures;
  }

  recordFailure(key: string): void {
    const attempts = this.recent(key);
    attempts.push(this.now());
    this.failures.set(key, attempts);
    if (this.failures.size > this.maxTrackedKeys) {
      this.prune();
    }
  }

  reset(key: string): void {
    this.failures.delete(key);
  }

  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const attempts = (this.failures.get(key) ?? []).filter(
      (timestamp) => timestamp > cutoff,
    );
    if (attempts.length === 0) {
      this.failures.delete(key);
    } else {
      this.failures.set(key, attempts);
    }
    return attempts;
  }

  private prune(): void {
    for (const key of this.failures.keys()) {
      this.recent(key);
    }
    // Still over capacity: drop the oldest keys (insertion order).
    while (this.failures.size > this.maxTrackedKeys) {
      const oldest = this.failures.keys().next();
      if (oldest.done) break;
      this.failures.delete(oldest.value);
    }
  }
}
