# Store release guide

Bundle / application ID on every platform: **`com.shunters.rota`** (new Play package; replaces the old Capacitor listing). Version lives in `pubspec.yaml`; bump the build number (`+N`) for every upload.

## 1. One-time setup

### Backend (Supabase project `jkjvtvwedjiupxoibpld`)

1. Apply `supabase/migrations/20261004120000_delete_own_account.sql` **before** shipping the app or web build (both filter on the new `profiles.deleted_at` column). Self-deletion and admin deletion now anonymise the account instead of hard-deleting it, so PreChecks, defects and violations survive. Test with two throwaway accounts, one deleted in-app and one deleted by an admin: neither can sign in, both disappear from the admin user list, and their PreCheck history is still visible to VMU as "Deleted user".
2. Auth → URL Configuration → Redirect URLs: add `yardrota://auth-confirmation` and `yardrota://reset-password`.
3. Make sure `https://shunters.net/privacy-policy.html`, `/terms.html` and `/delete-account.html` are deployed (web app `public/`).
4. Create the support mailbox used in the app and legal pages (`support@shunters.net`, override with `--dart-define=SUPPORT_EMAIL=...`).
5. **Passkeys (Android):** follow [`PASSKEYS_ANDROID.md`](PASSKEYS_ANDROID.md) — enable Auth Passkeys with RP ID `shunters.net`, keep Email provider on (PWA), put Play + upload SHA-256 into `public/.well-known/assetlinks.json`.
6. **Passkeys / push (iOS):** follow [`PASSKEYS_IOS.md`](PASSKEYS_IOS.md), [`FIREBASE_IOS_APNS.md`](FIREBASE_IOS_APNS.md), and [`IOS_STORE_CHECKLIST.md`](IOS_STORE_CHECKLIST.md). Do not remove Android Origins or edit `assetlinks.json` when adding AASA.

### Android signing

```bash
# Prefer Android Studio JBR keytool if system Java is missing:
#   "/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/keytool"
keytool -genkey -v -keystore ~/yard-rota-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
cp android/key.properties.example android/key.properties   # fill in passwords + storeFile
```

Local upload keystore (git-ignored): `~/yard-rota-upload.jks` + `android/key.properties`.
**Back up both** — losing them blocks Play updates. Never commit them.

Sign with the upload keystore (`~/yard-rota-upload.jks`) and enable Play App Signing. This is a **new** application ID — first upload starts a new Play listing.

Release builds use R8 (`minify` + `shrinkResources`) with `android/app/proguard-rules.pro` (Flutter / Firebase / auth keeps). After changing ProGuard rules, smoke-test a **release** build: login, session restore, FCM init.

Release Android builds strip `IntegrationTestPlugin` from
`GeneratedPluginRegistrant.java` in `android/app/build.gradle.kts` (Flutter still
injects that *dev* plugin into the registrant; without the strip, release compile
fails with `package dev.flutter.plugins.integration_test does not exist`).

Obfuscated bundles (`--obfuscate --split-debug-info=build/symbols`) need:

1. NDK **llvm-strip** — install NDK `28.2.13676358` (Flutter 3.44 default) and export:
   ```bash
   export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/28.2.13676358"
   # or add ndk.dir=.../ndk/28.2.13676358 to android/local.properties
   ```
2. Recent **cmdline-tools** (SDK XML v4+) so `apkanalyzer` can see `build-tools`.  
   Homebrew’s old `cmdline-tools` symlink under `$ANDROID_HOME/cmdline-tools/latest` breaks Flutter’s post-build strip check with `Cannot locate latest build tools` / `failed to strip debug symbols`, even when the `.aab` was written. Prefer the package from `sdkmanager "cmdline-tools;latest"` (not an outdated Homebrew link).

### Firebase `google-services.json`

File is **not** tracked in git (`android/app/google-services.json`). Keep a local copy; CI uses secret `GOOGLE_SERVICES_JSON`.

Template: `android/app/google-services.json.example`.

**API key rotation (required once the key was in git history):**

1. Google Cloud Console → project `yard-rota` → APIs & Services → Credentials.
2. Find the Android API key that matches the old `google-services.json` (`AIza…`).
3. Restrict or delete it; create a new key restricted to Android app `com.shunters.rota` + needed APIs.
4. Firebase Console → Project settings → Your apps → Android → download a fresh `google-services.json` into `android/app/`.
5. Update GitHub Actions secret `GOOGLE_SERVICES_JSON` with the new file contents.
6. Optional: rewrite git history to purge the old file (`git filter-repo`) — **only with owner approval** (force-push).

### iOS / macOS signing

Open `ios/Runner.xcworkspace` and `macos/Runner.xcworkspace` in Xcode → Runner target → Signing & Capabilities → select the team. Register `com.shunters.rota` in App Store Connect (one app record can hold both iOS and macOS).

For iOS push + passkeys: enable Push Notifications and Associated Domains (`webcredentials:shunters.net`), place `GoogleService-Info.plist` under `ios/Runner/` (gitignored), and upload the APNs Auth Key in Firebase. Full owner steps: [`IOS_STORE_CHECKLIST.md`](IOS_STORE_CHECKLIST.md).

### GitHub Actions (signed AAB)

Workflow: `.github/workflows/flutter-aab.yml` (`workflow_dispatch` or tag `v*`).

Secrets to add in the repo:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | `base64 -i ~/yard-rota-upload.jks \| pbcopy` |
| `ANDROID_KEYSTORE_PASSWORD` | from local `android/key.properties` |
| `ANDROID_KEY_PASSWORD` | from local `android/key.properties` |
| `ANDROID_KEY_ALIAS` | `upload` |
| `GOOGLE_SERVICES_JSON` | full contents of local `android/app/google-services.json` |

## 2. Build commands

```bash
flutter build appbundle --release --obfuscate --split-debug-info=build/symbols   # Google Play
flutter build ipa --release --obfuscate --split-debug-info=build/symbols         # App Store (upload via Transporter / Xcode)
flutter build macos --release                                                     # then Product → Archive in Xcode for Mac App Store
flutter build windows --release && dart run msix:create                           # Windows .msix
```

Regenerate icons / splash after changing `assets/branding/*`:

```bash
dart run flutter_launcher_icons
dart run flutter_native_splash:create
```

## 3. Distribution model

The app is for approved yard staff only. Public App Store review can reject internal business apps (guideline 3.2). Recommended:

- **Apple:** request an **Unlisted App** (https://developer.apple.com/support/unlisted-app-distribution/) — listed on the store but reachable only by link. Alternative: Custom App via Apple Business Manager.
- **Google Play:** production track with a normal listing, or a closed testing track / Managed Google Play for private distribution. New personal developer accounts must run a closed test (12 testers, 14 days) before production.

## 4. App Review notes (both stores)

Provide a pre-approved demo account (role: shunter, profile completed, account approved) with some rota data:

```
Email: <demo account>
Password: <demo password>
Accounts are created by staff and approved by a yard administrator.
Account deletion: Home → Account → Delete account.
Camera is used only to scan tug QR codes and attach PreCheck photos.
```

## 5. Privacy answers

No third-party analytics, ads or tracking SDKs. Data is stored in Supabase.

| Data | Purpose | Linked to user | Tracking |
|---|---|---|---|
| Email address, name | App functionality (account) | Yes | No |
| User ID | App functionality | Yes | No |
| Photos (profile, PreCheck evidence) | App functionality | Yes | No |
| Other user content (availability, rota, PreCheck answers) | App functionality | Yes | No |
| Product interaction (`page_visits` screen views) | Analytics (first-party) | Yes | No |

- **Apple App Privacy:** matches `ios/Runner/PrivacyInfo.xcprivacy`.
- **Google Data safety:** data encrypted in transit: yes; users can request deletion: yes (in-app + `https://shunters.net/delete-account.html`).
- **Encryption export:** `ITSAppUsesNonExemptEncryption = false` (HTTPS only).

## 6. Store listing checklist

- [ ] App name "Yard Rota", subtitle / short description, full description, keywords
- [ ] Category: Business (or Productivity)
- [ ] Screenshots: iPhone 6.9", iPad 13", Android phone, Mac (if shipping macOS)
- [ ] Google Play feature graphic 1024x500
- [ ] Privacy Policy URL: `https://shunters.net/privacy-policy.html`
- [ ] Support URL / email
- [ ] Content rating questionnaire (Play) and age rating (Apple)
- [ ] Data safety / App Privacy forms (section 5)

## 7. Platform notes

- iPhone and Android phones are locked to portrait; iPad, Android tablets and desktop windows rotate / resize, content is capped at `AppComponentTokens.maxContentWidth`.
- Desktop (macOS, Windows): no camera capture — PreCheck photos are chosen from files. QR scanning is available on macOS only; on Windows tugs are selected from the list.
- Email links (`yardrota://`) open the app on iOS, Android and macOS; on Windows they work when installed from the `.msix` (protocol registered in `msix_config`).
