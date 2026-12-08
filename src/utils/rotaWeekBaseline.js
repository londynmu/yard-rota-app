import { addDays, format } from 'date-fns';
import {
  assignmentSlotKey,
  countAdditionalPeople,
  diffAddedSlots,
  formatShiftClock,
  groupAddedSlotsByAgency,
  normalizeShiftDate,
  parseAssignedAtMs,
  uniqueSlotsByAssignmentKey,
} from './rotaAdditionalBookings';

/**
 * @param {Date} weekStart
 * @returns {string}
 */
export function weekStartIso(weekStart) {
  return format(weekStart, 'yyyy-MM-dd');
}

/**
 * Assigned scheduled_rota rows for Saturday–Friday, with live profile/agency.
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {Date} weekStart
 * @returns {Promise<object[]>}
 */
export async function fetchAssignedSlotsForWeek(supabase, weekStart) {
  const start = weekStartIso(weekStart);
  const end = format(addDays(weekStart, 6), 'yyyy-MM-dd');

  const { data: scheduleData, error: scheduleError } = await supabase
    .from('scheduled_rota')
    .select('id, date, shift_type, location, start_time, end_time, user_id, assigned_at')
    .gte('date', start)
    .lte('date', end)
    .not('user_id', 'is', null);

  if (scheduleError) throw scheduleError;
  if (!scheduleData?.length) return [];

  // email is admin-only on profiles; use hardened RPC (admin callers only).
  const { data: profilesData, error: profilesError } = await supabase.rpc(
    'get_admin_profiles_with_emails',
  );
  if (profilesError) throw profilesError;

  const { data: agenciesData, error: agenciesError } = await supabase
    .from('agencies')
    .select('id, name, email');
  if (agenciesError) throw agenciesError;

  const profilesMap = {};
  (profilesData || []).forEach((profile) => {
    profilesMap[profile.id] = profile;
  });
  const agenciesMap = {};
  (agenciesData || []).forEach((agency) => {
    agenciesMap[agency.id] = agency;
  });

  return uniqueSlotsByAssignmentKey(scheduleData.map((slot) => {
    const profile = profilesMap[slot.user_id] || {};
    const agency = profile.agency_id ? agenciesMap[profile.agency_id] : null;
    return {
      id: slot.id,
      user_id: slot.user_id,
      date: normalizeShiftDate(slot.date),
      shift_type: slot.shift_type,
      location: slot.location,
      start_time: slot.start_time,
      end_time: slot.end_time,
      assigned_at: slot.assigned_at || null,
      first_name: profile.first_name || '',
      last_name: profile.last_name || '',
      agency_id: profile.agency_id || null,
      agency_name: agency?.name || '',
      agency_email: agency?.email || '',
    };
  }));
}

/**
 * Week send marker (time zero). No snapshot slots.
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {string} weekStart
 * @returns {Promise<{ id: string, week_start: string, sent_at: string|null, sent_by: string|null }|null>}
 */
export async function loadWeekSendMarker(supabase, weekStart) {
  const { data, error } = await supabase
    .from('rota_week_baselines')
    .select('id, week_start, sent_at, sent_by, created_at, updated_at')
    .eq('week_start', weekStart)
    .maybeSingle();

  if (error) throw error;
  if (!data?.sent_at) return null;
  return data;
}

/**
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {string} weekIso
 * @returns {Promise<string[]>} assignmentSlotKey list
 */
export async function loadAdditionalBookingAckKeys(supabase, weekIso) {
  const { data, error } = await supabase
    .from('rota_additional_booking_acks')
    .select('user_id, date, start_time, end_time, location')
    .eq('week_start', weekIso);

  if (error) throw error;
  return (data || []).map(assignmentSlotKey);
}

function toAckRow(weekIso, slot, userId) {
  return {
    week_start: weekIso,
    user_id: slot.user_id,
    date: normalizeShiftDate(slot.date),
    start_time: formatShiftClock(slot.start_time),
    end_time: formatShiftClock(slot.end_time),
    location: String(slot.location || '').trim(),
    acknowledged_by: userId || null,
  };
}

/**
 * Record successful full Send to agency as time zero (always upserts sent_at).
 * Clears additional-booking acks for the week.
 * @returns {Promise<{ id: string, sent_at: string, reset: boolean }>}
 */
export async function recordAgencySend(supabase, { weekStartIso: weekIso, userId }) {
  const sentAt = new Date().toISOString();

  const { data: existing, error: existingError } = await supabase
    .from('rota_week_baselines')
    .select('id')
    .eq('week_start', weekIso)
    .maybeSingle();
  if (existingError) throw existingError;

  let rowId = existing?.id || null;

  if (rowId) {
    const { error: updateError } = await supabase
      .from('rota_week_baselines')
      .update({
        sent_at: sentAt,
        sent_by: userId || null,
        source: 'send',
        updated_at: sentAt,
      })
      .eq('id', rowId);
    if (updateError) throw updateError;
  } else {
    const { data: inserted, error: insertError } = await supabase
      .from('rota_week_baselines')
      .insert({
        week_start: weekIso,
        source: 'send',
        created_by: userId || null,
        sent_at: sentAt,
        sent_by: userId || null,
      })
      .select('id')
      .single();

    if (insertError) {
      if (insertError.code === '23505') {
        const { data: raced, error: raceError } = await supabase
          .from('rota_week_baselines')
          .update({
            sent_at: sentAt,
            sent_by: userId || null,
            source: 'send',
            updated_at: sentAt,
          })
          .eq('week_start', weekIso)
          .select('id')
          .single();
        if (raceError) throw raceError;
        rowId = raced.id;
      } else {
        throw insertError;
      }
    } else {
      rowId = inserted.id;
    }
  }

  const { error: clearError } = await supabase
    .from('rota_additional_booking_acks')
    .delete()
    .eq('week_start', weekIso);
  if (clearError) throw clearError;

  return { id: rowId, sent_at: sentAt, reset: Boolean(existing?.id) };
}

/**
 * Mark slots included in an additional-bookings email as sent (idempotent).
 */
export async function acknowledgeAdditionalBookingSlots(
  supabase,
  { weekStartIso: weekIso, slots, userId },
) {
  if (!weekIso || !slots?.length) return { acknowledged: 0 };

  const existingKeys = new Set(await loadAdditionalBookingAckKeys(supabase, weekIso));
  const rows = [];
  const seen = new Set();
  for (const slot of slots) {
    if (!slot?.user_id) continue;
    const key = assignmentSlotKey(slot);
    if (existingKeys.has(key) || seen.has(key)) continue;
    seen.add(key);
    rows.push(toAckRow(weekIso, slot, userId));
  }

  if (!rows.length) return { acknowledged: 0 };

  const { error } = await supabase
    .from('rota_additional_booking_acks')
    .insert(rows);
  if (error) throw error;
  return { acknowledged: rows.length };
}

/**
 * @param {object[]} currentSlots
 * @param {string|null} sentAt
 * @returns {object[]}
 */
export function priorSlotsAtSend(currentSlots, sentAt) {
  const sentAtMs = parseAssignedAtMs(sentAt);
  if (sentAtMs == null) return [];
  return uniqueSlotsByAssignmentKey(currentSlots).filter((slot) => {
    const assignedMs = parseAssignedAtMs(slot.assigned_at);
    return assignedMs != null && assignedMs <= sentAtMs;
  });
}

/**
 * Shared pending groups for panel + badge.
 */
export async function loadPendingAdditionalGroups(supabase, weekStart) {
  const weekIso = weekStartIso(weekStart);
  const [marker, ackKeys, currentSlots] = await Promise.all([
    loadWeekSendMarker(supabase, weekIso),
    loadAdditionalBookingAckKeys(supabase, weekIso),
    fetchAssignedSlotsForWeek(supabase, weekStart),
  ]);

  if (!marker?.sent_at) {
    return { marker: null, groups: [], currentSlotCount: currentSlots.length };
  }

  const added = diffAddedSlots(currentSlots, {
    sentAt: marker.sent_at,
    ackKeys,
  });
  const prior = priorSlotsAtSend(currentSlots, marker.sent_at);
  const groups = groupAddedSlotsByAgency(added, prior);
  return {
    marker,
    groups,
    currentSlotCount: currentSlots.length,
  };
}

/**
 * People count for the planner Export badge. 0 if there is no send marker.
 */
export async function countPendingAdditionalPeople(supabase, weekStart) {
  const { groups, marker } = await loadPendingAdditionalGroups(supabase, weekStart);
  if (!marker) return 0;
  return countAdditionalPeople(groups);
}
