/** Twilio WhatsApp Content Template helpers for Yard Rota Edge Functions. */

export type TwilioMessagingConfig = {
  accountSid: string;
  authToken: string;
  whatsappFrom: string;
  contentSid: string;
  appBaseUrl: string;
};

export type TwilioContentSidKind =
  | "precheck"
  | "rota_shunter"
  | "rota_ping"
  | "break_day";

const CONTENT_SID_ENV: Record<TwilioContentSidKind, string> = {
  precheck: "TWILIO_WHATSAPP_CONTENT_SID",
  rota_shunter: "TWILIO_WHATSAPP_CONTENT_SID_ROTA_SHUNTER",
  rota_ping: "TWILIO_WHATSAPP_CONTENT_SID_ROTA_PING",
  break_day: "TWILIO_WHATSAPP_CONTENT_SID_BREAK",
};

/**
 * Load Twilio credentials + one Content SID.
 * Default kind keeps PreCheck reminders on TWILIO_WHATSAPP_CONTENT_SID.
 */
export function loadTwilioMessagingConfig(
  kind: TwilioContentSidKind = "precheck",
):
  | { ready: true; config: TwilioMessagingConfig }
  | { ready: false; missing: string[] } {
  const accountSid = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
  const authToken = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
  const whatsappFrom = Deno.env.get("TWILIO_WHATSAPP_FROM") || "";
  const contentSidEnv = CONTENT_SID_ENV[kind] || CONTENT_SID_ENV.precheck;
  const contentSid = Deno.env.get(contentSidEnv) || "";
  const appBaseUrl = (Deno.env.get("APP_BASE_URL") || "").replace(/\/$/, "");

  const missing: string[] = [];
  if (!accountSid) missing.push("TWILIO_ACCOUNT_SID");
  if (!authToken) missing.push("TWILIO_AUTH_TOKEN");
  if (!whatsappFrom) missing.push("TWILIO_WHATSAPP_FROM");
  if (!contentSid) missing.push(contentSidEnv);
  if (!appBaseUrl) missing.push("APP_BASE_URL");

  if (missing.length) return { ready: false, missing };

  return {
    ready: true,
    config: { accountSid, authToken, whatsappFrom, contentSid, appBaseUrl },
  };
}

export function messagingReady(kind: TwilioContentSidKind = "precheck"): boolean {
  return loadTwilioMessagingConfig(kind).ready;
}

export function buildPrecheckContentVariables(input: {
  firstName: string;
  startTime: string;
  endTime: string;
  appBaseUrl: string;
}): Record<string, string> {
  const name = (input.firstName || "there").trim() || "there";
  const window = `${input.startTime || "??:??"}-${input.endTime || "??:??"}`;
  const link = `${input.appBaseUrl}/precheck`;
  // Content template vars {{1}} name, {{2}} shift window, {{3}} link
  return { "1": name, "2": window, "3": link };
}

/**
 * Rota week summary v4 (`yard_rota_week_shunter_v4`):
 * {{1}} name {{2}} week range {{3}}…{{9}} fixed Sat→Fri day lines {{10}} creator
 * No location header var — location is inside each day line.
 * Day values must never be empty (use em dash `—` for unused slots).
 */
export function buildRotaShunterContentVariables(input: {
  firstName: string;
  weekRange: string;
  dayValues: string[];
  creatorName: string;
}): Record<string, string> {
  const name = (input.firstName || "there").trim() || "there";
  const days = Array.isArray(input.dayValues) ? input.dayValues : [];
  const vars: Record<string, string> = {
    "1": name,
    "2": (input.weekRange || "").trim() || "this week",
    "10": (input.creatorName || "").trim() || "Yard Rota",
  };
  for (let i = 0; i < 7; i += 1) {
    const value = String(days[i] || "").trim() || "—";
    vars[String(i + 3)] = value;
  }
  return vars;
}

/** Manual assignment ping: {{1}} name {{2}} shift {{3}} location {{4}} creator */
export function buildRotaPingContentVariables(input: {
  firstName: string;
  shiftSummary: string;
  location: string;
  creatorName: string;
}): Record<string, string> {
  const name = (input.firstName || "there").trim() || "there";
  return {
    "1": name,
    "2": (input.shiftSummary || "").trim() || "see app",
    "3": (input.location || "").trim() || "yard",
    "4": (input.creatorName || "").trim() || "Yard Rota",
  };
}

/**
 * Break-day notify (`yard_break_day_v1`):
 * {{1}} first name {{2}} full break sentence (date + one or first/second windows)
 */
export function buildBreakContentVariables(input: {
  firstName: string;
  breakBody: string;
}): Record<string, string> {
  const name = (input.firstName || "there").trim() || "there";
  return {
    "1": name,
    "2": (input.breakBody || "").trim() || "see app for your break time",
  };
}

export type TwilioSendResult =
  | { ok: true; sid: string; status: string }
  | { ok: false; status: number; errorCode?: string; errorMessage: string };

/** Public Twilio status webhook URL for delivery updates. */
export function resolveTwilioStatusCallbackUrl(): string | null {
  const configured = (Deno.env.get("TWILIO_STATUS_CALLBACK_URL") || "").trim();
  if (configured) return configured.replace(/\/$/, "");

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
  if (!supabaseUrl) return null;
  return `${supabaseUrl}/functions/v1/twilio-whatsapp-status`;
}

export async function sendWhatsAppContentMessage(params: {
  config: TwilioMessagingConfig;
  toE164: string;
  contentVariables: Record<string, string>;
}): Promise<TwilioSendResult> {
  const { config, toE164, contentVariables } = params;
  const url =
    `https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`;
  const body = new URLSearchParams({
    To: `whatsapp:${toE164}`,
    From: config.whatsappFrom.startsWith("whatsapp:")
      ? config.whatsappFrom
      : `whatsapp:${config.whatsappFrom}`,
    ContentSid: config.contentSid,
    ContentVariables: JSON.stringify(contentVariables),
  });

  const statusCallback = resolveTwilioStatusCallbackUrl();
  if (statusCallback) {
    body.set("StatusCallback", statusCallback);
  } else {
    console.warn(
      "[twilio-wa] StatusCallback omitted: set TWILIO_STATUS_CALLBACK_URL or SUPABASE_URL",
    );
  }

  const auth = btoa(`${config.accountSid}:${config.authToken}`);
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      errorCode: String(json?.code || res.status),
      errorMessage: String(json?.message || "Twilio send failed"),
    };
  }

  return {
    ok: true,
    sid: String(json.sid || ""),
    status: String(json.status || "queued"),
  };
}

/** Validate X-Twilio-Signature for status callbacks (form body). */
export async function validateTwilioSignature(params: {
  authToken: string;
  signature: string | null;
  url: string;
  form: URLSearchParams;
}): Promise<boolean> {
  const { authToken, signature, url, form } = params;
  if (!signature || !authToken) return false;

  const keys = [...form.keys()].sort();
  let data = url;
  for (const key of keys) {
    data += key + (form.get(key) ?? "");
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(authToken),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(data),
  );
  const bytes = new Uint8Array(mac);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  const digest = btoa(binary);
  return digest === signature;
}
