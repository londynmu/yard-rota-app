/**
 * Collapse multi-token RPC rows into one event with ordered FCM tokens.
 * Mirrors supabase/functions/_shared/pushTargetDedupe.ts
 *
 * @template {{ idempotency_key: string, fcm_token: string }} T
 * @param {T[]} rows
 * @returns {Array<Omit<T, 'fcm_token'> & { fcm_tokens: string[] }>}
 */
export function dedupePushTargetsByIdempotencyKey(rows) {
  const byKey = new Map();
  for (const row of rows || []) {
    const key = String(row?.idempotency_key || '');
    const token = String(row?.fcm_token || '');
    if (!key) continue;
    const existing = byKey.get(key);
    if (!existing) {
      const { fcm_token: _drop, ...rest } = row;
      byKey.set(key, { ...rest, fcm_tokens: token ? [token] : [] });
      continue;
    }
    if (token && !existing.fcm_tokens.includes(token)) {
      existing.fcm_tokens.push(token);
    }
  }
  return [...byKey.values()];
}
