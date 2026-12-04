# Passkeys on iOS (owner checklist)

True passkey sign-in with Face ID / Touch ID (Supabase Auth WebAuthn). Bundle ID: **`com.shunters.rota`**.

**Do not remove** any Android `android:apk-key-hash:…` entries in Supabase Origins or edit `assetlinks.json` for this work.

## 1. Apple Developer

1. App ID `com.shunters.rota` with **Associated Domains** (and Push Notifications for FCM).
2. Copy **Team ID** from Membership details (10 characters).
3. Confirm `public/.well-known/apple-app-site-association` uses your Team ID. Current repo value (from Apple Development cert OU):

```json
{
  "webcredentials": {
    "apps": ["SLFR9WF9PH.com.shunters.rota"]
  }
}
```

If Membership shows a different Team ID, update the file before merge.

4. After merge to `flutter`, confirm:  
   `https://shunters.net/.well-known/apple-app-site-association` returns JSON (not the SPA).

## 2. Xcode Associated Domains

`ios/Runner/Runner.entitlements` already includes:

`webcredentials:shunters.net`

In Xcode → Runner → Signing & Capabilities, confirm Associated Domains shows the same entry.

## 3. Supabase Passkeys (`jkjvtvwedjiupxoibpld`)

1. Passkeys **ON**, RP ID **`shunters.net`**.
2. Origins: keep `https://shunters.net` and **all** existing `android:apk-key-hash:…` values.
3. Apple does **not** use apk-key-hash; AASA + Associated Domains cover iOS. Do not delete Android hashes.

Dashboard: https://supabase.com/dashboard/project/jkjvtvwedjiupxoibpld/auth/passkeys

## 4. Smoke test (iPhone)

1. Sign in with email + password.
2. Account → Security → Add passkey (Face ID / Touch ID).
3. Sign out, then Sign in with passkey.
4. Confirm Android passkey / password login still work on a Play build.
