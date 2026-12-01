# WhatsApp break-day send to shunters (ops)

Manual admin send from **Breaks** after assigning people to slots for one
date + shift + location. One message per person.

- Night: single break window in the text.
- Day: one window, or first/second when the person has two slots.

## Meta / Twilio Content Template

Create in **Twilio Content Template Builder → WhatsApp → Utility → English**.
Meta must **Approve** the template before production sends work.

Friendly name suggestion: `yard_break_day_v1`

Body (copy 1:1 — trailing fixed text keeps Meta happy; variables must not be empty):

```
Hi {{1}}, {{2}}. Please open the app if you need details.
```

| Var | Meaning | Sample |
|---|---|---|
| `{{1}}` | first name | `Alex` |
| `{{2}}` | full break sentence | `Tuesday 1 December 2026, your break is 21:00–22:00` |

Day with two slots sample for `{{2}}`:

`Tuesday 1 December 2026, first break 10:00–10:15, second break 14:15–15:00`

Secret: `TWILIO_WHATSAPP_CONTENT_SID_BREAK` = Content SID (`HX…`) after Meta approval.

Reuse existing Twilio account secrets (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
`TWILIO_WHATSAPP_FROM`, `APP_BASE_URL`).

## Code in repo

- Migration: `supabase/migrations/20261201170000_break_whatsapp_sends.sql`
- Edge Function: `send-break-whatsapp` (admin JWT)
- Status webhook: `twilio-whatsapp-status` also updates `break_whatsapp_sends`
- UI: Breaks → **Send on WhatsApp** (separate from **Copy as picture**)

## Deploy

```bash
npx supabase functions deploy send-break-whatsapp --project-ref jkjvtvwedjiupxoibpld
npx supabase functions deploy twilio-whatsapp-status --project-ref jkjvtvwedjiupxoibpld --no-verify-jwt
```

## Soft launch check

1. Apply migration (owner approved for this feature).
2. Create / submit template body above; wait for **Approved** in Twilio/Meta.
3. Confirm `TWILIO_WHATSAPP_CONTENT_SID_BREAK` is set on the project.
4. Deploy `send-break-whatsapp` (+ status function if needed).
5. Breaks → pick one location → assign people → **Send on WhatsApp** → select Ready → Send.
6. Confirm phone text + ledger row in `break_whatsapp_sends`.
