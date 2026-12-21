import { describe, expect, it } from 'vitest';
import {
  formatRotaAssignmentDigestBody,
  formatRotaShiftDetailLabel,
  groupRotaAssignmentPushTargets,
  latestNotifiedRoster,
  londonRotaNoticeWeekStart,
  resolveNotificationShiftLabels,
  rotaChangeIdempotencyKey,
  rotaChangeNoticeBody,
  ROTA_ASSIGNMENT_PUSH_TYPE,
} from './rotaAssignmentPush';

describe('rotaAssignmentPush', () => {
  it('exposes the FCM data type constant', () => {
    expect(ROTA_ASSIGNMENT_PUSH_TYPE).toBe('rota_assignment_digest');
  });

  it('keeps Saturday change notices on the week that started that day', () => {
    expect(londonRotaNoticeWeekStart('2026-12-18')).toBe('2026-12-19');
    expect(londonRotaNoticeWeekStart('2026-12-19')).toBe('2026-12-19');
    expect(londonRotaNoticeWeekStart('2026-12-20')).toBe('2026-12-26');
  });

  it('follows the last notified roster, including a return to an earlier plan', () => {
    const week = '2026-12-19';
    expect(
      latestNotifiedRoster(
        [
          {
            created_at: '2026-12-18T18:00:00Z',
            metadata: { week_start: week, roster: 'A' },
          },
          {
            created_at: '2026-12-19T10:00:00Z',
            metadata: { week_start: week, roster: 'B' },
          },
        ],
        week,
      ),
    ).toEqual({ found: true, roster: 'B' });
    expect(rotaChangeIdempotencyKey(week, 'u1', 'A', 'B')).not.toBe(
      rotaChangeIdempotencyKey(week, 'u1', 'B', 'A'),
    );
  });

  it('treats a cleared week as the last notice, so a later restore can alert', () => {
    const week = '2026-12-19';
    expect(
      latestNotifiedRoster(
        [
          {
            created_at: '2026-12-18T18:00:00Z',
            metadata: { week_start: week, roster: 'A' },
          },
          {
            created_at: '2026-12-19T11:00:00Z',
            metadata: { week_start: week, roster: '' },
          },
        ],
        week,
      ),
    ).toEqual({ found: true, roster: '' });
  });

  it('keeps change keys short even when both rosters are long', () => {
    const previous = Array.from({ length: 40 }, (_, i) => `id-${i}|2026-12-19|Rugby|day`).join(';');
    const current = Array.from({ length: 40 }, (_, i) => `id-${i}|2026-12-20|NRC|night`).join(';');
    const key = rotaChangeIdempotencyKey('2026-12-19', 'user-1', previous, current);
    expect(key.length).toBeLessThan(120);
    expect(key).not.toContain(previous);
    expect(rotaChangeIdempotencyKey('2026-12-19', 'user-1', previous, current)).toBe(key);
  });

  it('says this week on Saturday and next week on Friday', () => {
    expect(rotaChangeNoticeBody('2026-12-19')).toBe(
      'Your rota for this week has changed. Open My Rota.',
    );
    expect(rotaChangeNoticeBody('2026-12-18')).toBe(
      'Your rota for next week has changed. Open My Rota.',
    );
  });

  it('formats singular and plural Friday week digest bodies', () => {
    expect(formatRotaAssignmentDigestBody(1)).toBe(
      'Your rota for next week is ready. Open My Rota.',
    );
    expect(formatRotaAssignmentDigestBody(0)).toBe(
      'Your rota for next week is ready. Open My Rota.',
    );
    expect(formatRotaAssignmentDigestBody(3, ['2026-12-26', '2026-12-28', '2026-12-26'])).toBe(
      'Your rota for next week is ready (3 shifts: Sat, Mon). Open My Rota.',
    );
  });

  it('groups due rows by user without duplicate rota ids', () => {
    const groups = groupRotaAssignmentPushTargets([
      {
        user_id: 'u1',
        scheduled_rota_id: 'r1',
        idempotency_key: 'rota_assignment_push:r1',
        fcm_token: 'tok-a',
      },
      {
        user_id: 'u1',
        scheduled_rota_id: 'r2',
        idempotency_key: 'rota_assignment_push:r2',
        fcm_token: 'tok-a',
      },
      {
        user_id: 'u1',
        scheduled_rota_id: 'r1',
        idempotency_key: 'rota_assignment_push:r1',
        fcm_token: 'tok-b',
      },
      {
        user_id: 'u2',
        scheduled_rota_id: 'r3',
        idempotency_key: 'rota_assignment_push:r3',
        fcm_token: 'tok-c',
      },
    ]);
    expect(groups).toHaveLength(2);
    const u1 = groups.find((g) => g.user_id === 'u1');
    expect(u1.count).toBe(2);
    expect(u1.scheduled_rota_ids).toEqual(['r1', 'r2']);
    expect(u1.fcm_token).toBe('tok-a');
    expect(u1.fcm_tokens).toEqual(['tok-a', 'tok-b']);
    const u2 = groups.find((g) => g.user_id === 'u2');
    expect(u2.count).toBe(1);
    expect(u2.fcm_tokens).toEqual(['tok-c']);
  });

  it('formats shift detail labels for the inbox list', () => {
    expect(
      formatRotaShiftDetailLabel({
        date: '2026-11-24',
        location: 'NRC',
        shift_type: 'day',
        start_time: '07:00:00',
        end_time: '17:00:00',
      }),
    ).toBe('24/11/2026 · NRC · day · 07:00-17:00');
  });

  it('prefers metadata.shifts snapshot over live rota lookup', () => {
    expect(
      resolveNotificationShiftLabels({
        shifts: [{ label: '24/11/2026 · NRC · day · 07:00-17:00' }],
        scheduled_rota_ids: ['r1'],
      }),
    ).toEqual(['24/11/2026 · NRC · day · 07:00-17:00']);

    expect(
      resolveNotificationShiftLabels(
        { scheduled_rota_ids: ['r1'] },
        {
          r1: {
            date: '2026-11-25',
            location: 'Rugby',
            shift_type: 'night',
            start_time: '17:45:00',
            end_time: '06:00:00',
          },
        },
      ),
    ).toEqual(['25/11/2026 · Rugby · night · 17:45-06:00']);
  });
});
