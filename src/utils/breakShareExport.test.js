import { describe, expect, it } from 'vitest';
import {
  breakStartSortMinutes,
  buildBreaksExportHtml,
  buildBreaksTextList,
  collectUserBreakWindows,
  formatBreakEndTime,
  formatBreakShareDateLong,
  formatBreakWhatsAppBody,
  formatBreakWindowsPhrase,
} from './breakShareExport';

describe('breakShareExport times', () => {
  it('formats end time across midnight', () => {
    expect(formatBreakEndTime('23:00', 60)).toBe('00:00');
    expect(formatBreakEndTime('21:00', 60)).toBe('22:00');
  });

  it('sorts night early-morning after evening', () => {
    expect(breakStartSortMinutes('21:00')).toBeLessThan(breakStartSortMinutes('00:00'));
    expect(breakStartSortMinutes('00:00')).toBeLessThan(breakStartSortMinutes('02:00'));
  });
});

describe('breakShareExport WhatsApp body', () => {
  it('formats night single break', () => {
    expect(
      formatBreakWhatsAppBody({
        dateIso: '2026-12-01',
        windows: [{ start_time: '21:00', duration_minutes: 60 }],
      }),
    ).toBe('Tuesday 1 December 2026, your break is 21:00–22:00');
  });

  it('formats day first/second breaks in chronological order', () => {
    expect(
      formatBreakWindowsPhrase([
        { start_time: '14:15', duration_minutes: 45 },
        { start_time: '10:00', duration_minutes: 15 },
      ]),
    ).toBe('first break 10:00–10:15, second break 14:15–15:00');
  });

  it('formats long date in en-GB', () => {
    expect(formatBreakShareDateLong('2026-12-01')).toBe('Tuesday 1 December 2026');
  });
});

describe('breakShareExport text + html', () => {
  const sample = {
    dateIso: '2026-12-01',
    locationLabel: 'Rugby',
    shiftLabel: 'Night',
    slots: [
      { id: 's1', start_time: '21:00', duration_minutes: 60 },
      { id: 's2', start_time: '00:00', duration_minutes: 60 },
    ],
    assignments: [
      { slot_id: 's2', user_id: 'u2', user_name: 'Stuart Green' },
      { slot_id: 's1', user_id: 'u1', user_name: 'Alex Nemtescu' },
    ],
  };

  it('builds a plain text list with heading and names', () => {
    const text = buildBreaksTextList(sample);
    expect(text).toContain('Tuesday 1 December 2026 · Rugby · Night');
    expect(text).toContain('21:00 - 22:00');
    expect(text).toContain('Alex Nemtescu');
    expect(text.indexOf('21:00')).toBeLessThan(text.indexOf('00:00'));
  });

  it('builds clean export HTML without avatar or remove UI', () => {
    const html = buildBreaksExportHtml(sample);
    expect(html).toContain('Alex Nemtescu');
    expect(html).not.toContain('rounded-full');
    expect(html).not.toContain('remove-staff');
    expect(html).not.toContain('M6 18L18 6');
  });

  it('collects user windows for WhatsApp', () => {
    const windows = collectUserBreakWindows({
      userId: 'u1',
      slots: sample.slots,
      assignments: [
        ...sample.assignments,
        {
          slot_id: 's1',
          user_id: 'u1',
          user_name: 'Alex Nemtescu',
        },
      ],
    });
    // dedupe not required — caller assigns unique slots; two rows same slot still ok
    expect(windows.some((w) => w.start_time === '21:00')).toBe(true);
  });
});
