// Pure trust-receipt builder: summarizes the observable trust boundaries,
// consent decisions, peer origins, private-context filtering, and budget usage
// for a completed or stopped run. Never holds secrets or API keys.

export const SPEC_VERSION = 'agentic-web-mvp-0.3';

/**
 * @param {object[]} eventLog
 * @param {object | null} [budgetSnapshot]
 */
export function buildTrustReceipt(eventLog = [], budgetSnapshot = null) {
  const origins = new Set();
  const granted = new Set();
  const denied = new Set();
  const remembered = new Set();
  const privateContext = [];

  for (const ev of eventLog) {
    if (ev.type === 'peer.loaded' && ev.origin) origins.add(ev.origin);
    if (ev.type === 'consent.granted' && ev.origin) granted.add(ev.origin);
    if (ev.type === 'consent.denied' && ev.origin) denied.add(ev.origin);
    if (ev.type === 'consent.remembered' && ev.origin) remembered.add(ev.origin);
    if (ev.type === 'slydata.filtered') {
      privateContext.push({
        destination: ev.destination,
        sent: [...(ev.sent ?? [])],
        withheld: [...(ev.withheld ?? [])],
      });
    }
  }

  return {
    spec: SPEC_VERSION,
    originsContacted: [...origins],
    consent: {
      granted: [...granted],
      denied: [...denied],
      remembered: [...remembered],
    },
    privateContext,
    budget: budgetSnapshot
      ? {
          invocations: budgetSnapshot.counts.invocations,
          maxInvocations: budgetSnapshot.limits.maxInvocations,
          remoteCalls: budgetSnapshot.counts.remoteCalls,
          maxRemoteCalls: budgetSnapshot.limits.maxRemoteCalls,
          maxDepthSeen: budgetSnapshot.counts.maxDepthSeen,
          maxDepth: budgetSnapshot.limits.maxDepth,
          elapsedMs: budgetSnapshot.elapsedMs,
          maxElapsedMs: budgetSnapshot.limits.maxElapsedMs,
        }
      : null,
  };
}
