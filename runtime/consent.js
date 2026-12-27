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
  #inFlight = new Map();
  #queue = Promise.resolve();

  /**
   * @param {(req: {origin: string, purpose: string, details?: string, preview?: {destination?: string, sent: string[], withheld: string[]}}) => Promise<boolean>} askFn
   * @param {import('./events.js').EventBus} [events]
   */
  constructor(askFn, events) {
    this.askFn = askFn;
    this.events = events;
    this.sessionApprovals = new Set();
  }

  async request(origin, purpose, details, preview = null) {
    if (this.sessionApprovals.has(origin)) {
      this.events?.emit('consent.remembered', { origin, purpose });
      return true;
    }

    // Deduplicate concurrent requests for the same origin so parallel tool
    // calls only open one consent dialog.
    if (this.#inFlight.has(origin)) {
      await this.#inFlight.get(origin);
      this.events?.emit('consent.remembered', { origin, purpose });
      return true;
    }

    // Serialize prompts across distinct origins so only one modal dialog is
    // open at a time.
    const pending = this.#queue.then(() => this.#promptOnce(origin, purpose, details, preview));
    this.#queue = pending.catch(() => {});
    this.#inFlight.set(origin, pending);
    try {
      return await pending;
    } finally {
      this.#inFlight.delete(origin);
    }
  }

  async #promptOnce(origin, purpose, details, preview) {
    if (this.sessionApprovals.has(origin)) {
      this.events?.emit('consent.remembered', { origin, purpose });
      return true;
    }
    this.events?.emit('consent.requested', { origin, purpose, details, ...(preview ? { preview } : {}) });
    const granted = await this.askFn({ origin, purpose, details, preview });
    if (!granted) {
      this.events?.emit('consent.denied', { origin, purpose });
      throw new ConsentDeniedError(origin);
    }
    this.sessionApprovals.add(origin);
    this.events?.emit('consent.granted', { origin, purpose });
    return true;
  }
}
