import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTrustReceipt, SPEC_VERSION } from '../runtime/receipt.js';

test('buildTrustReceipt summarizes peer origins, consent, sly_data, and budget', () => {
  const receipt = buildTrustReceipt(
    [
      { type: 'consent.granted', origin: 'https://cdn.jsdelivr.net' },
      { type: 'peer.loaded', origin: 'https://cdn.jsdelivr.net', peer: 'security_review' },
      { type: 'slydata.filtered', destination: 'security_review', sent: ['preferred_language'], withheld: ['user_note', 'session_id'] },
      { type: 'consent.remembered', origin: 'https://cdn.jsdelivr.net' },
    ],
    {
      counts: { invocations: 7, remoteCalls: 1, maxDepthSeen: 2 },
      limits: { maxInvocations: 40, maxRemoteCalls: 6, maxDepth: 4, maxElapsedMs: 300_000 },
      elapsedMs: 1200,
    },
  );

  assert.equal(receipt.spec, SPEC_VERSION);
  assert.deepEqual(receipt.originsContacted, ['https://cdn.jsdelivr.net']);
  assert.deepEqual(receipt.consent, {
    granted: ['https://cdn.jsdelivr.net'],
    denied: [],
    remembered: ['https://cdn.jsdelivr.net'],
  });
  assert.deepEqual(receipt.privateContext, [
    { destination: 'security_review', sent: ['preferred_language'], withheld: ['user_note', 'session_id'] },
  ]);
  assert.equal(receipt.budget.invocations, 7);
  assert.equal(receipt.budget.maxElapsedMs, 300_000);
});

test('buildTrustReceipt handles empty event log and denied consent', () => {
  assert.deepEqual(buildTrustReceipt([], null), {
    spec: SPEC_VERSION,
    originsContacted: [],
    consent: { granted: [], denied: [], remembered: [] },
    privateContext: [],
    budget: null,
  });

  const denied = buildTrustReceipt([{ type: 'consent.denied', origin: 'https://peer.example' }]);
  assert.deepEqual(denied.consent.denied, ['https://peer.example']);
  assert.deepEqual(denied.originsContacted, []);
});
