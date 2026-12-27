# Product Steering — TriageCrew

## What this is

TriageCrew is an open agentic website for open-source maintainers, built for the
Open Agentic Web Challenge. It conforms to the MVP Profile 0.3 specification
(https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md).

A maintainer enters a GitHub repository. The front agent fetches real issues via a
registered site action, delegates classification, prioritization, and reply drafting
to internal agents, and — for security-looking issues, after explicit user consent —
loads a `security_review` agent network published by a second site and runs it
locally in the caller's browser.

## Product principles

1. **Works with zero setup.** A deterministic Demo mode runs the full flow without
   any API key (simulated reasoning, real GitHub data), clearly labeled. BYOK with
   any OpenAI-compatible endpoint unlocks real LLM reasoning.
2. **Everything observable.** Agent graph, message timeline, consent log, private
   context panel, and execution budget are always visible. No black box.
3. **Trust boundaries are features, not fine print.** Consent before contacting a
   peer origin; private context (sly_data) deny-by-default across sites; the UI
   proves what the peer did and did not receive.
4. **Portable by construction.** Networks are data-only JSON (Neuro SAN schema).
   The runtime accepts any peer-network URL, including other entrants' sites.
5. **Fail closed, visibly.** Invalid networks, cycles, over-budget runs, and denied
   origins stop with clear errors, never silent partial success.

## Audience

Primary: open-source maintainers drowning in issue triage. Secondary: developers
evaluating the open agentic web model — the runtime and manifest format are meant
to be copied.

## Non-goals

- No server, no accounts, no database. Static hosting only.
- No write actions on GitHub (no posting comments/labels) in v1 — read-only grounding.
- No coded-tool bundles; declarative networks only.
- Not a general chatbot. One job: issue triage with cross-site security review.
