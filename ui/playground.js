// Network Playground: edit an agent-network definition as data, validate it
// live with the same validator peers face, run it, and share it via deep link.
// Edited content is parsed as JSON data only — never evaluated as code.

import { validateNetwork, ValidationError } from '../runtime/validator.js';

const MAX_CHARS = 64_000;

function encodeShare(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeShare(encoded) {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * @param {object} deps
 * @param {import('../runtime/site-actions.js').SiteActionRegistry} deps.actions
 * @param {() => string[]} deps.knownPeers  symbolic peer names from links.json
 * @param {(definition: object) => Promise<void>} deps.runEditedNetwork
 */
export function initPlayground({ actions, knownPeers, runEditedNetwork }) {
  const editor = document.querySelector('#playground-editor');
  const status = document.querySelector('#playground-status');
  const runBtn = document.querySelector('#playground-run-btn');
  const shareBtn = document.querySelector('#playground-share-btn');
  const resetBtn = document.querySelector('#playground-reset-btn');
  if (!editor) return;

  let defaultText = '';
  let validDefinition = null;

  const validate = () => {
    const text = editor.value;
    validDefinition = null;
    runBtn.disabled = true;
    if (text.length > MAX_CHARS) {
      status.innerHTML = `<span class="pg-bad">✗ Too large (${text.length} chars, max ${MAX_CHARS})</span>`;
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      status.innerHTML = `<span class="pg-bad">✗ JSON parse error: ${escapeHtml(err.message)}</span>`;
      return;
    }
    try {
      const { agents, frontAgent } = validateNetwork(parsed, {
        knownPeers: knownPeers(),
        knownActions: actions.names(),
      });
      validDefinition = parsed;
      runBtn.disabled = false;
      status.innerHTML =
        `<span class="pg-ok">✓ Valid network</span> — front agent <code>${escapeHtml(frontAgent.name)}</code>, ` +
        `agents: ${[...agents.keys()].map((n) => `<code>${escapeHtml(n)}</code>`).join(' ')}`;
    } catch (err) {
      const problems = err instanceof ValidationError ? err.problems : [err.message];
      status.innerHTML =
        '<span class="pg-bad">✗ Invalid network:</span><ul class="pg-problems">' +
        problems.map((p) => `<li>${escapeHtml(p)}</li>`).join('') +
        '</ul>';
    }
  };

  let debounce = null;
  editor.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(validate, 250);
  });

  runBtn.addEventListener('click', async () => {
    if (!validDefinition) return;
    runBtn.disabled = true;
    try {
      await runEditedNetwork(validDefinition);
    } finally {
      validate();
    }
  });

  shareBtn.addEventListener('click', async () => {
    const url = `${location.origin}${location.pathname}#network=${encodeShare(editor.value)}`;
    await navigator.clipboard.writeText(url);
    shareBtn.textContent = 'Link copied ✓';
    setTimeout(() => { shareBtn.textContent = 'Copy share link'; }, 1500);
  });

  resetBtn.addEventListener('click', () => {
    editor.value = defaultText;
    validate();
  });

  (async () => {
    try {
      const res = await fetch('networks/maintainer_triage.network.json');
      defaultText = JSON.stringify(await res.json(), null, 2);
    } catch {
      defaultText = '{}';
    }
    const shared = new URLSearchParams(location.hash.slice(1)).get('network');
    if (shared) {
      try {
        editor.value = decodeShare(shared);
        status.innerHTML = '<span class="pg-ok">Loaded shared network from link.</span>';
      } catch {
        editor.value = defaultText;
      }
    } else {
      editor.value = defaultText;
    }
    validate();
  })();

  // links.json loads async in app boot; re-validate once peers are known.
  return { refresh: validate };
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
