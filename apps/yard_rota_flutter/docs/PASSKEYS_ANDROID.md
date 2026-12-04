# Passkeys on Android (owner checklist)

True passkey sign-in (Supabase Auth WebAuthn). **PWA stays on email + password.**  
iOS checklist: [`PASSKEYS_IOS.md`](PASSKEYS_IOS.md) — keep every Android Origin / `assetlinks.json` entry when enabling iOS.

## 1. Supabase Dashboard (`jkjvtvwedjiupxoibpld`)

1. **Authentication → Passkeys** → enable Passkey authentication.
2. Set and keep stable:
   - **Relying Party Display Name:** `Yard Rota`
   - **Relying Party ID:** `shunters.net`
   - **Relying Party Origins** (comma-separated, **required** for Android):

```text
https://shunters.net,android:apk-key-hash:4A7Ihdyww--VREX1hjT9HC50cudHYFSgfGF5Vmt-W2o,android:apk-key-hash:AGqSLCC0I7GUgMFxISx3utiavNYFoErdKn7GcyHSQlo,android:apk-key-hash:Zzh3gWf9Lz3el9RTZ47PPNUlN9e5GYRtRjv26L9RcRw,android:apk-key-hash:zS_AFaSKM6oYzDx66UeS4DEYHQj1BMMG-joqo-d30hA
```

     Include every Play signing certificate that can appear on devices. With quantum-ready
     hybrid signing, the SHA on an installed Play APK may differ from the “classic” row
     shown in the console — always verify with `apksigner` / `adb` against a Play install.
3. **Authentication → Providers:** leave **Email** enabled (required for PWA and password backup).
4. Do not change existing redirect URLs.
5. Smoke-test: open `https://shunters.net` and sign in with email + password.

Dashboard: https://supabase.com/dashboard/project/jkjvtvwedjiupxoibpld/auth/passkeys

## 2. SHA-256 fingerprints and Digital Asset Links

Android package / applicationId: **`com.shunters.rota`** (must match Play Console and `assetlinks.json`).

Hosted at `https://shunters.net/.well-known/assetlinks.json` (must be JSON, not the SPA).

**Upload keystore** (local sideload + AAB upload key):

`E0:0E:C8:85:DC:B0:C3:EF:95:44:45:F5:86:34:FD:1C:2E:74:72:E7:47:60:54:A0:7C:61:79:56:6B:7E:5B:6A`

→ `android:apk-key-hash:4A7Ihdyww--VREX1hjT9HC50cudHYFSgfGF5Vmt-W2o`

**Play App Signing — classical key:**

`00:6A:92:2C:20:B4:23:B1:94:80:C1:71:21:2C:77:BA:D8:9A:BC:D6:05:A0:4A:DD:2A:7E:C6:73:21:D2:42:5A`

→ `android:apk-key-hash:AGqSLCC0I7GUgMFxISx3utiavNYFoErdKn7GcyHSQlo`

**Play App Signing — post-quantum key** (hybrid signing / newer devices):

`67:38:77:81:67:FD:2F:3D:DE:97:D4:53:67:8E:CF:3C:D5:25:37:D7:B9:19:84:6D:46:3B:F6:E8:BF:51:71:1C`

→ `android:apk-key-hash:Zzh3gWf9Lz3el9RTZ47PPNUlN9e5GYRtRjv26L9RcRw`

Relations in `assetlinks.json` (both required for passkeys / Google Password Manager):

- `delegate_permission/common.handle_all_urls`
- `delegate_permission/common.get_login_creds`

Play Console path (UI changes often): **Chronione przez Google Play → Ochrona w Sklepie Play →
Zarządzaj podpisywaniem… → Klucz klasyczny → SHA-256**.

Optional local debug fingerprint (only for `flutter run` debug builds):

```bash
"/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/keytool" -list -v \
  -keystore ~/.android/debug.keystore \
  -alias androiddebugkey -storepass android -keypass android
```

## 3. Play release prep (steps 1–5)

1. Supabase Origins include HTTPS + upload `android:apk-key-hash` (owner dashboard).
2. `assetlinks.json` includes `handle_all_urls` + upload SHA (repo / Netlify).
3. Privacy policy mentions passkeys / biometrics stay on-device.
4. Merge login/onboarding UX branch into `flutter` when approved.
5. GitHub Actions secrets for Flutter AAB are set (`ANDROID_KEYSTORE_*`, `GOOGLE_SERVICES_JSON` for `com.shunters.rota`).

## 4. After deploy

1. Confirm PWA password login still works.
2. Install the Android build, sign in with password, Account → Security → Add passkey (or accept onboarding).
3. Sign out, then Sign in with passkey / auto unlock.

Password sign-in remains on the login screen as backup.
