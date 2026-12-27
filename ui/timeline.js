// Timeline + private-context panel: renders the event log plus live
// in-progress status indicators (which agent/action is running + elapsed time).

import { escapeHtml } from './markdown.js';

function formatDuration(ms) {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

function parallelSuffix(event) {
  if (event.parallel?.total > 1) {
    return ` (parallel ${event.parallel.index}/${event.parallel.total})`;
  }
  return '';
}

const LABELS = {
  'run.started': (e) => `Run started (${e.mode} mode) — ${e.input}`,
  'agent.invoked': (e) =>
    `${e.agent} invoked (depth ${e.depth}${e.origin !== 'local' ? `, peer origin ${e.origin}` : ''})`,
  'agent.delegated': (e) => `${e.from} → ${e.to}${parallelSuffix(e)}`,
  'agent.responded': (e) =>
    `${e.agent} responded${typeof e.durationMs === 'number' ? ` (${formatDuration(e.durationMs)})` : ''}`,
  'agent.failed': (e) =>
    `${e.agent} stopped${typeof e.durationMs === 'number' ? ` (${formatDuration(e.durationMs)})` : ''}: ${e.message}`,
  'action.called': (e) => `Site action ${e.action} called by ${e.by}${parallelSuffix(e)}`,
  'action.completed': (e) =>
    `Site action ${e.action} completed${typeof e.durationMs === 'number' ? ` (${formatDuration(e.durationMs)})` : ''}`,
  'consent.requested': (e) => `Consent requested: contact ${e.origin}`,
  'consent.granted': (e) => `Consent granted for ${e.origin} (this session)`,
  'consent.remembered': (e) => `Consent remembered for ${e.origin}`,
  'consent.denied': (e) => `Consent DENIED for ${e.origin} — peer path stopped`,
  'peer.loaded': (e) =>
    `Peer network "${e.peer}" loaded from ${e.origin}; agents: ${e.agents.join(', ')}`,
  'slydata.filtered': (e) =>
    `Private context for ${e.destination}: sent [${e.sent.join(', ') || 'nothing'}], withheld [${e.withheld.join(', ') || 'nothing'}]`,
  error: (e) => `Error: ${e.message}`,
  'run.finished': () => 'Run finished',
  'run.failed': (e) => `Run stopped: ${e.message}`,
};

export class Timeline {
  constructor(listEl, slyEl, { onTick = null } = {}) {
    this.listEl = listEl;
    this.slyEl = slyEl;
    this.onTick = onTick;
    this.pending = new Map(); // key -> { li, startedAt, elapsedEl }
    this.timerId = null;
  }

  handle(event) {
    // Update live in-progress rows first so newly appended events appear above
    // currently running indicators.
    this.#updatePending(event);

    const label = LABELS[event.type]?.(event);
    if (label) {
      const li = document.createElement('li');
      if (event.type.startsWith('consent.')) li.className = 'consent';
      if (event.type === 'peer.loaded') li.className = 'peer';
      if (
        event.type === 'error' ||
        event.type === 'run.failed' ||
        event.type === 'agent.failed' ||
        event.type === 'consent.denied'
      ) {
        li.className = 'error';
      }
      const time = new Date(event.at).toLocaleTimeString([], { hour12: false });
      li.innerHTML = `<span class="t">${time}</span>${escapeHtml(label)}`;
      const firstPending = this.#firstPendingEl();
      if (firstPending) this.listEl.insertBefore(li, firstPending);
      else this.listEl.appendChild(li);
      this.listEl.scrollTop = this.listEl.scrollHeight;
    }

    if (event.type === 'slydata.filtered') this.renderSly(event);
    if (event.type === 'run.finished' || event.type === 'run.failed') this.stopLive();
  }

  #updatePending(event) {
    switch (event.type) {
      case 'agent.invoked': {
        const suffix = event.origin && event.origin !== 'local' ? ` (${event.origin})` : '';
        this.#setPending(`agent:${event.agent}`, `${event.agent} starting${suffix}…`, 'agent');
        break;
      }
      case 'agent.thinking': {
        const stepLabel = event.step > 1 ? ` (step ${event.step})` : '';
        const peerTag = event.origin && event.origin !== 'local' ? ` on ${event.origin}` : '';
        this.#setPending(
          `agent:${event.agent}`,
          `${event.agent} thinking${stepLabel}${peerTag}…`,
          'agent',
        );
        break;
      }
      case 'agent.delegated':
        this.#removePending(`agent:${event.from}`);
        break;
      case 'agent.responded':
      case 'agent.failed':
        this.#removePending(`agent:${event.agent}`);
        break;
      case 'action.called':
        this.#setPending(
          `action:${event.action}:${event.by}`,
          `Site action ${event.action} running…`,
          'action',
        );
        break;
      case 'action.completed':
        this.#removePending(`action:${event.action}:${event.by}`);
        break;
      case 'consent.requested':
        this.#setPending(
          `consent:${event.origin}`,
          `Waiting for consent: ${event.origin}…`,
          'consent',
        );
        break;
      case 'consent.granted':
      case 'consent.denied':
        this.#removePending(`consent:${event.origin}`);
        break;
      case 'error':
        if (event.tool) {
          this.#removePending(`action:${event.tool}:${event.by}`);
          this.#removePending(`agent:${event.tool}`);
        }
        break;
      default:
        break;
    }
  }

  #firstPendingEl() {
    for (const entry of this.pending.values()) return entry.li;
    return null;
  }

  #setPending(key, text, kind) {
    const now = Date.now();
    const existing = this.pending.get(key);
    if (existing) {
      existing.startedAt = now;
      existing.labelEl.textContent = text;
      existing.elapsedEl.textContent = '0.0s';
      return;
    }
    const li = document.createElement('li');
    li.className = `pending ${kind === 'consent' ? 'consent' : ''}`.trim();
    const time = new Date(now).toLocaleTimeString([], { hour12: false });
    li.innerHTML =
      `<span class="t">${time}</span>` +
      `<span class="live-label">${escapeHtml(text)}</span> ` +
      `<span class="elapsed">0.0s</span>`;
    this.listEl.appendChild(li);
    this.listEl.scrollTop = this.listEl.scrollHeight;
    this.pending.set(key, {
      li,
      startedAt: now,
      labelEl: li.querySelector('.live-label'),
      elapsedEl: li.querySelector('.elapsed'),
    });
    this.#startTicker();
  }

  #removePending(key) {
    const entry = this.pending.get(key);
    if (!entry) return;
    entry.li.remove();
    this.pending.delete(key);
    if (this.pending.size === 0) this.#stopTicker();
  }

  #startTicker() {
    if (this.timerId !== null) return;
    this.timerId = setInterval(() => {
      const now = Date.now();
      for (const entry of this.pending.values()) {
        entry.elapsedEl.textContent = formatDuration(now - entry.startedAt);
      }
      this.onTick?.();
    }, 250);
  }

  #stopTicker() {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  stopLive() {
    this.#stopTicker();
    for (const entry of this.pending.values()) entry.li.remove();
    this.pending.clear();
  }

  renderSly(event) {
    this.slyEl.innerHTML = `
      <p>Destination network: <code>${escapeHtml(event.destination)}</code></p>
      <p class="sent">Sent across boundary: ${event.sent.length
        ? event.sent.map((k) => `<code>${escapeHtml(k)}</code>`).join(' ')
        : 'nothing'}</p>
      <p class="withheld">Withheld (deny-by-default): ${event.withheld.length
        ? event.withheld.map((k) => `<code>${escapeHtml(k)}</code>`).join(' ')
        : 'nothing held'}</p>
      <p class="hint">Your BYOK key is never part of private context at all — it is
        attached only to requests to your chosen router.</p>`;
  }

  clear() {
    this.stopLive();
    this.listEl.innerHTML = '';
  }
}
