# Firebase iOS + APNs (owner)

Push on iPhone uses **Firebase Cloud Messaging → APNs**. Android `google-services.json` must stay untouched.

## 1. Create the iOS Firebase app

1. Firebase Console → project **yard-rota**.  
2. Add app → **iOS**.  
3. Bundle ID: **`com.shunters.rota`** (same as Android package / App ID).  
4. Register and download **`GoogleService-Info.plist`**.

## 2. Install the plist locally

```text
apps/yard_rota_flutter/ios/Runner/GoogleService-Info.plist
```

- Real file is **gitignored**.  
- Template: `GoogleService-Info.plist.example`.  
- Add the file to the Runner target in Xcode if Xcode does not pick it up automatically (Copy Bundle Resources).

Without this file, FCM on iOS will not initialize correctly.

## 3. Upload APNs key to Firebase

1. Create an APNs Auth Key (.p8) in Apple Developer (Auth Keys).  
2. Firebase → Project settings → **Cloud Messaging** → **Apple app configuration**.  
3. Upload `.p8`, enter **Key ID** and **Team ID**.  
4. Prefer the Auth Key method (not a yearly .p12 certificate).

## 4. App capabilities

Apple App ID and Xcode entitlements need:

- **Push Notifications**  
- `UIBackgroundModes` → `remote-notification` (already in `Info.plist`)  
- `aps-environment` in `Runner.entitlements` (Xcode sets production for store archives)

## 5. Verify

1. Install a build that includes the real plist + signing.  
2. Sign in, accept notification permission, enable Profile → Push.  
3. Confirm a `device_tokens` row with `platform = ios` (after DB migration).  
4. Trigger a known push (T-10 break / agent test). Android push must still work.
