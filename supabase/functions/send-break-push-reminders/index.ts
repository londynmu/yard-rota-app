// Cron / admin: FCM break reminders (T-10, start, and T-5 before end) in Europe/London.
// Gate: requireAdminOrCron. Secret: FIREBASE_SERVICE_ACCOUNT (full JSON).
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { requireAdminOrCron } from "../_shared/requireAdminOrCron.ts";
import {
  loadFirebaseServiceAccount,
  sendFcmMessage,
} from "../_shared/fcm.ts";
import {
  ensurePushInboxRow,
  markLedgerInboxWritten,
} from "../_shared/pushInbox.ts";
import { dedupePushTargetsByIdempotencyKey } from "../_shared/pushTargetDedupe.ts";

// One minute can hold more than 50 due reminders. Dropping the rest skips
// a T-10 / start / T-5 that will not come back after the short window.
const MAX_SENDS_PER_RUN = 500;

type TargetRow = {
  break_id: string;
  user_id: string;
  kind: "t10" | "t5_end" | "start";
  wall_start: string;
  start_hm: string;
  idempotency_key: string;
  fcm_token: string | null;
};

function addMinutesHm(hm: string, minutes: number): string {
  const match = /^(\d{2}):(\d{2})$/.exec(hm);
  if (!match) return hm;
  const total = Number(match[1]) * 60 + Number(match[2]) + minutes;
  const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const hour = String(Math.floor(wrapped / 60)).padStart(2, "0");
  const minute = String(wrapped % 60).padStart(2, "0");
  return `${hour}:${minute}`;
}

function breakBody(kind: string, hm: string): string {
  if (kind === "t5_end") {
    return `Your break ends in 5 minutes (${hm})`;
  }
  if (kind === "start") {
    return `Your break starts now (${hm})`;
  }
  return `Your break starts in 10 minutes (${hm})`;
}

function durationMinutes(value: unknown): number {
  if (value == null || value === "") return 30;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 30;
}

function currentBreakHm(
  kind: string,
  breakRow: { break_start_time?: string | null; break_duration_minutes?: number | null },
): string {
  const startHm = String(breakRow.break_start_time || "").slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(startHm)) return "";
  if (kind !== "t5_end") return startHm;
  return addMinutesHm(startHm, durationMinutes(breakRow.break_duration_minutes));
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const gate = await requireAdminOrCron(req);
  if (!gate.ok) {
    return new Response(JSON.stringify({ error: gate.error }), {
      status: gate.status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const sa = loadFirebaseServiceAccount();
  if (!sa) {
    return new Response(
      JSON.stringify({
        error: "FIREBASE_SERVICE_ACCOUNT secret is missing or invalid",
      }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) {
    return new Response(JSON.stringify({ error: "Supabase env missing" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const admin = createClient(supabaseUrl, serviceKey);
  const { data, error } = await admin.rpc("get_due_break_push_targets");
  if (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const targets = dedupePushTargetsByIdempotencyKey(
    (data || []) as TargetRow[],
  ).slice(0, MAX_SENDS_PER_RUN);
  let sent = 0;
  let failed = 0;
  let pruned = 0;
  let tokenOk = 0;
  let tokenFail = 0;
  const tokenErrors: string[] = [];

  for (const row of targets) {
    const title = "Yard Rota";
    const body = breakBody(row.kind, row.start_hm);
    let delivered = row.fcm_tokens.length === 0;
    let lastError = "";

    // Send to every registered device (Android + iOS). Do not stop after the
    // first success — multi-device users otherwise only get one platform.
    for (const token of row.fcm_tokens) {
      try {
        const result = await sendFcmMessage({
          sa,
          token,
          title,
          body,
          data: {
            type: "break_reminder",
            kind: row.kind,
            break_id: row.break_id,
            start_hm: row.start_hm,
          },
        });

        if (result.ok) {
          delivered = true;
          tokenOk += 1;
          continue;
        }

        tokenFail += 1;
        lastError = result.error;
        if (tokenErrors.length < 5) {
          tokenErrors.push(result.error.slice(0, 180));
        }
        if (result.unregistered) {
          await admin.from("device_tokens").delete().eq("token", token);
          pruned += 1;
        }
      } catch (err) {
        tokenFail += 1;
        lastError = err instanceof Error ? err.message : String(err);
        if (tokenErrors.length < 5) {
          tokenErrors.push(lastError.slice(0, 180));
        }
      }
    }

    if (delivered) {
      sent += 1;
      await admin.from("break_push_sends").upsert(
        {
          user_id: row.user_id,
          break_id: row.break_id,
          kind: row.kind,
          status: "sent",
          idempotency_key: row.idempotency_key,
          reminder_hm: row.start_hm,
        },
        { onConflict: "idempotency_key" },
      );
      const inbox = await ensurePushInboxRow(admin, {
        type: "break_reminder",
        recipientId: row.user_id,
        title,
        message: body,
        metadata: {
          idempotency_key: row.idempotency_key,
          kind: row.kind,
          break_id: row.break_id,
          start_hm: row.start_hm,
        },
      });
      if (!inbox.ok) {
        console.error("[break-push] inbox write failed", inbox.error, {
          key: row.idempotency_key,
        });
      } else {
        await markLedgerInboxWritten(
          admin,
          "break_push_sends",
          row.idempotency_key,
        );
      }
      continue;
    }

    failed += 1;
    await admin.from("break_push_sends").upsert(
      {
        user_id: row.user_id,
        break_id: row.break_id,
        kind: row.kind,
        status: "failed",
        idempotency_key: row.idempotency_key,
        reminder_hm: row.start_hm,
        error_message: lastError.slice(0, 500),
      },
      { onConflict: "idempotency_key" },
    );
  }

  const since = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const { data: sentRows, error: retryError } = await admin
    .from("break_push_sends")
    .select("user_id,break_id,kind,idempotency_key,inbox_written_at,reminder_hm")
    .eq("status", "sent")
    .is("inbox_written_at", null)
    .gte("created_at", since);
  if (retryError) {
    console.error("[break-push] inbox retry ledger read failed", retryError.message);
    return new Response(JSON.stringify({ error: retryError.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  for (const row of sentRows || []) {
    const kind = String(row.kind || "");
    const { data: breakRow, error: breakError } = await admin
      .from("scheduled_breaks")
      .select("break_start_time,break_duration_minutes")
      .eq("id", row.break_id)
      .maybeSingle();
    if (breakError) {
      console.error("[break-push] inbox retry break read failed", breakError.message, {
        key: row.idempotency_key,
      });
      continue;
    }
    if (!breakRow) continue;

    const currentHm = currentBreakHm(kind, breakRow);
    const storedHm = String(row.reminder_hm || "").slice(0, 5);
    if (!currentHm) continue;
    if (storedHm && storedHm !== currentHm) continue;
    const hm = storedHm || currentHm;
    const body = breakBody(kind, hm);
    if (!body || body.includes("()")) continue;

    const inbox = await ensurePushInboxRow(admin, {
      type: "break_reminder",
      recipientId: String(row.user_id),
      title: "Yard Rota",
      message: body,
      metadata: {
        idempotency_key: row.idempotency_key,
        kind,
        break_id: row.break_id,
        start_hm: hm,
      },
    });
    if (!inbox.ok) {
      console.error("[break-push] inbox retry failed", inbox.error, {
        key: row.idempotency_key,
      });
      continue;
    }
    await markLedgerInboxWritten(
      admin,
      "break_push_sends",
      String(row.idempotency_key),
    );
  }

  return new Response(
    JSON.stringify({
      ok: true,
      mode: gate.mode,
      candidates: targets.length,
      sent,
      failed,
      pruned,
      token_ok: tokenOk,
      token_fail: tokenFail,
      token_errors: tokenErrors,
    }),
    {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    },
  );
});
