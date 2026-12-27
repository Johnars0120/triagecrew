// Execution budget: finite limits on composition depth, agent invocations,
// remote (peer) calls, and elapsed time. Spec MVP 0.3 §3.1 "Bound execution".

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
  constructor(limits = {}, now = () => Date.now()) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    this.now = now;
    this.startedAt = now();
    this.counts = { invocations: 0, remoteCalls: 0, maxDepthSeen: 0 };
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
    if (this.now() - this.startedAt > this.limits.maxElapsedMs) {
      throw new BudgetExceededError('elapsed time (ms)', this.limits.maxElapsedMs);
    }
  }

  snapshot() {
    return {
      limits: { ...this.limits },
      counts: { ...this.counts },
      elapsedMs: this.now() - this.startedAt,
    };
  }
}
