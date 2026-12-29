/**
 * Rules for putting a break reminder card back on the inbox list.
 * Mirrors the retry loop in send-break-push-reminders.
 */

export function addMinutesHm(hm, minutes) {
  const match = /^(\d{2}):(\d{2})$/.exec(hm);
  if (!match) return hm;
  const total = Number(match[1]) * 60 + Number(match[2]) + minutes;
  const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const hour = String(Math.floor(wrapped / 60)).padStart(2, '0');
  const minute = String(wrapped % 60).padStart(2, '0');
  return `${hour}:${minute}`;
}

export function breakBody(kind, hm) {
  if (!hm) return '';
  if (kind === 't5_end') {
    return `Your break ends in 5 minutes (${hm})`;
  }
  if (kind === 'start') {
    return `Your break starts now (${hm})`;
  }
  return `Your break starts in 10 minutes (${hm})`;
}

function durationMinutes(value) {
  if (value == null || value === '') return 30;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 30;
}

/**
 * @param {{
 *   kind: string,
 *   reminderHm?: string | null,
 *   breakRow?: { break_start_time?: string | null, break_duration_minutes?: number | null } | null,
 *   inboxWrittenAt?: string | null,
 * }} input
 * @returns {{ skip: true, reason: string } | { skip: false, hm: string, message: string }}
 */
export function decideBreakInboxRetry(input) {
  if (input.inboxWrittenAt) {
    return { skip: true, reason: 'already_written' };
  }
  if (!input.breakRow) {
    return { skip: true, reason: 'break_missing' };
  }

  const startHm = String(input.breakRow.break_start_time || '').slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(startHm)) {
    return { skip: true, reason: 'empty_time' };
  }

  const duration = durationMinutes(input.breakRow.break_duration_minutes);
  const endHm = addMinutesHm(startHm, duration);
  const currentHm = input.kind === 't5_end' ? endHm : startHm;
  const storedHm = String(input.reminderHm || '').slice(0, 5);

  if (storedHm && storedHm !== currentHm) {
    return { skip: true, reason: 'time_changed' };
  }

  const hm = storedHm || currentHm;
  if (!hm) {
    return { skip: true, reason: 'empty_time' };
  }

  return { skip: false, hm, message: breakBody(input.kind, hm) };
}
