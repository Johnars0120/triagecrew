import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateNetwork, ValidationError } from '../runtime/validator.js';

const agent = (name, tools = []) => ({
  name,
  function: { description: `${name} description` },
  instructions: `You are ${name}.`,
  tools,
});

test('valid network passes and returns agents + front agent', () => {
  const { agents, frontAgent } = validateNetwork(
    {
      metadata: { description: 'demo' },
      tools: [agent('front', ['helper', 'action:fetch_issues', 'peer_net']), agent('helper')],
    },
    { frontMan: 'front', knownPeers: ['peer_net'], knownActions: ['fetch_issues'] },
  );
  assert.equal(agents.size, 2);
  assert.equal(frontAgent.name, 'front');
});

test('duplicate agent names are rejected', () => {
  assert.throws(
    () =>
      validateNetwork({
        metadata: { description: 'demo' },
        tools: [agent('a'), agent('a')],
      }),
    ValidationError,
  );
});

test('missing reference is rejected', () => {
  assert.throws(
    () =>
      validateNetwork({
        metadata: { description: 'demo' },
        tools: [agent('front', ['ghost'])],
      }),
    /unknown agent or peer: ghost/,
  );
});

test('front agent mismatch with manifest is rejected', () => {
  assert.throws(
    () =>
      validateNetwork(
        { metadata: { description: 'demo' }, tools: [agent('front')] },
        { frontMan: 'someone_else' },
      ),
    /front agent mismatch/,
  );
});

test('delegation cycle is rejected', () => {
  assert.throws(
    () =>
      validateNetwork({
        metadata: { description: 'demo' },
        tools: [agent('a', ['b']), agent('b', ['a'])],
      }),
    /delegation cycle/,
  );
});

test('executable definitions are rejected', () => {
  assert.throws(
    () =>
      validateNetwork({
        metadata: { description: 'demo' },
        tools: [{ ...agent('front'), class: 'evil.Tool' }],
      }),
    /executable code/,
  );
});

test('peer URL references are allowed', () => {
  const { agents } = validateNetwork({
    metadata: { description: 'demo' },
    tools: [agent('front', ['https://peer.example/agents/transit'])],
  });
  assert.equal(agents.size, 1);
});
