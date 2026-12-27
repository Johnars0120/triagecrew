import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  derivePeerBase,
  selectNetwork,
  loadPeerNetwork,
  PeerLoadError,
} from '../runtime/manifest-loader.js';

test('derivePeerBase splits base, name, and origin', () => {
  assert.deepEqual(derivePeerBase('https://peer.example/agents/transit'), {
    base: 'https://peer.example/agents',
    name: 'transit',
    origin: 'https://peer.example',
  });
  assert.deepEqual(derivePeerBase('https://johnars0120.github.io/triagecrew-security/security_review'), {
    base: 'https://johnars0120.github.io/triagecrew-security',
    name: 'security_review',
    origin: 'https://johnars0120.github.io',
  });
});

test('derivePeerBase rejects nameless URLs', () => {
  assert.throws(() => derivePeerBase('https://peer.example/'), PeerLoadError);
  assert.throws(() => derivePeerBase('not a url'), PeerLoadError);
});

test('selectNetwork requires an exact name match', () => {
  const manifest = { networks: [{ name: 'transit', front_man: 'guide', hocon: 'transit.network.json' }] };
  assert.equal(selectNetwork(manifest, 'transit').front_man, 'guide');
  assert.throws(() => selectNetwork(manifest, 'lodging'), /not published/);
});

test('loadPeerNetwork fetches manifest, matches name, validates definition', async () => {
  const files = {
    'https://peer.example/agents/agent-manifest.json': {
      networks: [{ name: 'transit', front_man: 'guide', hocon: 'transit.network.json' }],
    },
    'https://peer.example/agents/transit.network.json': {
      metadata: { description: 'transit network' },
      tools: [
        { name: 'guide', function: { description: 'front' }, instructions: 'guide', tools: ['helper'] },
        { name: 'helper', function: { description: 'helper' }, instructions: 'help', tools: [] },
      ],
    },
  };
  const fetchFn = async (url) => ({
    ok: url in files,
    status: url in files ? 200 : 404,
    json: async () => files[url],
  });
  const peer = await loadPeerNetwork('https://peer.example/agents/transit', { fetchFn });
  assert.equal(peer.name, 'transit');
  assert.equal(peer.frontAgent.name, 'guide');
  assert.equal(peer.agents.size, 2);
});

test('loadPeerNetwork fails closed on unknown network name', async () => {
  const fetchFn = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ networks: [{ name: 'other', front_man: 'x', hocon: 'x.json' }] }),
  });
  await assert.rejects(
    loadPeerNetwork('https://peer.example/agents/transit', { fetchFn }),
    PeerLoadError,
  );
});
