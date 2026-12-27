# Requirements — TriageCrew

Conformance target: MVP Profile 0.3, especially the §6 interoperability checks.
Each requirement lists acceptance criteria that must be demonstrable in the browser.

## R1. Publish a conforming agent site

- Site A serves `agent-manifest.json` listing network `maintainer_triage` with
  `name`, `front_man`, `hocon`, plus top-site LLM router metadata and peer policy.
- `networks/maintainer_triage.network.json` is a resolved, data-only Neuro SAN
  definition: `metadata.description`, at least 4 agents (front + 3 internal),
  each with unique `name`, `function.description`, `instructions`, and `tools`.
- `links.json` binds symbolic reference `security_review` to Site B's peer URL.
- Site B serves its own `agent-manifest.json` + `security_review` network
  (front + at least 2 internal agents).
- Acceptance: both manifests and definitions fetch successfully as public GETs;
  no build step; files work from GitHub Pages as committed.

## R2. Browser runtime executes the network

- Runtime loads the manifest, validates the network, and runs the front agent
  entirely in JavaScript in the page.
- Supports agent-to-agent delegation via function calling, structured tool
  results returned to the parent agent, bounded conversation history, and
  error propagation (a failing sub-agent surfaces as a tool error, not a crash).
- Acceptance: entering a repo and pressing Run produces a complete triage report
  with visible delegation steps in the timeline.

## R3. Grounded capability via registered site action

- `fetch_issues` and `fetch_repo_labels` are registered site actions with name,
  purpose, JSON Schema, effect `read`, and handler; arguments validated pre-dispatch.
- Data comes from the real GitHub REST API; the report cites real issue numbers/titles.
- Acceptance: triage of a real public repo shows its actual open issues; a
  nonexistent repo yields a clear, named error.

## R4. Pluggable inference: Demo mode + BYOK

- With no key configured, Demo mode runs the full flow deterministically
  (simulated reasoning over real fetched data) and is labeled as such.
- BYOK settings UI: base URL, model, key; presets for OpenAI, Otari, DeepSeek,
  custom. Profiles persist in localStorage and are user-deletable.
- A missing key in BYOK mode stops the model call with a clear setup error.
- Acceptance: same repo triaged in Demo mode and in BYOK mode; key never appears
  in the timeline, traces, or any non-router request (verifiable in devtools).

## R5. Cross-site peer loading with consent

- When triage detects a security-classified issue, the coordinator proposes
  loading `security_review` from Site B. Before any fetch to that origin, a
  consent dialog names the destination origin and purpose; denial stops the
  peer path and the report notes it.
- On approval: fetch Site B manifest from the derived base, exact-match the
  network name, fetch + validate the definition, run it locally with the
  caller's router and limits. Result returns through the normal tool-result path.
- Runtime also accepts a user-pasted arbitrary peer-network URL (interoperability
  with other agentic websites), under the same consent rules.
- Acceptance: full flow demoable end-to-end; denying consent is also demoable;
  a wrong network name in the URL fails closed with a visible error.

## R6. Private-context isolation (sly_data)

- Private context (BYOK key, optional GitHub token, user notes) is deny-by-default
  across site boundaries. Only fields explicitly allow-listed for the
  `security_review` destination may cross (v1: none except a non-sensitive
  `repo_full_name` if needed — decide in design, default none).
- UI private-context panel lists, per peer invocation, exactly which fields were
  sent and which were withheld.
- Acceptance: panel proves the peer received no key/token; unit tests cover the filter.

## R7. Execution limits and failure modes

- Enforced limits: composition depth, total agent invocations, remote (peer/MCP)
  calls, elapsed time. Breach stops the run with a visible, named error.
- Validator rejects, before any model call: malformed JSON, duplicate agent
  names, references to missing agents, front agent mismatch, unsupported
  executable definitions.
- A built-in "conformance self-test" panel runs four checks on demand:
  invalid network rejected; composition cycle stopped; over-budget request
  stopped; denied origin blocked — each showing pass/fail in the UI.
- Acceptance: all four self-tests pass in the deployed site.

## R8. Observability UI

- Agent graph (nodes highlight as agents activate, peer agents visually distinct),
  message timeline (delegations, tool calls, consent decisions, errors, receipts),
  budget meter, router/mode indicator (Demo vs BYOK + model name).
- Acceptance: a first-time visitor understands what happened without opening devtools.

## R9. Tests and docs

- Node unit tests for validator, sly-data filter, budget limiter, manifest loader
  (name matching, base derivation). `node --test` green.
- README explains the concept, how to run, how to publish your own network,
  and maps features to spec sections.
