# Structure Steering — TriageCrew

## Site A repo (`triagecrew`) — main site

```
triagecrew/
├── index.html                  # app shell
├── agent-manifest.json         # published networks index (spec §3.3)
├── links.json                  # symbolic peer bindings (spec §3.3)
├── networks/
│   └── maintainer_triage.network.json   # resolved network definition
├── runtime/
│   ├── manifest-loader.js      # fetch + validate manifest & network definitions
│   ├── validator.js            # network schema validation (pure, tested)
│   ├── agent-loop.js           # delegation loop, function-calling dispatch
│   ├── llm-client.js           # OpenAI-compatible client (BYOK)
│   ├── fake-llm.js             # deterministic demo-mode inference
│   ├── consent.js              # third-party origin consent manager
│   ├── sly-data.js             # private-context filter (pure, tested)
│   ├── budget.js               # execution limits (pure, tested)
│   ├── site-actions.js         # registered grounded capabilities (GitHub API)
│   └── events.js               # single event bus for UI observability
├── ui/
│   ├── app.js                  # wiring
│   ├── graph.js                # agent network graph rendering
│   ├── timeline.js             # message / consent / error timeline
│   ├── settings.js             # BYOK profile UI
│   └── styles.css
├── tests/
│   ├── validator.test.js
│   ├── sly-data.test.js
│   ├── budget.test.js
│   └── manifest-loader.test.js
├── .kiro/                      # steering + specs (this pack)
└── README.md
```

## Site B repo (`triagecrew-security`) — peer site

```
triagecrew-security/
├── index.html                  # minimal landing page explaining the network
├── agent-manifest.json
├── networks/
│   └── security_review.network.json
└── README.md
```

Site B publishes data only — no runtime of its own is required. Its agents run
in Site A's browser when loaded as a peer. (Optional: reuse Site A's runtime
files so Site B is also independently runnable.)

## Naming

- Networks: `maintainer_triage`, `security_review` (snake_case, URL-safe;
  the network name is the last path component of its peer URL).
- Agents: snake_case (`triage_coordinator`, `issue_classifier`, ...).
- The front agent is the first entry in the network's `tools` array and is also
  named by `front_man` in the manifest; both must agree (validator enforces).
