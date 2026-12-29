// Cron / admin: Friday 18:00 Europe/London FCM digest for own Sat→Fri shifts.
// Gate: requireAdminOrCron. Secret: FIREBASE_SERVICE_ACCOUNT (full JSON).
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { requireAdminOrCron } from "../_shared/requireAdminOrCron.ts";
import {
  loadFirebaseServiceAccount,
  sendFcmMessage,
  type ServiceAccount,
} from "../_shared/fcm.ts";
import {
  addDaysYmd,
  formatRotaAssignmentDigestBody,
  formatRotaDigestInboxMessage,
  groupRotaAssignmentPushTargets,
  latestNotifiedRoster,
  londonRotaNoticeWeekStart,
  mapRotaShiftDetails,
  rotaChangeIdempotencyKey,
  rotaChangeNoticeBody,
  ROTA_ASSIGNMENT_PUSH_TYPE,
  type AssignmentPushRow,
} from "../_shared/rotaAssignmentPush.ts";
import {
  ensurePushInboxRow,
  markLedgerInboxWritten,
} from "../_shared/pushInbox.ts";

const MAX_USERS_PER_RUN = 500;

function rosterFingerprint(
  shifts: Array<{ id: string; date: string; location: string; shift_type: string }>,
): string {
  return shifts
    .map((shift) => `${shift.id}|${shift.date}|${shift.location}|${shift.shift_type}`)
    .sort()
    .join(";");
}

function londonTodayYmd(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function londonNextWeekStart(now = new Date()): string {
  return londonRotaNoticeWeekStart(londonTodayYmd(now));
}

async function sendRotaChangeNotices(
  // deno-lint-ignore no-explicit-any
  admin: any,
  sa: ServiceAccount,
  gateMode: string,
): Promise<Response> {
  const weekStart = londonNextWeekStart();
  const weekEnd = addDaysYmd(weekStart, 6);
  const digestKeyPrefix = `rota_digest:${weekStart}:`;
  const { data: sentDigests, error } = await admin
    .from("rota_assignment_push_sends")
    .select("user_id,idempotency_key,scheduled_rota_id")
    .eq("status", "sent")
    .like("idempotency_key", `${digestKeyPrefix}%`);
  if (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  let sent = 0;
  let skipped = 0;
  for (const row of sentDigests || []) {
    const userId = String(row.user_id);
    const { data: digestInbox } = await admin
      .from("notifications")
      .select("metadata")
      .eq("recipient_id", userId)
      .eq("type", ROTA_ASSIGNMENT_PUSH_TYPE)
      .contains("metadata", { idempotency_key: `${digestKeyPrefix}${userId}` })
      .limit(1);
    if (!digestInbox?.[0]?.metadata?.roster) {
      skipped += 1;
      continue;
    }
    const { data: inboxRows } = await admin
      .from("notifications")
      .select("metadata,created_at")
      .eq("recipient_id", userId)
      .eq("type", ROTA_ASSIGNMENT_PUSH_TYPE)
      .contains("metadata", { week_start: weekStart })
      .order("created_at", { ascending: false })
      .limit(30);
    const latest = latestNotifiedRoster(
      (inboxRows || []) as Array<{
        created_at?: string | null;
        metadata?: { week_start?: string; roster?: string } | null;
      }>,
      weekStart,
    );
    const previous = latest.found
      ? latest.roster
      : String(digestInbox[0].metadata.roster || "");
    const { data: slotRows } = await admin
      .from("scheduled_rota")
      .select("id,date,location,shift_type,start_time,end_time")
      .eq("user_id", userId)
      .gte("date", weekStart)
      .lte("date", weekEnd);
    const shifts = mapRotaShiftDetails(
      (slotRows || []) as Array<Record<string, unknown>>,
    );
    const current = rosterFingerprint(shifts);
    if (current === previous) {
      skipped += 1;
      continue;
    }
    const changeKey = rotaChangeIdempotencyKey(weekStart, userId, previous, current);
    const { data: already } = await admin
      .from("rota_assignment_push_sends")
      .select("id")
      .eq("idempotency_key", changeKey)
      .eq("status", "sent")
      .limit(1);
    if (already?.length) {
      skipped += 1;
      continue;
    }

    const { data: profile } = await admin
      .from("profiles")
      .select("push_opt_in")
      .eq("id", userId)
      .maybeSingle();
    const { data: tokenRows } = await admin
      .from("device_tokens")
      .select("token")
      .eq("user_id", userId);
    const tokens = profile?.push_opt_in === false
      ? []
      : (tokenRows || []).map((item: { token: string }) => item.token).filter(Boolean);
    const title = "Rota update";
    const body = rotaChangeNoticeBody(londonTodayYmd());
    let delivered = tokens.length === 0;
    for (const token of tokens) {
      const result = await sendFcmMessage({
        sa,
        token,
        title,
        body,
        data: {
          type: ROTA_ASSIGNMENT_PUSH_TYPE,
          week_start: weekStart,
        },
      });
      if (result.ok) delivered = true;
      if (!result.ok && result.unregistered) {
        await admin.from("device_tokens").delete().eq("token", token);
      }
    }
    if (!delivered) continue;

    const { error: ledgerError } = await admin.from("rota_assignment_push_sends").upsert(
      {
        user_id: userId,
        scheduled_rota_id: shifts[0]?.id || row.scheduled_rota_id,
        status: "sent",
        idempotency_key: changeKey,
      },
      { onConflict: "idempotency_key" },
    );
    if (ledgerError) {
      console.error("[rota-change] ledger write failed", ledgerError.message, {
        key: changeKey,
      });
    }
    const inbox = await ensurePushInboxRow(admin, {
      type: ROTA_ASSIGNMENT_PUSH_TYPE,
      recipientId: userId,
      title,
      message: body,
      metadata: {
        idempotency_key: changeKey,
        week_start: weekStart,
        scheduled_rota_ids: shifts.map((shift) => shift.id),
        shifts,
        roster: current,
      },
    });
    if (!inbox.ok) {
      console.error("[rota-change] inbox write failed", inbox.error, {
        key: changeKey,
      });
    } else {
      await markLedgerInboxWritten(
        admin,
        "rota_assignment_push_sends",
        changeKey,
      );
    }
    sent += 1;
  }

  return new Response(
    JSON.stringify({ ok: true, mode: gateMode, change_mode: true, sent, skipped }),
    {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    },
  );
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
  let mode = "digest";
  try {
    const payload = await req.json();
    if (payload?.mode === "changes") mode = "changes";
  } catch {
    mode = "digest";
  }
  if (mode === "changes") {
    return await sendRotaChangeNotices(admin, sa, gate.mode);
  }

  const { data, error } = await admin.rpc("get_due_rota_assignment_push_targets");
  if (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const groups = groupRotaAssignmentPushTargets(
    (data || []) as AssignmentPushRow[],
  ).slice(0, MAX_USERS_PER_RUN);

  let sent = 0;
  let failed = 0;
  let pruned = 0;
  let slotsMarked = 0;

  for (const group of groups) {
    const title = "Rota update";
    const weekEnd = addDaysYmd(group.week_start, 6);
    const { data: slotRows } = await admin
      .from("scheduled_rota")
      .select("id,date,location,shift_type,start_time,end_time")
      .eq("user_id", group.user_id)
      .gte("date", group.week_start)
      .lte("date", weekEnd)
      .order("date", { ascending: true })
      .order("start_time", { ascending: true });
    const shifts = mapRotaShiftDetails(
      (slotRows || []) as Array<Record<string, unknown>>,
    );
    const body = formatRotaAssignmentDigestBody(
      shifts.length || group.count,
      shifts.map((shift) => shift.date),
    );
    const inboxMessage = formatRotaDigestInboxMessage(shifts);
    const { data: profile } = await admin
      .from("profiles")
      .select("push_opt_in")
      .eq("id", group.user_id)
      .maybeSingle();
    const pushEnabled = profile?.push_opt_in !== false;
    const tokens = pushEnabled ? group.fcm_tokens : [];
    let delivered = tokens.length === 0;
    let lastError = "";

    // Deliver to every device token (Android + iOS), not only the first success.
    for (const token of tokens) {
      try {
        const result = await sendFcmMessage({
          sa,
          token,
          title,
          body,
          data: {
            type: ROTA_ASSIGNMENT_PUSH_TYPE,
            count: String(group.count),
            week_start: group.week_start,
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

    const weekKey = group.idempotency_keys[0] ||
      `rota_digest:${group.week_start}:${group.user_id}`;
    const anchorSlot = group.scheduled_rota_ids[0];

    if (delivered) {
      sent += 1;
      await admin.from("rota_assignment_push_sends").upsert(
        {
          user_id: group.user_id,
          scheduled_rota_id: anchorSlot,
          status: "sent",
          idempotency_key: weekKey,
        },
        { onConflict: "idempotency_key" },
      );
      const inbox = await ensurePushInboxRow(admin, {
        type: ROTA_ASSIGNMENT_PUSH_TYPE,
        recipientId: group.user_id,
        title,
        message: inboxMessage,
        metadata: {
          idempotency_key: weekKey,
          week_start: group.week_start,
          scheduled_rota_ids: shifts.map((shift) => shift.id),
          count: shifts.length || group.count,
          shifts,
          roster: rosterFingerprint(shifts),
        },
      });
      if (!inbox.ok) {
        console.error("[rota-digest] inbox write failed", inbox.error, {
          key: weekKey,
        });
      } else {
        await markLedgerInboxWritten(
          admin,
          "rota_assignment_push_sends",
          weekKey,
        );
      }
      slotsMarked += 1;
      continue;
    }

    failed += 1;
    await admin.from("rota_assignment_push_sends").upsert(
      {
        user_id: group.user_id,
        scheduled_rota_id: anchorSlot,
        status: "failed",
        idempotency_key: weekKey,
        error_message: lastError.slice(0, 500),
      },
      { onConflict: "idempotency_key" },
    );
  }

  const retryWeek = londonNextWeekStart();
  const { data: sentDigests, error: retryError } = await admin
    .from("rota_assignment_push_sends")
    .select("user_id,idempotency_key,inbox_written_at")
    .eq("status", "sent")
    .is("inbox_written_at", null)
    .like("idempotency_key", `rota_digest:${retryWeek}:%`);
  if (retryError) {
    console.error("[rota-digest] inbox retry ledger read failed", retryError.message);
    return new Response(JSON.stringify({ error: retryError.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  for (const row of sentDigests || []) {
    const key = String(row.idempotency_key || "");
    const weekStart = key.split(":")[1] || "";
    if (!weekStart) continue;
    const weekEnd = addDaysYmd(weekStart, 6);
    const { data: slotRows } = await admin
      .from("scheduled_rota")
      .select("id,date,location,shift_type,start_time,end_time")
      .eq("user_id", row.user_id)
      .gte("date", weekStart)
      .lte("date", weekEnd)
      .order("date", { ascending: true })
      .order("start_time", { ascending: true });
    const shifts = mapRotaShiftDetails(
      (slotRows || []) as Array<Record<string, unknown>>,
    );
    const inbox = await ensurePushInboxRow(admin, {
      type: ROTA_ASSIGNMENT_PUSH_TYPE,
      recipientId: String(row.user_id),
      title: "Rota update",
      message: formatRotaDigestInboxMessage(shifts),
      metadata: {
        idempotency_key: key,
        week_start: weekStart,
        scheduled_rota_ids: shifts.map((shift) => shift.id),
        count: shifts.length,
        shifts,
        roster: rosterFingerprint(shifts),
      },
    });
    if (!inbox.ok) {
      console.error("[rota-digest] inbox retry failed", inbox.error, { key });
      continue;
    }
    await markLedgerInboxWritten(admin, "rota_assignment_push_sends", key);
  }

  return new Response(
    JSON.stringify({
      ok: true,
      mode: gate.mode,
      candidates: groups.length,
      sent,
      failed,
      pruned,
      slots_marked: slotsMarked,
    }),
    {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    },
  );
});
