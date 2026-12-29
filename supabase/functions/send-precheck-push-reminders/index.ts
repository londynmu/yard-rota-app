// Cron / admin: FCM missing pre-check nudge (WhatsApp path unchanged).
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

const MAX_SENDS_PER_RUN = 500;

type TargetRow = {
  user_id: string;
  rota_id: string;
  first_name: string;
  start_time: string;
  idempotency_key: string;
  fcm_token: string | null;
};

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
  const { data, error } = await admin.rpc("get_due_precheck_push_targets");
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

  for (const row of targets) {
    const title = "Yard Rota";
    const body = "Please complete your pre-shift check.";
    let delivered = row.fcm_tokens.length === 0;
    let lastError = "";

    // Deliver to every device token (Android + iOS), not only the first success.
    for (const token of row.fcm_tokens) {
      try {
        const result = await sendFcmMessage({
          sa,
          token,
          title,
          body,
          data: {
            type: "precheck_reminder",
            rota_id: row.rota_id,
          },
        });

        if (result.ok) {
          delivered = true;
          continue;
        }

        lastError = result.error;
        if (result.unregistered) {
          await admin.from("device_tokens").delete().eq("token", token);
          pruned += 1;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    if (delivered) {
      sent += 1;
      await admin.from("precheck_push_sends").upsert(
        {
          user_id: row.user_id,
          rota_id: row.rota_id,
          status: "sent",
          idempotency_key: row.idempotency_key,
        },
        { onConflict: "idempotency_key" },
      );
      const inbox = await ensurePushInboxRow(admin, {
        type: "precheck_reminder",
        recipientId: row.user_id,
        title,
        message: body,
        metadata: {
          idempotency_key: row.idempotency_key,
          rota_id: row.rota_id,
        },
      });
      if (!inbox.ok) {
        console.error("[precheck-push] inbox write failed", inbox.error, {
          key: row.idempotency_key,
        });
      } else {
        await markLedgerInboxWritten(
          admin,
          "precheck_push_sends",
          row.idempotency_key,
        );
      }
      continue;
    }

    failed += 1;
    await admin.from("precheck_push_sends").upsert(
      {
        user_id: row.user_id,
        rota_id: row.rota_id,
        status: "failed",
        idempotency_key: row.idempotency_key,
        error_message: lastError.slice(0, 500),
      },
      { onConflict: "idempotency_key" },
    );
  }

  const since = new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString();
  const { data: sentRows, error: retryError } = await admin
    .from("precheck_push_sends")
    .select("user_id,rota_id,idempotency_key,inbox_written_at")
    .eq("status", "sent")
    .is("inbox_written_at", null)
    .gte("created_at", since);
  if (retryError) {
    console.error("[precheck-push] inbox retry ledger read failed", retryError.message);
    return new Response(JSON.stringify({ error: retryError.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  for (const row of sentRows || []) {
    const inbox = await ensurePushInboxRow(admin, {
      type: "precheck_reminder",
      recipientId: String(row.user_id),
      title: "Yard Rota",
      message: "Please complete your pre-shift check.",
      metadata: {
        idempotency_key: row.idempotency_key,
        rota_id: row.rota_id,
      },
    });
    if (!inbox.ok) {
      console.error("[precheck-push] inbox retry failed", inbox.error, {
        key: row.idempotency_key,
      });
      continue;
    }
    await markLedgerInboxWritten(
      admin,
      "precheck_push_sends",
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
    }),
    {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    },
  );
});
