# TriageCrew

**An open agentic website for OSS maintainers** — issue triage by a portable
agent network running in your browser, with cross-site security review.

Built for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/),
conforming to the [Minimum Viable Specification for a Worldwide Agentic Web
(MVP Profile 0.3)](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md).

**Live site:** https://johnars0120.github.io/triagecrew/

Deep-link examples:
- Pre-fill a repository: `https://johnars0120.github.io/triagecrew/?repo=mozilla-ai/otari`
- Pre-fill a peer-network URL (still requires your click and consent): `https://johnars0120.github.io/triagecrew/?peer=https://cdn.jsdelivr.net/gh/Johnars0120/triagecrew-security@main/security_review`

## What it does

Enter any public GitHub repository. A front agent (`triage_coordinator`) calls
registered read-only site actions (`fetch_issues` and `fetch_repo_labels` in
parallel) and delegates to `issue_classifier`, `priority_scorer`, and
`reply_drafter`. When an issue looks security-related, the coordinator proposes
loading the `security_review` network published by a
[second site](https://github.com/Johnars0120/triagecrew-security); after you
approve the exact origin (`https://cdn.jsdelivr.net`) with a field-level
`sly_data` preview, that network is fetched, validated, and run **locally in
your browser** under your router and your execution limits.

The UI makes everything observable without opening devtools:
- **Interactive Agent Network Graph** — local and peer networks in strictly
  separated zones, role sublabels, animated delegation flow, multi-node parallel
  highlighting, and click-to-inspect declarative `instructions` and `tools`.
- **Private Context Boundary (`sly_data`)** — surfaced above the fold, proving
  exactly which fields crossed the boundary and which were withheld
  (deny-by-default).
- **Live Timeline & Filters** — thinking/running indicators with elapsed time,
  category pills, collapsible sanitized details, and an `All` / `Boundary` toggle.
- **Execution Budget Meters & Cancel** — live progress bars for depth,
  invocations, remote calls, and elapsed time (300s default), plus an
  `AbortController`-backed **Stop** button.
- **Trust Receipt & Event Export** — concise post-run receipt strip (spec
  version, contacted origins, consent outcomes, `sly_data` summary, budget usage)
  included in the exported JSON event log.
- **6 Conformance Self-Tests** — invalid network rejection, composition cycle
  stop, over-budget stop, denied origin block, `sly_data` deny-by-default, and
  `fetch_repo_file` path traversal blocking.

Inference modes:
- **Demo mode** (default): deterministic simulated reasoning over real GitHub
  data (including parallel `fetch_issues` + `fetch_repo_labels` and parallel
  peer scanner + dependency audit). No API key required; clearly labeled.
- **BYOK mode**: any OpenAI-compatible router — presets include **OpenAI**,
  **Mozilla Otari**, **DeepSeek**, **Qwen (DashScope)**, **GLM (Zhipu)**,
  **Kimi (Moonshot)**, **SiliconFlow** (defaults to free `Qwen/Qwen3-8B`),
  **Doubao (Volcengine Ark)**, and **Custom**. Your key stays in origin-scoped
  `localStorage`, is attached only to requests to your selected router, and is
  redacted from formatted error messages.
- **Interoperability**: paste any peer-network URL in the *Load any agentic
  website* panel to fetch, validate, inspect `sly_data` rules, and run it
  locally under the same consent rules.

## Published artifacts

| File | Purpose |
|---|---|
| [`agent-manifest.json`](agent-manifest.json) | Networks index: name, front agent, definition location, router metadata, peer policy |
| [`networks/maintainer_triage.network.json`](networks/maintainer_triage.network.json) | Resolved network definition (Neuro SAN JSON schema) |
| [`links.json`](links.json) | Symbolic peer bindings (`security_review` → jsDelivr URL for true cross-origin composition) |

Why jsDelivr in `links.json`? Both `triagecrew` and `triagecrew-security` are
hosted under `johnars0120.github.io`, which would share the same browser origin.
Binding `security_review` to `https://cdn.jsdelivr.net/gh/Johnars0120/triagecrew-security@main/security_review`
exercises genuine cross-origin fetching and consent enforcement.

## Architecture

Vanilla ES modules, no build step, zero runtime dependencies, static GitHub
Pages hosting.

Runtime (`runtime/`):
- `manifest-loader.js` — peer URL derivation, exact-name matching, manifest + definition fetch with validation
- `validator.js` — schema, references, front-agent, executable-code, and cycle checks before any model call
- `agent-loop.js` — parallel function-calling dispatch, bounded tool-result history, `AbortSignal` cancellation, peer composition
- `consent.js` — per-origin session consent with concurrent same-origin deduplication and cross-origin dialog serialization
- `sly-data.js` — destination-bound, deny-by-default private-context filter
- `budget.js` — depth (4) / invocations (40) / remote calls (6) / elapsed time (300s) limits
- `receipt.js` — pure Trust Receipt summary builder for UI and JSON export
- `site-actions.js` — grounded read-only GitHub capabilities (`fetch_issues`, `fetch_repo_labels`, `fetch_repo_file` with `sanitizeRepoPath` traversal guard — caller-registered actions let data-only peer networks ground themselves without shipping code)
- `fake-llm.js` / `llm-client.js` — deterministic demo inference / BYOK OpenAI-compatible client with actionable HTTP 401/402/403/404/429/5xx hints

UI (`ui/`):
- `app.js`, `graph.js`, `timeline.js`, `settings.js`, `markdown.js` (XSS-safe renderer: escape-first, headings h1–h4, lists, tables, fenced/inline code, `http(s)`-only links), `styles.css`

Unit tests (Node built-in runner):

```bash
node --test tests/*.test.js
```

## Security & CSP tradeoff

- Peer network definitions are fetched with plain public GET requests; no issue
  text, API key, or private context leaves the browser during peer loading.
- Peer instructions and outputs are treated as untrusted data, never system
  instructions for caller agents.
- No third-party scripts run at runtime. Because BYOK supports arbitrary
  user-configured OpenAI-compatible router URLs and arbitrary peer-network
  origins, a strict static `connect-src` allow-list would block valid endpoints;
  TriageCrew compensates with explicit per-origin consent before any peer fetch,
  strict `escapeHtml`-first rendering, secret redaction, and path sanitization
  in `fetch_repo_file`.

## Spec mapping (MVP Profile 0.3)

- §2 Common representation — Neuro SAN JSON network definitions, `agent-manifest.json`, `links.json`
- §3 Browser execution — JS runtime, peer loading protocol, consent, execution limits, cancellation
- §4 Pluggable inference — demo default + BYOK presets, localStorage-only key handling
- §5 Security & privacy — untrusted peer handling, `sly_data` deny-by-default preview & panel, path traversal guard, fail closed
- §6 Interoperability checks — demonstrated in-page via the 6-item self-test panel and arbitrary peer URL loader

## Publish your own network

1. Write a network definition (copy `networks/maintainer_triage.network.json` as a template).
2. Publish `agent-manifest.json` next to it on any HTTPS static host with CORS.
3. Your peer-network URL is `https://your-host/path/<network_name>` — paste it
   into TriageCrew's *Load any agentic website* panel to compose it.

## Development

Built spec-first with Kiro; steering and specs live in [`.kiro/`](.kiro/).
Serve the folder with any static HTTP server (ES modules require http/https).
