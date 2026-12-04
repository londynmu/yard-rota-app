# iOS store rollout checklist (owner)

App: **Yard Rota** · Bundle ID: **`com.shunters.rota`** · Version target: **4.3.1+11**  
Goal: TestFlight → **Unlisted** App Store (staff only). Do **not** change Android / Play for this task.

Code and Netlify AASA land via the PR. You do Apple / Firebase / signing steps below.

---

## A — Before IPA / TestFlight

### A1. Bundle ID (Apple Developer)

1. https://developer.apple.com/account/resources/identifiers/list  
2. **+** → App IDs → App → Continue.  
3. Description: `Yard Rota`.  
4. Bundle ID: **Explicit** → `com.shunters.rota`.  
5. Enable: **Push Notifications**, **Associated Domains**.  
6. Register.

### A2. Team ID (needed for AASA)

1. https://developer.apple.com/account → Membership details.  
2. Copy **Team ID** (10 characters).  
3. Repo AASA already uses **`SLFR9WF9PH`** (from the local Apple Development certificate). Confirm it matches Membership; if not, tell the agent to update AASA.

### A3. App Store Connect — New App

1. https://appstoreconnect.apple.com/apps → **+** → New App.  
2. Platforms: **iOS**.  
3. Name: **Yard Rota**.  
4. Primary Language: **English (U.K.)**.  
5. Bundle ID: **`com.shunters.rota`**.  
6. SKU: **`yard-rota-ios`**.  
7. User Access: **Full Access** → Create.

### A4. APNs Auth Key (.p8)

1. https://developer.apple.com/account/resources/authkeys/list → **+**.  
2. Name e.g. `Yard Rota APNs`.  
3. Enable **Apple Push Notifications service (APNs)** → Register.  
4. **Download** `.p8` once; note **Key ID** and **Team ID**. Keep the file safe (not in git).

### A5. Firebase iOS app (separate from Android)

1. https://console.firebase.google.com → project **yard-rota**.  
2. Add app → **iOS** → Bundle ID `com.shunters.rota` → Register.  
3. Download **`GoogleService-Info.plist`**.  
4. Place it at:  
   `apps/yard_rota_flutter/ios/Runner/GoogleService-Info.plist`  
   (gitignored; see `GoogleService-Info.plist.example`).  
5. Project settings → Cloud Messaging → Apple app configuration → upload APNs `.p8` + Key ID + Team ID.  
6. **Do not** change the Android app or `google-services.json`.

### A6. Supabase Passkeys

1. https://supabase.com/dashboard/project/jkjvtvwedjiupxoibpld/auth/passkeys  
2. RP ID `shunters.net`; keep all `android:apk-key-hash:…` and `https://shunters.net`.  
3. Do not delete Origins.

### A7. Database migration

When the agent asks: reply **ok migracja** so `device_tokens.platform` can accept `ios`. Without this, the iPhone cannot store its push token.

---

## B — After IPA is ready

### B1. Xcode signing

1. Open `apps/yard_rota_flutter/ios/Runner.xcworkspace` in Xcode.  
2. Runner → Signing & Capabilities → select your **Team**.  
3. Confirm Push Notifications + Associated Domains (`webcredentials:shunters.net`).  
4. For App Store / TestFlight archives, Xcode should set `aps-environment` to production.

### B2. Build / upload (agent command when signing + plist are ready)

```bash
cd apps/yard_rota_flutter
flutter build ipa --release --obfuscate --split-debug-info=build/symbols
```

Upload the IPA with Transporter or Xcode Organizer → TestFlight.

### B3. TestFlight smoke

1. Add yourself as tester; install on iPhone.  
2. Sign in; enable system notifications + Profile push toggle.  
3. Passkey: Account → Security.  
4. Confirm a push appears (break / test).  
5. Confirm `device_tokens` has a row with `platform = ios`.

### B4. App Store listing (English)

1. Screenshots (iPhone), description, keywords.  
2. Privacy Policy: `https://shunters.net/privacy-policy.html`.  
3. App Privacy: account data, PreCheck photos; no ad tracking (align with `PrivacyInfo.xcprivacy`).  
4. Demo review account (approved shunter login + password).

### B5. Unlisted App

1. Request: https://developer.apple.com/support/unlisted-app-distribution/  
2. After approval, distribute as Unlisted (staff link only).

### B6. Android regression (you)

On a Play/Android install: password + passkey + one push still work. If something breaks, **do not** edit Origins / `assetlinks.json` — tell the agent.

---

## Do not

- Remove Android hashes from Supabase Origins.  
- Edit `assetlinks.json` “while you’re there”.  
- Upload a new Play AAB unless a shared version bump is explicitly requested.  
- Toggle push cron jobs.
