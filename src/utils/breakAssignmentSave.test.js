import { describe, expect, it } from 'vitest';
import {
  breakAssignmentSaveKey,
  diffBreakAssignments,
} from './breakAssignmentSave';

describe('breakAssignmentSave', () => {
  it('keeps one key per person and standard break kind', () => {
    expect(
      breakAssignmentSaveKey({
        user_id: 'u1',
        break_type: 'break1',
        break_start_time: '10:00:00',
      }),
    ).toBe('u1|break1');
  });

  it('keeps two custom breaks for the same person distinct', () => {
    const first = {
      id: 'a',
      user_id: 'u1',
      break_type: 'custom',
      break_start_time: '10:00:00',
      break_duration_minutes: 20,
    };
    const second = {
      id: 'b',
      user_id: 'u1',
      break_type: 'custom',
      break_start_time: '14:00:00',
      break_duration_minutes: 20,
    };
    expect(breakAssignmentSaveKey(first)).not.toBe(breakAssignmentSaveKey(second));

    const diff = diffBreakAssignments([first], [first, second]);
    expect(diff.rowsToInsert).toEqual([
      {
        user_id: 'u1',
        break_type: 'custom',
        break_start_time: '14:00:00',
        break_duration_minutes: 20,
      },
    ]);
    expect(diff.idsToDelete).toEqual([]);
  });

  it('deletes a withdrawn custom break instead of leaving it behind', () => {
    const keep = {
      id: 'a',
      user_id: 'u1',
      break_type: 'custom',
      break_start_time: '10:00:00',
      break_duration_minutes: 20,
    };
    const drop = {
      id: 'b',
      user_id: 'u1',
      break_type: 'custom',
      break_start_time: '14:00:00',
      break_duration_minutes: 20,
    };
    const diff = diffBreakAssignments([keep, drop], [keep]);
    expect(diff.rowsToInsert).toEqual([]);
    expect(diff.idsToDelete).toEqual(['b']);
  });

  it('updates a custom break in place when its saved row time changes', () => {
    const existing = {
      id: '11111111-1111-4111-8111-111111111111',
      user_id: 'u1',
      break_type: 'custom',
      break_start_time: '10:00:00',
      break_duration_minutes: 20,
    };
    const desired = {
      id: existing.id,
      user_id: 'u1',
      break_type: 'custom',
      break_start_time: '10:30:00',
      break_duration_minutes: 20,
    };
    const diff = diffBreakAssignments([existing], [desired]);
    expect(diff.rowsToInsert).toEqual([]);
    expect(diff.idsToDelete).toEqual([]);
    expect(diff.rowsToUpdate).toEqual([
      {
        id: existing.id,
        user_id: 'u1',
        break_type: 'custom',
        break_start_time: '10:30:00',
        break_duration_minutes: 20,
      },
    ]);
  });

  it('updates a standard break in place when only the time changes', () => {
    const existing = {
      id: 'std',
      user_id: 'u1',
      break_type: 'break1',
      break_start_time: '10:00:00',
      break_duration_minutes: 15,
    };
    const desired = {
      user_id: 'u1',
      break_type: 'break1',
      break_start_time: '10:30:00',
      break_duration_minutes: 15,
    };
    const diff = diffBreakAssignments([existing], [desired]);
    expect(diff.rowsToInsert).toEqual([]);
    expect(diff.idsToDelete).toEqual([]);
    expect(diff.rowsToUpdate).toEqual([{ id: 'std', ...desired }]);
  });
});
