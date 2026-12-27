import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runNetwork, RunCancelledError, truncateToolContent } from '../runtime/agent-loop.js';
import { EventBus } from '../runtime/events.js';
import { Budget } from '../runtime/budget.js';
import { ConsentManager, ConsentDeniedError } from '../runtime/consent.js';
import { SiteActionRegistry } from '../runtime/site-actions.js';
import { validateNetwork } from '../runtime/validator.js';

function makeLocalNetwork(def, opts = {}) {
  const { agents, frontAgent } = validateNetwork(def, opts);
  return { name: 'test_net', origin: 'local', agents, frontAgent };
}

test('parallel tool calls execute concurrently and preserve message order', async () => {
  const events = new EventBus();
  const network = makeLocalNetwork({
    metadata: { description: 'parallel test' },
    tools: [
      { name: 'coord', function: { description: 'coord' }, instructions: 'c', tools: ['fast', 'slow'] },
      { name: 'fast', function: { description: 'fast' }, instructions: 'f', tools: [] },
      { name: 'slow', function: { description: 'slow' }, instructions: 's', tools: [] },
    ],
  });

  const started = new Set();
  let bothStartedResolve;
  const bothStarted = new Promise((r) => { bothStartedResolve = r; });
  let capturedToolMessages = null;

  const llm = {
    async chat({ messages, agentName }) {
      if (agentName === 'coord') {
        const toolMsgs = messages.filter((m) => m.role === 'tool');
        if (toolMsgs.length === 0) {
          return {
            content: null,
            toolCalls: [
              { id: 'tc-slow', name: 'slow', arguments: {} },
              { id: 'tc-fast', name: 'fast', arguments: {} },
            ],
          };
        }
        capturedToolMessages = toolMsgs;
        return { content: 'done', toolCalls: [] };
      }
      started.add(agentName);
      if (started.size === 2) bothStartedResolve();
      // If tool calls ran sequentially, awaiting bothStarted would hang.
      await bothStarted;
      if (agentName === 'slow') await new Promise((r) => setTimeout(r, 15));
      return { content: `from-${agentName}`, toolCalls: [] };
    },
  };

  const result = await runNetwork(
    {
      llm,
      actions: new SiteActionRegistry(),
      events,
      budget: new Budget(),
      consent: new ConsentManager(async () => false, events),
      links: {},
    },
    network,
    'go',
  );

  assert.equal(result, 'done');
  assert.deepEqual(
    capturedToolMessages.map((m) => ({ id: m.tool_call_id, name: m.name, content: m.content })),
    [
      { id: 'tc-slow', name: 'slow', content: 'from-slow' },
      { id: 'tc-fast', name: 'fast', content: 'from-fast' },
    ],
  );

  const delegated = events.log.filter((e) => e.type === 'agent.delegated');
  assert.deepEqual(delegated.map((e) => e.to), ['slow', 'fast']);
  assert.deepEqual(delegated.map((e) => e.parallel), [
    { index: 1, total: 2 },
    { index: 2, total: 2 },
  ]);
  assert.ok(events.log.some((e) => e.type === 'agent.thinking' && e.agent === 'coord' && e.step === 1));
  assert.ok(events.log.some((e) => e.type === 'agent.thinking' && e.agent === 'coord' && e.step === 2));
  assert.ok(events.log.some((e) => e.type === 'agent.responded' && e.agent === 'coord' && typeof e.durationMs === 'number'));
});

test('concurrent peer calls to the same origin open consent only once', async () => {
  const events = new EventBus();
  let askCalls = 0;
  let releaseAsk;
  const askGate = new Promise((r) => { releaseAsk = r; });
  const consent = new ConsentManager(async () => {
    askCalls += 1;
    await askGate;
    return true;
  }, events);

  const network = makeLocalNetwork(
    {
      metadata: { description: 'peer consent dedupe' },
      tools: [
        { name: 'coord', function: { description: 'coord' }, instructions: 'c', tools: ['security_review'] },
      ],
    },
    { knownPeers: ['security_review'] },
  );

  const peerFiles = {
    'https://peer.example/sec/agent-manifest.json': {
      networks: [{ name: 'security_review', front_man: 'sec_front', hocon: 'sec.json' }],
    },
    'https://peer.example/sec/sec.json': {
      metadata: { description: 'peer' },
      tools: [{ name: 'sec_front', function: { description: 'front' }, instructions: 'i', tools: [] }],
    },
  };
  const fetchFn = async (url) => ({
    ok: url in peerFiles,
    status: url in peerFiles ? 200 : 404,
    json: async () => peerFiles[url],
  });

  const llm = {
    async chat({ messages, agentName }) {
      if (agentName === 'coord' && !messages.some((m) => m.role === 'tool')) {
        return {
          content: null,
          toolCalls: [
            { id: 'p1', name: 'security_review', arguments: { input: 'first' } },
            { id: 'p2', name: 'security_review', arguments: { input: 'second' } },
          ],
        };
      }
      if (agentName === 'sec_front') return { content: JSON.stringify({ ok: true }), toolCalls: [] };
      return { content: 'finished', toolCalls: [] };
    },
  };

  const runPromise = runNetwork(
    {
      llm,
      actions: new SiteActionRegistry(),
      events,
      budget: new Budget(),
      consent,
      fetchFn,
      links: { networks: { test_net: { security_review: 'https://peer.example/sec/security_review' } } },
    },
    network,
    'check',
  );

  await new Promise((r) => setTimeout(r, 10));
  assert.equal(askCalls, 1);
  releaseAsk();
  assert.equal(await runPromise, 'finished');
  assert.equal(askCalls, 1);
  assert.equal(events.log.filter((e) => e.type === 'consent.requested').length, 1);
  assert.equal(events.log.filter((e) => e.type === 'consent.granted').length, 1);
  assert.equal(events.log.filter((e) => e.type === 'consent.remembered').length, 1);
});

test('concurrent consent denial fails closed with a single prompt', async () => {
  const events = new EventBus();
  let askCalls = 0;
  const consent = new ConsentManager(async () => {
    askCalls += 1;
    await new Promise((r) => setTimeout(r, 10));
    return false;
  }, events);

  await assert.rejects(
    Promise.all([
      consent.request('https://peer.example', 'call 1'),
      consent.request('https://peer.example', 'call 2'),
    ]),
    ConsentDeniedError,
  );
  assert.equal(askCalls, 1);
  assert.equal(events.log.filter((e) => e.type === 'consent.denied').length, 1);
});

test('concurrent consent requests for distinct origins serialize', async () => {
  let active = 0;
  let maxConcurrent = 0;
  const consent = new ConsentManager(async () => {
    active += 1;
    maxConcurrent = Math.max(maxConcurrent, active);
    await new Promise((r) => setTimeout(r, 15));
    active -= 1;
    return true;
  });

  const results = await Promise.all([
    consent.request('https://a.example', 'a'),
    consent.request('https://b.example', 'b'),
  ]);
  assert.deepEqual(results, [true, true]);
  assert.equal(maxConcurrent, 1);
});

test('agent.failed is emitted when an agent throws', async () => {
  const events = new EventBus();
  const network = makeLocalNetwork({
    metadata: { description: 'fail test' },
    tools: [{ name: 'only', function: { description: 'only' }, instructions: 'o', tools: [] }],
  });
  const llm = {
    async chat() {
      throw new Error('boom');
    },
  };
  await assert.rejects(
    runNetwork(
      {
        llm,
        actions: new SiteActionRegistry(),
        events,
        budget: new Budget(),
        consent: new ConsentManager(async () => false, events),
      },
      network,
      'hi',
    ),
    /boom/,
  );
  assert.ok(events.log.some((e) => e.type === 'agent.failed' && e.agent === 'only' && e.message === 'boom'));
});

test('truncateToolContent leaves short strings intact and caps long tool results', () => {
  assert.equal(truncateToolContent('hello', 20), 'hello');
  const long = 'a'.repeat(50);
  const out = truncateToolContent(long, 20);
  assert.ok(out.startsWith('a'.repeat(20)));
  assert.match(out, /truncated 30 chars/);
});

test('AbortSignal stops runNetwork immediately with RunCancelledError', async () => {
  const events = new EventBus();
  const ac = new AbortController();
  const network = makeLocalNetwork({
    metadata: { description: 'cancel test' },
    tools: [{ name: 'only', function: { description: 'only' }, instructions: 'o', tools: [] }],
  });
  const llm = {
    async chat() {
      ac.abort();
      return { content: 'should not be returned', toolCalls: [] };
    },
  };
  await assert.rejects(
    runNetwork(
      {
        llm,
        actions: new SiteActionRegistry(),
        events,
        budget: new Budget(),
        consent: new ConsentManager(async () => false, events),
        signal: ac.signal,
      },
      network,
      'go',
    ),
    RunCancelledError,
  );
  assert.ok(events.log.some((e) => e.type === 'agent.failed' && e.cancelled === true));
});

test('peer consent request includes sly_data preview and accurate fetch wording', async () => {
  const events = new EventBus();
  let capturedReq = null;
  const consent = new ConsentManager(async (req) => {
    capturedReq = req;
    return false;
  }, events);
  const network = makeLocalNetwork(
    {
      metadata: { description: 'preview test' },
      tools: [{ name: 'coord', function: { description: 'c' }, instructions: 'c', tools: ['security_review'] }],
    },
    { knownPeers: ['security_review'] },
  );
  const llm = {
    async chat() {
      return { content: null, toolCalls: [{ id: '1', name: 'security_review', arguments: {} }] };
    },
  };
  await assert.rejects(
    runNetwork(
      {
        llm,
        actions: new SiteActionRegistry(),
        events,
        budget: new Budget(),
        consent,
        links: { networks: { test_net: { security_review: 'https://peer.example/sec/security_review' } } },
        slyData: { preferred_language: 'en', user_note: 'private' },
        allowRules: { security_review: ['preferred_language'] },
      },
      network,
      'go',
    ),
    ConsentDeniedError,
  );
  assert.deepEqual(capturedReq.preview, {
    destination: 'security_review',
    sent: ['preferred_language'],
    withheld: ['user_note'],
  });
  assert.match(capturedReq.details, /No issue text, API key, or private context leaves this browser/);
});

test('waiting on consent dialog pauses elapsed budget so run completes after user allows', async () => {
  let now = 0;
  const budget = new Budget({ maxElapsedMs: 5000 }, () => now);
  const events = new EventBus();
  const consent = new ConsentManager(async () => {
    now += 640_000; // Simulate user taking 10+ minutes to click Allow
    return true;
  }, events);
  const network = makeLocalNetwork(
    {
      metadata: { description: 'consent pause test' },
      tools: [{ name: 'coord', function: { description: 'c' }, instructions: 'c', tools: ['security_review'] }],
    },
    { knownPeers: ['security_review'] },
  );
  const peerFiles = {
    'https://peer.example/sec/agent-manifest.json': {
      networks: [{ name: 'security_review', front_man: 'sec_front', hocon: 'sec.json' }],
    },
    'https://peer.example/sec/sec.json': {
      metadata: { description: 'peer' },
      tools: [{ name: 'sec_front', function: { description: 'front' }, instructions: 'i', tools: [] }],
    },
  };
  const fetchFn = async (url) => ({
    ok: url in peerFiles,
    status: url in peerFiles ? 200 : 404,
    json: async () => peerFiles[url],
  });
  const llm = {
    async chat({ messages, agentName }) {
      if (agentName === 'coord' && !messages.some((m) => m.role === 'tool')) {
        return { content: null, toolCalls: [{ id: '1', name: 'security_review', arguments: {} }] };
      }
      if (agentName === 'sec_front') return { content: JSON.stringify({ ok: true }), toolCalls: [] };
      return { content: 'completed', toolCalls: [] };
    },
  };

  const result = await runNetwork(
    {
      llm,
      actions: new SiteActionRegistry(),
      events,
      budget,
      consent,
      fetchFn,
      links: { networks: { test_net: { security_review: 'https://peer.example/sec/security_review' } } },
    },
    network,
    'go',
  );
  assert.equal(result, 'completed');
  assert.equal(budget.snapshot().paused, false);
  assert.equal(budget.elapsedMs(), 0);
});
