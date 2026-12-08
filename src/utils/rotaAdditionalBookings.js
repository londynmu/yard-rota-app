/**
 * Additional-booking (dobook) helpers: clock format, pending vs send time zero + acks, agency emails.
 */

export const EMAIL_SIGN_OFF = 'Michal Warda';
export const MAILTO_BODY_SAFE_LIMIT = 1800;

/**
 * Own agency always offered as default CC on agency/rota emails.
 * Match the agencies row named Evri (formerly Evri4you / Every4You).
 */
export const DEFAULT_CC_AGENCY_NAME = 'Evri';

/**
 * @param {unknown} name
 * @returns {boolean}
 */
export function isDefaultCcAgencyName(name) {
  const key = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  return key === 'evri';
}

/**
 * Find the own-agency row used as default CC.
 * @param {Array<{ id?: string, name?: string, email?: string, is_active?: boolean }>|null|undefined} agencies
 * @returns {{ id: string, name: string, email: string }|null}
 */
export function findDefaultCcAgency(agencies) {
  const list = Array.isArray(agencies) ? agencies : [];
  const match = list.find((agency) => {
    if (!agency || !isDefaultCcAgencyName(agency.name)) return false;
    if (agency.is_active === false) return false;
    return parseAgencyEmails(agency.email).length > 0;
  });
  if (!match?.id) return null;
  return {
    id: match.id,
    name: match.name || DEFAULT_CC_AGENCY_NAME,
    email: match.email || '',
  };
}

/**
 * Default CC agency ids (Evri), excluding primary To ids when provided.
 * @param {Array<{ id?: string, name?: string, email?: string, is_active?: boolean }>|null|undefined} agencies
 * @param {{ excludeAgencyIds?: Array<string|null|undefined> }} [opts]
 * @returns {string[]}
 */
export function defaultCcAgencyIds(agencies, opts = {}) {
  const exclude = new Set(
    (opts.excludeAgencyIds || []).filter(Boolean).map((id) => String(id)),
  );
  const own = findDefaultCcAgency(agencies);
  if (!own?.id || exclude.has(String(own.id))) return [];
  return [own.id];
}

/**
 * Resolve selected CC agency rows for display / SendGrid payload.
 * Skips ids already used as primary To.
 * @param {Array<{ id?: string, name?: string, email?: string }>|null|undefined} agencies
 * @param {Array<string|null|undefined>|null|undefined} ccAgencyIds
 * @param {{ excludeAgencyIds?: Array<string|null|undefined> }} [opts]
 * @returns {Array<{ id: string, name: string, email: string }>}
 */
export function resolveCcAgencies(agencies, ccAgencyIds, opts = {}) {
  const byId = new Map(
    (Array.isArray(agencies) ? agencies : [])
      .filter((a) => a?.id)
      .map((a) => [String(a.id), a]),
  );
  const exclude = new Set(
    (opts.excludeAgencyIds || []).filter(Boolean).map((id) => String(id)),
  );
  const seen = new Set();
  const resolved = [];
  for (const rawId of ccAgencyIds || []) {
    if (rawId == null || rawId === '') continue;
    const id = String(rawId);
    if (exclude.has(id) || seen.has(id)) continue;
    const agency = byId.get(id);
    if (!agency?.email || parseAgencyEmails(agency.email).length === 0) continue;
    seen.add(id);
    resolved.push({
      id,
      name: agency.name || 'Agency',
      email: agency.email,
    });
  }
  return resolved;
}

/**
 * Drop CC agency ids that are already direct To recipients.
 * Keeps one email per agency: the direct send, not a second CC copy.
 * @param {Array<string|null|undefined>|null|undefined} ccAgencyIds
 * @param {Array<string|null|undefined>|null|undefined} toAgencyIds
 * @returns {Array<string>}
 */
export function ccAgencyIdsExcludingDirectRecipients(ccAgencyIds, toAgencyIds) {
  const to = new Set((toAgencyIds || []).filter(Boolean).map((id) => String(id)));
  const seen = new Set();
  const out = [];
  for (const rawId of ccAgencyIds || []) {
    if (rawId == null || rawId === '') continue;
    const id = String(rawId);
    if (to.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(rawId);
  }
  return out;
}

/**
 * Flatten CC agency emails, dropping any already present in To.
 * @param {Array<{ email?: string }>|null|undefined} ccAgencies
 * @param {string[]|null|undefined} toEmails
 * @returns {string[]}
 */
export function collectCcEmails(ccAgencies, toEmails = []) {
  const toSet = new Set(
    (toEmails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean),
  );
  const seen = new Set();
  const out = [];
  for (const agency of ccAgencies || []) {
    for (const email of parseAgencyEmails(agency?.email)) {
      const key = email.toLowerCase();
      if (toSet.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push(email);
    }
  }
  return out;
}

/**
 * Postgres time often arrives as HH:mm:ss. Display and compare as HH:mm.
 * @param {unknown} value
 * @returns {string}
 */
export function formatShiftClock(value) {
  if (value == null || value === '') return '';
  const s = String(value).trim();
  const match = s.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return s;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

/**
 * @param {unknown} value
 * @returns {string} yyyy-MM-dd
 */
export function normalizeShiftDate(value) {
  if (value == null || value === '') return '';
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return s;
}

/**
 * Stable identity for an assigned shift (not scheduled_rota.id).
 * @param {{ user_id?: string, date?: unknown, start_time?: unknown, end_time?: unknown, location?: string }} slot
 * @returns {string}
 */
export function assignmentSlotKey(slot) {
  return [
    slot?.user_id ?? '',
    normalizeShiftDate(slot?.date),
    formatShiftClock(slot?.start_time),
    formatShiftClock(slot?.end_time),
    String(slot?.location ?? '').trim(),
  ].join('|');
}

/**
 * Keep the first row for each assignment identity (person, day, hours, location).
 * @param {object[]} slots
 * @returns {object[]}
 */
export function uniqueSlotsByAssignmentKey(slots) {
  const seen = new Set();
  const unique = [];
  for (const slot of slots || []) {
    if (!slot?.user_id) continue;
    const key = assignmentSlotKey(slot);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(slot);
  }
  return unique;
}

/**
 * @param {{ first_name?: string, last_name?: string, name?: string }} person
 * @returns {string}
 */
export function staffDisplayName(person) {
  if (person?.name) return String(person.name).trim();
  const first = String(person?.first_name ?? '').trim();
  const last = String(person?.last_name ?? '').trim();
  const full = `${first} ${last}`.trim();
  return full || 'Unassigned';
}

/**
 * @param {unknown} shiftType
 * @returns {string}
 */
export function formatShiftTypeLabel(shiftType) {
  const raw = String(shiftType ?? '').trim();
  if (!raw) return '';
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/**
 * @param {unknown} value
 * @returns {number|null} epoch ms, or null if missing/invalid
 */
export function parseAssignedAtMs(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Pending additional slots: assigned after send time zero and not yet acked.
 * @param {object[]} currentSlots
 * @param {{ sentAt?: string|null, ackKeys?: Iterable<string>|null }} [opts]
 * @returns {object[]}
 */
export function diffAddedSlots(currentSlots, opts = {}) {
  // Legacy snapshot call shape: diffAddedSlots(current, baselineSlotsArray)
  if (Array.isArray(opts)) {
    const baseKeys = new Set(opts.map(assignmentSlotKey));
    return uniqueSlotsByAssignmentKey(currentSlots).filter(
      (slot) => !baseKeys.has(assignmentSlotKey(slot)),
    );
  }

  const sentAtMs = parseAssignedAtMs(opts?.sentAt);
  if (sentAtMs == null) return [];

  const ackKeys = new Set(opts?.ackKeys || []);
  return uniqueSlotsByAssignmentKey(currentSlots).filter((slot) => {
    if (!slot?.user_id) return false;
    const assignedMs = parseAssignedAtMs(slot.assigned_at);
    if (assignedMs == null || assignedMs <= sentAtMs) return false;
    return !ackKeys.has(assignmentSlotKey(slot));
  });
}

/**
 * Group added slots by agency, then person. Kind is "new" if the person had
 * no prior slots at/before time zero; otherwise "extra".
 * @param {object[]} addedSlots
 * @param {object[]|Set<string>|null} [priorSlotsOrUserIds] slots at/before send, or user id set
 * @returns {Array<{
 *   agencyId: string|null,
 *   agencyName: string,
 *   agencyEmail: string,
 *   people: Array<{
 *     userId: string,
 *     name: string,
 *     kind: 'new'|'extra',
 *     shifts: Array<{ date: string, shift_type: string, start_time: string, end_time: string, location: string }>
 *   }>
 * }>}
 */
export function groupAddedSlotsByAgency(addedSlots, priorSlotsOrUserIds) {
  let priorUserIds;
  if (priorSlotsOrUserIds instanceof Set) {
    priorUserIds = priorSlotsOrUserIds;
  } else {
    priorUserIds = new Set(
      (priorSlotsOrUserIds || []).map((s) => s.user_id).filter(Boolean),
    );
  }
  const byAgency = new Map();

  for (const slot of uniqueSlotsByAssignmentKey(addedSlots)) {
    if (!slot?.user_id) continue;
    const agencyId = slot.agency_id || null;
    const mapKey = agencyId || '__none__';
    if (!byAgency.has(mapKey)) {
      byAgency.set(mapKey, {
        agencyId,
        agencyName: slot.agency_name || 'No agency',
        agencyEmail: slot.agency_email || '',
        peopleMap: new Map(),
      });
    }
    const group = byAgency.get(mapKey);
    if (!group.peopleMap.has(slot.user_id)) {
      group.peopleMap.set(slot.user_id, {
        userId: slot.user_id,
        name: staffDisplayName(slot),
        kind: priorUserIds.has(slot.user_id) ? 'extra' : 'new',
        shifts: [],
      });
    }
    group.peopleMap.get(slot.user_id).shifts.push({
      date: normalizeShiftDate(slot.date),
      shift_type: slot.shift_type || '',
      start_time: formatShiftClock(slot.start_time),
      end_time: formatShiftClock(slot.end_time),
      location: slot.location || '',
    });
  }

  const groups = Array.from(byAgency.values()).map((group) => {
    const people = Array.from(group.peopleMap.values()).map((person) => {
      person.shifts.sort((a, b) => {
        const dateCmp = a.date.localeCompare(b.date);
        if (dateCmp !== 0) return dateCmp;
        return a.start_time.localeCompare(b.start_time);
      });
      return person;
    });
    people.sort((a, b) => a.name.localeCompare(b.name));
    return {
      agencyId: group.agencyId,
      agencyName: group.agencyName,
      agencyEmail: group.agencyEmail,
      people,
    };
  });

  groups.sort((a, b) => {
    if (!a.agencyId && b.agencyId) return 1;
    if (a.agencyId && !b.agencyId) return -1;
    return a.agencyName.localeCompare(b.agencyName);
  });

  return groups;
}

/**
 * @param {ReturnType<typeof groupAddedSlotsByAgency>} groups
 * @returns {number}
 */
export function countAdditionalPeople(groups) {
  return (groups || []).reduce((n, group) => n + group.people.length, 0);
}

/**
 * @param {string} weekStartIso yyyy-MM-dd Saturday
 * @returns {string} dd/MM/yyyy - dd/MM/yyyy
 */
export function formatWeekRangeLabel(weekStartIso) {
  const start = parseIsoDateLocal(weekStartIso);
  if (!start) return '';
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  return `${formatUkDate(start)} - ${formatUkDate(end)}`;
}

/**
 * @param {string} iso yyyy-MM-dd
 * @returns {string} e.g. Wednesday 27/08/2026
 */
export function formatShiftDayLabel(iso) {
  const d = parseIsoDateLocal(iso);
  if (!d) return iso || '';
  const weekday = d.toLocaleDateString('en-GB', { weekday: 'long' });
  return `${weekday} ${formatUkDate(d)}`;
}

/**
 * @param {{ weekStartIso?: string, people: Array<{ name: string, kind?: 'new'|'extra', shifts: object[] }> }} args
 * @returns {{ subject: string, body: string }}
 */
export function buildAdditionalBookingsEmail({ people }) {
  const list = Array.isArray(people) ? people.filter(Boolean) : [];
  const names = list.map((person) => String(person.name || '').trim()).filter(Boolean);
  const subject = names.length > 0 ? names.join(', ') : 'Additional shunter booking';

  const shiftLines = list.flatMap((person) => {
    const personName = String(person.name || '').trim();
    const shifts = person.shifts || [];
    if (shifts.length === 0 && personName) {
      return names.length > 1 ? [`- ${personName}`] : [];
    }
    return shifts.map((shift) => {
      const day = formatShiftDayLabel(shift.date);
      const hours = `${formatShiftClock(shift.start_time)}-${formatShiftClock(shift.end_time)}`;
      const shiftLabel = formatShiftTypeLabel(shift.shift_type);
      const location = shift.location ? `, ${shift.location}` : '';
      const prefix = names.length > 1 && personName ? `${personName}: ` : '';
      return `- ${prefix}${day}, ${shiftLabel}, ${hours}${location}`;
    });
  });

  const intro = names.length === 1
    ? `Please book ${names[0]} as shunter for:`
    : 'Please book the following as shunters for:';

  const body = [
    intro,
    '',
    shiftLines.join('\n'),
    '',
    'Thank you.',
    '',
    EMAIL_SIGN_OFF,
  ].join('\n');

  return { subject, body };
}

/**
 * Parse agency contact email fields that may contain multiple addresses
 * separated by commas, semicolons, newlines, or spaces, including
 * display-name form: `Name Surname <email@example.com>`.
 * @param {unknown} emailField
 * @returns {string[]}
 */
export function parseAgencyEmails(emailField) {
  if (emailField == null) return [];
  const raw = String(emailField).trim();
  if (!raw) return [];

  const found = [];
  const angleRe = /([^,<;\n]*?)\s*<\s*([^<>\s]+@[^<>\s]+)\s*>/g;
  let match = angleRe.exec(raw);
  while (match) {
    const email = match[2].trim();
    if (email) found.push(email);
    match = angleRe.exec(raw);
  }

  const remainder = raw.replace(angleRe, ' ');
  for (const part of remainder.split(/[,;\s\n]+/)) {
    const token = part.trim();
    if (token && token.includes('@') && !token.includes('<')) {
      found.push(token);
    }
  }

  const seen = new Set();
  const unique = [];
  for (const email of found) {
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(email);
  }
  return unique;
}

/**
 * @param {{ emails: string[], ccEmails?: string[], subject: string, body: string }} args
 * @returns {string}
 */
export function buildMailtoHref({ emails, ccEmails, subject, body }) {
  const to = (emails || []).filter(Boolean).join(',');
  const toSet = new Set(
    (emails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean),
  );
  const cc = (ccEmails || [])
    .filter(Boolean)
    .filter((email) => !toSet.has(String(email).trim().toLowerCase()))
    .join(',');
  const params = [
    `subject=${encodeURIComponent(subject || '')}`,
    `body=${encodeURIComponent(body || '')}`,
  ];
  if (cc) params.unshift(`cc=${encodeURIComponent(cc)}`);
  return `mailto:${to}?${params.join('&')}`;
}

/**
 * @param {string} href
 * @param {string} [body]
 * @returns {boolean}
 */
export function isMailtoTooLong(href, body) {
  if (body != null && body.length > MAILTO_BODY_SAFE_LIMIT) return true;
  return String(href || '').length > 2000;
}

/**
 * @param {{ subject: string, body: string }} email
 * @returns {string}
 */
export function formatEmailForClipboard({ subject, body }) {
  return `Subject: ${subject}\n\n${body}`;
}

function parseIsoDateLocal(iso) {
  const normalized = normalizeShiftDate(iso);
  const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function formatUkDate(date) {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}
