// Consent before contacting third-party origins. Spec MVP 0.3 §3.2 (4) and §5:
// identify the external origin and purpose, obtain approval before contact;
// remembered approval is scoped to the destination origin for the session.

export class ConsentDeniedError extends Error {
  constructor(origin) {
    super(`User denied contact with ${origin}`);
    this.name = 'ConsentDeniedError';
    this.origin = origin;
  }
}

export class ConsentManager {
  /**
   * @param {(req: {origin: string, purpose: string, details?: string}) => Promise<boolean>} askFn
   * @param {import('./events.js').EventBus} [events]
   */
  constructor(askFn, events) {
    this.askFn = askFn;
    this.events = events;
    this.sessionApprovals = new Set();
  }

  async request(origin, purpose, details) {
    if (this.sessionApprovals.has(origin)) {
      this.events?.emit('consent.remembered', { origin, purpose });
      return true;
    }
    this.events?.emit('consent.requested', { origin, purpose, details });
    const granted = await this.askFn({ origin, purpose, details });
    if (!granted) {
      this.events?.emit('consent.denied', { origin, purpose });
      throw new ConsentDeniedError(origin);
    }
    this.sessionApprovals.add(origin);
    this.events?.emit('consent.granted', { origin, purpose });
    return true;
  }
}
