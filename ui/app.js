// TriageCrew app wiring: load local network, run triage, peer loading,
// cancellation, consent dialog with sly_data preview, agent inspector,
// budget meters, self-tests, and observability renders.

import { EventBus } from '../runtime/events.js';
import { Budget, BudgetExceededError } from '../runtime/budget.js';
import { ConsentManager, ConsentDeniedError } from '../runtime/consent.js';
import { filterSlyData } from '../runtime/sly-data.js';
import { SiteActionRegistry, registerGitHubActions, sanitizeRepoPath, ActionError } from '../runtime/site-actions.js';
import { loadNetworkFromSite, loadPeerNetwork, derivePeerBase } from '../runtime/manifest-loader.js';
import { validateNetwork, ValidationError } from '../runtime/validator.js';
import { runNetwork, RunCancelledError } from '../runtime/agent-loop.js';
import { buildTrustReceipt } from '../runtime/receipt.js';
import { FakeLLM } from '../runtime/fake-llm.js';
import { OpenAICompatibleLLM } from '../runtime/llm-client.js';
import { Graph } from './graph.js';
import { Timeline } from './timeline.js';
import { renderSettings, loadSettings } from './settings.js';
import { renderMarkdown, escapeHtml } from './markdown.js';
import { initPlayground } from './playground.js';
import { loadHistory, addRun, removeRun, compareRuns } from '../runtime/history.js';
import { initLangToggle } from './i18n.js';

const $ = (sel) => document.querySelector(sel);

const events = new EventBus();
const actions = registerGitHubActions(new SiteActionRegistry());
const graph = new Graph($('#graph'), { onSelectAgent: renderInspector });
let activeBudget = null;
let runAbort = null;
let isRunning = false;
const timeline = new Timeline($('#timeline'), $('#sly-panel'), {
  onTick: () => {
    if (activeBudget) renderBudget(activeBudget.snapshot());
  },
});

let settings = loadSettings();
let localNetwork = null;
let links = null;
let lastReportMarkdown = '';
let lastBudgetSnapshot = null;
let runEventsStart = 0;

const DEFAULT_SLY_ALLOW_RULES = { security_review: ['preferred_language'] };

function makeSlyData() {
  return {
    preferred_language: 'en',
    user_note: 'Maintainer prefers concise replies.',
    session_id: Math.random().toString(36).slice(2),
  };
}

function showReport(markdown) {
  lastReportMarkdown = markdown;
  const reportEl = $('#report');
  reportEl.innerHTML = renderMarkdown(markdown);
  enhanceReport(reportEl);
  $('#report-actions').hidden = false;
}

/**
 * Post-process rendered report DOM with colored pills for priorities,
 * categories, and severities, plus per-draft Copy buttons (text-node safe).
 */
function enhanceReport(root) {
  const priorityMap = {
    p0: 'prio-p0', critical: 'prio-p0',
    p1: 'prio-p1', high: 'prio-p1',
    p2: 'prio-p2', medium: 'prio-p2',
    p3: 'prio-p3', low: 'prio-p3',
  };
  const categoryMap = {
    security: 'cat-security',
    bug: 'cat-bug',
    feature: 'cat-feature',
    docs: 'cat-docs',
    documentation: 'cat-docs',
    question: 'cat-question',
  };
  const severityRe = /^(critical|high|medium|info)$/i;

  for (const td of root.querySelectorAll('td')) {
    const t = td.textContent.trim();
    const key = t.toLowerCase();
    if (priorityMap[key]) {
      td.innerHTML = `<span class="pill ${priorityMap[key]}">${escapeHtml(t)}</span>`;
    } else if (categoryMap[key]) {
      td.innerHTML = `<span class="pill ${categoryMap[key]}">${escapeHtml(key)}</span>`;
    }
  }

  for (const li of root.querySelectorAll('li')) {
    const first = li.firstElementChild;
    if (first && first.tagName === 'STRONG') {
      const t = first.textContent.trim();
      if (severityRe.test(t)) {
        first.className = `pill sev-${t.toLowerCase()}`;
      }
    }
  }

  for (const p of root.querySelectorAll('p')) {
    const match = /^#\d+\s+—\s+([\s\S]+)$/.exec(p.textContent.trim());
    if (!match || !p.firstElementChild || p.firstElementChild.tagName !== 'STRONG') continue;
    const replyText = match[1].trim();
    p.classList.add('draft-reply');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'copy-inline';
    btn.textContent = 'Copy';
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(replyText);
        btn.textContent = 'Copied ✓';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1400);
      } catch {
        btn.textContent = 'Failed';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1400);
      }
    });
    p.appendChild(btn);
  }
}

function renderInspector(meta) {
  const el = $('#agent-inspector');
  if (!meta) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  const toolChips = meta.tools?.length
    ? meta.tools.map((t) => {
        const cls = t.startsWith('action:') ? 'tool-action' : 'tool-ref';
        return `<code class="${cls}">${escapeHtml(t)}</code>`;
      }).join(' ')
    : '<span class="hint">none (leaf agent)</span>';
  const instructionsHtml = meta.instructions
    ? `<pre class="inspector-inst">${escapeHtml(meta.instructions)}</pre>`
    : '<p class="hint">Instructions loaded dynamically when peer network definition is fetched.</p>';
  el.hidden = false;
  el.innerHTML = `
    <div class="inspector-head">
      <div>
        <strong>${escapeHtml(meta.name)}</strong>
        <span class="summary-pill">${escapeHtml(meta.role)}</span>
        <span class="inspector-origin">${escapeHtml(meta.origin)}</span>
      </div>
      <button type="button" class="ghost inspector-close" aria-label="Close inspector">×</button>
    </div>
    ${meta.description ? `<p class="inspector-desc">${escapeHtml(meta.description)}</p>` : ''}
    <div class="inspector-row"><span class="sly-k">Tools</span><div>${toolChips}</div></div>
    <div class="inspector-row"><span class="sly-k">Instructions</span></div>
    ${instructionsHtml}`;
  el.querySelector('.inspector-close').addEventListener('click', () => {
    graph.setSelected(null);
    renderInspector(null);
  });
}

events.on('*', (event) => {
  timeline.handle(event);
  if (event.type === 'agent.invoked') graph.markActive(event.agent);
  if (event.type === 'agent.responded' || event.type === 'agent.failed') {
    graph.markInactive(event.agent);
  }
  if (event.type === 'agent.streaming') renderStreamPreview(event);
  if (event.type === 'run.finished' || event.type === 'run.failed') hideStreamPreview();
  if (event.type === 'budget.updated') renderBudget(event.budget);
  if (event.type === 'peer.loaded') {
    graph.setPeerAgents(event.agents, event.origin, event.peer, event.agentMeta);
  }
});

function renderStreamPreview(event) {
  const box = $('#stream-preview');
  if (!box) return;
  box.hidden = false;
  $('#stream-agent').textContent = event.toolCall
    ? `${event.agent} → ${event.toolCall}`
    : event.agent;
  const textEl = $('#stream-text');
  textEl.textContent = event.preview ?? '';
  textEl.scrollTop = textEl.scrollHeight;
}

function hideStreamPreview() {
  const box = $('#stream-preview');
  if (box) box.hidden = true;
}

// --- Consent dialog ---------------------------------------------------------

function askConsent({ origin, purpose, details, preview }) {
  return new Promise((resolve) => {
    const dialog = $('#consent-dialog');
    $('#consent-origin').textContent = origin;
    $('#consent-purpose').textContent = purpose;
    $('#consent-details').textContent = details ?? '';

    const previewEl = $('#consent-preview');
    if (preview) {
      previewEl.hidden = false;
      previewEl.innerHTML = `
        <div class="sly-row"><span class="sly-k">Share</span><span>${preview.sent.length
          ? preview.sent.map((k) => `<code class="pill-sent">${escapeHtml(k)}</code>`).join(' ')
          : '<span class="hint">nothing</span>'}</span></div>
        <div class="sly-row"><span class="sly-k">Withhold</span><span>${preview.withheld.length
          ? preview.withheld.map((k) => `<code class="pill-withheld">${escapeHtml(k)}</code>`).join(' ')
          : '<span class="hint">nothing held</span>'}</span></div>
        <p class="hint sly-note">BYOK API key is never included in private context.</p>`;
    } else {
      previewEl.hidden = true;
      previewEl.innerHTML = '';
    }

    const cleanup = (value) => {
      $('#consent-allow').onclick = null;
      $('#consent-deny').onclick = null;
      dialog.oncancel = null;
      dialog.close();
      resolve(value);
    };
    $('#consent-allow').onclick = () => cleanup(true);
    $('#consent-deny').onclick = () => cleanup(false);
    // Pressing Escape counts as Deny (fail closed).
    dialog.oncancel = (ev) => {
      ev.preventDefault();
      cleanup(false);
    };
    dialog.showModal();
  });
}
const consent = new ConsentManager(askConsent, events);

// --- Settings / mode --------------------------------------------------------

function renderMode() {
  const el = $('#mode-indicator');
  if (isRunning) {
    el.className = `badge running`;
    el.textContent = settings.mode === 'byok'
      ? `Running · ${settings.model || 'BYOK'}`
      : 'Running · Demo';
    return;
  }
  if (settings.mode === 'byok') {
    el.className = 'badge byok';
    el.textContent = `BYOK · ${settings.model || 'no model set'}`;
  } else {
    el.className = 'badge demo';
    el.textContent = 'Demo mode';
  }
}
renderSettings($('#settings'), (updated) => {
  settings = updated;
  renderMode();
});
renderMode();

function setRunningState(running) {
  isRunning = running;
  const runBtn = $('#run-btn');
  const peerBtn = $('#peer-btn');
  const stopBtn = $('#stop-btn');
  runBtn.disabled = running;
  peerBtn.disabled = running;
  runBtn.textContent = running ? 'Running…' : 'Run triage';
  stopBtn.hidden = !running;
  renderMode();
}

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

function buildContext(signal) {
  return {
    llm: buildLLM(),
    actions,
    events,
    budget: new Budget(),
    consent,
    links,
    signal,
    fetchFn: (...args) => fetch(...args),
    slyData: makeSlyData(),
    // Only preferred_language may cross to the security peer; everything
    // else is withheld by default and shown in the boundary panel.
    allowRules: DEFAULT_SLY_ALLOW_RULES,
  };
}

// --- Boot: load local network through the same path peers use ---------------

function renderReceipt() {
  const el = $('#trust-receipt');
  const receipt = buildTrustReceipt(events.log.slice(runEventsStart), lastBudgetSnapshot);
  const origins = receipt.originsContacted.length
    ? receipt.originsContacted.join(', ')
    : 'none';
  const shared = receipt.privateContext.flatMap((p) => p.sent);
  const withheldCount = receipt.privateContext.reduce((n, p) => n + p.withheld.length, 0);
  const consentLabel = receipt.consent.denied.length
    ? `denied (${receipt.consent.denied.length})`
    : receipt.consent.granted.length
      ? `granted (${receipt.consent.granted.length})`
      : receipt.consent.remembered.length
        ? `remembered (${receipt.consent.remembered.length})`
        : 'none needed';
  const budgetText = receipt.budget
    ? `${receipt.budget.invocations}/${receipt.budget.maxInvocations} invocations · ${(receipt.budget.elapsedMs / 1000).toFixed(1)}s`
    : 'n/a';
  el.hidden = false;
  el.innerHTML =
    `<span class="receipt-tag">Trust receipt</span>` +
    `<span>Spec: <code>${escapeHtml(receipt.spec)}</code></span>` +
    `<span>Origins: <code>${escapeHtml(origins)}</code></span>` +
    `<span>Consent: <code>${escapeHtml(consentLabel)}</code></span>` +
    `<span>sly_data: <code>${escapeHtml(shared.length ? shared.join(', ') : 'nothing')}</code> sent / <code>${withheldCount}</code> withheld</span>` +
    `<span>Budget: <code>${escapeHtml(budgetText)}</code></span>`;
}

function applyUrlParams() {
  const params = new URLSearchParams(location.search);
  const repo = params.get('repo')?.trim();
  if (repo) $('#repo-input').value = repo;
  const peer = params.get('peer')?.trim();
  if (peer && /^https?:\/\//i.test(peer)) {
    $('#peer-input').value = peer;
    $('#peer-details').open = true;
  }
}

async function boot() {
  applyUrlParams();
  try {
    links = await (await fetch('links.json')).json();
    const knownPeers = Object.keys(links.networks?.maintainer_triage ?? {});
    localNetwork = await loadNetworkFromSite({
      base: `${location.origin}${location.pathname.replace(/\/[^/]*$/, '')}`,
      name: 'maintainer_triage',
      knownPeers,
      knownActions: actions.names(),
    });
    localNetwork.name = 'maintainer_triage';
    graph.setNetwork(localNetwork);
    events.emit('run.started', { mode: settings.mode, input: 'local network loaded and validated' });
  } catch (err) {
    showErrorCard(err);
  }
}

// --- Run triage -------------------------------------------------------------

async function runTriage(overrideRepo) {
  if (isRunning) return;
  if (!localNetwork) {
    showErrorCard(new Error('Local agent network is not loaded yet. Reload the page or check agent-manifest.json.'));
    return;
  }
  if (typeof overrideRepo === 'string') $('#repo-input').value = overrideRepo;
  const repo = $('#repo-input').value.trim() || 'demo/sample';
  runAbort = new AbortController();
  setRunningState(true);
  timeline.clear();
  graph.resetPeers();
  runEventsStart = events.log.length;
  lastBudgetSnapshot = null;
  $('#report-actions').hidden = true;
  $('#trust-receipt').hidden = true;
  try {
    const ctx = buildContext(runAbort.signal);
    activeBudget = ctx.budget;
    renderBudget(ctx.budget.snapshot());
    events.emit('run.started', { mode: settings.mode, input: `triage ${repo}` });
    const report = await runNetwork(
      ctx,
      localNetwork,
      `Triage the GitHub repository ${repo}. Fetch its open issues and produce the triage report.`,
    );
    showReport(report);
    recordHistory(repo, report, ctx);
    lastBudgetSnapshot = ctx.budget.snapshot();
    renderBudget(lastBudgetSnapshot);
    events.emit('run.finished', {});
    renderReceipt();
  } catch (err) {
    if (err instanceof RunCancelledError || err?.name === 'AbortError') {
      events.emit('run.cancelled', {});
      showNoticeCard('Run stopped', 'You cancelled this run before completion. No further model or peer calls were made.');
    } else {
      events.emit('run.failed', { message: err.message });
      showErrorCard(err, { repo });
    }
  } finally {
    if (activeBudget) {
      lastBudgetSnapshot = activeBudget.snapshot();
      renderBudget(lastBudgetSnapshot);
    }
    if (events.log.slice(runEventsStart).some((e) => e.type === 'peer.loaded' || e.type === 'consent.denied')) {
      renderReceipt();
    }
    activeBudget = null;
    runAbort = null;
    timeline.stopLive();
    setRunningState(false);
    graph.clearActive();
  }
}

// --- Load arbitrary peer ----------------------------------------------------

async function runPeerFromUrl() {
  if (isRunning) return;
  const url = $('#peer-input').value.trim();
  if (!url) return;
  const repo = $('#repo-input').value.trim() || 'demo/sample';
  runAbort = new AbortController();
  setRunningState(true);
  timeline.clear();
  runEventsStart = events.log.length;
  lastBudgetSnapshot = null;
  $('#report-actions').hidden = true;
  $('#trust-receipt').hidden = true;
  try {
    const { origin, name } = derivePeerBase(url);
    const ctx = buildContext(runAbort.signal);
    activeBudget = ctx.budget;
    renderBudget(ctx.budget.snapshot());

    const { sent, withheld } = filterSlyData(ctx.slyData, name, ctx.allowRules);
    const preview = { destination: name, sent: Object.keys(sent), withheld };
    ctx.budget.pause?.();
    try {
      await consent.request(
        origin,
        `Load and run the "${name}" agent network published by ${origin}, locally in your browser`,
        'No issue text, API key, or private context leaves this browser when fetching the peer network. ' +
          'Only public GET requests retrieve its manifest and definition JSON, which then run locally under your router and limits.',
        preview,
      );
    } finally {
      ctx.budget.resume?.();
    }
    if (runAbort.signal.aborted) throw new RunCancelledError();

    ctx.budget.chargeRemoteCall();
    const peer = await loadPeerNetwork(url, {
      knownActions: actions.names(),
      signal: runAbort.signal,
    });
    const agentMeta = [...peer.agents.values()].map((a) => ({
      name: a.name,
      description: a.function?.description ?? '',
      instructions: a.instructions ?? '',
      tools: [...(a.tools ?? [])],
      role: a.name === peer.frontAgent.name ? 'front' : 'peer',
    }));
    events.emit('peer.loaded', {
      peer: name, origin, definitionUrl: peer.definitionUrl, agents: [...peer.agents.keys()], agentMeta,
    });
    events.emit('slydata.filtered', preview);
    renderBudget(ctx.budget.snapshot());

    const payload = { repository: repo, input: `Triage repository ${repo}` };
    if (Object.keys(sent).length > 0) payload._private_context = sent;
    const result = await runNetwork(ctx, { ...peer, name }, JSON.stringify(payload));
    showReport(formatPeerResult(name, origin, result));
    lastBudgetSnapshot = ctx.budget.snapshot();
    renderBudget(lastBudgetSnapshot);
    events.emit('run.finished', {});
    renderReceipt();
  } catch (err) {
    if (err instanceof RunCancelledError || err?.name === 'AbortError') {
      events.emit('run.cancelled', {});
      showNoticeCard('Run stopped', 'Peer network execution was cancelled.');
    } else {
      events.emit('run.failed', { message: err.message });
      showErrorCard(err, { repo });
    }
  } finally {
    if (activeBudget) {
      lastBudgetSnapshot = activeBudget.snapshot();
      renderBudget(lastBudgetSnapshot);
    }
    activeBudget = null;
    runAbort = null;
    timeline.stopLive();
    setRunningState(false);
    graph.clearActive();
  }
}

function formatPeerResult(name, origin, result) {
  const header = `# Peer network result — ${name}\n\nOrigin: \`${origin}\` (executed locally)\n\n`;
  try {
    const parsed = JSON.parse(result);
    return `${header}\`\`\`json\n${JSON.stringify(parsed, null, 2)}\n\`\`\``;
  } catch {
    return `${header}${result}`;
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

  check('Private context deny-by-default (sly_data)', () => {
    const { sent, withheld } = filterSlyData(
      { api_key: 'sk-x', preferred_language: 'en', user_note: 'secret' },
      'security_review',
      { other_network: ['api_key'], security_review: ['preferred_language'] },
    );
    if (Object.keys(sent).join(',') !== 'preferred_language') {
      throw new Error(`unexpected sent fields: ${Object.keys(sent).join(', ')}`);
    }
    if (!withheld.includes('api_key') || !withheld.includes('user_note')) {
      throw new Error(`expected api_key & user_note withheld, got: ${withheld.join(', ')}`);
    }
  });

  check('Repository path traversal blocked (fetch_repo_file)', () => {
    expectThrow(() => sanitizeRepoPath('../secret'), ActionError);
    expectThrow(() => sanitizeRepoPath('/etc/passwd'), ActionError);
  });

  const passed = results.filter((r) => r.pass).length;
  const pill = $('#selftest-status');
  pill.textContent = `${passed}/${results.length} passed`;
  pill.className = `summary-pill ${passed === results.length ? 'accent-green' : 'accent-red'}`;

  $('#selftest-results').innerHTML = results
    .map(
      (r) =>
        `<li class="${r.pass ? 'pass' : 'fail'}">${r.pass ? '✓' : '✗'} ${escapeHtml(r.name)}` +
        `${r.detail ? ` — ${escapeHtml(r.detail)}` : ''}</li>`,
    )
    .join('');
}

// --- Helpers ----------------------------------------------------------------

function budgetBar(label, value, max, display) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const level = pct >= 95 ? 'crit' : pct >= 75 ? 'warn' : '';
  return `
    <div class="meter">
      <div class="meter-row"><span>${escapeHtml(label)}</span><span class="meter-val">${escapeHtml(display)}</span></div>
      <div class="meter-track"><div class="meter-fill ${level}" style="width:${pct}%"></div></div>
    </div>`;
}

function renderBudget(budget) {
  const { counts, limits, elapsedMs, paused } = budget;
  const elapsedS = elapsedMs / 1000;
  const limitS = limits.maxElapsedMs / 1000;
  const elapsedLabel = paused ? 'Elapsed (paused for consent)' : 'Elapsed';
  $('#budget-meter').innerHTML = [
    budgetBar('Invocations', counts.invocations, limits.maxInvocations, `${counts.invocations}/${limits.maxInvocations}`),
    budgetBar('Remote calls', counts.remoteCalls, limits.maxRemoteCalls, `${counts.remoteCalls}/${limits.maxRemoteCalls}`),
    budgetBar('Depth', counts.maxDepthSeen, limits.maxDepth, `${counts.maxDepthSeen}/${limits.maxDepth}`),
    budgetBar(elapsedLabel, elapsedS, limitS, `${elapsedS.toFixed(1)}s/${limitS}s`),
  ].join('');
}

function showNoticeCard(title, detail) {
  $('#report').innerHTML = `
    <div class="notice-card">
      <strong>${escapeHtml(title)}</strong>
      <p>${escapeHtml(detail)}</p>
    </div>`;
}

function showErrorCard(err, { repo = '' } = {}) {
  const message = err?.message ?? String(err);
  const isConsent = err instanceof ConsentDeniedError;
  const isRateLimit = /rate limit/i.test(message);

  if (isConsent) {
    $('#report').innerHTML = `
      <div class="notice-card warn">
        <strong>Contact blocked: ${escapeHtml(err.origin)}</strong>
        <p>${escapeHtml(message)}. No requests were sent to that origin.</p>
        <button type="button" class="ghost" id="retry-btn">Run triage again</button>
      </div>`;
    $('#retry-btn').addEventListener('click', () => runTriage(repo || undefined));
    return;
  }

  $('#report').innerHTML = `
    <div class="notice-card danger">
      <strong>Run could not complete</strong>
      <p class="error">${escapeHtml(message)}</p>
      ${isRateLimit ? '<button type="button" class="primary" id="fallback-sample-btn">Run with demo/sample instead</button>' : ''}
    </div>`;
  if (isRateLimit) {
    $('#fallback-sample-btn').addEventListener('click', () => runTriage('demo/sample'));
  }
}

// --- Wire up ----------------------------------------------------------------

$('#run-btn').addEventListener('click', () => runTriage());
$('#stop-btn').addEventListener('click', () => runAbort?.abort());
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
  const payload = {
    exportedAt: new Date().toISOString(),
    mode: settings.mode,
    model: settings.mode === 'byok' ? (settings.model || '') : 'demo-simulated',
    repository: $('#repo-input').value.trim() || 'demo/sample',
    network: localNetwork?.name ?? 'maintainer_triage',
    receipt: buildTrustReceipt(events.log.slice(runEventsStart), lastBudgetSnapshot),
    events: events.log,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'triagecrew-event-log.json';
  a.click();
  URL.revokeObjectURL(a.href);
});
for (const chip of document.querySelectorAll('.chip[data-repo]')) {
  chip.addEventListener('click', () => {
    $('#repo-input').value = chip.dataset.repo;
  });
}
for (const chip of document.querySelectorAll('.chip[data-peer-url]')) {
  chip.addEventListener('click', () => {
    $('#peer-input').value = chip.dataset.peerUrl;
  });
}
for (const segBtn of document.querySelectorAll('.seg-btn')) {
  segBtn.addEventListener('click', () => {
    for (const b of document.querySelectorAll('.seg-btn')) b.classList.remove('active');
    segBtn.classList.add('active');
    timeline.setFilter(segBtn.dataset.filter);
  });
}

async function runEditedNetwork(definition) {
  if (isRunning) return;
  const repo = $('#repo-input').value.trim() || 'demo/sample';
  const knownPeers = Object.keys(links?.networks?.maintainer_triage ?? {});
  const { agents, frontAgent } = validateNetwork(definition, {
    knownPeers,
    knownActions: actions.names(),
  });
  // Keep the maintainer_triage identity so symbolic peer bindings resolve.
  const editedNetwork = { definition, agents, frontAgent, name: 'maintainer_triage' };
  runAbort = new AbortController();
  setRunningState(true);
  timeline.clear();
  graph.resetPeers();
  graph.setNetwork(editedNetwork);
  runEventsStart = events.log.length;
  lastBudgetSnapshot = null;
  $('#report-actions').hidden = true;
  $('#trust-receipt').hidden = true;
  try {
    const ctx = buildContext(runAbort.signal);
    activeBudget = ctx.budget;
    renderBudget(ctx.budget.snapshot());
    events.emit('run.started', { mode: settings.mode, input: `playground network on ${repo}` });
    const report = await runNetwork(
      ctx,
      editedNetwork,
      `Triage the GitHub repository ${repo}. Fetch its open issues and produce the triage report.`,
    );
    showReport(report);
    recordHistory(repo, report, ctx);
    lastBudgetSnapshot = ctx.budget.snapshot();
    renderBudget(lastBudgetSnapshot);
    events.emit('run.finished', {});
    renderReceipt();
  } catch (err) {
    if (err instanceof RunCancelledError || err?.name === 'AbortError') {
      events.emit('run.cancelled', {});
      showNoticeCard('Run stopped', 'You cancelled this run before completion. No further model or peer calls were made.');
    } else {
      events.emit('run.failed', { message: err.message });
      showErrorCard(err, { repo });
    }
  } finally {
    setRunningState(false);
    activeBudget = null;
    hideStreamPreview();
    if (localNetwork) graph.setNetwork(localNetwork);
  }
}

// --- Run history ------------------------------------------------------------

function recordHistory(repo, report, ctx) {
  try {
    addRun(localStorage, {
      repo,
      mode: settings.mode,
      model: settings.mode === 'byok' ? settings.model : 'demo-simulated',
      report,
      budget: ctx.budget.snapshot(),
    });
    renderHistory();
  } catch {
    // History is best-effort (storage full/blocked must not break a run).
  }
}

function renderHistory() {
  const list = $('#history-list');
  if (!list) return;
  const history = loadHistory(localStorage);
  $('#history-status').textContent = `${history.length} run${history.length === 1 ? '' : 's'}`;
  list.innerHTML = history.map((entry) => `
    <li class="history-item">
      <label>
        <input type="checkbox" class="history-pick" value="${escapeHtml(entry.id)}">
        <strong>${escapeHtml(entry.repo)}</strong>
        <span class="hint">${new Date(entry.at).toLocaleString()} · ${escapeHtml(entry.mode)}${entry.model ? ` · ${escapeHtml(entry.model)}` : ''}</span>
      </label>
      <span class="history-actions">
        <button class="ghost" type="button" data-view="${escapeHtml(entry.id)}">View</button>
        <button class="ghost" type="button" data-del="${escapeHtml(entry.id)}">Delete</button>
      </span>
    </li>`).join('') || '<li class="hint">No runs yet.</li>';

  list.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entry = loadHistory(localStorage).find((e) => e.id === btn.dataset.view);
      if (entry) showReport(entry.report);
    });
  });
  list.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      removeRun(localStorage, btn.dataset.del);
      renderHistory();
    });
  });
  list.querySelectorAll('.history-pick').forEach((box) => {
    box.addEventListener('change', renderHistoryCompare);
  });
  renderHistoryCompare();
}

function renderHistoryCompare() {
  const out = $('#history-compare');
  if (!out) return;
  const picked = [...document.querySelectorAll('.history-pick:checked')].map((b) => b.value);
  if (picked.length !== 2) {
    out.innerHTML = picked.length ? '<span class="hint">Pick one more run to compare.</span>' : '';
    return;
  }
  const history = loadHistory(localStorage);
  const [a, b] = picked.map((id) => history.find((e) => e.id === id)).filter(Boolean);
  if (!a || !b) return;
  const [older, newer] = a.at <= b.at ? [a, b] : [b, a];
  const diff = compareRuns(older, newer);
  const lines = [
    ...diff.changed.map((c) => `#${c.issue}: ${c.from.category}/${c.from.priority} → ${c.to.category}/${c.to.priority}`),
    ...diff.added.map((c) => `#${c.issue}: new (${c.category}/${c.priority})`),
    ...diff.resolved.map((c) => `#${c.issue}: gone (was ${c.category}/${c.priority})`),
  ];
  out.innerHTML = lines.length
    ? `<strong>Changes ${escapeHtml(older.repo)}:</strong><ul class="pg-problems">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`
    : '<span class="pg-ok">No classification changes between these runs.</span>';
}

$('#history-export-btn')?.addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(loadHistory(localStorage), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'triagecrew-history.json';
  a.click();
  URL.revokeObjectURL(a.href);
});
renderHistory();
initLangToggle();

const playground = initPlayground({
  actions,
  knownPeers: () => Object.keys(links?.networks?.maintainer_triage ?? {}),
  runEditedNetwork,
});

boot().then(() => playground.refresh());
