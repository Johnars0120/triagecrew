import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeGraphLayout, NODE_W, NODE_H } from '../ui/graph.js';

function overlaps(a, b) {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

const LOCAL = {
  front: 'triage_coordinator',
  internal: ['issue_classifier', 'priority_scorer', 'reply_drafter'],
  edges: [
    { from: 'triage_coordinator', to: 'issue_classifier' },
    { from: 'triage_coordinator', to: 'priority_scorer' },
    { from: 'triage_coordinator', to: 'reply_drafter' },
    { from: 'triage_coordinator', to: 'security_review', peerLink: true },
  ],
};

function assertNoOverlaps(layout) {
  const nodeBoxes = [...layout.nodes.entries()].map(([name, n]) => ({
    name, x: n.x, y: n.y, w: NODE_W, h: NODE_H, peer: Boolean(n.peer),
  }));

  for (let i = 0; i < nodeBoxes.length; i++) {
    for (let j = i + 1; j < nodeBoxes.length; j++) {
      assert.equal(
        overlaps(nodeBoxes[i], nodeBoxes[j]),
        false,
        `Nodes overlap: ${nodeBoxes[i].name} vs ${nodeBoxes[j].name}`,
      );
    }
  }

  const boundaryBoxes = layout.boundaries.map((b) => ({
    name: b.label, x: b.x, y: b.y, w: b.width, h: b.height,
  }));

  for (const node of nodeBoxes) {
    if (node.peer) continue;
    for (const boundary of boundaryBoxes) {
      assert.equal(
        overlaps(node, boundary),
        false,
        `Local node "${node.name}" overlaps peer boundary "${boundary.name}"`,
      );
    }
  }

  for (let i = 0; i < boundaryBoxes.length; i++) {
    for (let j = i + 1; j < boundaryBoxes.length; j++) {
      assert.equal(
        overlaps(boundaryBoxes[i], boundaryBoxes[j]),
        false,
        `Peer boundaries overlap: ${boundaryBoxes[i].name} vs ${boundaryBoxes[j].name}`,
      );
    }
  }
}

test('local network + peer placeholder have zero overlaps', () => {
  const layout = computeGraphLayout(LOCAL, new Map(), ['security_review']);
  assertNoOverlaps(layout);
  assert.ok(layout.nodes.has('security_review'));
  assert.ok(layout.nodes.get('security_review').placeholder);
  assert.ok(
    layout.nodes.get('security_review').y > layout.nodes.get('reply_drafter').y + NODE_H,
  );
});

test('local network + loaded security_review peer are fully separated', () => {
  const peers = new Map([
    [
      'security_review',
      {
        key: 'security_review',
        origin: 'https://cdn.jsdelivr.net',
        front: 'security_reviewer',
        internal: ['vuln_pattern_scanner', 'dependency_auditor'],
        edges: [
          { from: 'security_reviewer', to: 'vuln_pattern_scanner' },
          { from: 'security_reviewer', to: 'dependency_auditor' },
        ],
      },
    ],
  ]);

  const layout = computeGraphLayout(LOCAL, peers, ['security_review']);
  assertNoOverlaps(layout);
  // Placeholder replaced; peer link retargeted to front agent security_reviewer.
  assert.equal(layout.nodes.has('security_review'), false);
  assert.ok(layout.nodes.has('security_reviewer'));
  assert.ok(
    layout.edges.some((e) => e.from === 'triage_coordinator' && e.to === 'security_reviewer' && e.peerLink),
  );
  // Boundary label fits cleanly inside its boundary box.
  const b = layout.boundaries[0];
  assert.ok(b.label.includes('https://cdn.jsdelivr.net'));
  assert.ok(b.width >= b.label.length * 6);
  // Peer nodes sit completely inside the boundary box.
  for (const name of ['security_reviewer', 'vuln_pattern_scanner', 'dependency_auditor']) {
    const n = layout.nodes.get(name);
    assert.ok(n.x >= b.x && n.x + NODE_W <= b.x + b.width, `${name} overflows boundary X`);
    assert.ok(n.y >= b.y + 30 && n.y + NODE_H <= b.y + b.height, `${name} overflows boundary Y`);
  }
  assert.equal(layout.nodes.get('triage_coordinator').role, 'front agent');
  assert.equal(layout.nodes.get('security_reviewer').role, 'peer front');
  assert.equal(layout.nodes.get('vuln_pattern_scanner').role, 'peer agent');
});

test('multiple loaded peers stack cleanly with zero overlaps', () => {
  const peers = new Map([
    [
      'security_review',
      {
        key: 'security_review',
        origin: 'https://cdn.jsdelivr.net',
        front: 'security_reviewer',
        internal: ['vuln_pattern_scanner', 'dependency_auditor'],
        edges: [],
      },
    ],
    [
      'license_check',
      {
        key: 'license_check',
        origin: 'https://other-peer.example',
        front: 'license_front',
        internal: ['spdx_scanner', 'notice_checker', 'policy_judge', 'reporter'],
        edges: [],
      },
    ],
  ]);

  const layout = computeGraphLayout(LOCAL, peers, ['security_review']);
  assertNoOverlaps(layout);
  assert.equal(layout.boundaries.length, 2);
});
