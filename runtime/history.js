// Run history: keep the last N triage runs in localStorage so maintainers can
// revisit reports and compare how a repo's triage changed between runs.
// Never stores API keys or private-context values — only report + metadata.

export const HISTORY_KEY = 'triagecrew.history.v1';
export const MAX_HISTORY = 20;

export function loadHistory(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(HISTORY_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function addRun(storage, run) {
  const entry = {
    id: run.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: run.at ?? new Date().toISOString(),
    repo: run.repo ?? '',
    mode: run.mode ?? 'demo',
    model: run.model ?? '',
    report: run.report ?? '',
    budget: run.budget ?? null,
    receipt: run.receipt ?? null,
  };
  const history = [entry, ...loadHistory(storage)].slice(0, MAX_HISTORY);
  storage.setItem(HISTORY_KEY, JSON.stringify(history));
  return entry;
}

export function removeRun(storage, id) {
  const history = loadHistory(storage).filter((entry) => entry.id !== id);
  storage.setItem(HISTORY_KEY, JSON.stringify(history));
  return history;
}

/** Extract issue -> category/priority rows from a triage report table. */
export function parseClassification(report) {
  const rows = new Map();
  for (const line of String(report ?? '').split('\n')) {
    const match = /^\|\s*#(\d+)\s*\|\s*([a-z]+)\s*\|\s*(P\d)\s*\|/i.exec(line.trim());
    if (match) rows.set(match[1], { category: match[2].toLowerCase(), priority: match[3].toUpperCase() });
  }
  return rows;
}

/** Compare two runs' classifications; returns changed/new/resolved issues. */
export function compareRuns(older, newer) {
  const before = parseClassification(older?.report);
  const after = parseClassification(newer?.report);
  const changed = [];
  const added = [];
  const resolved = [];
  for (const [issue, now] of after) {
    const prev = before.get(issue);
    if (!prev) added.push({ issue, ...now });
    else if (prev.category !== now.category || prev.priority !== now.priority) {
      changed.push({ issue, from: prev, to: now });
    }
  }
  for (const [issue, prev] of before) {
    if (!after.has(issue)) resolved.push({ issue, ...prev });
  }
  return { changed, added, resolved };
}
