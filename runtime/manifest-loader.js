// Manifest and peer-network loading. Spec MVP 0.3 §3.2:
// a peer network is identified by a URL whose final path component is the
// network name; the manifest is retrieved from the preceding base path;
// exact name match or fail; definition fetched and validated before execution.

import { validateNetwork } from './validator.js';

export class PeerLoadError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PeerLoadError';
  }
}

/** Split a peer-network URL into { base, name, origin }. */
export function derivePeerBase(peerUrl) {
  let url;
  try {
    url = new URL(peerUrl);
  } catch {
    throw new PeerLoadError(`Not a valid peer-network URL: ${peerUrl}`);
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length === 0) {
    throw new PeerLoadError(`Peer-network URL has no network name: ${peerUrl}`);
  }
  const name = decodeURIComponent(parts[parts.length - 1]);
  const basePath = '/' + parts.slice(0, -1).join('/');
  const base = url.origin + (basePath === '/' ? '' : basePath);
  return { base, name, origin: url.origin };
}

/** Select the manifest entry whose name exactly matches, or fail closed. */
export function selectNetwork(manifest, name) {
  const entry = (manifest?.networks ?? []).find((n) => n.name === name);
  if (!entry) {
    const available = (manifest?.networks ?? []).map((n) => n.name).join(', ') || '(none)';
    throw new PeerLoadError(
      `Network "${name}" not published at this site. Available: ${available}`,
    );
  }
  return entry;
}

async function fetchJson(url, fetchFn, what, signal) {
  let res;
  try {
    res = await fetchFn(url, {
      headers: { accept: 'application/json' },
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new PeerLoadError(`Could not fetch ${what} from ${url}: ${err.message}`);
  }
  if (!res.ok) {
    throw new PeerLoadError(`Could not fetch ${what} from ${url}: HTTP ${res.status}`);
  }
  try {
    return await res.json();
  } catch {
    throw new PeerLoadError(`${what} at ${url} is not valid JSON`);
  }
}

/**
 * Load and validate a network from a site base + network name.
 * Used for both the local site and peer sites (same code path).
 */
export async function loadNetworkFromSite({ base, name, fetchFn = (...args) => fetch(...args), knownPeers = [], knownActions = [], signal }) {
  const manifestUrl = `${base.replace(/\/$/, '')}/agent-manifest.json`;
  const manifest = await fetchJson(manifestUrl, fetchFn, 'agent manifest', signal);
  const entry = selectNetwork(manifest, name);
  const definitionUrl = new URL(entry.hocon, `${base.replace(/\/$/, '')}/`).href;
  const definition = await fetchJson(definitionUrl, fetchFn, 'network definition', signal);
  const { agents, frontAgent } = validateNetwork(definition, {
    frontMan: entry.front_man,
    knownPeers,
    knownActions,
  });
  return { manifest, entry, definition, definitionUrl, agents, frontAgent };
}

/** Load a peer network by its peer URL (spec §3.2 reference convention). */
export async function loadPeerNetwork(peerUrl, opts = {}) {
  const { base, name, origin } = derivePeerBase(peerUrl);
  const loaded = await loadNetworkFromSite({ base, name, ...opts });
  return { ...loaded, base, name, origin, peerUrl };
}
