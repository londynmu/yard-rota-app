import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'app_theme.dart';
import 'app_tokens.dart';
import 'home_wallpaper.dart';
import 'home_wallpaper_storage.dart';
import 'theme_mode_storage.dart';

/// App-wide appearance (theme mode + home wallpapers) for auth and shell.
class AppAppearanceScope extends InheritedWidget {
  const AppAppearanceScope({
    super.key,
    required this.themeMode,
    required this.lightHomeWallpaper,
    required this.darkHomeWallpaper,
    required super.child,
  });

  final ThemeMode themeMode;
  final LightHomeWallpaper lightHomeWallpaper;
  final DarkHomeWallpaper darkHomeWallpaper;

  static AppAppearanceScope? maybeOf(BuildContext context) {
    return context.dependOnInheritedWidgetOfExactType<AppAppearanceScope>();
  }

  static AppAppearanceScope of(BuildContext context) {
    final scope = maybeOf(context);
    assert(scope != null, 'AppAppearanceScope not found in context');
    return scope!;
  }

  @override
  bool updateShouldNotify(AppAppearanceScope oldWidget) {
    return themeMode != oldWidget.themeMode ||
        lightHomeWallpaper != oldWidget.lightHomeWallpaper ||
        darkHomeWallpaper != oldWidget.darkHomeWallpaper;
  }
}

/// Resolves effective brightness for [themeMode] given platform brightness.
Brightness resolveAppBrightness({
  required ThemeMode themeMode,
  required Brightness platformBrightness,
}) {
  return switch (themeMode) {
    ThemeMode.light => Brightness.light,
    ThemeMode.dark => Brightness.dark,
    ThemeMode.system => platformBrightness,
  };
}

Brightness platformBrightnessOf(BuildContext context) {
  return MediaQuery.maybePlatformBrightnessOf(context) ??
      View.of(context).platformDispatcher.platformBrightness;
}

SystemUiOverlayStyle systemOverlayForBrightness(Brightness brightness) {
  return brightness == Brightness.dark
      ? const SystemUiOverlayStyle(
          statusBarColor: Colors.transparent,
          statusBarBrightness: Brightness.dark,
          statusBarIconBrightness: Brightness.light,
          systemNavigationBarColor: Colors.transparent,
          systemNavigationBarIconBrightness: Brightness.light,
          systemNavigationBarDividerColor: Colors.transparent,
        )
      : const SystemUiOverlayStyle(
          statusBarColor: Colors.transparent,
          statusBarBrightness: Brightness.light,
          statusBarIconBrightness: Brightness.dark,
          systemNavigationBarColor: Colors.transparent,
          systemNavigationBarIconBrightness: Brightness.dark,
          systemNavigationBarDividerColor: Colors.transparent,
        );
}

void applySystemChromeForAppearance({
  required ThemeMode themeMode,
  required Brightness platformBrightness,
}) {
  final brightness = resolveAppBrightness(
    themeMode: themeMode,
    platformBrightness: platformBrightness,
  );
  SystemChrome.setSystemUIOverlayStyle(systemOverlayForBrightness(brightness));
}

/// Appearance values with safe defaults when scope is missing (tests).
({
  ThemeMode themeMode,
  LightHomeWallpaper light,
  DarkHomeWallpaper dark,
}) appearanceOrDefaults(BuildContext context) {
  final scope = AppAppearanceScope.maybeOf(context);
  return (
    themeMode: scope?.themeMode ?? kDefaultThemeMode,
    light: scope?.lightHomeWallpaper ?? kDefaultLightHomeWallpaper,
    dark: scope?.darkHomeWallpaper ?? kDefaultDarkHomeWallpaper,
  );
}

ThemeData themeDataForBrightness(Brightness brightness) {
  return brightness == Brightness.dark ? AppTheme.dark() : AppTheme.light();
}

AppColorsScheme colorsForBrightness(Brightness brightness) {
  return brightness == Brightness.dark
      ? AppColorsScheme.dark
      : AppColorsScheme.light;
}
