# Push notifications — kroki tylko dla Michała (Android)

Agent pisze kod. Ty robisz konta i sekrety. **Ta faza: tylko Android** (iOS ewentualnie kiedyś osobno — nie teraz). WhatsApp bez zmian.

**Strefa czasowa:** wszystkie czasy przerw i crona to **UK — `Europe/London`** (nie UTC).

## Co robi agent (nie Ty)

- tabele w Supabase (`device_tokens`, `push_opt_in`, ledger wysyłek), Edge Functions, cron
- Flutter: FCM (Gradle Kotlin DSL), zapis tokenu, **przełącznik włącz/wyłącz w Profile**, kanał Android `yard_rota_alerts` z domyślnym dźwiękiem systemowym
- przerwy: **10 minut przed startem** oraz **5 minut przed końcem** (Europe/London); cron `break-push-reminders` co **1 minutę** (nie co 10), właściciel joba musi być `postgres` (konto tylko do odczytu nie odczyta sekretu Vault)
- pre-check: push jeśli nie zrobiony w ciągu **1 h od startu zmiany** (osobno od WhatsApp)
- rota digest FCM: **piątek 18:00** Europe/London, tylko **własne** zmiany w tygodniu **sobota→piątek** (ten sam tydzień co WhatsApp)

## Co już zrobione

1. Projekt Firebase **`yard-rota`** i aplikacja Android `com.shunters.rota`.
2. Plik klienta leży w repo:  
   `apps/yard_rota_flutter/android/app/google-services.json`
3. (Opcjonalnie) druga appka Android `com.shunters.rota.dev` w Firebase — przydatna do buildów debug. Jeśli jej nie ma, debug z sufiksem `.dev` może nie dostać FCM.

## Co jeszcze robisz Ty

### 1. Sekret serwera w Supabase

1. Masz już JSON service account (Firebase → Project settings → Service accounts → Generate new private key).
2. **Nie wrzucaj tego pliku do gita.**
3. Supabase → projekt `jkjvtvwedjiupxoibpld` → **Edge Functions → Secrets**.
4. Dodaj sekret o dokładnej nazwie:

```text
FIREBASE_SERVICE_ACCOUNT
```

5. Wartość = **cała zawartość pliku JSON** (jeden ciąg, cały obiekt `{ ... }`).
6. Usuń lokalną kopię JSON albo trzymaj ją poza repo.

### 2. Po wdrożeniu kodu przez agenta

1. Zainstaluj build Android z FCM (AAB / APK), zaloguj się.
2. Zaakceptuj powiadomienia systemowe i włącz **Push notifications** w Profile.
3. W Table Editor sprawdź tabelę `device_tokens` (powinien być wiersz z Twoim tokenem).
4. Sprawdź w ustawieniach Androida, że kanał **Yard Rota alerts** nie jest wyciszony.
5. Napisz agentowi — po udanym teście ręcznym włączy cron (czasy w **Europe/London**).

### 3. Migracja reguł + Friday digest (po Twojej zgodzie)

1. Migracja `20261204010000_push_break_t5_rota_friday_week.sql` + deploy:
   - `send-break-push-reminders`
   - `send-precheck-push-reminders`
   - `send-rota-assignment-push`
2. Smoke: patrz `docs/push-notifications-smoke-test.md`.
3. Tap rota push → **Notifications** / My Rota.
4. Włącz crony dopiero po udanym smoke:

```sql
SELECT cron.alter_job(
  (SELECT jobid FROM cron.job WHERE jobname = 'rota-assignment-push-digest' LIMIT 1),
  active := true
);
-- break-push-reminders / precheck-push-reminders: similarly after smoke
```

### 4. Czego nie ruszać

- Twilio / WhatsApp (osobny piątkowy cron tygodnia — patrz `docs/whatsapp-rota-send.md`)
- produkcyjna baza — migracje tylko po Twojej wyraźnej zgodzie
- iOS / Apple Developer (poza tą fazą)
