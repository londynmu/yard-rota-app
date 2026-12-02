# Passkeys on Android (owner checklist)

True passkey sign-in (Supabase Auth WebAuthn). **PWA stays on email + password.** iOS is deferred.

## 1. Supabase Dashboard (`jkjvtvwedjiupxoibpld`)

1. **Authentication → Passkeys** → enable Passkey authentication.
2. Set and keep stable:
   - **Relying Party Display Name:** `Yard Rota`
   - **Relying Party ID:** `shunters.net`
   - **Relying Party Origins:** `https://shunters.net`
3. **Authentication → Providers:** leave **Email** enabled (required for PWA and password backup).
4. Do not change existing redirect URLs.
5. Smoke-test: open `https://shunters.net` and sign in with email + password.

## 2. SHA-256 fingerprints

Android package / applicationId: **`com.shooters.rota`** (must match Play Console and `assetlinks.json`).

**Upload keystore** (already recorded in `public/.well-known/assetlinks.json`):

`E0:0E:C8:85:DC:B0:C3:EF:95:44:45:F5:86:34:FD:1C:2E:74:72:E7:47:60:54:A0:7C:61:79:56:6B:7E:5B:6A`

Optional Supabase Origins add-on for that cert:

`android:apk-key-hash:4A7Ihdyww--VREX1hjT9HC50cudHYFSgfGF5Vmt-W2o`

Still required for Play-installed builds: copy **App signing key certificate SHA-256** from Google Play Console → App integrity and append it to `sha256_cert_fingerprints` in `assetlinks.json`.

Optional local debug fingerprint (only for `flutter run` debug builds):

```bash
"/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/keytool" -list -v \
  -keystore ~/.android/debug.keystore \
  -alias androiddebugkey -storepass android -keypass android
```

Redeploy web (merge to `flutter` / Netlify) so:

`https://shunters.net/.well-known/assetlinks.json`

opens as JSON with **no redirect**.

## 3. After deploy

1. Confirm PWA password login still works.
2. Install the Android build, sign in with password, Account → Security → Add passkey.
3. Sign out, then Sign in with passkey.

Password sign-in remains on the login screen as backup.
