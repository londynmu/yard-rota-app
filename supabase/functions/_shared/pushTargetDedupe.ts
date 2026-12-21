/**
 * Collapse multi-token RPC rows into one event with ordered FCM tokens.
 * Prevents duplicate inbox rows when a user has several device_tokens.
 */

export type TokenRow = {
  idempotency_key: string;
  fcm_token: string;
};

export type DedupedTarget<T extends TokenRow> = Omit<T, "fcm_token"> & {
  fcm_tokens: string[];
};

export function dedupePushTargetsByIdempotencyKey<T extends TokenRow>(
  rows: T[],
): DedupedTarget<T>[] {
  const byKey = new Map<string, DedupedTarget<T>>();
  for (const row of rows || []) {
    const key = String(row?.idempotency_key || "");
    const token = String(row?.fcm_token || "");
    if (!key) continue;
    const existing = byKey.get(key);
    if (!existing) {
      const { fcm_token: _drop, ...rest } = row;
      byKey.set(key, {
        ...(rest as Omit<T, "fcm_token">),
        fcm_tokens: token ? [token] : [],
      });
      continue;
    }
    if (token && !existing.fcm_tokens.includes(token)) {
      existing.fcm_tokens.push(token);
    }
  }
  return [...byKey.values()];
}
