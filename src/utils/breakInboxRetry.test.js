import { describe, expect, it } from 'vitest';
import { breakBody, decideBreakInboxRetry } from './breakInboxRetry';

describe('decideBreakInboxRetry', () => {
  it('does not recreate a card that was already written', () => {
    expect(
      decideBreakInboxRetry({
        kind: 't10',
        inboxWrittenAt: '2026-12-29T01:49:00Z',
        reminderHm: '02:00',
        breakRow: { break_start_time: '02:00:00', break_duration_minutes: 60 },
      }),
    ).toEqual({ skip: true, reason: 'already_written' });
  });

  it('does not write an empty time when the break is gone', () => {
    expect(
      decideBreakInboxRetry({
        kind: 't10',
        reminderHm: '02:00',
        breakRow: null,
      }),
    ).toEqual({ skip: true, reason: 'break_missing' });
  });

  it('does not restore a reminder after the break moved', () => {
    expect(
      decideBreakInboxRetry({
        kind: 'start',
        reminderHm: '02:00',
        breakRow: { break_start_time: '03:00:00', break_duration_minutes: 60 },
      }),
    ).toEqual({ skip: true, reason: 'time_changed' });
  });

  it('keeps a zero-minute break end on the start clock', () => {
    expect(
      decideBreakInboxRetry({
        kind: 't5_end',
        breakRow: { break_start_time: '02:00:00', break_duration_minutes: 0 },
      }),
    ).toEqual({
      skip: false,
      hm: '02:00',
      message: 'Your break ends in 5 minutes (02:00)',
    });
  });

  it('shows the night start time after midnight', () => {
    expect(
      decideBreakInboxRetry({
        kind: 'start',
        reminderHm: '02:00',
        breakRow: { break_start_time: '02:00:00', break_duration_minutes: 60 },
      }),
    ).toEqual({
      skip: false,
      hm: '02:00',
      message: 'Your break starts now (02:00)',
    });
  });
});

describe('breakBody', () => {
  it('stays empty when the clock is missing', () => {
    expect(breakBody('t10', '')).toBe('');
  });
});
