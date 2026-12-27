// Timeline + private-context panel: renders the event log with category
// tags, optional filters, sanitized event details, and live in-progress status
// indicators (which agent/action is running + elapsed time).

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

function eventCategory(type) {
  if (type.startsWith('consent.')) return { tag: 'consent', cls: 'consent', boundary: true };
  if (type === 'peer.loaded') return { tag: 'peer', cls: 'peer', boundary: true };
  if (type === 'slydata.filtered') return { tag: 'sly', cls: 'sly', boundary: true };
  if (type === 'error' || type === 'run.failed' || type === 'agent.failed') {
    return { tag: 'error', cls: 'error', boundary: true };
  }
  if (type === 'run.cancelled') return { tag: 'stopped', cls: 'consent', boundary: true };
  if (type.startsWith('action.')) return { tag: 'action', cls: 'action', boundary: false };
  if (type.startsWith('agent.')) return { tag: 'agent', cls: 'agent', boundary: false };
  return { tag: 'run', cls: 'run', boundary: false };
}

function buildDetailText(event) {
  if (event.type === 'action.called' && event.args) {
    return JSON.stringify(event.args);
  }
  if (event.type === 'peer.loaded' && event.definitionUrl) {
    return event.definitionUrl;
  }
  if (event.type === 'consent.requested' && event.preview) {
    return `share: [${event.preview.sent.join(', ') || 'nothing'}] | withhold: [${event.preview.withheld.join(', ') || 'nothing'}]`;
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
    `${e.agent} ${e.cancelled ? 'cancelled' : 'stopped'}${typeof e.durationMs === 'number' ? ` (${formatDuration(e.durationMs)})` : ''}: ${e.message}`,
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
  'run.cancelled': () => 'Run stopped by user',
  'run.failed': (e) => `Run stopped: ${e.message}`,
};

export class Timeline {
  constructor(listEl, slyEl, { onTick = null } = {}) {
    this.listEl = listEl;
    this.slyEl = slyEl;
    this.onTick = onTick;
    this.pending = new Map(); // key -> { li, startedAt, elapsedEl }
    this.timerId = null;
    this.filter = 'all'; // 'all' | 'boundary'
  }

  setFilter(filter) {
    this.filter = filter === 'boundary' ? 'boundary' : 'all';
    for (const li of this.listEl.querySelectorAll('li:not(.pending)')) {
      const isBoundary = li.dataset.boundary === '1';
      li.hidden = this.filter === 'boundary' && !isBoundary;
    }
  }

  handle(event) {
    this.#updatePending(event);

    const label = LABELS[event.type]?.(event);
    if (label) {
      const cat = eventCategory(event.type);
      const li = document.createElement('li');
      li.className = cat.cls;
      li.dataset.boundary = cat.boundary ? '1' : '0';
      if (this.filter === 'boundary' && !cat.boundary) li.hidden = true;

      const time = new Date(event.at).toLocaleTimeString([], { hour12: false });
      const detail = buildDetailText(event);
      const detailHtml = detail
        ? `<details class="ev-detail"><summary>details</summary><code>${escapeHtml(detail)}</code></details>`
        : '';
      li.innerHTML =
        `<div class="ev-head">` +
        `<span class="t">${time}</span>` +
        `<span class="ev-tag ${cat.cls}">${cat.tag}</span>` +
        `<span class="ev-msg">${escapeHtml(label)}</span>` +
        `</div>${detailHtml}`;

      const firstPending = this.#firstPendingEl();
      if (firstPending) this.listEl.insertBefore(li, firstPending);
      else this.listEl.appendChild(li);
      if (!li.hidden) this.listEl.scrollTop = this.listEl.scrollHeight;
    }

    if (event.type === 'slydata.filtered') this.renderSly(event);
    if (event.type === 'run.finished' || event.type === 'run.failed' || event.type === 'run.cancelled') {
      this.stopLive();
    }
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
      `<div class="ev-head">` +
      `<span class="t">${time}</span>` +
      `<span class="ev-tag live">${kind === 'consent' ? 'consent' : 'live'}</span>` +
      `<span class="live-label">${escapeHtml(text)}</span> ` +
      `<span class="elapsed">0.0s</span>` +
      `</div>`;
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
      <div class="sly-grid">
        <div class="sly-row"><span class="sly-k">Destination</span><code>${escapeHtml(event.destination)}</code></div>
        <div class="sly-row"><span class="sly-k">Sent</span><span class="sent">${event.sent.length
          ? event.sent.map((k) => `<code class="pill-sent">${escapeHtml(k)}</code>`).join(' ')
          : '<span class="hint">nothing</span>'}</span></div>
        <div class="sly-row"><span class="sly-k">Withheld</span><span class="withheld">${event.withheld.length
          ? event.withheld.map((k) => `<code class="pill-withheld">${escapeHtml(k)}</code>`).join(' ')
          : '<span class="hint">nothing held</span>'}</span></div>
      </div>
      <p class="hint sly-note">BYOK API key is never placed in private context — it is attached only to requests to your chosen router.</p>`;
  }

  clear() {
    this.stopLive();
    this.listEl.innerHTML = '';
  }
}
