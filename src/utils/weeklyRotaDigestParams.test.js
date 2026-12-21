import { describe, expect, it } from 'vitest';
import {
  readDigestWeekParam,
  searchParamsWithoutDigestFilters,
  shouldApplyDigestWeek,
} from './weeklyRotaDigestParams';

describe('weeklyRotaDigestParams', () => {
  it('reads a digest week only when the date is valid', () => {
    expect(readDigestWeekParam(new URLSearchParams('week=2026-12-19&mine=1'))).toBe(
      '2026-12-19',
    );
    expect(readDigestWeekParam(new URLSearchParams('week=next&mine=1'))).toBeNull();
    expect(readDigestWeekParam(new URLSearchParams('mine=1'))).toBeNull();
  });

  it('applies a digest week only when the link week changes', () => {
    expect(shouldApplyDigestWeek('2026-12-19', null)).toBe(true);
    expect(shouldApplyDigestWeek('2026-12-19', '2026-12-19')).toBe(false);
    expect(shouldApplyDigestWeek('2026-12-26', '2026-12-19')).toBe(true);
    expect(shouldApplyDigestWeek(null, '2026-12-19')).toBe(false);
  });

  it('drops digest week and mine so a later filter change cannot restore the link week', () => {
    const next = searchParamsWithoutDigestFilters(
      new URLSearchParams('week=2026-12-19&mine=1&location=Rugby'),
    );
    expect(next.get('week')).toBeNull();
    expect(next.get('mine')).toBeNull();
    expect(next.get('location')).toBe('Rugby');
  });
});
