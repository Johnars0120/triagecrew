import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Budget, BudgetExceededError, DEFAULT_LIMITS } from '../runtime/budget.js';

test('default elapsed time limit is 300 seconds', () => {
  assert.equal(DEFAULT_LIMITS.maxElapsedMs, 300_000);
});

test('invocation limit is enforced', () => {
  const budget = new Budget({ maxInvocations: 2 });
  budget.chargeInvocation(0);
  budget.chargeInvocation(1);
  assert.throws(() => budget.chargeInvocation(1), BudgetExceededError);
});

test('composition depth limit is enforced', () => {
  const budget = new Budget({ maxDepth: 2 });
  budget.chargeInvocation(2);
  assert.throws(() => budget.chargeInvocation(3), /composition depth/);
});

test('remote call limit is enforced', () => {
  const budget = new Budget({ maxRemoteCalls: 1 });
  budget.chargeRemoteCall();
  assert.throws(() => budget.chargeRemoteCall(), /remote calls/);
});

test('elapsed time limit is enforced', () => {
  let now = 1000;
  const budget = new Budget({ maxElapsedMs: 500 }, () => now);
  now = 1600;
  assert.throws(() => budget.chargeInvocation(0), /elapsed time/);
});

test('checkElapsed enforces elapsed limit independently', () => {
  let now = 0;
  const budget = new Budget({ maxElapsedMs: 100 }, () => now);
  budget.checkElapsed();
  now = 101;
  assert.throws(() => budget.checkElapsed(), BudgetExceededError);
});

test('snapshot reports counts and limits', () => {
  const budget = new Budget();
  budget.chargeInvocation(0);
  budget.chargeRemoteCall();
  const snap = budget.snapshot();
  assert.equal(snap.counts.invocations, 1);
  assert.equal(snap.counts.remoteCalls, 1);
  assert.equal(snap.limits.maxInvocations, 40);
});
