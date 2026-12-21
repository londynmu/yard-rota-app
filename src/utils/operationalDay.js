/** Day/afternoon window starts at 07:00; night ends at 07:00 next morning. */
export const DAY_WINDOW_START_HOUR = 7;
/** Night window starts at 17:00. */
export const NIGHT_WINDOW_START_HOUR = 17;

const LONDON = 'Europe/London';

/** Europe/London civil parts for an instant. Break windows follow the yard clock. */
export function londonWallClock(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: LONDON,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const value = (type) => parts.find((part) => part.type === type)?.value ?? '';
  const year = value('year');
  const month = value('month');
  const day = value('day');
  return {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(value('hour')),
    minute: Number(value('minute')),
    second: Number(value('second')),
    ymd: `${year}-${month}-${day}`,
  };
}

export function londonMinutes(now = new Date()) {
  const clock = londonWallClock(now);
  return clock.hour * 60 + clock.minute;
}

/**
 * Date whose local fields equal the London wall clock.
 * Use only to compare against slot times built with local Date fields.
 */
export function londonWallDate(now = new Date()) {
  const clock = londonWallClock(now);
  return new Date(
    clock.year,
    clock.month - 1,
    clock.day,
    clock.hour,
    clock.minute,
    clock.second,
  );
}

function addDaysYmd(ymd, days) {
  const [year, month, day] = ymd.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
}

/** Yard calendar date as YYYY-MM-DD (Europe/London, not the device zone). */
export function toLocalYmd(date = new Date()) {
  return londonWallClock(date).ymd;
}

/**
 * Calendar YYYY-MM-DD for the operational "today".
 * Before 07:00 the active night cycle is still yesterday → today 07:00,
 * so operational today sticks to the previous calendar day until 07:00.
 */
export function getEffectiveTodayYmd(now = new Date()) {
  const clock = londonWallClock(now);
  return clock.hour < DAY_WINDOW_START_HOUR ? addDaysYmd(clock.ymd, -1) : clock.ymd;
}

export function isInNightWindow(now = new Date()) {
  const hour = londonWallClock(now).hour;
  return hour >= NIGHT_WINDOW_START_HOUR || hour < DAY_WINDOW_START_HOUR;
}

/**
 * Afternoon slots are 18:00–21:00 on the calendar day.
 * Before 07:00 the previous night is still open, so that day's afternoon
 * list has not started yet. From 17:00 unfinished afternoon rows stay visible.
 */
export function afternoonBreakBelongsToOpenWindow(dateYmd, now = new Date()) {
  const clock = londonWallClock(now);
  return String(dateYmd || '') === clock.ymd && clock.hour >= DAY_WINDOW_START_HOUR;
}

/** Calendar date on which the current (or upcoming tonight) night cycle starts. */
export function getNightStartYmd(now = new Date()) {
  const clock = londonWallClock(now);
  if (clock.hour < DAY_WINDOW_START_HOUR) {
    return addDaysYmd(clock.ymd, -1);
  }
  return clock.ymd;
}

export function getNightMorningYmd(now = new Date()) {
  return addDaysYmd(getNightStartYmd(now), 1);
}

/**
 * Suggested Manage Breaks date + shift for the active operational window.
 * - 07:00–17:00 → Day + today
 * - ≥17:00 → Night + today
 * - <07:00 → Night + yesterday (open night cycle)
 */
export function getSuggestedBreakContext(now = new Date()) {
  const clock = londonWallClock(now);
  if (clock.hour < DAY_WINDOW_START_HOUR) {
    return { date: addDaysYmd(clock.ymd, -1), shift: 'Night' };
  }
  if (clock.hour >= NIGHT_WINDOW_START_HOUR) {
    return { date: clock.ymd, shift: 'Night' };
  }
  return { date: clock.ymd, shift: 'Day' };
}

/**
 * Correct stale Manage Breaks localStorage date/shift for the active window.
 * Day window: force today; Night → Day; keep Afternoon if user chose it.
 * Night window: use suggested when saved context is not the open night cycle.
 */
export function resolveBreakManagerContext(savedDate, savedShift, now = new Date()) {
  const suggested = getSuggestedBreakContext(now);
  const hour = londonWallClock(now).hour;
  const inDayWindow =
    hour >= DAY_WINDOW_START_HOUR && hour < NIGHT_WINDOW_START_HOUR;

  if (inDayWindow) {
    const shift = savedShift === 'Afternoon' ? 'Afternoon' : 'Day';
    return { date: suggested.date, shift };
  }

  if (savedShift === 'Night' && savedDate === suggested.date) {
    return { date: savedDate, shift: 'Night' };
  }

  return suggested;
}
