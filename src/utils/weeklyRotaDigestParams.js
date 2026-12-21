/**
 * Digest links open My Rota with ?week=YYYY-MM-DD&mine=1.
 * After the user moves to another week, that original week must not snap back
 * when location or shift rewrites the query string.
 */

export function readDigestWeekParam(searchParams) {
  const week = searchParams?.get?.('week');
  if (week && /^\d{4}-\d{2}-\d{2}$/.test(week)) {
    return week;
  }
  return null;
}

export function shouldApplyDigestWeek(weekParam, appliedWeek) {
  return Boolean(weekParam) && weekParam !== appliedWeek;
}

export function searchParamsWithoutDigestFilters(searchParams, options = {}) {
  const dropMine = options.dropMine !== false;
  const dropWeek = options.dropWeek !== false;
  const next = new URLSearchParams(searchParams);
  if (dropMine) next.delete('mine');
  if (dropWeek) next.delete('week');
  return next;
}
