/**
 * Diff helpers for Manage Breaks save.
 * Standard kinds (Break 1 / Break 2 / night / afternoon) stay one row per person.
 * Custom breaks keep their saved row id when the time changes, so reminders
 * stay attached. A second custom slot still cannot overwrite the first.
 */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isPersistedBreakId(id) {
  return typeof id === 'string' && UUID_RE.test(id);
}

export function breakAssignmentSaveKey(row) {
  const userId = String(row?.user_id || '');
  const breakType = String(row?.break_type || '');
  if (breakType === 'custom') {
    const start = String(row?.break_start_time || '').slice(0, 5);
    const duration = Number(row?.break_duration_minutes) || 0;
    return `${userId}|custom|${start}|${duration}`;
  }
  return `${userId}|${breakType}`;
}

function assignmentChanged(existing, assignment) {
  return (
    (existing.break_start_time || '').substring(0, 5) !==
      (assignment.break_start_time || '').substring(0, 5) ||
    existing.break_duration_minutes !== assignment.break_duration_minutes ||
    String(existing.break_type || '') !== String(assignment.break_type || '')
  );
}

function withoutClientId(assignment) {
  const { id: _drop, ...rest } = assignment || {};
  return rest;
}

/**
 * @param {Array<object>} currentAssignments
 * @param {Array<object>} desiredAssignments
 * @returns {{ rowsToInsert: object[], rowsToUpdate: object[], idsToDelete: string[] }}
 */
export function diffBreakAssignments(currentAssignments, desiredAssignments) {
  const current = currentAssignments || [];
  const desired = desiredAssignments || [];
  const currentById = new Map(current.map((row) => [row.id, row]));
  const claimed = new Set();
  const rowsToInsert = [];
  const rowsToUpdate = [];
  const unmatchedDesired = [];

  for (const assignment of desired) {
    const persistedId = isPersistedBreakId(assignment?.id) ? assignment.id : null;
    const existing = persistedId ? currentById.get(persistedId) : null;
    if (existing && !claimed.has(existing.id)) {
      claimed.add(existing.id);
      if (assignmentChanged(existing, assignment)) {
        rowsToUpdate.push({ ...withoutClientId(assignment), id: existing.id });
      }
      continue;
    }
    unmatchedDesired.push(assignment);
  }

  const remainingCurrent = current.filter((row) => !claimed.has(row.id));
  const currentByKey = new Map(
    remainingCurrent.map((row) => [breakAssignmentSaveKey(row), row]),
  );
  const stagedKeys = new Set();

  for (const assignment of unmatchedDesired) {
    const key = breakAssignmentSaveKey(assignment);
    if (stagedKeys.has(key)) continue;
    stagedKeys.add(key);
    const existing = currentByKey.get(key);
    if (!existing || claimed.has(existing.id)) {
      rowsToInsert.push(withoutClientId(assignment));
      continue;
    }
    claimed.add(existing.id);
    if (assignmentChanged(existing, assignment)) {
      rowsToUpdate.push({ ...withoutClientId(assignment), id: existing.id });
    }
  }

  const idsToDelete = current
    .filter((row) => !claimed.has(row.id))
    .map((row) => row.id);

  return { rowsToInsert, rowsToUpdate, idsToDelete };
}
