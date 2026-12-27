// Timeline + private-context panel: pure renders of the event log.

const LABELS = {
  'run.started': (e) => `Run started (${e.mode} mode) — ${e.input}`,
  'agent.invoked': (e) => `${e.agent} invoked (depth ${e.depth}${e.origin !== 'local' ? `, peer origin ${e.origin}` : ''})`,
  'agent.delegated': (e) => `${e.from} → ${e.to}`,
  'agent.responded': (e) => `${e.agent} responded`,
  'action.called': (e) => `Site action ${e.action} called by ${e.by}`,
  'action.completed': (e) => `Site action ${e.action} completed`,
  'consent.requested': (e) => `Consent requested: contact ${e.origin}`,
  'consent.granted': (e) => `Consent granted for ${e.origin} (this session)`,
  'consent.remembered': (e) => `Consent remembered for ${e.origin}`,
  'consent.denied': (e) => `Consent DENIED for ${e.origin} — peer path stopped`,
  'peer.loaded': (e) => `Peer network "${e.peer}" loaded from ${e.origin}; agents: ${e.agents.join(', ')}`,
  'slydata.filtered': (e) =>
    `Private context for ${e.destination}: sent [${e.sent.join(', ') || 'nothing'}], withheld [${e.withheld.join(', ') || 'nothing'}]`,
  error: (e) => `Error: ${e.message}`,
  'run.finished': () => 'Run finished',
  'run.failed': (e) => `Run stopped: ${e.message}`,
};

export class Timeline {
  constructor(listEl, slyEl) {
    this.listEl = listEl;
    this.slyEl = slyEl;
  }

  handle(event) {
    const label = LABELS[event.type]?.(event);
    if (label) {
      const li = document.createElement('li');
      if (event.type.startsWith('consent.')) li.className = 'consent';
      if (event.type === 'peer.loaded') li.className = 'peer';
      if (event.type === 'error' || event.type === 'run.failed' || event.type === 'consent.denied') {
        li.className = 'error';
      }
      const time = new Date(event.at).toLocaleTimeString([], { hour12: false });
      li.innerHTML = `<span class="t">${time}</span>${escapeHtml(label)}`;
      this.listEl.appendChild(li);
      this.listEl.scrollTop = this.listEl.scrollHeight;
    }
    if (event.type === 'slydata.filtered') this.renderSly(event);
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
    this.listEl.innerHTML = '';
  }
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
