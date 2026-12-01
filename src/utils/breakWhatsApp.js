/**
 * Pure helpers for break-day WhatsApp (ledger keys + recipient classify).
 */

import { isValidPhoneE164 } from './phoneE164';

export const BREAK_WA_MESSAGE_KIND = 'break_day';

/** Successful / in-flight statuses that count as "already notified". */
export const BREAK_WA_BLOCKING_STATUSES = Object.freeze([
  'queued',
  'sent',
  'delivered',
  'accepted',
  'read',
]);

/** Conscious resend cooldown (ms). */
export const BREAK_WA_RESEND_COOLDOWN_MS = 15 * 60 * 1000;

/**
 * @param {string} breakDateIso
 * @param {string} shiftType
 * @param {string} location
 * @param {string} userId
 */
export function breakDayIdempotencyKey(breakDateIso, shiftType, location, userId) {
  const date = String(breakDateIso || '').trim().slice(0, 10);
  const shift = String(shiftType || '').trim().toLowerCase();
  const loc = String(location || '').trim() || 'all';
  return `break_day:${date}:${shift}:${loc}:${userId}`;
}

/**
 * @param {string} baseKey
 * @param {string|number|Date} [at]
 */
export function adminResendBreakIdempotencyKey(baseKey, at = Date.now()) {
  const stamp = at instanceof Date ? at.toISOString() : String(at);
  return `${baseKey}:resend:${stamp}`;
}

export function isBreakWhatsAppBlockingStatus(status) {
  return BREAK_WA_BLOCKING_STATUSES.includes(String(status || '').toLowerCase());
}

/**
 * @param {{
 *   userId: string,
 *   firstName?: string,
 *   lastName?: string,
 *   phone?: string|null,
 *   whatsappOptIn?: boolean,
 *   alreadySent?: boolean,
 *   lastSentAt?: string|null,
 *   now?: number,
 *   breakBody?: string,
 * }} person
 */
export function classifyBreakWhatsAppRecipient(person, opts = {}) {
  const now = opts.now ?? Date.now();
  const base = {
    user_id: person.userId,
    first_name: person.firstName || '',
    last_name: person.lastName || '',
    break_body: person.breakBody || '',
    can_force_resend: false,
  };

  if (!isValidPhoneE164(String(person.phone || ''))) {
    return { ...base, status: 'skipped_no_phone', label: 'Skipped: no phone' };
  }
  if (!person.whatsappOptIn) {
    return {
      ...base,
      status: 'skipped_no_consent',
      label: 'Skipped: no WhatsApp consent',
    };
  }
  if (person.alreadySent) {
    const lastAt = person.lastSentAt ? Date.parse(person.lastSentAt) : NaN;
    const cooled =
      !Number.isFinite(lastAt) || now - lastAt >= BREAK_WA_RESEND_COOLDOWN_MS;
    return {
      ...base,
      status: 'already_sent',
      label: 'Already notified',
      can_force_resend: cooled,
    };
  }
  return { ...base, status: 'ready', label: 'Ready' };
}

/**
 * @param {Array<{ status?: string }>} classified
 */
export function summarizeBreakWhatsAppPreview(classified) {
  const list = Array.isArray(classified) ? classified : [];
  let ready = 0;
  let skipped = 0;
  let already_sent = 0;
  for (const row of list) {
    if (row.status === 'ready') ready += 1;
    else if (row.status === 'already_sent') already_sent += 1;
    else skipped += 1;
  }
  return { ready, skipped, already_sent };
}
