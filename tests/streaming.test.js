import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readChatStream, OpenAICompatibleLLM } from '../runtime/llm-client.js';
import { FakeLLM } from '../runtime/fake-llm.js';

function sseBody(chunks) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

test('readChatStream assembles content deltas', async () => {
  const deltas = [];
  const result = await readChatStream(
    sseBody([
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n',
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n',
    ]),
    (d) => deltas.push(d.contentDelta),
  );
  assert.equal(result.content, 'Hello');
  assert.deepEqual(deltas, ['Hel', 'lo']);
  assert.deepEqual(result.toolCalls, []);
});

test('readChatStream assembles fragmented tool calls by index', async () => {
  const result = await readChatStream(
    sseBody([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"fetch_","arguments":"{\\"own"}}]}}]}\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"issues","arguments":"er\\":\\"demo\\"}"}}]}}]}\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":1,"id":"c2","function":{"name":"issue_classifier","arguments":"{}"}}]}}]}\n',
      'data: [DONE]\n',
    ]),
    () => {},
  );
  assert.equal(result.toolCalls.length, 2);
  assert.equal(result.toolCalls[0].name, 'fetch_issues');
  assert.deepEqual(result.toolCalls[0].arguments, { owner: 'demo' });
  assert.equal(result.toolCalls[1].name, 'issue_classifier');
});

test('readChatStream surfaces mid-stream errors', async () => {
  await assert.rejects(
    readChatStream(sseBody(['data: {"error":{"message":"boom"}}\n']), () => {}),
    /boom/,
  );
});

test('chatStream posts stream:true and returns assembled reply', async () => {
  let requestBody;
  const llm = new OpenAICompatibleLLM({
    baseUrl: 'https://router.example/v1',
    model: 'm',
    apiKey: 'k',
    fetchFn: async (url, init) => {
      requestBody = JSON.parse(init.body);
      return {
        ok: true,
        body: sseBody(['data: {"choices":[{"delta":{"content":"hi"}}]}\n', 'data: [DONE]\n']),
      };
    },
  });
  const seen = [];
  const reply = await llm.chatStream({
    messages: [{ role: 'user', content: 'x' }],
    onDelta: (d) => seen.push(d.contentDelta),
  });
  assert.equal(requestBody.stream, true);
  assert.equal(reply.content, 'hi');
  assert.deepEqual(seen, ['hi']);
});

test('FakeLLM chatStream emits chunks and returns same reply as chat', async () => {
  const llm = new FakeLLM();
  const messages = [{ role: 'user', content: JSON.stringify({ issues: [{ number: 1, title: 'crash on startup', body: '' }] }) }];
  const chunks = [];
  const streamed = await llm.chatStream({
    messages,
    agentName: 'issue_classifier',
    onDelta: (d) => { if (d.contentDelta) chunks.push(d.contentDelta); },
  });
  const plain = await llm.chat({ messages, agentName: 'issue_classifier' });
  assert.equal(streamed.content, plain.content);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.join(''), streamed.content);
});
