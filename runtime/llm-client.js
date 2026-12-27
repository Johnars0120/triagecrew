// OpenAI-compatible LLM client (BYOK). The key is attached only to requests
// to the user-selected router and never appears in URLs, prompts, or traces.
// Spec MVP 0.3 §4.

export class LLMError extends Error {
  constructor(message, { status = null, hint = null } = {}) {
    super(message);
    this.name = 'LLMError';
    this.status = status;
    this.hint = hint;
  }
}

export const ROUTER_PRESETS = {
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  otari: { label: 'Mozilla Otari', baseUrl: 'https://api.otari.ai/api/v1', model: '' },
  deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  qwen: { label: 'Qwen (DashScope)', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  glm: { label: 'GLM (Zhipu)', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  kimi: { label: 'Kimi (Moonshot)', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  siliconflow: { label: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen3-8B' },
  doubao: { label: 'Doubao (Volcengine Ark)', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: '' },
  custom: { label: 'Custom (OpenAI-compatible)', baseUrl: '', model: '' },
};

function redactSecret(text, secret) {
  if (!text || !secret) return text ?? '';
  return String(text).split(secret).join('[REDACTED]');
}

function extractErrorSummary(detail, apiKey) {
  const safe = redactSecret(detail, apiKey).trim();
  if (!safe) return '';
  try {
    const parsed = JSON.parse(safe);
    const msg = parsed?.error?.message ?? parsed?.message ?? (typeof parsed?.error === 'string' ? parsed.error : '');
    if (msg) return redactSecret(String(msg), apiKey).slice(0, 240);
  } catch {
    // Not JSON; fall through to trimmed plain text.
  }
  return safe.slice(0, 240);
}

function hostFromUrl(baseUrl) {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl || 'LLM router';
  }
}

/**
 * Format an HTTP failure from an OpenAI-compatible router into an actionable,
 * secret-safe error message and hint.
 */
export function formatLLMHttpError({ status, detail = '', baseUrl = '', model = '', apiKey = '' }) {
  const host = hostFromUrl(baseUrl);
  const modelLabel = model ? ` for model "${model}"` : '';
  const summary = extractErrorSummary(detail, apiKey);
  const detailLine = summary ? `\nDetails: ${summary}` : '';

  if (status === 401) {
    const hint = 'Check that your BYOK API key is valid, active, and copied without extra spaces — or switch to Demo mode.';
    return {
      message: `API key rejected by ${host} (HTTP 401)${modelLabel}.\nHint: ${hint}${detailLine}`,
      hint,
    };
  }
  if (status === 402) {
    const hint = 'Your account has insufficient balance or quota. Top up, switch to a free model (e.g. SiliconFlow "Qwen/Qwen3-8B" or GLM "glm-4-flash"), or switch to Demo mode.';
    return {
      message: `Insufficient balance on ${host} (HTTP 402)${modelLabel}.\nHint: ${hint}${detailLine}`,
      hint,
    };
  }
  if (status === 403) {
    const hint = 'Your key may lack access to this model or region. Verify account permissions, pick another model, or switch to Demo mode.';
    return {
      message: `Access denied by ${host} (HTTP 403)${modelLabel}.\nHint: ${hint}${detailLine}`,
      hint,
    };
  }
  if (status === 404) {
    const hint = 'Verify the router Base URL (usually ending in /v1) and that the model ID matches the provider catalog.';
    return {
      message: `Endpoint or model not found on ${host} (HTTP 404)${modelLabel}.\nHint: ${hint}${detailLine}`,
      hint,
    };
  }
  if (status === 429) {
    const hint = 'Rate limit or quota reached. Wait a moment and retry, switch to a free/less congested model (e.g. SiliconFlow "Qwen/Qwen3-8B"), or switch to Demo mode.';
    return {
      message: `Rate limit exceeded on ${host} (HTTP 429)${modelLabel}.\nHint: ${hint}${detailLine}`,
      hint,
    };
  }
  if (status >= 500 && status <= 599) {
    const hint = 'The router appears temporarily unavailable. Retry in a moment, try another router, or switch to Demo mode.';
    return {
      message: `LLM router error on ${host} (HTTP ${status})${modelLabel}.\nHint: ${hint}${detailLine}`,
      hint,
    };
  }
  return {
    message: `LLM router ${host} returned HTTP ${status}${modelLabel}${summary ? `: ${summary}` : ''}`,
    hint: null,
  };
}

export class OpenAICompatibleLLM {
  constructor({ baseUrl, model, apiKey, fetchFn = (...args) => fetch(...args) }) {
    if (!baseUrl) throw new LLMError('BYOK router base URL is not configured');
    if (!model) throw new LLMError('BYOK model is not configured');
    if (!apiKey) throw new LLMError('BYOK API key is missing — add one in settings or switch to Demo mode');
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.model = model;
    this.apiKey = apiKey;
    this.fetchFn = fetchFn;
    this.mode = 'byok';
  }

  /**
   * @param {{messages: object[], tools?: object[], signal?: AbortSignal}} req
   * @returns {Promise<{content: string|null, toolCalls: {id: string, name: string, arguments: object}[]}>}
   */
  async chat({ messages, tools, signal }) {
    let res;
    try {
      res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
        }),
        ...(signal ? { signal } : {}),
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      const safeErr = redactSecret(err.message, this.apiKey);
      throw new LLMError(
        `Could not reach LLM router at ${this.baseUrl}: ${safeErr}\n` +
        'Hint: Check your internet connection, Base URL, and that the router allows browser CORS requests (or switch to Demo mode).',
      );
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const { message, hint } = formatLLMHttpError({
        status: res.status,
        detail,
        baseUrl: this.baseUrl,
        model: this.model,
        apiKey: this.apiKey,
      });
      throw new LLMError(message, { status: res.status, hint });
    }
    const data = await res.json();
    if (data?.error) {
      const summary = extractErrorSummary(
        typeof data.error === 'string' ? data.error : JSON.stringify(data.error),
        this.apiKey,
      );
      throw new LLMError(`LLM router returned an error: ${summary}`);
    }
    const message = data.choices?.[0]?.message;
    if (!message) throw new LLMError('LLM router returned no choices');
    const toolCalls = (message.tool_calls ?? []).map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      arguments: safeParse(tc.function.arguments),
    }));
    return { content: message.content ?? null, toolCalls };
  }

  /**
   * Streaming variant: SSE deltas assembled into the same result shape as
   * chat(). onDelta receives { contentDelta, toolCallDelta } as tokens arrive.
   * Falls back to chat() when the router/browser gives no readable stream.
   */
  async chatStream({ messages, tools, signal, onDelta }) {
    let res;
    try {
      res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          stream: true,
          ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
        }),
        ...(signal ? { signal } : {}),
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      const safeErr = redactSecret(err.message, this.apiKey);
      throw new LLMError(
        `Could not reach LLM router at ${this.baseUrl}: ${safeErr}\n` +
        'Hint: Check your internet connection, Base URL, and that the router allows browser CORS requests (or switch to Demo mode).',
      );
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const { message, hint } = formatLLMHttpError({
        status: res.status,
        detail,
        baseUrl: this.baseUrl,
        model: this.model,
        apiKey: this.apiKey,
      });
      throw new LLMError(message, { status: res.status, hint });
    }
    if (!res.body?.getReader) {
      // No readable stream (older browser or non-streaming router): the
      // request already went out with stream:true, so retry non-streaming.
      return this.chat({ messages, tools, signal });
    }
    return readChatStream(res.body, onDelta, this.apiKey);
  }
}

/**
 * Parse an OpenAI-compatible SSE stream body into { content, toolCalls }.
 * Exported for tests. Tool-call deltas are assembled by index.
 */
export async function readChatStream(body, onDelta, apiKey = '') {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  const toolCallsByIndex = new Map();

  const handlePayload = (payload) => {
    if (payload === '[DONE]') return;
    let data;
    try {
      data = JSON.parse(payload);
    } catch {
      return; // tolerate keep-alive / partial lines
    }
    if (data?.error) {
      const summary = extractErrorSummary(
        typeof data.error === 'string' ? data.error : JSON.stringify(data.error),
        apiKey,
      );
      throw new LLMError(`LLM router returned an error: ${summary}`);
    }
    const delta = data.choices?.[0]?.delta;
    if (!delta) return;
    if (delta.content) {
      content += delta.content;
      onDelta?.({ contentDelta: delta.content });
    }
    for (const tc of delta.tool_calls ?? []) {
      const index = tc.index ?? 0;
      const existing = toolCallsByIndex.get(index) ?? { id: '', name: '', argumentsText: '' };
      if (tc.id) existing.id = tc.id;
      if (tc.function?.name) existing.name += tc.function.name;
      if (tc.function?.arguments) existing.argumentsText += tc.function.arguments;
      toolCallsByIndex.set(index, existing);
      onDelta?.({ toolCallDelta: { index, name: existing.name } });
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line.startsWith('data:')) handlePayload(line.slice(5).trim());
    }
  }
  buffer += decoder.decode();
  const tail = buffer.trim();
  if (tail.startsWith('data:')) handlePayload(tail.slice(5).trim());

  const toolCalls = [...toolCallsByIndex.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, tc]) => ({
      id: tc.id || `call-${tc.name}`,
      name: tc.name,
      arguments: safeParse(tc.argumentsText),
    }));
  return { content: content || null, toolCalls };
}

function safeParse(text) {
  try {
    return JSON.parse(text ?? '{}');
  } catch {
    return {};
  }
}
