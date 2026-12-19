/**
 * Mirror of supabase/functions/_shared/fcm.ts isUnregisteredFcmError.
 * Only UNREGISTERED (not a bare HTTP 404) means the device token must be deleted.
 *
 * @param {object | null | undefined} error FCM HTTP v1 error object
 * @returns {boolean}
 */
export function isUnregisteredFcmError(error) {
  if (!error) return false;
  const statusName = error.status || '';
  if (statusName === 'UNREGISTERED') return true;
  const codes = (error.details || [])
    .map((d) => d?.errorCode || '')
    .filter(Boolean);
  if (codes.includes('UNREGISTERED')) return true;
  if (
    statusName === 'NOT_FOUND' &&
    /UNREGISTERED|Requested entity was not found/i.test(error.message || '')
  ) {
    return true;
  }
  return false;
}
