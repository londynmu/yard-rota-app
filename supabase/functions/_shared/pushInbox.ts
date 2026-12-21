/**
 * Persist a successful FCM push into public.notifications (in-app inbox).
 * Call only after FCM ok; failures here must not undo the send mark.
 */

export type PushInboxInput = {
  type: string;
  recipientId: string;
  title: string;
  message: string;
  metadata?: Record<string, unknown>;
};

export type PushInboxInsertRow = {
  type: string;
  recipient_id: string;
  title: string;
  message: string;
  metadata: Record<string, unknown>;
  is_read: false;
};

/** Pure payload builder — easy to unit-test without Deno/Supabase. */
export function buildPushInboxInsert(input: PushInboxInput): PushInboxInsertRow {
  return {
    type: input.type,
    recipient_id: input.recipientId,
    title: input.title,
    message: input.message,
    metadata: input.metadata ?? {},
    is_read: false,
  };
}

// Supabase client typing differs between Edge runtimes; keep the helper loose.
// deno-lint-ignore no-explicit-any
type InboxClient = { from: (table: string) => any };

export async function recordPushInboxRow(
  admin: InboxClient,
  input: PushInboxInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const row = buildPushInboxInsert(input);
  const { error } = await admin.from("notifications").insert(row);
  if (error) {
    console.error("[pushInbox] insert failed", error.message, {
      type: input.type,
      recipientId: input.recipientId,
    });
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

/** One inbox row per send key. A failed write is returned, not swallowed. */
export async function ensurePushInboxRow(
  admin: InboxClient,
  input: PushInboxInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const key = String(input.metadata?.idempotency_key || "");
  if (key) {
    const { data, error } = await admin
      .from("notifications")
      .select("id")
      .eq("recipient_id", input.recipientId)
      .eq("type", input.type)
      .contains("metadata", { idempotency_key: key })
      .limit(1);
    if (error) {
      console.error("[pushInbox] lookup failed", error.message, {
        type: input.type,
        recipientId: input.recipientId,
      });
      return { ok: false, error: error.message };
    }
    if (data?.length) return { ok: true };
  }
  return recordPushInboxRow(admin, input);
}
