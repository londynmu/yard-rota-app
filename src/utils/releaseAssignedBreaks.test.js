import { describe, expect, it } from 'vitest';
import { releaseAssignedBreaks } from './releaseAssignedBreaks';

function mockSupabase({ error = null } = {}) {
  const calls = [];
  const query = {
    delete() {
      calls.push(['delete']);
      return query;
    },
    eq(column, value) {
      calls.push(['eq', column, value]);
      return query;
    },
    or(filter) {
      calls.push(['or', filter]);
      return query;
    },
    then(resolve, reject) {
      return Promise.resolve({ error }).then(resolve, reject);
    },
  };

  return {
    calls,
    from(table) {
      calls.push(['from', table]);
      return query;
    },
  };
}

describe('releaseAssignedBreaks', () => {
  it('deletes that person assigned breaks for the rota date and shift', async () => {
    const supabase = mockSupabase();

    await releaseAssignedBreaks(supabase, {
      userId: 'user-1',
      date: '2026-12-21',
      shiftType: 'Afternoon',
      location: 'Rugby',
    });

    expect(supabase.calls).toEqual([
      ['from', 'scheduled_breaks'],
      ['delete'],
      ['eq', 'user_id', 'user-1'],
      ['eq', 'date', '2026-12-21'],
      ['eq', 'shift_type', 'afternoon'],
      ['or', 'location.eq."Rugby",location.is.null,location.eq.'],
    ]);
  });

  it('does nothing when the rota row is incomplete', async () => {
    const supabase = mockSupabase();
    await releaseAssignedBreaks(supabase, { userId: 'user-1', date: '2026-12-21' });
    expect(supabase.calls).toEqual([]);
  });

  it('throws when the delete fails', async () => {
    const supabase = mockSupabase({ error: { message: 'denied' } });
    await expect(
      releaseAssignedBreaks(supabase, {
        userId: 'user-1',
        date: '2026-12-21',
        shiftType: 'day',
      }),
    ).rejects.toEqual({ message: 'denied' });
  });
});
