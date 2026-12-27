// Deterministic demo-mode inference. Implements the same chat interface as
// the BYOK client, emitting scripted delegation/tool calls and rule-based
// analysis over real fetched data. Clearly labeled in the UI as simulated
// reasoning — it exists so the full protocol flow (including cross-site peer
// loading and consent) is demonstrable without an API key.

const SECURITY_WORDS = ['security', 'token', 'password', 'auth', 'xss', 'csrf', 'injection', 'secret', 'leak', 'vulnerab', 'cve', 'exploit', 'permission', 'session'];
const BUG_WORDS = ['crash', 'error', 'bug', 'broken', 'fails', 'failure', 'exception', 'segfault', 'regression', 'not working'];
const FEATURE_WORDS = ['feature', 'request', 'add support', 'dark mode', 'enhancement', 'please add', 'would be nice'];
const DOCS_WORDS = ['readme', 'documentation', 'docs', 'typo', 'outdated'];

function classify(issue) {
  const text = `${issue.title} ${issue.body ?? ''} ${(issue.labels ?? []).join(' ')}`.toLowerCase();
  const hit = (words) => words.find((w) => text.includes(w));
  let word;
  if ((word = hit(SECURITY_WORDS))) return { category: 'security', reason: `mentions "${word}"` };
  if ((word = hit(BUG_WORDS))) return { category: 'bug', reason: `mentions "${word}"` };
  if ((word = hit(DOCS_WORDS))) return { category: 'docs', reason: `mentions "${word}"` };
  if ((word = hit(FEATURE_WORDS))) return { category: 'feature', reason: `mentions "${word}"` };
  return { category: 'question', reason: 'no bug/feature/security signals; reads as a question' };
}

function toolResults(messages) {
  return messages
    .filter((m) => m.role === 'tool')
    .map((m) => ({ name: m.name, data: safeParse(m.content) }));
}

function safeParse(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function lastUserJson(messages) {
  const user = [...messages].reverse().find((m) => m.role === 'user');
  return safeParse(user?.content) ?? {};
}

function parseRepo(text) {
  const match = /([\w.-]+)\/([\w.-]+)/.exec(text ?? '');
  if (!match) return { owner: 'demo', repo: 'sample' };
  return { owner: match[1], repo: match[2].replace(/\.+$/, '') };
}

let callSeq = 0;
const call = (name, args) => ({
  content: null,
  toolCalls: [{ id: `demo-${++callSeq}`, name, arguments: args }],
});
const calls = (items) => ({
  content: null,
  toolCalls: items.map(([name, args]) => ({ id: `demo-${++callSeq}`, name, arguments: args })),
});
const answer = (content) => ({ content, toolCalls: [] });

export class FakeLLM {
  constructor() {
    this.mode = 'demo';
    this.model = 'demo-simulated';
  }

  async chat({ messages, agentName }) {
    switch (agentName) {
      case 'triage_coordinator': return this.#coordinator(messages);
      case 'issue_classifier': return this.#classifier(messages);
      case 'priority_scorer': return this.#scorer(messages);
      case 'reply_drafter': return this.#drafter(messages);
      case 'security_reviewer': return this.#securityReviewer(messages);
      case 'vuln_pattern_scanner': return this.#vulnScanner(messages);
      case 'dependency_auditor': return this.#dependencyAuditor(messages);
      default:
        return answer(
          `Demo mode simulates reasoning only for TriageCrew's own agents; ` +
          `"${agentName}" needs a BYOK key for real inference. The network was ` +
          `still fetched, validated, and executed locally under your limits.`,
        );
    }
  }

  /** Simulated streaming: emit the scripted answer in word chunks. */
  async chatStream({ messages, agentName, onDelta, signal }) {
    const reply = await this.chat({ messages, agentName });
    if (reply.content) {
      const chunks = reply.content.match(/\S+\s*/g) ?? [reply.content];
      for (const chunk of chunks) {
        if (signal?.aborted) {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          throw err;
        }
        onDelta?.({ contentDelta: chunk });
        await new Promise((resolve) => setTimeout(resolve, 4));
      }
    }
    for (const [index, tc] of (reply.toolCalls ?? []).entries()) {
      onDelta?.({ toolCallDelta: { index, name: tc.name } });
    }
    return reply;
  }

  #coordinator(messages) {
    const results = toolResults(messages);
    const byName = Object.fromEntries(results.map((r) => [r.name, r.data]));
    const userText = messages.find((m) => m.role === 'user')?.content ?? '';

    if (!byName.fetch_issues) {
      const { owner, repo } = parseRepo(userText);
      return calls([
        ['fetch_issues', { owner, repo, limit: 12 }],
        ['fetch_repo_labels', { owner, repo }],
      ]);
    }
    if (byName.fetch_issues.error) {
      return answer(
        `# Triage failed\n\nCould not fetch issues: ${byName.fetch_issues.error}\n\n` +
        'Check the repository name (owner/repo), or try the bundled `demo/sample` data.',
      );
    }
    const issues = byName.fetch_issues.issues ?? [];
    if (!byName.issue_classifier) return call('issue_classifier', { issues });

    const classified = mergeByNumber(issues, byName.issue_classifier);
    if (!byName.priority_scorer) return call('priority_scorer', { classified_issues: classified });

    const triaged = mergeByNumber(classified, byName.priority_scorer);
    const securityIssues = triaged.filter((i) => i.category === 'security');
    if (securityIssues.length > 0 && !byName.security_review) {
      return call('security_review', {
        repository: byName.fetch_issues.repository,
        issues: securityIssues,
      });
    }
    if (!byName.reply_drafter) return call('reply_drafter', { triaged_issues: triaged });

    return answer(buildReport({
      repository: byName.fetch_issues.repository,
      source: byName.fetch_issues.source,
      repoLabels: byName.fetch_repo_labels?.labels ?? [],
      triaged,
      security: byName.security_review,
      drafts: byName.reply_drafter,
    }));
  }

  #classifier(messages) {
    const { issues = [] } = lastUserJson(messages);
    return answer(JSON.stringify(issues.map((i) => ({ number: i.number, ...classify(i) }))));
  }

  #scorer(messages) {
    const { classified_issues = [] } = lastUserJson(messages);
    const scored = classified_issues.map((i) => {
      let priority = 'P2';
      if (i.category === 'security') priority = 'P0';
      else if (i.category === 'bug' && (i.comments ?? 0) >= 10) priority = 'P1';
      else if (i.category === 'bug') priority = 'P2';
      else if (i.category === 'feature') priority = 'P3';
      else priority = 'P3';
      return { number: i.number, priority, reason: `${i.category}, ${i.comments ?? 0} comments` };
    });
    return answer(JSON.stringify(scored));
  }

  #drafter(messages) {
    const { triaged_issues = [] } = lastUserJson(messages);
    const drafts = triaged_issues.map((i) => {
      let draft;
      if (i.category === 'security') {
        draft = `Thanks for reporting this. For everyone's safety, please move the details to our private security channel and avoid posting exploit specifics publicly. We've flagged #${i.number} as ${i.priority} and are investigating.`;
      } else if (i.category === 'bug') {
        draft = `Thanks for the report! We've classified #${i.number} as a bug (${i.priority}). Could you share your version and a minimal reproduction so we can pin it down?`;
      } else if (i.category === 'feature') {
        draft = `Thanks for the suggestion! #${i.number} is on our radar as ${i.priority}. Community upvotes help us prioritize, so feel free to gather support here.`;
      } else if (i.category === 'docs') {
        draft = `Good catch, thanks! We'll update the documentation for #${i.number}. A PR is very welcome if you'd like to fix it directly.`;
      } else {
        draft = `Thanks for asking! We're looking into #${i.number} and will follow up here with an answer.`;
      }
      return { number: i.number, draft };
    });
    return answer(JSON.stringify(drafts));
  }

  #securityReviewer(messages) {
    const results = toolResults(messages);
    const byName = Object.fromEntries(results.map((r) => [r.name, r.data]));
    const input = lastUserJson(messages);
    if (!byName.vuln_pattern_scanner && !byName.dependency_auditor) {
      return calls([
        ['vuln_pattern_scanner', { issues: input.issues ?? [] }],
        ['dependency_auditor', { repository: input.repository ?? 'demo/sample' }],
      ]);
    }
    if (!byName.vuln_pattern_scanner) {
      return call('vuln_pattern_scanner', { issues: input.issues ?? [] });
    }
    if (!byName.dependency_auditor) {
      return call('dependency_auditor', { repository: input.repository ?? 'demo/sample' });
    }
    const findings = [
      ...(byName.vuln_pattern_scanner?.findings ?? []),
      ...(byName.dependency_auditor?.findings ?? []),
    ];
    return answer(JSON.stringify({
      reviewer: 'security_review (peer network, ran locally in caller browser)',
      findings,
      recommendation: findings.length
        ? 'Treat P0 items as release blockers; rotate any exposed credentials; move discussion to a private channel.'
        : 'No concrete vulnerability patterns matched; still verify manually before closing.',
    }));
  }

  #vulnScanner(messages) {
    const { issues = [] } = lastUserJson(messages);
    const patterns = [
      { word: 'token', severity: 'critical', advice: 'Rotate exposed tokens, scrub logs, add log redaction.' },
      { word: 'xss', severity: 'high', advice: 'Escape user content on render; add a Content-Security-Policy.' },
      { word: 'injection', severity: 'critical', advice: 'Use parameterized queries; audit all string-built queries.' },
      { word: 'password', severity: 'high', advice: 'Never log or store plaintext passwords; use a password hash.' },
      { word: 'secret', severity: 'critical', advice: 'Rotate the secret and purge it from history.' },
    ];
    const findings = [];
    for (const issue of issues) {
      const text = `${issue.title} ${issue.body ?? ''}`.toLowerCase();
      for (const p of patterns) {
        if (text.includes(p.word)) {
          findings.push({ issue: issue.number, pattern: p.word, severity: p.severity, advice: p.advice });
        }
      }
    }
    return answer(JSON.stringify({ findings }));
  }

  #dependencyAuditor(messages) {
    const results = toolResults(messages);
    const fetched = results.find((r) => r.name === 'fetch_repo_file')?.data;
    if (!fetched) {
      const { repository = 'demo/sample' } = lastUserJson(messages);
      const { owner, repo } = parseRepo(repository);
      return call('fetch_repo_file', { owner, repo, path: 'package.json' });
    }
    const findings = [];
    const pkg = safeParse(fetched.content ?? '');
    const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
    const knownOld = { lodash: '4.17.21', express: '4.19.2', axios: '1.7.4', jsonwebtoken: '9.0.2' };
    for (const [name, fixedIn] of Object.entries(knownOld)) {
      if (deps[name] && deps[name].replace(/^[^\d]*/, '') < fixedIn) {
        findings.push({
          pattern: 'outdated-dependency',
          severity: 'medium',
          advice: `${name}@${deps[name]} predates ${fixedIn}; upgrade and re-audit.`,
        });
      }
    }
    if (!pkg) {
      findings.push({ pattern: 'no-manifest', severity: 'info', advice: 'No parseable package.json found; dependency audit skipped.' });
    }
    return answer(JSON.stringify({ findings }));
  }
}

function mergeByNumber(base, extra) {
  if (!Array.isArray(extra)) return base;
  const byNumber = new Map(extra.map((e) => [e.number, e]));
  return base.map((item) => ({ ...item, ...(byNumber.get(item.number) ?? {}) }));
}

function suggestLabels(issue, repoLabels) {
  const taxonomy = new Set((repoLabels ?? []).map((l) => String(l)));
  const find = (...candidates) => candidates.find((c) => taxonomy.has(c));
  const picked = [];
  if (issue.category === 'docs') picked.push(find('documentation', 'docs') ?? 'documentation');
  else if (issue.category === 'feature') picked.push(find('enhancement', 'feature') ?? 'enhancement');
  else picked.push(find(issue.category) ?? issue.category);
  if ((issue.priority === 'P0' || issue.priority === 'P1') && taxonomy.has('priority: high')) {
    picked.push('priority: high');
  }
  return picked.map((l) => `\`${l}\``).join(' ');
}

function buildReport({ repository, source, repoLabels = [], triaged, security, drafts }) {
  const counts = {};
  for (const i of triaged) counts[i.category] = (counts[i.category] ?? 0) + 1;
  const lines = [
    `# Triage report — ${repository}`,
    '',
    `Data source: ${source === 'sample-data' ? 'bundled sample data' : 'live GitHub API'} · ${triaged.length} open issues · ` +
      Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(', '),
    '',
    '| Issue | Category | Priority | Suggested labels | Title |',
    '|---|---|---|---|---|',
    ...[...triaged]
      .sort((a, b) => (a.priority ?? 'P9').localeCompare(b.priority ?? 'P9'))
      .map((i) =>
        `| #${i.number} | ${i.category} | ${i.priority ?? '-'} | ${suggestLabels(i, repoLabels)} | ${i.title.replace(/\|/g, '\\|')} |`),
  ];
  if (security) {
    lines.push('', '## Security review (peer network)', '');
    for (const f of security.findings ?? []) {
      lines.push(`- **${f.severity}**${f.issue ? ` #${f.issue}` : ''} \`${f.pattern}\` — ${f.advice}`);
    }
    if (security.recommendation) lines.push('', security.recommendation);
  }
  if (Array.isArray(drafts) && drafts.length) {
    lines.push('', '## Draft replies', '');
    for (const d of drafts) lines.push(`**#${d.number}** — ${d.draft}`, '');
  }
  return lines.join('\n');
}
