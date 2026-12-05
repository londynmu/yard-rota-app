// Cron / admin: FCM break reminders (T-10 and T-5 before end) in Europe/London.
// Gate: requireAdminOrCron. Secret: FIREBASE_SERVICE_ACCOUNT (full JSON).
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { requireAdminOrCron } from "../_shared/requireAdminOrCron.ts";
import {
  loadFirebaseServiceAccount,
  sendFcmMessage,
} from "../_shared/fcm.ts";
import { recordPushInboxRow } from "../_shared/pushInbox.ts";
import { dedupePushTargetsByIdempotencyKey } from "../_shared/pushTargetDedupe.ts";

const MAX_SENDS_PER_RUN = 50;

type TargetRow = {
  break_id: string;
  user_id: string;
  kind: "t10" | "t5_end" | "start";
  wall_start: string;
  start_hm: string;
  idempotency_key: string;
  fcm_token: string;
};

function breakBody(kind: string, hm: string): string {
  if (kind === "t5_end") {
    return `Your break ends in 5 minutes (${hm})`;
  }
  // Legacy 'start' until migration 20261204010000 is applied.
  if (kind === "start") {
    return `Your break starts now (${hm})`;
  }
  return `Your break starts in 10 minutes (${hm})`;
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
    let delivered = false;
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
      await recordPushInboxRow(admin, {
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
      await admin.from("break_push_sends").upsert(
        {
          user_id: row.user_id,
          break_id: row.break_id,
          kind: row.kind,
          status: "sent",
          idempotency_key: row.idempotency_key,
        },
        { onConflict: "idempotency_key" },
      );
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
        error_message: lastError.slice(0, 500),
      },
      { onConflict: "idempotency_key" },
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
