# Design — TriageCrew

## Architecture

Static site, vanilla ES modules, no build step. Four layers:

1. **Published artifacts** (data only): `agent-manifest.json`, `links.json`,
   `networks/*.network.json`. These are the interoperability surface.
2. **Runtime** (`runtime/`): manifest loader, validator, agent loop, LLM client,
   FakeLLM, consent manager, sly-data filter, budget limiter, site actions,
   event bus. Framework-free; pure modules where possible.
3. **UI** (`ui/`): graph, timeline, settings, consent dialog, self-test panel.
   Renders exclusively from event-bus events + runtime state snapshots.
4. **Peer site** (separate repo): manifest + `security_review` network JSON only.

## Published artifact formats

### agent-manifest.json (Site A)

```json
{
  "version": 1,
  "site": { "name": "TriageCrew", "description": "Open agentic triage for OSS maintainers" },
  "llm_router": {
    "default": { "mode": "demo" },
    "byok": { "protocol": "openai-compatible", "presets": ["openai", "otari", "deepseek", "custom"] }
  },
  "peer_policy": { "consent": "per-origin-session", "allowed_origins": [] },
  "networks": [
    {
      "name": "maintainer_triage",
      "front_man": "triage_coordinator",
      "hocon": "networks/maintainer_triage.network.json",
      "description": "Classify, prioritize, and draft replies for GitHub issues; escalates security issues to a peer network."
    }
  ]
}
```

### Network definition (Neuro SAN JSON serialization)

Front agent first in `tools`. Internal agents referenced by name; the peer
network referenced symbolically as `security_review` (resolved via links.json);
site actions referenced by registered name with `action:` prefix to distinguish
them from agents (runtime translates both into function schemas).

```json
{
  "metadata": { "description": "Maintainer issue triage network" },
  "tools": [
    {
      "name": "triage_coordinator",
      "function": { "description": "Coordinates issue triage for a GitHub repository" },
      "instructions": "Fetch issues first. Delegate classification, then prioritization, then reply drafting. If any issue is classified security, delegate it to security_review. Compile the final report; never invent issue data.",
      "tools": ["action:fetch_issues", "issue_classifier", "priority_scorer", "reply_drafter", "security_review"]
    },
    {
      "name": "issue_classifier",
      "function": {
        "description": "Classifies issues as bug / feature / question / docs / security",
        "parameters": { "type": "object", "properties": { "issues": { "type": "array" } }, "required": ["issues"] }
      },
      "instructions": "Classify each issue. Flag anything touching auth, tokens, injection, XSS, dependencies with CVEs as security.",
      "tools": []
    }
  ]
}
```

(Same pattern for `priority_scorer`, `reply_drafter`; Site B mirrors this with
`security_reviewer` front, `vuln_pattern_scanner`, `dependency_auditor`, and an
`action:fetch_repo_file` site action registered by the caller runtime — note in
README that caller-registered actions are how a data-only peer network grounds
itself without shipping code.)

### links.json

```json
{
  "version": 1,
  "networks": {
    "maintainer_triage": {
      "security_review": "https://johnars0120.github.io/triagecrew-security/security_review"
    }
  }
}
```

Peer URL convention (spec §3.2): last path component = network name; manifest
fetched from preceding base (`https://johnars0120.github.io/triagecrew-security/agent-manifest.json`).

## Runtime design

- **Manifest loader**: `loadPeerNetwork(url)` → derive base + name → consent check
  → fetch manifest → exact name match (else `PeerLoadError`) → resolve `hocon`
  against base → fetch definition → validate → return network object.
  Same-origin local network loads through the same code path (no consent needed
  for own origin).
- **Validator** (pure): schema shape, unique names, all `tools` references
  resolve to agents / `action:` entries / symbolic peer names, front agent is
  first tool and matches manifest `front_man`, instructions present for LLM
  agents, no executable definitions.
- **Agent loop**: recursive delegation with explicit stack; each agent gets a
  system prompt from `instructions`, function schemas built from its `tools`;
  tool results (sub-agent answers, action results, peer results) return as
  structured messages. History bounded per agent (last N messages + summary slot).
- **LLM client**: `POST {baseUrl}/chat/completions`, OpenAI function-calling
  shape; streaming optional (nice-to-have; non-streaming acceptable for v1).
- **FakeLLM**: same interface; deterministic state machine keyed by agent name
  and call count; classification by keyword rules over real issue text;
  emits the same event shapes as real runs. Scenario must include at least one
  security escalation when the repo has a security-looking issue; provide a
  bundled sample repo suggestion list including one with such an issue, plus a
  "load sample data" fallback if GitHub API rate-limits (unauthenticated: 60/hr/IP).
- **Consent manager**: `requestConsent(origin, purpose)` → dialog → session-scoped
  memory per origin; denial throws `ConsentDeniedError`, recorded in timeline.
- **Sly-data filter** (pure): `filterForDestination(slyData, destinationNetwork, allowRules)`
  returns `{sent, withheld}`; default allow-list empty. BYOK key and GitHub
  token are never in sly_data at all (held by llm-client / site-actions only) —
  defense in depth; panel still displays the boundary.
- **Budget limiter** (pure): counters for depth, invocations, remote calls,
  deadline timestamp; `charge(kind)` throws `BudgetExceededError` on breach.
  Defaults: depth 4, invocations 40, remote calls 6, elapsed 120s.
- **Event bus**: typed events `run.started`, `agent.invoked`, `agent.responded`,
  `action.called`, `consent.requested/granted/denied`, `peer.loaded`,
  `budget.updated`, `error`, `run.finished`. UI subscribes; timeline is a pure
  render of the event log (exportable as JSON — nice for judges).

## UI design

Single page, three columns on desktop (stacked on mobile):
- Left: input (repo `owner/name`, sample chips), mode indicator + BYOK settings,
  Run button, budget meter, self-test panel.
- Center: agent graph (SVG; nodes = agents, edges = delegation; peer network in
  a dashed boundary labeled with its origin), final report below.
- Right: timeline (events with timestamps), private-context panel, consent log.
Consent dialog is modal, names origin + purpose + what will be sent.
Visual style: clean dev-tool aesthetic, dark slate + one accent; no framework CSS.

## Security notes

- Peer instructions are untrusted input: runtime wraps peer results as data,
  never as system instructions for caller agents; coordinator instructions say so.
- No third-party scripts; CSP meta tag restricting connect-src to GitHub API,
  configured router, and user-approved peer origins (note: dynamic router origins
  mean CSP must be permissive for https connect; document the tradeoff in README).
- Keys in localStorage only, deletable, never logged.

## Testing

`node --test tests/` — validator (valid/invalid fixtures incl. cycle and missing
ref), sly-data (deny-by-default, allow-list), budget (each limit), manifest
loader (base derivation, exact-match failure) with fetch stubbed.
