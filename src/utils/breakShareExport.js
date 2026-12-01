/**
 * Pure helpers for Breaks share: clean picture/text export + WhatsApp body text.
 */

const ORDINAL_LABELS = ['first', 'second', 'third', 'fourth', 'fifth'];

/**
 * @param {unknown} timeStr HH:mm or HH:mm:ss
 * @returns {string} HH:mm
 */
export function formatBreakTimeHhMm(timeStr) {
  if (timeStr == null || timeStr === '') return '??:??';
  const s = String(timeStr).trim();
  const match = s.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return s.slice(0, 5) || '??:??';
  return `${String(Number(match[1])).padStart(2, '0')}:${match[2]}`;
}

/**
 * @param {unknown} startTime
 * @param {unknown} durationMinutes
 * @returns {string} HH:mm
 */
export function formatBreakEndTime(startTime, durationMinutes) {
  const start = formatBreakTimeHhMm(startTime);
  const match = start.match(/^(\d{2}):(\d{2})$/);
  const mins = Number(durationMinutes);
  if (!match || !Number.isFinite(mins)) return '??:??';
  const total = Number(match[1]) * 60 + Number(match[2]) + mins;
  const endMins = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const hh = String(Math.floor(endMins / 60)).padStart(2, '0');
  const mm = String(endMins % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Sort key for night-aware wall clock: 00:00–06:59 after evening slots.
 * @param {unknown} startTime
 * @returns {number}
 */
export function breakStartSortMinutes(startTime) {
  const hhmm = formatBreakTimeHhMm(startTime);
  const match = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!match) return 0;
  let minutes = Number(match[1]) * 60 + Number(match[2]);
  if (minutes < 7 * 60) minutes += 24 * 60;
  return minutes;
}

/**
 * @param {unknown} iso yyyy-MM-dd
 * @returns {string} e.g. Tuesday 1 December 2026
 */
export function formatBreakShareDateLong(iso) {
  if (iso == null || iso === '') return 'Date not selected';
  const raw = String(iso).trim().slice(0, 10);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return raw;
  const dt = new Date(`${raw}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return raw;
  const parts = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatToParts(dt);
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  // Avoid en-GB comma after weekday ("Tuesday, 1 December…")
  return `${get('weekday')} ${get('day')} ${get('month')} ${get('year')}`.trim();
}

/**
 * @param {{ start_time?: string, duration_minutes?: number }[]} windows
 * @returns {string} e.g. 21:00–22:00 or first break …, second break …
 */
export function formatBreakWindowsPhrase(windows) {
  const list = (Array.isArray(windows) ? windows : [])
    .map((w) => ({
      start: formatBreakTimeHhMm(w?.start_time),
      end: formatBreakEndTime(w?.start_time, w?.duration_minutes),
      sort: breakStartSortMinutes(w?.start_time),
    }))
    .sort((a, b) => a.sort - b.sort);

  if (list.length === 0) return 'see app for your break time';
  if (list.length === 1) {
    return `your break is ${list[0].start}–${list[0].end}`;
  }
  return list
    .map((w, i) => {
      const label = ORDINAL_LABELS[i] || `break ${i + 1}`;
      return `${label} break ${w.start}–${w.end}`;
    })
    .join(', ');
}

/**
 * Full WhatsApp sentence body (goes into Content Template {{2}}).
 * @param {{ dateIso: string, windows: { start_time?: string, duration_minutes?: number }[] }} input
 */
export function formatBreakWhatsAppBody(input) {
  const dateLabel = formatBreakShareDateLong(input?.dateIso);
  const phrase = formatBreakWindowsPhrase(input?.windows || []);
  return `${dateLabel}, ${phrase}`;
}

/**
 * @param {{
 *   dateIso: string,
 *   locationLabel: string,
 *   shiftLabel: string,
 *   slots: Array<{
 *     id: string,
 *     start_time?: string,
 *     duration_minutes?: number,
 *     names: string[],
 *   }>,
 * }} input
 */
export function buildBreakShareHeading(input) {
  const dateLabel = formatBreakShareDateLong(input?.dateIso);
  const location = (input?.locationLabel || 'All locations').trim() || 'All locations';
  const shift = (input?.shiftLabel || '').trim() || 'Shift';
  return `${dateLabel} · ${location} · ${shift}`;
}

/**
 * Ordered slots with people for export (skip empty).
 * @param {{
 *   slots: Array<{ id: string, start_time?: string, duration_minutes?: number }>,
 *   assignments: Array<{ slot_id?: string|null, user_id?: string, user_name?: string, slot_data?: { start_time?: string, duration_minutes?: number } }>,
 *   getNamesForSlot?: (slotId: string) => string[],
 * }} input
 */
export function buildBreakShareRows(input) {
  const slots = Array.isArray(input?.slots) ? input.slots : [];
  const getNames =
    typeof input?.getNamesForSlot === 'function'
      ? input.getNamesForSlot
      : (slotId) => {
          const assignments = Array.isArray(input?.assignments) ? input.assignments : [];
          return assignments
            .filter((a) => a.slot_id === slotId)
            .map((a) => String(a.user_name || '').trim())
            .filter(Boolean);
        };

  return slots
    .map((slot) => {
      const names = getNames(slot.id);
      return {
        id: slot.id,
        start_time: slot.start_time,
        duration_minutes: slot.duration_minutes,
        startLabel: formatBreakTimeHhMm(slot.start_time),
        endLabel: formatBreakEndTime(slot.start_time, slot.duration_minutes),
        names: [...names],
        sort: breakStartSortMinutes(slot.start_time),
      };
    })
    .filter((row) => row.names.length > 0)
    .sort((a, b) => a.sort - b.sort);
}

/**
 * Plain-text list for clipboard.
 */
export function buildBreaksTextList(input) {
  const heading = buildBreakShareHeading(input);
  const rows = buildBreakShareRows(input);
  if (rows.length === 0) return `${heading}\n\nNo breaks assigned.`;
  const blocks = rows.map((row) => {
    const people = row.names.join('\n');
    return `${row.startLabel} - ${row.endLabel}\n${people}`;
  });
  return `${heading}\n\n${blocks.join('\n\n')}`;
}

/**
 * Off-DOM HTML for clean picture capture (no avatars / remove buttons).
 * @returns {string}
 */
export function buildBreaksExportHtml(input) {
  const heading = buildBreakShareHeading(input);
  const rows = buildBreakShareRows(input);
  const escape = (value) =>
    String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const cards = rows.length
    ? rows
        .map((row) => {
          const people = row.names
            .map(
              (name) =>
                `<div style="padding:8px 10px;margin:0 0 6px;background:#f3f4f6;border:1px solid #d1d5db;border-radius:8px;font-size:14px;font-weight:600;color:#111827;line-height:1.35;">${escape(name)}</div>`,
            )
            .join('');
          return `<div style="background:#ffffff;border:1px solid #d1d5db;border-radius:12px;padding:14px;box-sizing:border-box;break-inside:avoid;">
  <div style="font-size:16px;font-weight:700;color:#111827;margin-bottom:10px;">${escape(row.startLabel)} - ${escape(row.endLabel)}</div>
  ${people}
</div>`;
        })
        .join('\n')
    : `<div style="color:#6b7280;font-size:14px;">No breaks assigned.</div>`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #f3f4f6; color: #374151; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
</style></head>
<body>
  <div id="breaks-export-root" style="padding:16px;background:#f3f4f6;">
    <div style="font-size:18px;font-weight:600;color:#111827;margin-bottom:14px;">${escape(heading)}</div>
    <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;align-items:start;">
      ${cards}
    </div>
  </div>
</body></html>`;
}

/**
 * Group a person's break windows for WhatsApp from share rows / assignments.
 * @param {{
 *   userId: string,
 *   slots: Array<{ id: string, start_time?: string, duration_minutes?: number }>,
 *   assignments: Array<{ user_id?: string, slot_id?: string|null, slot_data?: { start_time?: string, duration_minutes?: number } }>,
 * }} input
 */
export function collectUserBreakWindows(input) {
  const userId = input?.userId;
  const slotsById = new Map(
    (Array.isArray(input?.slots) ? input.slots : []).map((s) => [s.id, s]),
  );
  const windows = [];
  for (const assignment of Array.isArray(input?.assignments) ? input.assignments : []) {
    if (assignment.user_id !== userId) continue;
    const fromSlot = assignment.slot_id ? slotsById.get(assignment.slot_id) : null;
    const start =
      fromSlot?.start_time ||
      assignment.slot_data?.start_time ||
      null;
    const duration =
      fromSlot?.duration_minutes ??
      assignment.slot_data?.duration_minutes ??
      null;
    if (!start) continue;
    windows.push({ start_time: start, duration_minutes: duration });
  }
  windows.sort((a, b) => breakStartSortMinutes(a.start_time) - breakStartSortMinutes(b.start_time));
  return windows;
}
