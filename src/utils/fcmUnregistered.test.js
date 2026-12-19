import { describe, expect, it } from 'vitest';
import { isUnregisteredFcmError } from './fcmUnregistered.js';

describe('isUnregisteredFcmError', () => {
  it('returns true for UNREGISTERED status', () => {
    expect(isUnregisteredFcmError({ status: 'UNREGISTERED' })).toBe(true);
  });

  it('returns true for details.errorCode UNREGISTERED', () => {
    expect(
      isUnregisteredFcmError({
        status: 'NOT_FOUND',
        details: [{ errorCode: 'UNREGISTERED' }],
      }),
    ).toBe(true);
  });

  it('returns true for NOT_FOUND with classic message', () => {
    expect(
      isUnregisteredFcmError({
        status: 'NOT_FOUND',
        message: 'Requested entity was not found.',
      }),
    ).toBe(true);
  });

  it('returns false for bare NOT_FOUND without UNREGISTERED signal', () => {
    expect(
      isUnregisteredFcmError({
        status: 'NOT_FOUND',
        message: 'Project not found',
      }),
    ).toBe(false);
  });

  it('returns false for null / empty', () => {
    expect(isUnregisteredFcmError(null)).toBe(false);
    expect(isUnregisteredFcmError(undefined)).toBe(false);
    expect(isUnregisteredFcmError({})).toBe(false);
  });
});
