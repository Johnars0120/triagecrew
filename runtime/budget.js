// Execution budget: finite limits on composition depth, agent invocations,
// remote (peer) calls, and active elapsed time (paused while waiting on user
// consent dialogs so human review time never causes a timeout).
// Spec MVP 0.3 §3.1 "Bound execution".

export class BudgetExceededError extends Error {
  constructor(kind, limit) {
    super(`Execution budget exceeded: ${kind} limit of ${limit} reached`);
    this.name = 'BudgetExceededError';
    this.kind = kind;
    this.limit = limit;
  }
}

export const DEFAULT_LIMITS = Object.freeze({
  maxDepth: 4,
  maxInvocations: 40,
  maxRemoteCalls: 6,
  maxElapsedMs: 300_000,
});

export class Budget {
  #pausedMs = 0;
  #pauseStartedAt = null;
  #pauseCount = 0;

  constructor(limits = {}, now = () => Date.now()) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    this.now = now;
    this.startedAt = now();
    this.counts = { invocations: 0, remoteCalls: 0, maxDepthSeen: 0 };
  }

  /** Pause elapsed-time accounting while waiting for user consent. */
  pause() {
    if (this.#pauseCount === 0) this.#pauseStartedAt = this.now();
    this.#pauseCount += 1;
  }

  /** Resume elapsed-time accounting after a consent wait resolves or rejects. */
  resume() {
    if (this.#pauseCount === 0) return;
    this.#pauseCount -= 1;
    if (this.#pauseCount === 0 && this.#pauseStartedAt !== null) {
      this.#pausedMs += Math.max(0, this.now() - this.#pauseStartedAt);
      this.#pauseStartedAt = null;
    }
  }

  elapsedMs() {
    const activePause = this.#pauseStartedAt !== null
      ? Math.max(0, this.now() - this.#pauseStartedAt)
      : 0;
    return Math.max(0, this.now() - this.startedAt - this.#pausedMs - activePause);
  }

  chargeInvocation(depth) {
    if (depth > this.limits.maxDepth) {
      throw new BudgetExceededError('composition depth', this.limits.maxDepth);
    }
    this.counts.maxDepthSeen = Math.max(this.counts.maxDepthSeen, depth);
    this.counts.invocations += 1;
    if (this.counts.invocations > this.limits.maxInvocations) {
      throw new BudgetExceededError('agent invocations', this.limits.maxInvocations);
    }
    this.#checkElapsed();
  }

  chargeRemoteCall() {
    this.counts.remoteCalls += 1;
    if (this.counts.remoteCalls > this.limits.maxRemoteCalls) {
      throw new BudgetExceededError('remote calls', this.limits.maxRemoteCalls);
    }
    this.#checkElapsed();
  }

  checkElapsed() {
    this.#checkElapsed();
  }

  #checkElapsed() {
    if (this.elapsedMs() > this.limits.maxElapsedMs) {
      throw new BudgetExceededError('elapsed time (ms)', this.limits.maxElapsedMs);
    }
  }

  snapshot() {
    const activePause = this.#pauseStartedAt !== null
      ? Math.max(0, this.now() - this.#pauseStartedAt)
      : 0;
    return {
      limits: { ...this.limits },
      counts: { ...this.counts },
      elapsedMs: this.elapsedMs(),
      paused: this.#pauseCount > 0,
      pausedMs: this.#pausedMs + activePause,
    };
  }
}
