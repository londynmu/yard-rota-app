import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:sentry_flutter/sentry_flutter.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'app.dart';
import 'core/local_db/app_local_database.dart';
import 'core/network/supabase_api_client.dart';
import 'core/network/supabase_config.dart';
import 'core/platform/device_capabilities.dart';
import 'core/theme/app_appearance.dart';
import 'core/theme/home_wallpaper_storage.dart';
import 'core/theme/theme_mode_storage.dart';
import 'features/push/push_messaging_service.dart';

/// Pass with `--dart-define=SENTRY_DSN=...`. Sentry stays off when empty.
const String _sentryDsn = String.fromEnvironment('SENTRY_DSN');

Future<void> main() async {
  if (_sentryDsn.isEmpty) {
    await _bootstrap();
    return;
  }
  await SentryFlutter.init((options) {
    options.dsn = _sentryDsn;
    options.sendDefaultPii = false;
    options.tracesSampleRate = 0;
  }, appRunner: _bootstrap);
}

Future<void> _bootstrap() async {
  final binding = WidgetsFlutterBinding.ensureInitialized();

  final views = binding.platformDispatcher.views;
  if (views.isNotEmpty && DeviceCapabilities.isPhone(views.first)) {
    await SystemChrome.setPreferredOrientations(<DeviceOrientation>[
      DeviceOrientation.portraitUp,
    ]);
  }
  await SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);

  // Read theme prefs before any frame so auth matches MaterialApp (system by
  // default on first launch).
  final initialThemeMode = await readSavedThemeMode();
  final initialLightWallpaper = await readSavedLightHomeWallpaper();
  final initialDarkWallpaper = await readSavedDarkHomeWallpaper();

  applySystemChromeForAppearance(
    themeMode: initialThemeMode,
    platformBrightness: binding.platformDispatcher.platformBrightness,
  );

  await Supabase.initialize(
    url: SupabaseConfig.url,
    publishableKey: SupabaseConfig.anonKey,
  );

  final pushMessaging = PushMessagingService();
  final localDb = await AppLocalDatabase.openDefault();

  runApp(
    YardRotaApp(
      apiClient: SupabaseApiClient(Supabase.instance.client),
      localDb: localDb,
      pushMessaging: pushMessaging,
      initialThemeMode: initialThemeMode,
      initialLightHomeWallpaper: initialLightWallpaper,
      initialDarkHomeWallpaper: initialDarkWallpaper,
    ),
  );

  // After first frame only: awaiting FCM/APNs or the iOS permission sheet
  // before runApp freezes the native splash (seen on TestFlight).
  WidgetsBinding.instance.addPostFrameCallback((_) {
    unawaited(
      pushMessaging.initialize().catchError((Object error, StackTrace stack) {
        debugPrint('PushMessagingService.initialize failed: $error\n$stack');
      }),
    );
  });
}
