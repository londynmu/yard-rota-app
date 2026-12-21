/** Mirrors src/utils/rotaAssignmentPush.js for Edge digests. */

export const ROTA_ASSIGNMENT_PUSH_TYPE = "rota_assignment_digest";

function parseYmdUtc(ymd: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ""));
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

export function addDaysYmd(ymd: string, days: number): string {
  const date = parseYmdUtc(ymd);
  if (!date) return String(ymd || "");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Saturday keeps the week that started that day; otherwise Saturday on or after tomorrow. */
export function londonRotaNoticeWeekStart(londonTodayYmd: string): string {
  const today = String(londonTodayYmd || "");
  const date = parseYmdUtc(today);
  if (!date) return today;
  if (date.getUTCDay() === 6) return today;
  const tomorrow = addDaysYmd(today, 1);
  const tomorrowDate = parseYmdUtc(tomorrow);
  if (!tomorrowDate) return tomorrow;
  const add = (6 - tomorrowDate.getUTCDay() + 7) % 7;
  return addDaysYmd(tomorrow, add);
}

export function latestNotifiedRoster(
  rows: Array<{ created_at?: string | null; metadata?: { week_start?: string; roster?: string } | null }>,
  weekStart: string,
): { found: boolean; roster: string } {
  const wanted = String(weekStart || "");
  const ordered = [...(rows || [])].sort((a, b) =>
    String(b?.created_at || "").localeCompare(String(a?.created_at || "")),
  );
  for (const row of ordered) {
    const meta = row?.metadata || {};
    if (String(meta.week_start || "") !== wanted) continue;
    if (!Object.prototype.hasOwnProperty.call(meta, "roster")) continue;
    // Empty roster means the week was cleared. That is still the last notice.
    return { found: true, roster: String(meta.roster ?? "") };
  }
  return { found: false, roster: "" };
}

/** Compact digest so two full weekly rosters stay inside the btree key limit. */
export function rosterFingerprintDigest(value: string): string {
  const text = String(value || "");
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return `${hash.toString(16).padStart(16, "0")}:${text.length}`;
}

export function rotaChangeIdempotencyKey(
  weekStart: string,
  userId: string,
  previous: string,
  current: string,
): string {
  return `rota_change:${weekStart}:${userId}:${rosterFingerprintDigest(previous)}:${rosterFingerprintDigest(current)}`;
}

/** Saturday change notices are about the week that already started. */
export function rotaChangeNoticeBody(londonTodayYmd: string): string {
  const date = parseYmdUtc(londonTodayYmd);
  if (date && date.getUTCDay() === 6) {
    return "Your rota for this week has changed. Open My Rota.";
  }
  return "Your rota for next week has changed. Open My Rota.";
}

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function weekdayShort(ymd: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!match) return "";
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return WEEKDAY_SHORT[date.getUTCDay()] || "";
}

/** Short phone body. Full day lines stay in the inbox. */
export function formatRotaAssignmentDigestBody(
  count: number,
  dates: string[] = [],
): string {
  const n = Math.max(0, Number(count) || 0);
  const days = [...new Set(dates.map(weekdayShort).filter(Boolean))];
  const dayBit = days.length > 0 ? `: ${days.join(", ")}` : "";
  if (n <= 1 && days.length === 0) {
    return "Your rota for next week is ready. Open My Rota.";
  }
  const shiftWord = n === 1 ? "shift" : "shifts";
  return `Your rota for next week is ready (${n} ${shiftWord}${dayBit}). Open My Rota.`;
}

export function formatRotaDigestInboxMessage(
  shifts: Array<{ label: string }>,
): string {
  if (!shifts.length) {
    return "Your rota for next week is ready. Open My Rota.";
  }
  return shifts.map((shift) => shift.label).join("\n");
}

export type AssignmentPushRow = {
  user_id: string;
  scheduled_rota_id: string;
  idempotency_key: string;
  fcm_token: string | null;
  week_start?: string | null;
};

export type AssignmentPushGroup = {
  user_id: string;
  fcm_token: string;
  fcm_tokens: string[];
  scheduled_rota_ids: string[];
  idempotency_keys: string[];
  week_start: string;
  count: number;
};

export function groupRotaAssignmentPushTargets(
  rows: AssignmentPushRow[],
): AssignmentPushGroup[] {
  const byUser = new Map<
    string,
    {
      user_id: string;
      fcm_tokens: string[];
      scheduled_rota_ids: string[];
      idempotency_keys: string[];
      week_start: string;
      seenRota: Set<string>;
      seenToken: Set<string>;
    }
  >();

  for (const row of rows || []) {
    const userId = String(row?.user_id || "");
    const token = String(row?.fcm_token || "");
    const rotaId = String(row?.scheduled_rota_id || "");
    const key = String(row?.idempotency_key || "");
    if (!userId || !rotaId || !key) continue;
    let bucket = byUser.get(userId);
    if (!bucket) {
      bucket = {
        user_id: userId,
        fcm_tokens: [],
        scheduled_rota_ids: [],
        idempotency_keys: [],
        week_start: String(row?.week_start || ""),
        seenRota: new Set(),
        seenToken: new Set(),
      };
      byUser.set(userId, bucket);
    }
    if (token && !bucket.seenToken.has(token)) {
      bucket.seenToken.add(token);
      bucket.fcm_tokens.push(token);
    }
    if (bucket.seenRota.has(rotaId)) continue;
    bucket.seenRota.add(rotaId);
    bucket.scheduled_rota_ids.push(rotaId);
    bucket.idempotency_keys.push(key);
  }

  return [...byUser.values()].map((bucket) => ({
    user_id: bucket.user_id,
    fcm_token: bucket.fcm_tokens[0] || "",
    fcm_tokens: bucket.fcm_tokens,
    scheduled_rota_ids: bucket.scheduled_rota_ids,
    idempotency_keys: bucket.idempotency_keys,
    week_start: bucket.week_start,
    count: bucket.scheduled_rota_ids.length,
  }));
}

export type RotaShiftDetail = {
  id: string;
  date: string;
  location: string;
  shift_type: string;
  start_time: string;
  end_time: string;
  label: string;
};

function timeHm(value: unknown): string {
  const raw = String(value ?? "");
  return raw.length >= 5 ? raw.slice(0, 5) : raw;
}

function dateGb(value: unknown): string {
  const raw = String(value ?? "");
  // YYYY-MM-DD -> DD/MM/YYYY
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!m) return raw;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/** Human line for inbox: "24/11/2026 · NRC · day · 07:00-17:00" */
export function formatRotaShiftDetailLabel(row: {
  date?: unknown;
  location?: unknown;
  shift_type?: unknown;
  start_time?: unknown;
  end_time?: unknown;
}): string {
  const date = dateGb(row.date);
  const location = String(row.location ?? "").trim() || "Unknown";
  const shift = String(row.shift_type ?? "").trim() || "shift";
  const start = timeHm(row.start_time) || "??:??";
  const end = timeHm(row.end_time) || "??:??";
  return `${date} · ${location} · ${shift} · ${start}-${end}`;
}

export function mapRotaShiftDetails(
  rows: Array<Record<string, unknown>> | null | undefined,
): RotaShiftDetail[] {
  return (rows || [])
    .map((row) => {
      const id = String(row.id ?? "");
      if (!id) return null;
      return {
        id,
        date: String(row.date ?? ""),
        location: String(row.location ?? ""),
        shift_type: String(row.shift_type ?? ""),
        start_time: timeHm(row.start_time),
        end_time: timeHm(row.end_time),
        label: formatRotaShiftDetailLabel(row),
      };
    })
    .filter((row): row is RotaShiftDetail => row != null);
}
