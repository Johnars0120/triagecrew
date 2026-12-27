// Single event bus: every observable runtime event flows through here.
// The UI renders exclusively from these events, so nothing is console-only.

export class EventBus {
  #listeners = new Map();
  #log = [];

  on(type, fn) {
    if (!this.#listeners.has(type)) this.#listeners.set(type, new Set());
    this.#listeners.get(type).add(fn);
    return () => this.#listeners.get(type)?.delete(fn);
  }

  emit(type, payload = {}) {
    const event = { type, at: new Date().toISOString(), ...payload };
    this.#log.push(event);
    for (const fn of this.#listeners.get(type) ?? []) fn(event);
    for (const fn of this.#listeners.get('*') ?? []) fn(event);
    return event;
  }

  get log() {
    return [...this.#log];
  }

  clear() {
    this.#log = [];
  }
}
