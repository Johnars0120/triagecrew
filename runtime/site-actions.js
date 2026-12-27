// Registered local site actions: grounded capabilities owned by this site.
// Spec MVP 0.3 §1.2 / §3.1. Each action declares name, purpose, JSON Schema,
// effect classification, and handler; arguments are validated before dispatch.

export class ActionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ActionError';
  }
}

export class SiteActionRegistry {
  #actions = new Map();

  register({ name, purpose, parameters, effect = 'read', handler }) {
    this.#actions.set(name, { name, purpose, parameters, effect, handler });
    return this;
  }

  names() {
    return [...this.#actions.keys()];
  }

  describe(name) {
    const action = this.#actions.get(name);
    if (!action) throw new ActionError(`Unknown site action: ${name}`);
    return action;
  }

  async dispatch(name, args = {}, opts = {}) {
    const action = this.describe(name);
    for (const required of action.parameters?.required ?? []) {
      if (args[required] === undefined || args[required] === '') {
        throw new ActionError(`Site action ${name} is missing required argument: ${required}`);
      }
    }
    return action.handler(args, opts);
  }
}

/**
 * Validate and normalize a relative repository file path before building a
 * raw.githubusercontent.com URL. Rejects traversal, absolute paths, schemes,
 * queries, fragments, backslashes, and control characters.
 */
export function sanitizeRepoPath(rawPath) {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    throw new ActionError('Repository file path must be a non-empty string');
  }
  if (rawPath.startsWith('/') || rawPath.includes('\\') || rawPath.includes('?') || rawPath.includes('#') || rawPath.includes(':')) {
    throw new ActionError(`Unsafe repository file path rejected: ${rawPath}`);
  }
  if (/[\u0000-\u001f\u007f]/.test(rawPath)) {
    throw new ActionError('Unsafe control character in repository file path');
  }
  const segments = rawPath.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new ActionError(`Unsafe repository file path rejected: ${rawPath}`);
    }
  }
  return segments;
}

// --- GitHub grounding -------------------------------------------------------

const SAMPLE_ISSUES = [
  { number: 412, title: 'App crashes on startup after v2.3 update', body: 'Since updating, the app segfaults immediately on launch. Stack trace attached.', labels: ['bug'], comments: 23, created_at: '2026-12-20T10:00:00Z' },
  { number: 415, title: 'Auth token leaked in error logs', body: 'When login fails, the full bearer token is written to the client log file in plain text.', labels: [], comments: 4, created_at: '2026-12-26T08:30:00Z' },
  { number: 418, title: 'Feature request: dark mode for settings page', body: 'The settings page is blinding at night. Please add a dark theme.', labels: ['enhancement'], comments: 11, created_at: '2026-12-18T14:00:00Z' },
  { number: 420, title: 'How do I export my data?', body: 'I looked through the docs but could not find an export option. Is CSV supported?', labels: ['question'], comments: 2, created_at: '2026-12-25T19:45:00Z' },
  { number: 421, title: 'README install instructions outdated', body: 'The README still references the old package name; the install command fails.', labels: ['documentation'], comments: 1, created_at: '2026-12-24T09:15:00Z' },
  { number: 423, title: 'Possible XSS in profile bio rendering', body: 'HTML in the bio field seems to render unescaped on the public profile page.', labels: [], comments: 6, created_at: '2026-12-27T07:20:00Z' },
];

async function githubJson(path, fetchFn, signal) {
  const res = await fetchFn(`https://api.github.com${path}`, {
    headers: { accept: 'application/vnd.github+json' },
    ...(signal ? { signal } : {}),
  });
  if (res.status === 404) throw new ActionError(`GitHub resource not found: ${path}`);
  if (res.status === 403) {
    throw new ActionError('GitHub API rate limit reached (unauthenticated). Try again later or use the sample repo.');
  }
  if (!res.ok) throw new ActionError(`GitHub API error: HTTP ${res.status} for ${path}`);
  return res.json();
}

export function registerGitHubActions(registry, fetchFn = (...args) => fetch(...args)) {
  registry.register({
    name: 'fetch_issues',
    purpose: 'Fetch open issues for a public GitHub repository',
    effect: 'read',
    parameters: {
      type: 'object',
      properties: {
        owner: { type: 'string', description: 'Repository owner' },
        repo: { type: 'string', description: 'Repository name' },
        limit: { type: 'number', description: 'Max issues to return (default 12)' },
      },
      required: ['owner', 'repo'],
    },
    handler: async ({ owner, repo, limit = 12 }, { signal } = {}) => {
      if (`${owner}/${repo}` === 'demo/sample') {
        return { source: 'sample-data', repository: 'demo/sample', issues: SAMPLE_ISSUES };
      }
      const raw = await githubJson(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=open&per_page=${Math.min(limit, 30)}&sort=created&direction=desc`,
        fetchFn,
        signal,
      );
      const issues = raw
        .filter((i) => !i.pull_request)
        .slice(0, limit)
        .map((i) => ({
          number: i.number,
          title: i.title,
          body: (i.body ?? '').slice(0, 400),
          labels: (i.labels ?? []).map((l) => l.name),
          comments: i.comments,
          created_at: i.created_at,
        }));
      return { source: 'github-api', repository: `${owner}/${repo}`, issues };
    },
  });

  registry.register({
    name: 'fetch_repo_labels',
    purpose: 'Fetch the label taxonomy of a public GitHub repository',
    effect: 'read',
    parameters: {
      type: 'object',
      properties: {
        owner: { type: 'string' },
        repo: { type: 'string' },
      },
      required: ['owner', 'repo'],
    },
    handler: async ({ owner, repo }, { signal } = {}) => {
      if (`${owner}/${repo}` === 'demo/sample') {
        return { source: 'sample-data', labels: ['bug', 'enhancement', 'question', 'documentation', 'security', 'priority: high'] };
      }
      const raw = await githubJson(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/labels?per_page=50`,
        fetchFn,
        signal,
      );
      return { source: 'github-api', labels: raw.map((l) => l.name) };
    },
  });

  registry.register({
    name: 'fetch_repo_file',
    purpose: 'Fetch a text file (e.g. package.json) from a public GitHub repository',
    effect: 'read',
    parameters: {
      type: 'object',
      properties: {
        owner: { type: 'string' },
        repo: { type: 'string' },
        path: { type: 'string', description: 'File path in the repository' },
      },
      required: ['owner', 'repo', 'path'],
    },
    handler: async ({ owner, repo, path }, { signal } = {}) => {
      const segments = sanitizeRepoPath(path);
      const normalizedPath = segments.join('/');
      if (`${owner}/${repo}` === 'demo/sample') {
        return {
          source: 'sample-data',
          path: normalizedPath,
          content: JSON.stringify({ dependencies: { lodash: '4.17.20', express: '4.18.2' } }, null, 2),
        };
      }
      const encodedPath = segments.map((s) => encodeURIComponent(s)).join('/');
      const res = await fetchFn(
        `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/HEAD/${encodedPath}`,
        signal ? { signal } : undefined,
      );
      if (!res.ok) throw new ActionError(`Could not fetch ${normalizedPath} from ${owner}/${repo}: HTTP ${res.status}`);
      return { source: 'github-raw', path: normalizedPath, content: (await res.text()).slice(0, 8000) };
    },
  });

  return registry;
}
