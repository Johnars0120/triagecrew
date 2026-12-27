import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ActionError,
  SiteActionRegistry,
  registerGitHubActions,
  sanitizeRepoPath,
} from '../runtime/site-actions.js';

test('sanitizeRepoPath accepts safe relative paths', () => {
  assert.deepEqual(sanitizeRepoPath('package.json'), ['package.json']);
  assert.deepEqual(sanitizeRepoPath('src/config/app.json'), ['src', 'config', 'app.json']);
});

test('sanitizeRepoPath rejects traversal, absolute paths, schemes, and special chars', () => {
  const bad = [
    '',
    '/etc/passwd',
    '../secret',
    'a/../../b',
    './package.json',
    'a//b',
    'dir\\file.json',
    'package.json?raw=1',
    'package.json#frag',
    'https://evil.test/x',
    'bad\u0000name',
  ];
  for (const input of bad) {
    assert.throws(() => sanitizeRepoPath(input), ActionError, `expected rejection for ${JSON.stringify(input)}`);
  }
});

test('fetch_repo_file blocks traversal before hitting network and forwards signal', async () => {
  let calledUrl = null;
  let receivedSignal = null;
  const fetchFn = async (url, init) => {
    calledUrl = url;
    receivedSignal = init?.signal ?? null;
    return { ok: true, status: 200, text: async () => '{"name":"ok"}' };
  };
  const registry = registerGitHubActions(new SiteActionRegistry(), fetchFn);

  await assert.rejects(
    registry.dispatch('fetch_repo_file', { owner: 'org', repo: 'repo', path: '../secret' }),
    ActionError,
  );
  assert.equal(calledUrl, null);

  const ac = new AbortController();
  const res = await registry.dispatch(
    'fetch_repo_file',
    { owner: 'org', repo: 'repo', path: 'packages/my app/package.json' },
    { signal: ac.signal },
  );
  assert.equal(res.source, 'github-raw');
  assert.equal(calledUrl, 'https://raw.githubusercontent.com/org/repo/HEAD/packages/my%20app/package.json');
  assert.equal(receivedSignal, ac.signal);
});
