/**
 * Diff helpers for Manage Breaks save.
 * Standard kinds (Break 1 / Break 2 / night / afternoon) stay one row per person.
 * Custom breaks are distinct per start time and duration so a second custom
 * slot cannot overwrite the first.
 */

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

/**
 * @param {Array<object>} currentAssignments
 * @param {Array<object>} desiredAssignments
 * @returns {{ rowsToInsert: object[], rowsToUpdate: object[], idsToDelete: string[] }}
 */
export function diffBreakAssignments(currentAssignments, desiredAssignments) {
  const current = currentAssignments || [];
  const desired = desiredAssignments || [];
  const desiredKeys = new Set(desired.map(breakAssignmentSaveKey));
  const currentByKey = new Map(
    current.map((row) => [breakAssignmentSaveKey(row), row]),
  );
  const rowsToInsert = [];
  const rowsToUpdate = [];
  const stagedKeys = new Set();

  for (const assignment of desired) {
    const key = breakAssignmentSaveKey(assignment);
    if (stagedKeys.has(key)) continue;
    stagedKeys.add(key);
    const existing = currentByKey.get(key);
    if (!existing) {
      rowsToInsert.push(assignment);
      continue;
    }
    const sameTime =
      (existing.break_start_time || '').substring(0, 5) ===
        (assignment.break_start_time || '').substring(0, 5) &&
      existing.break_duration_minutes === assignment.break_duration_minutes;
    if (!sameTime) {
      rowsToUpdate.push({ id: existing.id, ...assignment });
    }
  }

  const idsToDelete = current
    .filter((row) => !desiredKeys.has(breakAssignmentSaveKey(row)))
    .map((row) => row.id);

  return { rowsToInsert, rowsToUpdate, idsToDelete };
}
