/**
 * Drop this person's assigned breaks for one rota date + shift.
 * Slot templates (user_id null) stay. Call after the rota row is removed.
 */
export async function releaseAssignedBreaks(supabase, { userId, date, shiftType, location }) {
  if (!userId || !date || !shiftType) return;

  let query = supabase
    .from('scheduled_breaks')
    .delete()
    .eq('user_id', userId)
    .eq('date', date)
    .eq('shift_type', String(shiftType).toLowerCase());

  if (location) {
    query = query.eq('location', location);
  }

  const { error } = await query;
  if (error) throw error;
}
