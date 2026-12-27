// TriageCrew app wiring: load local network, run triage, peer loading,
// consent dialog, self-tests, observability renders.

import { EventBus } from '../runtime/events.js';
import { Budget, BudgetExceededError } from '../runtime/budget.js';
import { ConsentManager, ConsentDeniedError } from '../runtime/consent.js';
import { SiteActionRegistry, registerGitHubActions } from '../runtime/site-actions.js';
import { loadNetworkFromSite, loadPeerNetwork, derivePeerBase } from '../runtime/manifest-loader.js';
import { validateNetwork, ValidationError } from '../runtime/validator.js';
import { runNetwork } from '../runtime/agent-loop.js';
import { FakeLLM } from '../runtime/fake-llm.js';
import { OpenAICompatibleLLM } from '../runtime/llm-client.js';
import { Graph } from './graph.js';
import { Timeline } from './timeline.js';
import { renderSettings, loadSettings } from './settings.js';

const $ = (sel) => document.querySelector(sel);

const events = new EventBus();
const actions = registerGitHubActions(new SiteActionRegistry());
const graph = new Graph($('#graph'));
const timeline = new Timeline($('#timeline'), $('#sly-panel'));

let settings = loadSettings();
let localNetwork = null;
let links = null;
let lastReportMarkdown = '';

function showReport(markdown) {
  lastReportMarkdown = markdown;
  $('#report').innerHTML = renderMarkdown(markdown);
  $('#report-actions').hidden = false;
}

events.on('*', (event) => {
  timeline.handle(event);
  if (event.type === 'agent.invoked') graph.setActive(event.agent);
  if (event.type === 'budget.updated') renderBudget(event.budget);
  if (event.type === 'peer.loaded') graph.setPeerAgents(event.agents, event.origin);
});

// --- Consent dialog ---------------------------------------------------------

function askConsent({ origin, purpose, details }) {
  return new Promise((resolve) => {
    const dialog = $('#consent-dialog');
    $('#consent-origin').textContent = origin;
    $('#consent-purpose').textContent = purpose;
    $('#consent-details').textContent = details ?? '';
    const cleanup = (value) => {
      $('#consent-allow').onclick = null;
      $('#consent-deny').onclick = null;
      dialog.close();
      resolve(value);
    };
    $('#consent-allow').onclick = () => cleanup(true);
    $('#consent-deny').onclick = () => cleanup(false);
    dialog.showModal();
  });
}
const consent = new ConsentManager(askConsent, events);

// --- Settings / mode --------------------------------------------------------

function renderMode() {
  $('#mode-indicator').textContent =
    settings.mode === 'byok' ? `BYOK · ${settings.model || 'no model set'}` : 'Demo mode';
}
renderSettings($('#settings'), (updated) => {
  settings = updated;
  renderMode();
});
renderMode();

function buildLLM() {
  if (settings.mode === 'byok') {
    return new OpenAICompatibleLLM({
      baseUrl: settings.baseUrl,
      model: settings.model,
      apiKey: settings.apiKey,
    });
  }
  return new FakeLLM();
}

function buildContext() {
  return {
    llm: buildLLM(),
    actions,
    events,
    budget: new Budget(),
    consent,
    links,
    fetchFn: (...args) => fetch(...args),
    slyData: {
      preferred_language: 'en',
      user_note: 'Maintainer prefers concise replies.',
      session_id: Math.random().toString(36).slice(2),
    },
    // Only preferred_language may cross to the security peer; everything
    // else is withheld by default and shown in the boundary panel.
    allowRules: { security_review: ['preferred_language'] },
  };
}

// --- Boot: load local network through the same path peers use ---------------

async function boot() {
  try {
    links = await (await fetch('links.json')).json();
    const knownPeers = Object.keys(links.networks?.maintainer_triage ?? {});
    localNetwork = await loadNetworkFromSite({
      base: location.href.replace(/\/[^/]*$/, ''),
      name: 'maintainer_triage',
      knownPeers,
      knownActions: actions.names(),
    });
    localNetwork.name = 'maintainer_triage';
    graph.setNetwork(localNetwork);
    events.emit('run.started', { mode: settings.mode, input: 'local network loaded and validated' });
  } catch (err) {
    showError(`Failed to load local agent network: ${err.message}`);
  }
}

// --- Run triage -------------------------------------------------------------

async function runTriage() {
  const repo = $('#repo-input').value.trim() || 'demo/sample';
  const btn = $('#run-btn');
  btn.disabled = true;
  btn.textContent = 'Running…';
  timeline.clear();
  graph.boundaries = [];
  try {
    const ctx = buildContext();
    events.emit('run.started', { mode: settings.mode, input: `triage ${repo}` });
    const report = await runNetwork(
      ctx,
      localNetwork,
      `Triage the GitHub repository ${repo}. Fetch its open issues and produce the triage report.`,
    );
    showReport(report);
    events.emit('run.finished', {});
  } catch (err) {
    events.emit('run.failed', { message: err.message });
    showError(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Run triage';
    graph.setActive(null);
  }
}

// --- Load arbitrary peer ----------------------------------------------------

async function runPeerFromUrl() {
  const url = $('#peer-input').value.trim();
  if (!url) return;
  const repo = $('#repo-input').value.trim() || 'demo/sample';
  const btn = $('#peer-btn');
  btn.disabled = true;
  try {
    const { origin, name } = derivePeerBase(url);
    await consent.request(
      origin,
      `Load and run the "${name}" agent network published by ${origin}, locally in your browser`,
      'Your API key and private context stay in this browser.',
    );
    const ctx = buildContext();
    ctx.budget.chargeRemoteCall();
    const peer = await loadPeerNetwork(url, { knownActions: actions.names() });
    events.emit('peer.loaded', {
      peer: name, origin, definitionUrl: peer.definitionUrl, agents: [...peer.agents.keys()],
    });
    const result = await runNetwork(
      ctx,
      { ...peer, name },
      JSON.stringify({ repository: repo, input: `Triage repository ${repo}` }),
    );
    showReport(`# Peer network result — ${name}\n\n\`\`\`\n${result}\n\`\`\``);
    events.emit('run.finished', {});
  } catch (err) {
    events.emit('run.failed', { message: err.message });
    showError(err.message);
  } finally {
    btn.disabled = false;
    graph.setActive(null);
  }
}

// --- Self-tests -------------------------------------------------------------

async function runSelfTests() {
  const results = [];
  const check = (name, fn) => {
    try {
      fn();
      results.push({ name, pass: true });
    } catch (err) {
      results.push({ name, pass: false, detail: err.message });
    }
  };
  const expectThrow = (fn, ErrorClass) => {
    try {
      fn();
    } catch (err) {
      if (err instanceof ErrorClass) return;
      throw new Error(`threw ${err.name} instead of ${ErrorClass.name}`);
    }
    throw new Error('did not throw');
  };

  check('Invalid network rejected (duplicate agent + missing reference)', () => {
    expectThrow(
      () =>
        validateNetwork({
          metadata: { description: 'bad' },
          tools: [
            { name: 'a', function: { description: 'x' }, instructions: 'x', tools: ['ghost'] },
            { name: 'a', function: { description: 'y' }, instructions: 'y', tools: [] },
          ],
        }),
      ValidationError,
    );
  });

  check('Composition cycle stopped (a → b → a)', () => {
    expectThrow(
      () =>
        validateNetwork({
          metadata: { description: 'cyclic' },
          tools: [
            { name: 'a', function: { description: 'x' }, instructions: 'x', tools: ['b'] },
            { name: 'b', function: { description: 'y' }, instructions: 'y', tools: ['a'] },
          ],
        }),
      ValidationError,
    );
  });

  check('Over-budget request stopped', () => {
    const budget = new Budget({ maxInvocations: 1 });
    budget.chargeInvocation(0);
    expectThrow(() => budget.chargeInvocation(0), BudgetExceededError);
  });

  let denied = false;
  try {
    const cm = new ConsentManager(async () => false);
    await cm.request('https://peer.example', 'self-test');
  } catch (err) {
    denied = err instanceof ConsentDeniedError;
  }
  results.push({ name: 'Denied origin blocked', pass: denied });

  $('#selftest-results').innerHTML = results
    .map(
      (r) =>
        `<li class="${r.pass ? 'pass' : 'fail'}">${r.pass ? '✓' : '✗'} ${escapeHtml(r.name)}` +
        `${r.detail ? ` — ${escapeHtml(r.detail)}` : ''}</li>`,
    )
    .join('');
}

// --- Helpers ----------------------------------------------------------------

function renderBudget(budget) {
  const { counts, limits, elapsedMs } = budget;
  $('#budget-meter').textContent =
    `invocations ${counts.invocations}/${limits.maxInvocations} · ` +
    `remote calls ${counts.remoteCalls}/${limits.maxRemoteCalls} · ` +
    `depth ≤ ${counts.maxDepthSeen}/${limits.maxDepth} · ` +
    `${(elapsedMs / 1000).toFixed(1)}s/${limits.maxElapsedMs / 1000}s`;
}

function showError(message) {
  $('#report').innerHTML = `<p class="error">${escapeHtml(message)}</p>`;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/** Tiny markdown renderer for agent reports (headings, tables, bold, lists). */
function renderMarkdown(md) {
  const lines = escapeHtml(md).split('\n');
  const html = [];
  let inTable = false;
  let inList = false;
  for (const line of lines) {
    const bold = line.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    if (/^\|.*\|$/.test(line.trim())) {
      const cells = line.trim().slice(1, -1).split('|').map((c) => c.trim());
      if (cells.every((c) => /^-+$/.test(c))) continue;
      if (!inTable) { html.push('<table>'); inTable = true; }
      const tag = html[html.length - 1] === '<table>' ? 'th' : 'td';
      html.push(`<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`);
      continue;
    }
    if (inTable) { html.push('</table>'); inTable = false; }
    if (line.startsWith('# ')) html.push(`<h1>${bold.slice(2)}</h1>`);
    else if (line.startsWith('## ')) html.push(`<h2>${bold.slice(3)}</h2>`);
    else if (line.startsWith('- ')) {
      if (!inList) { html.push('<ul>'); inList = true; }
      html.push(`<li>${bold.slice(2)}</li>`);
      continue;
    } else if (line.trim()) html.push(`<p>${bold}</p>`);
    if (inList && !line.startsWith('- ')) { html.push('</ul>'); inList = false; }
  }
  if (inTable) html.push('</table>');
  if (inList) html.push('</ul>');
  return html.join('\n');
}

// --- Wire up ----------------------------------------------------------------

$('#run-btn').addEventListener('click', runTriage);
$('#peer-btn').addEventListener('click', runPeerFromUrl);
$('#repo-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') runTriage();
});
$('#peer-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') runPeerFromUrl();
});
$('#copy-report-btn').addEventListener('click', async (e) => {
  await navigator.clipboard.writeText(lastReportMarkdown);
  e.target.textContent = 'Copied ✓';
  setTimeout(() => { e.target.textContent = 'Copy markdown'; }, 1500);
});
$('#download-report-btn').addEventListener('click', () => {
  const blob = new Blob([lastReportMarkdown], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'triagecrew-report.md';
  a.click();
  URL.revokeObjectURL(a.href);
});
$('#selftest-btn').addEventListener('click', runSelfTests);
$('#export-btn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(events.log, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'triagecrew-event-log.json';
  a.click();
  URL.revokeObjectURL(a.href);
});
for (const chip of document.querySelectorAll('.chip')) {
  chip.addEventListener('click', () => {
    $('#repo-input').value = chip.dataset.repo;
  });
}

boot();
