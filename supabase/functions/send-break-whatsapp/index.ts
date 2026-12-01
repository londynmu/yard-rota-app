// Admin: break-day WhatsApp to shunters (one message per person for selected date/shift/location).
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { requireAdminOrCron } from "../_shared/requireAdminOrCron.ts";
import {
  adminResendBreakIdempotencyKey,
  BREAK_WA_MESSAGE_KIND,
  BREAK_WA_RESEND_COOLDOWN_MS,
  breakDayIdempotencyKey,
  formatBreakWhatsAppBody,
  formatCreatorDisplayName,
  isBlockingStatus,
  isValidPhoneE164,
} from "../_shared/breakWhatsApp.ts";
import {
  buildBreakContentVariables,
  loadTwilioMessagingConfig,
  sendWhatsAppContentMessage,
} from "../_shared/twilioWhatsApp.ts";

type Body = {
  action?: "preview" | "send" | "check_ready";
  break_date?: string;
  shift_type?: string;
  location?: string;
  user_ids?: string[];
  force_resend?: boolean;
};

type ProfileRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  phone_e164: string | null;
  whatsapp_opt_in: boolean | null;
  deleted_at?: string | null;
  is_active?: boolean | null;
};

type BreakRow = {
  id: string;
  user_id: string;
  date: string;
  shift_type: string;
  location: string | null;
  break_start_time: string;
  break_duration_minutes: number;
};

type LedgerRow = {
  user_id: string;
  status: string;
  updated_at: string;
  idempotency_key: string;
};

type PreviewPerson = {
  user_id: string;
  first_name: string;
  last_name: string;
  status: "ready" | "skipped_no_phone" | "skipped_no_consent" | "already_sent";
  label: string;
  can_force_resend: boolean;
  break_body: string;
};

function json(status: number, payload: Record<string, unknown>) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizeShift(value: string): string {
  return String(value || "").trim().toLowerCase();
}

function classifyPerson(input: {
  userId: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  optIn: boolean;
  alreadySent: boolean;
  lastSentAt: string | null;
  now: number;
  breakBody: string;
}): PreviewPerson {
  const base = {
    user_id: input.userId,
    first_name: input.firstName,
    last_name: input.lastName,
    break_body: input.breakBody,
    can_force_resend: false,
  };
  if (!isValidPhoneE164(String(input.phone || ""))) {
    return { ...base, status: "skipped_no_phone", label: "Skipped: no phone" };
  }
  if (!input.optIn) {
    return {
      ...base,
      status: "skipped_no_consent",
      label: "Skipped: no WhatsApp consent",
    };
  }
  if (input.alreadySent) {
    const lastAt = input.lastSentAt ? Date.parse(input.lastSentAt) : NaN;
    const cooled =
      !Number.isFinite(lastAt) ||
      input.now - lastAt >= BREAK_WA_RESEND_COOLDOWN_MS;
    return {
      ...base,
      status: "already_sent",
      label: "Already notified",
      can_force_resend: cooled,
    };
  }
  return { ...base, status: "ready", label: "Ready" };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const gate = await requireAdminOrCron(req);
  if (!gate.ok) {
    return json(gate.status, { error: gate.error });
  }

  const isAdmin = gate.mode === "admin" && Boolean(gate.userId);
  if (!isAdmin) {
    return json(403, { error: "Admin only" });
  }

  let body: Body = {};
  try {
    if (req.method !== "GET" && req.headers.get("content-type")?.includes("json")) {
      body = await req.json();
    }
  } catch {
    body = {};
  }

  const action = body.action || (req.method === "GET" ? "check_ready" : "preview");
  const twilio = loadTwilioMessagingConfig("break_day");

  if (action === "check_ready") {
    return json(200, {
      ready: twilio.ready,
      missing: twilio.ready ? [] : twilio.missing,
      kind: BREAK_WA_MESSAGE_KIND,
    });
  }

  const breakDate = String(body.break_date || "").trim().slice(0, 10);
  const shiftType = normalizeShift(body.shift_type || "");
  const location = String(body.location || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(breakDate)) {
    return json(400, { error: "break_date is required (yyyy-MM-dd)" });
  }
  if (!shiftType) {
    return json(400, { error: "shift_type is required" });
  }
  if (!location || location === "all") {
    return json(400, { error: "Pick one location before sending break WhatsApp" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const supabase = createClient(supabaseUrl, serviceKey);

  let creatorName = "Yard Rota";
  let creatorUserId: string | null = gate.userId || null;
  if (gate.userId) {
    const { data: creatorProfile } = await supabase
      .from("profiles")
      .select("id, first_name, last_name")
      .eq("id", gate.userId)
      .maybeSingle();
    creatorName = formatCreatorDisplayName(creatorProfile || {});
  }

  const { data: breakRows, error: breakError } = await supabase
    .from("scheduled_breaks")
    .select(
      "id, user_id, date, shift_type, location, break_start_time, break_duration_minutes",
    )
    .eq("date", breakDate)
    .eq("shift_type", shiftType)
    .eq("location", location)
    .not("user_id", "is", null);

  if (breakError) {
    return json(500, { error: breakError.message || "Could not load breaks" });
  }

  const rows = (breakRows || []) as BreakRow[];
  const byUser = new Map<string, BreakRow[]>();
  for (const row of rows) {
    if (!row.user_id) continue;
    const list = byUser.get(row.user_id) || [];
    list.push(row);
    byUser.set(row.user_id, list);
  }

  const userIds = [...byUser.keys()];
  if (userIds.length === 0) {
    if (action === "preview") {
      return json(200, {
        empty: true,
        people: [],
        summary: { ready: 0, skipped: 0, already_sent: 0 },
        messaging_ready: twilio.ready,
        missing: twilio.ready ? [] : twilio.missing,
        creator_name: creatorName,
        break_date: breakDate,
        shift_type: shiftType,
        location,
      });
    }
    return json(400, { error: "No break assignments for this day" });
  }

  const { data: profiles, error: profileError } = await supabase
    .from("profiles")
    .select("id, first_name, last_name, phone_e164, whatsapp_opt_in, deleted_at, is_active")
    .in("id", userIds);

  if (profileError) {
    return json(500, { error: profileError.message || "Could not load profiles" });
  }

  const profileById = new Map(
    ((profiles || []) as ProfileRow[]).map((p) => [p.id, p]),
  );

  const { data: ledgerRows } = await supabase
    .from("break_whatsapp_sends")
    .select("user_id, status, updated_at, idempotency_key")
    .eq("break_date", breakDate)
    .eq("shift_type", shiftType)
    .eq("location", location)
    .eq("message_kind", BREAK_WA_MESSAGE_KIND)
    .in("user_id", userIds)
    .order("created_at", { ascending: false });

  const latestByUser = new Map<string, LedgerRow>();
  for (const row of (ledgerRows || []) as LedgerRow[]) {
    if (!latestByUser.has(row.user_id)) latestByUser.set(row.user_id, row);
  }

  const now = Date.now();
  const people: PreviewPerson[] = [];
  for (const userId of userIds) {
    const profile = profileById.get(userId);
    if (!profile || profile.deleted_at || profile.is_active === false) continue;
    const windows = (byUser.get(userId) || []).map((r) => ({
      start_time: r.break_start_time,
      duration_minutes: r.break_duration_minutes,
    }));
    const breakBody = formatBreakWhatsAppBody({ dateIso: breakDate, windows });
    const latest = latestByUser.get(userId);
    const alreadySent = Boolean(
      latest && isBlockingStatus(latest.status),
    );
    people.push(
      classifyPerson({
        userId,
        firstName: String(profile.first_name || "").trim() || "there",
        lastName: String(profile.last_name || "").trim(),
        phone: profile.phone_e164,
        optIn: Boolean(profile.whatsapp_opt_in),
        alreadySent,
        lastSentAt: latest?.updated_at || null,
        now,
        breakBody,
      }),
    );
  }

  people.sort((a, b) =>
    `${a.first_name} ${a.last_name}`.localeCompare(`${b.first_name} ${b.last_name}`),
  );

  const summary = people.reduce(
    (acc, p) => {
      if (p.status === "ready") acc.ready += 1;
      else if (p.status === "already_sent") acc.already_sent += 1;
      else acc.skipped += 1;
      return acc;
    },
    { ready: 0, skipped: 0, already_sent: 0 },
  );

  if (action === "preview") {
    return json(200, {
      empty: people.length === 0,
      people,
      summary,
      messaging_ready: twilio.ready,
      missing: twilio.ready ? [] : twilio.missing,
      creator_name: creatorName,
      break_date: breakDate,
      shift_type: shiftType,
      location,
    });
  }

  if (action !== "send") {
    return json(400, { error: "Unsupported action" });
  }

  if (!twilio.ready) {
    return json(503, {
      error: "WhatsApp messaging is not configured",
      missing: twilio.missing,
    });
  }

  const requestedIds = Array.isArray(body.user_ids)
    ? body.user_ids.map((id) => String(id)).filter(Boolean)
    : [];
  if (requestedIds.length === 0) {
    return json(400, { error: "user_ids is required" });
  }

  const forceResend = Boolean(body.force_resend);
  const selected = people.filter((p) => requestedIds.includes(p.user_id));
  const results: Array<Record<string, unknown>> = [];

  for (const person of selected) {
    const profile = profileById.get(person.user_id);
    if (!profile) {
      results.push({ user_id: person.user_id, ok: false, skipped: true, error: "Missing profile" });
      continue;
    }

    if (person.status === "already_sent" && !forceResend) {
      results.push({
        user_id: person.user_id,
        ok: false,
        skipped: true,
        error: "Already notified",
      });
      continue;
    }
    if (person.status !== "ready" && !(person.status === "already_sent" && forceResend && person.can_force_resend)) {
      results.push({
        user_id: person.user_id,
        ok: false,
        skipped: true,
        error: person.label,
      });
      continue;
    }

    const phone = String(profile.phone_e164 || "");
    if (!isValidPhoneE164(phone) || !profile.whatsapp_opt_in) {
      results.push({
        user_id: person.user_id,
        ok: false,
        skipped: true,
        error: "Phone or consent missing",
      });
      continue;
    }

    const baseKey = breakDayIdempotencyKey(
      breakDate,
      shiftType,
      location,
      person.user_id,
    );
    const idempotencyKey =
      forceResend && person.status === "already_sent"
        ? adminResendBreakIdempotencyKey(baseKey)
        : baseKey;

    const { data: inserted, error: insertError } = await supabase
      .from("break_whatsapp_sends")
      .insert({
        break_date: breakDate,
        shift_type: shiftType,
        location,
        message_kind: BREAK_WA_MESSAGE_KIND,
        user_id: person.user_id,
        recipient_e164: phone,
        creator_user_id: creatorUserId,
        creator_name: creatorName,
        break_body: person.break_body,
        status: "queued",
        idempotency_key: idempotencyKey,
        trigger: forceResend ? "admin_resend" : "ui",
      })
      .select("id")
      .maybeSingle();

    if (insertError) {
      // Unique conflict = already queued/sent with same key
      results.push({
        user_id: person.user_id,
        ok: false,
        skipped: true,
        error: insertError.message || "Ledger insert failed",
      });
      continue;
    }

    const contentVariables = buildBreakContentVariables({
      firstName: person.first_name,
      breakBody: person.break_body,
    });

    const send = await sendWhatsAppContentMessage({
      config: twilio.config,
      toE164: phone,
      contentVariables,
    });

    if (!send.ok) {
      await supabase.from("break_whatsapp_sends").update({
        status: "failed",
        error_code: send.errorCode || null,
        error_message: send.errorMessage,
        updated_at: new Date().toISOString(),
      }).eq("id", inserted?.id);
      results.push({
        user_id: person.user_id,
        ok: false,
        error: send.errorMessage,
      });
      continue;
    }

    await supabase.from("break_whatsapp_sends").update({
      status: send.status || "sent",
      provider_message_sid: send.sid,
      updated_at: new Date().toISOString(),
    }).eq("id", inserted?.id);

    results.push({
      user_id: person.user_id,
      ok: true,
      sid: send.sid,
      status: send.status,
    });
  }

  return json(200, {
    results,
    creator_name: creatorName,
    break_date: breakDate,
    shift_type: shiftType,
    location,
  });
});
