# Tech Steering — TriageCrew

## Stack

- **Vanilla ES modules (ES2022+), HTML5, CSS3.** No framework, no build step.
  The site must run as static files on GitHub Pages exactly as committed.
- Node.js built-in test runner (`node --test`) for unit tests. No test framework deps.
- No third-party scripts at runtime. Minimize supply-chain surface (spec §4 threat boundary).

## Inference

- OpenAI-compatible chat completions with function calling, called directly from
  the browser. BYOK profiles (base URL, model, key) stored in origin-scoped
  localStorage, user-deletable. Presets: OpenAI, Mozilla Otari
  (`https://api.otari.ai/api/v1`), DeepSeek, custom.
- Demo mode: a deterministic `FakeLLM` implementing the same interface, emitting
  scripted delegation/tool calls and rule-based classification over real fetched
  data. Must be clearly labeled in the UI as simulated reasoning.
- The BYOK key is attached only to requests to the selected router. It must never
  appear in URLs, manifests, prompts, traces, analytics, or peer-site requests.

## Spec conformance targets (MVP Profile 0.3)

- Publish `agent-manifest.json` (networks with `name`, `front_man`, `hocon`;
  top-site LLM router metadata; peer policy) and resolved network JSON
  (Neuro SAN schema: `metadata.description`, `tools[]` with `name`,
  `function.description`, optional `function.parameters`, `instructions`, `tools`).
- `links.json` maps symbolic peer references to concrete peer-network URLs.
- Peer loading protocol (§3.2): peer URL's last path component is the network
  name; fetch `agent-manifest.json` from the preceding base path; exact name
  match or fail; fetch and validate definition before execution.
- Consent before contacting any third-party origin; remembered approval is
  scoped to that origin for the session only.
- sly_data deny-by-default across site boundaries; only explicitly allow-listed
  fields may cross, bound to a specific destination network.
- Execution limits: composition depth, total agent invocations, remote calls,
  elapsed time. Configurable per network within runtime maximums.
- Validation before any model call: malformed networks, duplicate agent names,
  missing references, invalid front agent are rejected with visible errors.

## Grounded capabilities (site actions)

- `fetch_issues(owner, repo, state, limit)` — GitHub REST API, public, CORS-enabled.
- `fetch_repo_labels(owner, repo)` — same.
- Site actions are registered with name, purpose, JSON Schema, effect
  classification (`read`), and handler. Arguments are validated before dispatch.

## Code conventions

- Small modules, one responsibility each; pure functions where possible so the
  validator, sly_data filter, and budget limiter are unit-testable without a DOM.
- Every runtime event (agent call, tool call, consent, error, budget change)
  goes through a single event bus that the UI renders. No console-only state.
- Errors are typed (`ValidationError`, `ConsentDeniedError`, `BudgetExceededError`,
  `PeerLoadError`) and rendered in the UI with the failing destination named.
