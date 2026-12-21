/**
 * Pure helpers for FCM rota-assignment digests (added-to-shift only).
 */

export const ROTA_ASSIGNMENT_PUSH_TYPE = 'rota_assignment_digest';

function parseYmdUtc(ymd) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

export function addDaysYmd(ymd, days) {
  const date = parseYmdUtc(ymd);
  if (!date) return String(ymd || '');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Sat→Fri week used by Friday digest retries and Saturday change notices.
 * Saturday keeps the week that started that day. Other days use the Saturday
 * on or after tomorrow, matching the Friday "next week" digest.
 * @param {string} londonTodayYmd
 * @returns {string}
 */
export function londonRotaNoticeWeekStart(londonTodayYmd) {
  const today = String(londonTodayYmd || '');
  const date = parseYmdUtc(today);
  if (!date) return today;
  if (date.getUTCDay() === 6) return today;
  const tomorrow = addDaysYmd(today, 1);
  const tomorrowDate = parseYmdUtc(tomorrow);
  if (!tomorrowDate) return tomorrow;
  const add = (6 - tomorrowDate.getUTCDay() + 7) % 7;
  return addDaysYmd(tomorrow, add);
}

/**
 * Last roster the user was told about for this Sat→Fri week.
 * Change notices must follow this, not only the original Friday digest.
 * @param {Array<{ created_at?: string, metadata?: { week_start?: string, roster?: string } }>} rows
 * @param {string} weekStart
 * @returns {{ found: boolean, roster: string }}
 */
export function latestNotifiedRoster(rows, weekStart) {
  const wanted = String(weekStart || '');
  const ordered = [...(rows || [])].sort((a, b) =>
    String(b?.created_at || '').localeCompare(String(a?.created_at || '')),
  );
  for (const row of ordered) {
    const meta = row?.metadata || {};
    if (String(meta.week_start || '') !== wanted) continue;
    if (!Object.prototype.hasOwnProperty.call(meta, 'roster')) continue;
    // Empty roster means the week was cleared. That is still the last notice.
    return { found: true, roster: String(meta.roster ?? '') };
  }
  return { found: false, roster: '' };
}

/** Compact digest so two full weekly rosters stay inside the btree key limit. */
export function rosterFingerprintDigest(value) {
  const text = String(value || '');
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return `${hash.toString(16).padStart(16, '0')}:${text.length}`;
}

export function rotaChangeIdempotencyKey(weekStart, userId, previous, current) {
  return `rota_change:${weekStart}:${userId}:${rosterFingerprintDigest(previous)}:${rosterFingerprintDigest(current)}`;
}

/** Saturday change notices are about the week that already started. */
export function rotaChangeNoticeBody(londonTodayYmd) {
  const date = parseYmdUtc(londonTodayYmd);
  if (date && date.getUTCDay() === 6) {
    return 'Your rota for this week has changed. Open My Rota.';
  }
  return 'Your rota for next week has changed. Open My Rota.';
}

/**
 * Friday Sat→Fri week digest copy (own shifts only).
 * @param {number} count
 * @returns {string}
 */
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function weekdayShort(ymd) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || ''));
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return WEEKDAY_SHORT[date.getUTCDay()] || '';
}

export function formatRotaAssignmentDigestBody(count, dates = []) {
  const n = Math.max(0, Number(count) || 0);
  const days = [...new Set((dates || []).map(weekdayShort).filter(Boolean))];
  const dayBit = days.length > 0 ? `: ${days.join(', ')}` : '';
  if (n <= 1 && days.length === 0) {
    return 'Your rota for next week is ready. Open My Rota.';
  }
  const shiftWord = n === 1 ? 'shift' : 'shifts';
  return `Your rota for next week is ready (${n} ${shiftWord}${dayBit}). Open My Rota.`;
}

/**
 * Group due ledger rows by user; slot list + ordered unique FCM tokens.
 * @param {Array<{
 *   user_id: string,
 *   scheduled_rota_id: string,
 *   idempotency_key: string,
 *   fcm_token: string,
 * }>} rows
 * @returns {Array<{
 *   user_id: string,
 *   fcm_token: string,
 *   fcm_tokens: string[],
 *   scheduled_rota_ids: string[],
 *   idempotency_keys: string[],
 *   count: number,
 * }>}
 */
export function groupRotaAssignmentPushTargets(rows) {
  const byUser = new Map();
  for (const row of rows || []) {
    const userId = String(row?.user_id || '');
    const token = String(row?.fcm_token || '');
    const rotaId = String(row?.scheduled_rota_id || '');
    const key = String(row?.idempotency_key || '');
    if (!userId || !rotaId || !key) continue;
    let bucket = byUser.get(userId);
    if (!bucket) {
      bucket = {
        user_id: userId,
        fcm_tokens: [],
        scheduled_rota_ids: [],
        idempotency_keys: [],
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
    fcm_token: bucket.fcm_tokens[0] || '',
    fcm_tokens: bucket.fcm_tokens,
    scheduled_rota_ids: bucket.scheduled_rota_ids,
    idempotency_keys: bucket.idempotency_keys,
    count: bucket.scheduled_rota_ids.length,
  }));
}

function timeHm(value) {
  const raw = String(value ?? '');
  return raw.length >= 5 ? raw.slice(0, 5) : raw;
}

function dateGb(value) {
  const raw = String(value ?? '');
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!m) return raw;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/** Human line for inbox: "24/11/2026 · NRC · day · 07:00-17:00" */
export function formatRotaShiftDetailLabel(row) {
  const date = dateGb(row?.date);
  const location = String(row?.location ?? '').trim() || 'Unknown';
  const shift = String(row?.shift_type ?? '').trim() || 'shift';
  const start = timeHm(row?.start_time) || '??:??';
  const end = timeHm(row?.end_time) || '??:??';
  return `${date} · ${location} · ${shift} · ${start}-${end}`;
}

export function mapRotaShiftDetails(rows) {
  return (rows || [])
    .map((row) => {
      const id = String(row?.id || '');
      if (!id) return null;
      return {
        id,
        date: String(row.date ?? ''),
        location: String(row.location ?? ''),
        shift_type: String(row.shift_type ?? ''),
        start_time: timeHm(row.start_time),
        end_time: timeHm(row.end_time),
        label: formatRotaShiftDetailLabel(row),
      };
    })
    .filter(Boolean);
}

/** Prefer metadata.shifts snapshot; otherwise build labels from live rota rows. */
export function resolveNotificationShiftLabels(metadata, rotaRowsById = {}) {
  const snapshot = Array.isArray(metadata?.shifts) ? metadata.shifts : [];
  if (snapshot.length > 0) {
    return snapshot
      .map((row) => String(row?.label || formatRotaShiftDetailLabel(row) || '').trim())
      .filter(Boolean);
  }
  const ids = Array.isArray(metadata?.scheduled_rota_ids)
    ? metadata.scheduled_rota_ids
    : [];
  return ids
    .map((id) => {
      const row = rotaRowsById[id];
      return row ? formatRotaShiftDetailLabel(row) : null;
    })
    .filter(Boolean);
}
