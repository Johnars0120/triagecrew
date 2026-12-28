import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadHistory, addRun, removeRun, compareRuns, MAX_HISTORY } from '../runtime/history.js';

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
  };
}

const report = (rows) =>
  ['| Issue | Category | Priority | Labels | Title |', '|---|---|---|---|---|',
   ...rows.map(([n, c, p]) => `| #${n} | ${c} | ${p} | x | t |`)].join('\n');

test('history add/load/remove with cap', () => {
  const storage = fakeStorage();
  for (let i = 0; i < MAX_HISTORY + 5; i++) {
    addRun(storage, { repo: `o/r${i}`, report: report([[1, 'bug', 'P1']]) });
  }
  const history = loadHistory(storage);
  assert.equal(history.length, MAX_HISTORY);
  assert.equal(history[0].repo, `o/r${MAX_HISTORY + 4}`);
  const after = removeRun(storage, history[0].id);
  assert.equal(after.length, MAX_HISTORY - 1);
});

test('compareRuns detects changed/added/resolved', () => {
  const older = { report: report([[1, 'bug', 'P1'], [2, 'feature', 'P3'], [3, 'docs', 'P3']]) };
  const newer = { report: report([[1, 'security', 'P0'], [2, 'feature', 'P3'], [4, 'bug', 'P2']]) };
  const diff = compareRuns(older, newer);
  assert.deepEqual(diff.changed, [{ issue: '1', from: { category: 'bug', priority: 'P1' }, to: { category: 'security', priority: 'P0' } }]);
  assert.deepEqual(diff.added, [{ issue: '4', category: 'bug', priority: 'P2' }]);
  assert.deepEqual(diff.resolved, [{ issue: '3', category: 'docs', priority: 'P3' }]);
});
