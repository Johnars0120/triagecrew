// Network definition validation. Spec MVP 0.3 §3.1 "Parse and validate":
// reject malformed networks, duplicate or missing agent references, an invalid
// front agent, and unsupported executable definitions before any model call.

export class ValidationError extends Error {
  constructor(problems) {
    super(`Invalid agent network: ${problems.join('; ')}`);
    this.name = 'ValidationError';
    this.problems = problems;
  }
}

/**
 * Validate a resolved network definition (Neuro SAN JSON serialization).
 * @param {object} network  parsed network JSON
 * @param {object} [opts]
 * @param {string} [opts.frontMan]  front agent name declared by the manifest
 * @param {string[]} [opts.knownPeers]  symbolic peer-network names (from links.json)
 * @param {string[]} [opts.knownActions]  registered site-action names (without "action:" prefix)
 * @returns {{ agents: Map<string, object>, frontAgent: object }}
 */
export function validateNetwork(network, opts = {}) {
  const problems = [];
  const knownPeers = new Set(opts.knownPeers ?? []);
  const knownActions = new Set(opts.knownActions ?? []);

  if (!network || typeof network !== 'object' || Array.isArray(network)) {
    throw new ValidationError(['network definition is not an object']);
  }
  if (!network.metadata?.description) {
    problems.push('metadata.description is missing');
  }
  if (!Array.isArray(network.tools) || network.tools.length === 0) {
    problems.push('tools must be a non-empty array of agent definitions');
    throw new ValidationError(problems);
  }

  const agents = new Map();
  for (const tool of network.tools) {
    if (!tool || typeof tool !== 'object') {
      problems.push('agent entry is not an object');
      continue;
    }
    if (typeof tool.name !== 'string' || tool.name.length === 0) {
      problems.push('agent is missing a name');
      continue;
    }
    if (agents.has(tool.name)) problems.push(`duplicate agent name: ${tool.name}`);
    if (!tool.function?.description) {
      problems.push(`agent ${tool.name} is missing function.description`);
    }
    if (tool.class || tool.module || tool.code) {
      problems.push(`agent ${tool.name} declares executable code, which this runtime does not support`);
    }
    agents.set(tool.name, tool);
  }

  const frontAgent = network.tools[0];
  if (opts.frontMan && frontAgent?.name !== opts.frontMan) {
    problems.push(
      `front agent mismatch: manifest declares "${opts.frontMan}" but first tool is "${frontAgent?.name}"`,
    );
  }

  // Reference resolution: every entry in an agent's tools must resolve to an
  // internal agent, a registered site action, a symbolic peer, or a peer URL.
  for (const tool of network.tools) {
    for (const ref of tool.tools ?? []) {
      if (typeof ref !== 'string') {
        // MCP descriptor objects are allowed by the spec but not executed by
        // this runtime; flag them so they fail closed instead of silently.
        problems.push(`agent ${tool.name} references an unsupported tool descriptor`);
        continue;
      }
      if (ref.startsWith('action:')) {
        if (!knownActions.has(ref.slice('action:'.length))) {
          problems.push(`agent ${tool.name} references unregistered site action: ${ref}`);
        }
      } else if (/^https?:\/\//.test(ref)) {
        // Direct peer-network URL: allowed, resolved at load time.
      } else if (!agents.has(ref) && !knownPeers.has(ref)) {
        problems.push(`agent ${tool.name} references unknown agent or peer: ${ref}`);
      }
    }
  }

  // Static delegation-cycle detection over internal agents.
  const cycle = findCycle(agents);
  if (cycle) problems.push(`delegation cycle detected: ${cycle.join(' -> ')}`);

  if (problems.length > 0) throw new ValidationError(problems);
  return { agents, frontAgent };
}

function findCycle(agents) {
  const WHITE = 0, GRAY = 1, BLACK = 2;
  const color = new Map([...agents.keys()].map((k) => [k, WHITE]));
  const stack = [];

  const visit = (name) => {
    color.set(name, GRAY);
    stack.push(name);
    for (const ref of agents.get(name)?.tools ?? []) {
      if (!agents.has(ref)) continue;
      if (color.get(ref) === GRAY) {
        return [...stack.slice(stack.indexOf(ref)), ref];
      }
      if (color.get(ref) === WHITE) {
        const found = visit(ref);
        if (found) return found;
      }
    }
    stack.pop();
    color.set(name, BLACK);
    return null;
  };

  for (const name of agents.keys()) {
    if (color.get(name) === WHITE) {
      const found = visit(name);
      if (found) return found;
    }
  }
  return null;
}
