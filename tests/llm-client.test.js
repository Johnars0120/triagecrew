import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatLLMHttpError, OpenAICompatibleLLM, LLMError } from '../runtime/llm-client.js';

test('401 produces actionable invalid-key guidance without raw JSON', () => {
  const { message } = formatLLMHttpError({
    status: 401,
    detail: JSON.stringify({ error: { message: 'Incorrect API key provided' } }),
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen3-8B',
  });
  assert.match(message, /HTTP 401/);
  assert.match(message, /api\.siliconflow\.cn/);
  assert.match(message, /API key/i);
  assert.match(message, /Incorrect API key provided/);
  assert.doesNotMatch(message, /^\s*\{/);
});

test('402 suggests topping up or switching to a free model', () => {
  const { message } = formatLLMHttpError({
    status: 402,
    detail: JSON.stringify({ message: 'Insufficient balance' }),
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  });
  assert.match(message, /HTTP 402/);
  assert.match(message, /balance/i);
  assert.match(message, /free model/i);
  assert.match(message, /Qwen\/Qwen3-8B/);
  assert.match(message, /Demo mode/);
});

test('429 explains rate limiting and suggests retry or free model', () => {
  const { message } = formatLLMHttpError({
    status: 429,
    detail: JSON.stringify({ error: { message: 'Rate limit reached for requests' } }),
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  });
  assert.match(message, /HTTP 429/);
  assert.match(message, /Rate limit/i);
  assert.match(message, /free/i);
});

test('404 and 503 return helpful hints', () => {
  assert.match(
    formatLLMHttpError({ status: 404, baseUrl: 'https://example.com/v1', model: 'bad' }).message,
    /Base URL/i,
  );
  assert.match(
    formatLLMHttpError({ status: 503, baseUrl: 'https://example.com/v1', model: 'm' }).message,
    /temporarily unavailable/i,
  );
});

test('api key is redacted if echoed in router error details', async () => {
  const secret = 'sk-super-secret-value-12345';
  const llm = new OpenAICompatibleLLM({
    baseUrl: 'https://api.example.com/v1',
    model: 'test-model',
    apiKey: secret,
    fetchFn: async () => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: { message: `Invalid key ${secret}` } }),
    }),
  });
  await assert.rejects(
    llm.chat({ messages: [{ role: 'user', content: 'hi' }] }),
    (err) => {
      assert.ok(err instanceof LLMError);
      assert.equal(err.status, 401);
      assert.ok(!err.message.includes(secret));
      assert.ok(err.message.includes('[REDACTED]'));
      return true;
    },
  );
});

test('HTTP 200 payload containing error object throws LLMError', async () => {
  const llm = new OpenAICompatibleLLM({
    baseUrl: 'https://api.example.com/v1',
    model: 'test-model',
    apiKey: 'sk-test',
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ error: { message: 'Model overloaded' } }),
    }),
  });
  await assert.rejects(
    llm.chat({ messages: [{ role: 'user', content: 'hi' }] }),
    /Model overloaded/,
  );
});

test('AbortSignal is forwarded and AbortError propagates unchanged', async () => {
  const ac = new AbortController();
  let seenSignal = null;
  const llm = new OpenAICompatibleLLM({
    baseUrl: 'https://api.example.com/v1',
    model: 'test-model',
    apiKey: 'sk-test',
    fetchFn: async (_url, init) => {
      seenSignal = init.signal;
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    },
  });
  await assert.rejects(
    llm.chat({ messages: [{ role: 'user', content: 'hi' }], signal: ac.signal }),
    (err) => err.name === 'AbortError',
  );
  assert.equal(seenSignal, ac.signal);
});
