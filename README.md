# TriageCrew

**An open agentic website for OSS maintainers** — issue triage by a portable
agent network running in your browser, with cross-site security review.

Built for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/),
conforming to the [Minimum Viable Specification for a Worldwide Agentic Web
(MVP Profile 0.3)](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md).

**Live site:** https://johnars0120.github.io/triagecrew/

## What it does

Enter any public GitHub repository. A front agent fetches real issues through a
registered site action and delegates to classifier, prioritizer, and
reply-drafter agents. When an issue looks security-related, the coordinator
proposes loading the `security_review` network published by a
[second site](https://github.com/Johnars0120/triagecrew-security); after you
approve the exact origin, that network is fetched, validated, and run locally
in your browser under your router and your execution limits.

The UI makes everything observable: agent graph, message timeline, consent
decisions, exactly which private-context fields crossed the site boundary
(deny-by-default), and the execution budget. A built-in self-test panel
demonstrates the failure modes: invalid network, composition cycle,
over-budget request, denied origin.

- **Demo mode** (default): deterministic simulated reasoning over real GitHub
  data. No key required; clearly labeled.
- **BYOK mode**: any OpenAI-compatible router (OpenAI, Mozilla Otari, DeepSeek,
  custom). Your key stays in this browser's localStorage and is sent only to
  your chosen router.
- **Interoperability**: paste any peer-network URL to load and run another
  agentic website's network locally, under the same consent rules.

## Published artifacts

| File | Purpose |
|---|---|
| [`agent-manifest.json`](agent-manifest.json) | Networks index: name, front agent, definition location, router metadata, peer policy |
| [`networks/maintainer_triage.network.json`](networks/maintainer_triage.network.json) | Resolved network definition (Neuro SAN JSON schema) |
| [`links.json`](links.json) | Symbolic peer bindings (`security_review` → peer site URL) |

## Architecture

Vanilla ES modules, no build step, static hosting. Networks are data-only JSON;
the runtime (`runtime/`) is framework-free:

- `manifest-loader.js` — peer URL derivation, exact-name matching, definition fetch + validation
- `validator.js` — schema, references, front-agent, cycle checks (before any model call)
- `agent-loop.js` — delegation loop, function-calling dispatch, peer composition
- `consent.js` — per-origin session consent before contacting third parties
- `sly-data.js` — private-context filter, deny-by-default per destination
- `budget.js` — depth / invocation / remote-call / elapsed-time limits
- `site-actions.js` — grounded capabilities (GitHub REST API, read-only)
- `fake-llm.js` / `llm-client.js` — demo inference / BYOK OpenAI-compatible client

Unit tests (Node built-in runner): `node --test tests/`

## Spec mapping (MVP Profile 0.3)

- §2 Common representation — Neuro SAN JSON network definitions, manifest, links.json
- §3 Browser execution — JS runtime, peer loading protocol, consent, execution limits
- §4 Pluggable inference — demo default + BYOK, key handling rules
- §5 Security & privacy — untrusted peer instructions, sly_data by exception, fail closed
- §6 Interoperability checks — demonstrated in-page, including the self-test panel

## Publish your own network

1. Write a network definition (copy `networks/maintainer_triage.network.json` as a template).
2. Publish `agent-manifest.json` next to it on any HTTPS static host with CORS.
3. Your peer-network URL is `https://your-host/path/<network_name>` — paste it
   into TriageCrew's "Load any agentic website" box to compose it.

## Development

Built spec-first with Kiro; steering and specs live in [`.kiro/`](.kiro/).
No dependencies. Serve the folder with any static server, or open `index.html`
through a local server (ES modules require http/https).
