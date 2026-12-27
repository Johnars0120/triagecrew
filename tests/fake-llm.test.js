import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeLLM } from '../runtime/fake-llm.js';

test('FakeLLM coordinator fetches issues and repo labels in parallel', async () => {
  const llm = new FakeLLM();
  const reply = await llm.chat({
    agentName: 'triage_coordinator',
    messages: [{ role: 'user', content: 'Triage demo/sample' }],
  });
  assert.deepEqual(
    reply.toolCalls.map((tc) => tc.name),
    ['fetch_issues', 'fetch_repo_labels'],
  );
});

test('FakeLLM security_reviewer dispatches scanner and auditor in parallel', async () => {
  const llm = new FakeLLM();
  const reply = await llm.chat({
    agentName: 'security_reviewer',
    messages: [{ role: 'user', content: JSON.stringify({ repository: 'demo/sample', issues: [{ number: 1, title: 'XSS' }] }) }],
  });
  assert.deepEqual(
    reply.toolCalls.map((tc) => tc.name),
    ['vuln_pattern_scanner', 'dependency_auditor'],
  );
});

test('FakeLLM report includes Suggested labels from repository taxonomy', async () => {
  const llm = new FakeLLM();
  const reply = await llm.chat({
    agentName: 'triage_coordinator',
    messages: [
      { role: 'user', content: 'Triage demo/sample' },
      {
        role: 'tool',
        name: 'fetch_issues',
        content: JSON.stringify({
          repository: 'demo/sample',
          source: 'sample-data',
          issues: [{ number: 1, title: 'Auth token leak', body: 'token', labels: [], comments: 2 }],
        }),
      },
      {
        role: 'tool',
        name: 'fetch_repo_labels',
        content: JSON.stringify({ labels: ['security', 'priority: high'] }),
      },
      {
        role: 'tool',
        name: 'issue_classifier',
        content: JSON.stringify([{ number: 1, category: 'security', reason: 'token' }]),
      },
      {
        role: 'tool',
        name: 'priority_scorer',
        content: JSON.stringify([{ number: 1, priority: 'P0', reason: 'security' }]),
      },
      {
        role: 'tool',
        name: 'security_review',
        content: JSON.stringify({ findings: [], recommendation: 'check manually' }),
      },
      {
        role: 'tool',
        name: 'reply_drafter',
        content: JSON.stringify([{ number: 1, draft: 'Thanks.' }]),
      },
    ],
  });
  assert.match(reply.content, /\| Suggested labels \|/);
  assert.match(reply.content, /`security` `priority: high`/);
});
