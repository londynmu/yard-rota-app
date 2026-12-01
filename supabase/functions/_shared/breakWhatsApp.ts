/** Break-day WhatsApp helpers for Edge Functions (mirrors src/utils/breakWhatsApp.js + share body). */

export const BREAK_WA_MESSAGE_KIND = "break_day";

export const BREAK_WA_BLOCKING_STATUSES = [
  "queued",
  "sent",
  "delivered",
  "accepted",
  "read",
] as const;

export const BREAK_WA_RESEND_COOLDOWN_MS = 15 * 60 * 1000;

export function isValidPhoneE164(value: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(String(value || "").trim());
}

export function breakDayIdempotencyKey(
  breakDateIso: string,
  shiftType: string,
  location: string,
  userId: string,
): string {
  const date = String(breakDateIso || "").trim().slice(0, 10);
  const shift = String(shiftType || "").trim().toLowerCase();
  const loc = String(location || "").trim() || "all";
  return `break_day:${date}:${shift}:${loc}:${userId}`;
}

export function adminResendBreakIdempotencyKey(
  baseKey: string,
  at: string | number | Date = Date.now(),
): string {
  const stamp = at instanceof Date ? at.toISOString() : String(at);
  return `${baseKey}:resend:${stamp}`;
}

export function isBlockingStatus(status: string): boolean {
  return (BREAK_WA_BLOCKING_STATUSES as readonly string[]).includes(
    String(status || "").toLowerCase(),
  );
}

export function formatBreakTimeHhMm(timeStr: unknown): string {
  if (timeStr == null || timeStr === "") return "??:??";
  const s = String(timeStr).trim();
  const match = s.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return s.slice(0, 5) || "??:??";
  return `${String(Number(match[1])).padStart(2, "0")}:${match[2]}`;
}

export function formatBreakEndTime(
  startTime: unknown,
  durationMinutes: unknown,
): string {
  const start = formatBreakTimeHhMm(startTime);
  const match = start.match(/^(\d{2}):(\d{2})$/);
  const mins = Number(durationMinutes);
  if (!match || !Number.isFinite(mins)) return "??:??";
  const total = Number(match[1]) * 60 + Number(match[2]) + mins;
  const endMins = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const hh = String(Math.floor(endMins / 60)).padStart(2, "0");
  const mm = String(endMins % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function breakStartSortMinutes(startTime: unknown): number {
  const hhmm = formatBreakTimeHhMm(startTime);
  const match = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!match) return 0;
  let minutes = Number(match[1]) * 60 + Number(match[2]);
  if (minutes < 7 * 60) minutes += 24 * 60;
  return minutes;
}

export function formatBreakShareDateLong(iso: string): string {
  if (!iso) return "Date not selected";
  const raw = String(iso).trim().slice(0, 10);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return raw;
  const dt = new Date(`${raw}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return raw;
  const parts = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).formatToParts(dt);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
  // Avoid en-GB comma after weekday ("Tuesday, 1 December…")
  return `${get("weekday")} ${get("day")} ${get("month")} ${get("year")}`.trim();
}

const ORDINAL_LABELS = ["first", "second", "third", "fourth", "fifth"];

export function formatBreakWindowsPhrase(
  windows: Array<{ start_time?: string; duration_minutes?: number }>,
): string {
  const list = (Array.isArray(windows) ? windows : [])
    .map((w) => ({
      start: formatBreakTimeHhMm(w?.start_time),
      end: formatBreakEndTime(w?.start_time, w?.duration_minutes),
      sort: breakStartSortMinutes(w?.start_time),
    }))
    .sort((a, b) => a.sort - b.sort);

  if (list.length === 0) return "see app for your break time";
  if (list.length === 1) {
    return `your break is ${list[0].start}–${list[0].end}`;
  }
  return list
    .map((w, i) => {
      const label = ORDINAL_LABELS[i] || `break ${i + 1}`;
      return `${label} break ${w.start}–${w.end}`;
    })
    .join(", ");
}

export function formatBreakWhatsAppBody(input: {
  dateIso: string;
  windows: Array<{ start_time?: string; duration_minutes?: number }>;
}): string {
  const dateLabel = formatBreakShareDateLong(input?.dateIso);
  const phrase = formatBreakWindowsPhrase(input?.windows || []);
  return `${dateLabel}, ${phrase}`;
}

export function formatCreatorDisplayName(profile: {
  first_name?: string | null;
  last_name?: string | null;
}): string {
  const name = [profile?.first_name, profile?.last_name]
    .map((p) => String(p || "").trim())
    .filter(Boolean)
    .join(" ")
    .trim();
  return name || "Yard Rota";
}
