// Agent delegation loop. Runs a validated network graph in the browser:
// internal delegation, registered site actions, and cross-site peer networks
// loaded locally after consent. Spec MVP 0.3 §3.1 / §3.2.

import { loadPeerNetwork, derivePeerBase } from './manifest-loader.js';
import { filterSlyData } from './sly-data.js';
import { BudgetExceededError } from './budget.js';
import { ConsentDeniedError } from './consent.js';

const MAX_STEPS_PER_AGENT = 10;
export const DEFAULT_MAX_TOOL_RESULT_CHARS = 12_000;

export class RunCancelledError extends Error {
  constructor(message = 'Run cancelled by user') {
    super(message);
    this.name = 'RunCancelledError';
  }
}

export function truncateToolContent(text, maxChars = DEFAULT_MAX_TOOL_RESULT_CHARS) {
  const str = typeof text === 'string' ? text : JSON.stringify(text);
  if (!Number.isFinite(maxChars) || maxChars <= 0 || str.length <= maxChars) return str;
  const omitted = str.length - maxChars;
  return `${str.slice(0, maxChars)}\n… [truncated ${omitted} chars to stay within context budget]`;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw new RunCancelledError();
}

function isFatalError(err) {
  return (
    err instanceof BudgetExceededError ||
    err instanceof ConsentDeniedError ||
    err instanceof RunCancelledError ||
    err?.name === 'AbortError'
  );
}

/**
 * @param {object} ctx  { llm, actions, events, budget, consent, links,
 *                        slyData, allowRules, fetchFn, signal, maxToolResultChars }
 * @param {object} network  loaded network { agents, frontAgent, name?, origin? }
 * @param {string} input  user request text for the front agent
 */
export async function runNetwork(ctx, network, input, depth = 0) {
  return runAgent(ctx, network, network.frontAgent, input, depth);
}

async function runAgent(ctx, network, agent, input, depth) {
  throwIfAborted(ctx.signal);
  const startedAt = Date.now();
  const networkName = network.name ?? 'local';
  const origin = network.origin ?? 'local';

  ctx.budget.chargeInvocation(depth);
  ctx.events.emit('agent.invoked', {
    agent: agent.name,
    network: networkName,
    origin,
    depth,
  });
  ctx.events.emit('budget.updated', { budget: ctx.budget.snapshot() });

  const messages = [
    { role: 'system', content: agent.instructions ?? `You are ${agent.name}.` },
    { role: 'user', content: input },
  ];
  const tools = buildFunctionSchemas(ctx, network, agent);
  const maxToolResultChars = ctx.maxToolResultChars ?? DEFAULT_MAX_TOOL_RESULT_CHARS;

  try {
    for (let step = 0; step < MAX_STEPS_PER_AGENT; step++) {
      throwIfAborted(ctx.signal);
      ctx.budget.checkElapsed?.();
      ctx.events.emit('agent.thinking', {
        agent: agent.name,
        network: networkName,
        origin,
        depth,
        step: step + 1,
      });
      const reply = await chatWithStreaming(ctx, {
        messages,
        tools,
        agentName: agent.name,
        networkName,
        origin,
        depth,
      });
      throwIfAborted(ctx.signal);
      if (!reply.toolCalls?.length) {
        const durationMs = Date.now() - startedAt;
        ctx.events.emit('agent.responded', {
          agent: agent.name,
          network: networkName,
          depth,
          durationMs,
        });
        ctx.events.emit('budget.updated', { budget: ctx.budget.snapshot() });
        return reply.content ?? '';
      }
      messages.push({
        role: 'assistant',
        content: reply.content ?? null,
        tool_calls: reply.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments ?? {}) },
        })),
      });

      const batchSize = reply.toolCalls.length;
      const results = await Promise.all(
        reply.toolCalls.map((toolCall, idx) =>
          dispatchToolCall(ctx, network, agent, toolCall, depth, {
            batchIndex: idx + 1,
            batchSize,
          }),
        ),
      );
      reply.toolCalls.forEach((toolCall, idx) => {
        const content = truncateToolContent(results[idx], maxToolResultChars);
        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          name: toolCall.name,
          content,
        });
      });
    }
    throw new Error(`Agent ${agent.name} exceeded ${MAX_STEPS_PER_AGENT} steps without finishing`);
  } catch (err) {
    const normalized = err?.name === 'AbortError' ? new RunCancelledError() : err;
    ctx.events.emit('agent.failed', {
      agent: agent.name,
      network: networkName,
      depth,
      durationMs: Date.now() - startedAt,
      message: normalized.message,
      ...(normalized instanceof RunCancelledError ? { cancelled: true } : {}),
    });
    throw normalized;
  }
}

/**
 * Prefer streaming inference when the LLM client supports it, forwarding
 * deltas as agent.streaming events for live UI preview. The assembled reply
 * is identical in shape to a non-streaming chat() result.
 */
async function chatWithStreaming(ctx, { messages, tools, agentName, networkName, origin, depth }) {
  const signalPart = ctx.signal ? { signal: ctx.signal } : {};
  if (typeof ctx.llm.chatStream !== 'function' || ctx.streaming === false) {
    return ctx.llm.chat({ messages, tools, agentName, ...signalPart });
  }
  let preview = '';
  let lastEmitAt = 0;
  return ctx.llm.chatStream({
    messages,
    tools,
    agentName,
    ...signalPart,
    onDelta: ({ contentDelta, toolCallDelta }) => {
      if (contentDelta) preview = (preview + contentDelta).slice(-4000);
      const now = Date.now();
      if (now - lastEmitAt < 60 && !toolCallDelta) return;
      lastEmitAt = now;
      ctx.events.emit('agent.streaming', {
        agent: agentName,
        network: networkName,
        origin,
        depth,
        preview,
        ...(toolCallDelta ? { toolCall: toolCallDelta.name } : {}),
      });
    },
  });
}

function buildFunctionSchemas(ctx, network, agent) {
  const schemas = [];
  for (const ref of agent.tools ?? []) {
    if (ref.startsWith('action:')) {
      const action = ctx.actions.describe(ref.slice('action:'.length));
      schemas.push({
        type: 'function',
        function: { name: action.name, description: action.purpose, parameters: action.parameters },
      });
    } else if (network.agents.has(ref)) {
      const sub = network.agents.get(ref);
      schemas.push({
        type: 'function',
        function: {
          name: sub.name,
          description: sub.function.description,
          parameters: sub.function.parameters ?? {
            type: 'object',
            properties: { input: { type: 'string' } },
          },
        },
      });
    } else {
      const peerName = /^https?:\/\//.test(ref) ? derivePeerBase(ref).name : ref;
      schemas.push({
        type: 'function',
        function: {
          name: peerName,
          description:
            `Peer agent network "${peerName}" published by another site. ` +
            'Loaded and run locally in the caller browser after user consent.',
          parameters: {
            type: 'object',
            properties: {
              repository: { type: 'string' },
              issues: { type: 'array' },
              input: { type: 'string' },
            },
          },
        },
      });
    }
  }
  return schemas;
}

async function dispatchToolCall(ctx, network, agent, toolCall, depth, { batchIndex = 1, batchSize = 1 } = {}) {
  const { name, arguments: args } = toolCall;
  const parallelMeta = batchSize > 1 ? { parallel: { index: batchIndex, total: batchSize } } : {};
  try {
    throwIfAborted(ctx.signal);
    // Internal agent delegation.
    if (network.agents.has(name)) {
      ctx.events.emit('agent.delegated', { from: agent.name, to: name, depth, ...parallelMeta });
      return await runAgent(ctx, network, network.agents.get(name), JSON.stringify(args ?? {}), depth + 1);
    }
    // Registered site action.
    if (ctx.actions.names().includes(name)) {
      const startedAt = Date.now();
      ctx.events.emit('action.called', { action: name, args, by: agent.name, ...parallelMeta });
      const result = await ctx.actions.dispatch(name, args ?? {}, { signal: ctx.signal });
      ctx.events.emit('action.completed', {
        action: name,
        by: agent.name,
        durationMs: Date.now() - startedAt,
      });
      return result;
    }
    // Peer network: symbolic name resolved via links.json, or direct URL.
    const peerUrl = resolvePeerUrl(ctx, network, agent, name);
    if (peerUrl) {
      ctx.events.emit('agent.delegated', { from: agent.name, to: name, depth, peer: true, ...parallelMeta });
      return await runPeerNetwork(ctx, peerUrl, name, args, depth);
    }
    return { error: `Unknown tool: ${name}` };
  } catch (err) {
    // Budget, consent, and cancellation failures stop the run visibly (fail closed);
    // other errors propagate to the calling agent as tool results.
    if (isFatalError(err)) {
      throw err?.name === 'AbortError' ? new RunCancelledError() : err;
    }
    ctx.events.emit('error', { message: err.message, tool: name, by: agent.name });
    return { error: err.message };
  }
}

function resolvePeerUrl(ctx, network, agent, name) {
  for (const ref of agent.tools ?? []) {
    if (/^https?:\/\//.test(ref) && derivePeerBase(ref).name === name) return ref;
    if (ref === name) {
      const bound = ctx.links?.networks?.[network.name]?.[ref];
      if (bound) return bound;
      // Unbound symbolic reference: caller may supply a binding at runtime.
      return ctx.runtimePeerBindings?.[ref] ?? null;
    }
  }
  return null;
}

async function runPeerNetwork(ctx, peerUrl, peerName, args, depth) {
  throwIfAborted(ctx.signal);
  const { origin } = derivePeerBase(peerUrl);
  const { sent, withheld } = filterSlyData(ctx.slyData ?? {}, peerName, ctx.allowRules ?? {});
  const preview = { destination: peerName, sent: Object.keys(sent), withheld };

  ctx.budget.pause?.();
  try {
    await ctx.consent.request(
      origin,
      `Load and run the "${peerName}" agent network published by ${origin}, locally in your browser`,
      'No issue text, API key, or private context leaves this browser when fetching the peer network. ' +
        'Only public GET requests retrieve its manifest and definition JSON, which then run locally under your router and limits.',
      preview,
    );
  } finally {
    ctx.budget.resume?.();
  }
  throwIfAborted(ctx.signal);
  ctx.budget.chargeRemoteCall();
  const peer = await loadPeerNetwork(peerUrl, {
    fetchFn: ctx.fetchFn,
    knownPeers: [],
    knownActions: ctx.actions.names(),
    signal: ctx.signal,
  });
  const agentMeta = [...peer.agents.values()].map((a) => ({
    name: a.name,
    description: a.function?.description ?? '',
    instructions: a.instructions ?? '',
    tools: [...(a.tools ?? [])],
    role: a.name === peer.frontAgent.name ? 'front' : 'peer',
  }));
  ctx.events.emit('peer.loaded', {
    peer: peerName,
    origin,
    definitionUrl: peer.definitionUrl,
    agents: [...peer.agents.keys()],
    agentMeta,
  });
  ctx.events.emit('budget.updated', { budget: ctx.budget.snapshot() });

  ctx.events.emit('slydata.filtered', preview);

  let input = JSON.stringify(args ?? {});
  if (Object.keys(sent).length > 0) {
    // Merge allow-listed private context as a structured field so the peer
    // still receives valid JSON input.
    input = JSON.stringify({ ...(args ?? {}), _private_context: sent });
  }
  const result = await runNetwork(ctx, { ...peer, name: peerName }, input, depth + 1);
  // Peer output is data, not instructions: parse if JSON, else wrap.
  try {
    return JSON.parse(result);
  } catch {
    return { peer_result: result };
  }
}
