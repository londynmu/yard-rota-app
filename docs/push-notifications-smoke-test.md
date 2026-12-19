# Push notifications — smoke test (Android)

Run after:

1. Michal adds Edge secret `FIREBASE_SERVICE_ACCOUNT` (full JSON).
2. Owner approves and applies migration:
   - `20261204010000_push_break_t5_rota_friday_week.sql`
     (plus earlier device_tokens / precheck_push migrations if not already live)
3. Edge Functions deployed: `send-break-push-reminders`, `send-precheck-push-reminders`, `send-rota-assignment-push`.

## Device

1. Install release **4.3.0+** (channel `yard_rota_alerts` with system sound).
2. Sign in, allow notifications, enable **Push notifications** in Profile.
3. Confirm a row in `device_tokens` for your user.

## Manual Edge invoke (before enabling cron)

```bash
curl -sS -X POST \
  'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/send-break-push-reminders' \
  -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
  -H 'Content-Type: application/json' \
  -d '{}'
```

### Break T-10

Insert a test `scheduled_breaks` row whose London wall start is ~10 minutes ahead (`break_duration_minutes` set, `break_type` valid e.g. `break1`), invoke again, expect:

1. **One** T-10 FCM on the device (even if multiple `device_tokens`).
2. A `break_push_sends` row (`kind = t10`, `status = sent`).
3. **One** matching `notifications` inbox row: `type = 'break_reminder'`, message like `Your break starts in 10 minutes (HH:MM)`.

### Break T-5 end

Insert (or reuse) a break whose **end** (`start + duration`) is ~5 minutes ahead, invoke again, expect `kind = t5_end` and message `Your break ends in 5 minutes (HH:MM)`.

### Rota Friday week digest

Targets are **own** `scheduled_rota` rows in the upcoming **Sat→Fri** week (same window as WhatsApp Friday send).

```bash
curl -sS -X POST \
  'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/send-rota-assignment-push' \
  -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
  -H 'Content-Type: application/json' \
  -d '{}'
```

Expect one FCM per user with due slots, `rota_assignment_push_sends` rows, and **one** `notifications` row (`type = 'rota_assignment_digest'`) with body like `Your rota for next week is ready…` and shift lines only for that user.

### Pre-check nudge

Eligible from **1 hour after** Europe/London shift start if no pre-shift check:

```bash
curl -sS -X POST \
  'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/send-precheck-push-reminders' \
  -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
  -H 'Content-Type: application/json' \
  -d '{}'
```

Expect `notifications.type = 'precheck_reminder'`.

**Idempotency:** a second invoke with no new due targets should return `candidates: 0` and must **not** insert extra `notifications` rows.

## Cron

Activate only after successful manual invoke + owner approval:

- `break-push-reminders` (every **1 minute** — required for 2-minute T-10 / T-5 windows; job owner must be `postgres`)
- `precheck-push-reminders` (~every 10 minutes; job owner must be `postgres`)
- `rota-assignment-push-digest` — Friday **18:00** Europe/London only (`active := false` until then)
