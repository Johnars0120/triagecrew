// OpenAI-compatible LLM client (BYOK). The key is attached only to requests
// to the user-selected router and never appears in URLs, prompts, or traces.
// Spec MVP 0.3 §4.

export class LLMError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LLMError';
  }
}

export const ROUTER_PRESETS = {
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  otari: { label: 'Mozilla Otari', baseUrl: 'https://api.otari.ai/api/v1', model: '' },
  deepseek: { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  custom: { label: 'Custom (OpenAI-compatible)', baseUrl: '', model: '' },
};

export class OpenAICompatibleLLM {
  constructor({ baseUrl, model, apiKey, fetchFn = fetch }) {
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
   * @param {{messages: object[], tools?: object[]}} req
   * @returns {Promise<{content: string|null, toolCalls: {id: string, name: string, arguments: object}[]}>}
   */
  async chat({ messages, tools }) {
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
      });
    } catch (err) {
      throw new LLMError(`Could not reach LLM router at ${this.baseUrl}: ${err.message}`);
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new LLMError(`LLM router returned HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
    }
    const data = await res.json();
    const message = data.choices?.[0]?.message;
    if (!message) throw new LLMError('LLM router returned no choices');
    const toolCalls = (message.tool_calls ?? []).map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      arguments: safeParse(tc.function.arguments),
    }));
    return { content: message.content ?? null, toolCalls };
  }
}

function safeParse(text) {
  try {
    return JSON.parse(text ?? '{}');
  } catch {
    return {};
  }
}
