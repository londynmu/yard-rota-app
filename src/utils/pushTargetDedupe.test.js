import { describe, expect, it } from 'vitest';
import { dedupePushTargetsByIdempotencyKey } from './pushTargetDedupe';

describe('dedupePushTargetsByIdempotencyKey', () => {
  it('merges tokens for the same idempotency key', () => {
    const out = dedupePushTargetsByIdempotencyKey([
      {
        idempotency_key: 'break:1:t10:202612041200',
        fcm_token: 'tok-a',
        kind: 't10',
        user_id: 'u1',
      },
      {
        idempotency_key: 'break:1:t10:202612041200',
        fcm_token: 'tok-b',
        kind: 't10',
        user_id: 'u1',
      },
      {
        idempotency_key: 'break:2:t5_end:202612041230',
        fcm_token: 'tok-a',
        kind: 't5_end',
        user_id: 'u1',
      },
    ]);
    expect(out).toHaveLength(2);
    const t10 = out.find((r) => r.kind === 't10');
    expect(t10.fcm_tokens).toEqual(['tok-a', 'tok-b']);
    expect(t10.fcm_token).toBeUndefined();
    expect(out.find((r) => r.kind === 't5_end').fcm_tokens).toEqual(['tok-a']);
  });

  it('keeps a due row that has no device token', () => {
    expect(
      dedupePushTargetsByIdempotencyKey([
        { idempotency_key: '', fcm_token: 'x' },
        { idempotency_key: 'k', fcm_token: '', user_id: 'u1' },
      ]),
    ).toEqual([
      { idempotency_key: 'k', user_id: 'u1', fcm_tokens: [] },
    ]);
  });

  it('does not treat a second empty token as a real device', () => {
    expect(
      dedupePushTargetsByIdempotencyKey([
        { idempotency_key: 'k', fcm_token: '', user_id: 'u1' },
        { idempotency_key: 'k', fcm_token: '', user_id: 'u1' },
      ]),
    ).toEqual([
      { idempotency_key: 'k', user_id: 'u1', fcm_tokens: [] },
    ]);
  });
});
