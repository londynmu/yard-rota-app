import 'package:shared_preferences/shared_preferences.dart';

/// Local hint that this device has used / registered a passkey for Yard Rota.
///
/// Used only to decide login UX (auto biometric prompt + passkey-first layout).
/// The real credential lives in the platform authenticator / Credential Manager.
const String kPasskeyOnDeviceHintKey = 'passkey_on_device_hint';

/// User already saw the post-login “create a passkey?” offer on this device.
const String kPasskeyOnboardingSeenKey = 'passkey_onboarding_seen';

Future<bool> readPasskeyOnDeviceHint() async {
  final prefs = await SharedPreferences.getInstance();
  return prefs.getBool(kPasskeyOnDeviceHintKey) ?? false;
}

Future<void> writePasskeyOnDeviceHint(bool value) async {
  final prefs = await SharedPreferences.getInstance();
  await prefs.setBool(kPasskeyOnDeviceHintKey, value);
}

Future<bool> readPasskeyOnboardingSeen() async {
  final prefs = await SharedPreferences.getInstance();
  return prefs.getBool(kPasskeyOnboardingSeenKey) ?? false;
}

Future<void> writePasskeyOnboardingSeen(bool value) async {
  final prefs = await SharedPreferences.getInstance();
  await prefs.setBool(kPasskeyOnboardingSeenKey, value);
}
