// Private context (sly_data) filtering. Spec MVP 0.3 §2.1 / §5:
// deny-by-default across agent-site boundaries; only explicitly allow-listed
// fields may cross, bound to a specific destination network identity.

/**
 * @param {Record<string, unknown>} slyData  private context held by the caller
 * @param {string} destinationNetwork        e.g. "security_review"
 * @param {Record<string, string[]>} allowRules  destination -> allowed field names
 * @returns {{ sent: Record<string, unknown>, withheld: string[] }}
 */
export function filterSlyData(slyData = {}, destinationNetwork, allowRules = {}) {
  const allowed = new Set(allowRules[destinationNetwork] ?? []);
  const sent = {};
  const withheld = [];
  for (const [key, value] of Object.entries(slyData)) {
    if (allowed.has(key)) sent[key] = value;
    else withheld.push(key);
  }
  return { sent, withheld };
}
