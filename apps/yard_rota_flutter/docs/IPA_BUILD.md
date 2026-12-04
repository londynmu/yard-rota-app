# iOS IPA build (when signing + Firebase plist are ready)

Blocked until (last `flutter build ipa` attempt failed on these):

1. Sign in again to Apple ID in Xcode (`tideend@gmail.com` login was rejected).  
2. Register App ID `com.shunters.rota` with **Push Notifications** + **Associated Domains**, then refresh provisioning (wildcard profile lacked both).  
3. `ios/Runner/GoogleService-Info.plist` present (Firebase iOS app download).  
4. Confirm AASA Team ID `SLFR9WF9PH` matches Membership (already in repo).

## Command

```bash
cd apps/yard_rota_flutter
flutter build ipa --release --obfuscate --split-debug-info=build/symbols
```

IPA path (typical): `build/ios/ipa/*.ipa`

Upload with **Transporter** or Xcode → Organizer → Distribute App → App Store Connect / TestFlight.

Then follow TestFlight smoke in [`IOS_STORE_CHECKLIST.md`](IOS_STORE_CHECKLIST.md) section B.
