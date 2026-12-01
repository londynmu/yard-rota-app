import { describe, expect, it } from 'vitest';
import {
  BREAK_WA_MESSAGE_KIND,
  breakDayIdempotencyKey,
  classifyBreakWhatsAppRecipient,
  summarizeBreakWhatsAppPreview,
} from './breakWhatsApp';

describe('breakWhatsApp keys', () => {
  it('builds stable idempotency keys', () => {
    expect(breakDayIdempotencyKey('2026-12-01', 'Night', 'Rugby', 'u1')).toBe(
      'break_day:2026-12-01:night:Rugby:u1',
    );
    expect(BREAK_WA_MESSAGE_KIND).toBe('break_day');
  });
});

describe('breakWhatsApp classify', () => {
  it('requires phone and consent', () => {
    expect(
      classifyBreakWhatsAppRecipient({
        userId: 'u1',
        phone: null,
        whatsappOptIn: true,
      }).status,
    ).toBe('skipped_no_phone');

    expect(
      classifyBreakWhatsAppRecipient({
        userId: 'u1',
        phone: '+447700900123',
        whatsappOptIn: false,
      }).status,
    ).toBe('skipped_no_consent');

    expect(
      classifyBreakWhatsAppRecipient({
        userId: 'u1',
        phone: '+447700900123',
        whatsappOptIn: true,
      }).status,
    ).toBe('ready');
  });

  it('summarises preview counts', () => {
    expect(
      summarizeBreakWhatsAppPreview([
        { status: 'ready' },
        { status: 'ready' },
        { status: 'skipped_no_phone' },
        { status: 'already_sent' },
      ]),
    ).toEqual({ ready: 2, skipped: 1, already_sent: 1 });
  });
});
