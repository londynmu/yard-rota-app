import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:yard_rota_flutter/core/theme/app_appearance.dart';
import 'package:yard_rota_flutter/core/theme/theme_mode_storage.dart';

void main() {
  group('themeModeFromStorageValue', () {
    test('defaults to system when unset', () {
      expect(themeModeFromStorageValue(null), ThemeMode.system);
      expect(kDefaultThemeMode, ThemeMode.system);
    });

    test('parses known values', () {
      expect(themeModeFromStorageValue('light'), ThemeMode.light);
      expect(themeModeFromStorageValue('dark'), ThemeMode.dark);
      expect(themeModeFromStorageValue('system'), ThemeMode.system);
    });
  });

  group('resolveAppBrightness', () {
    test('system follows platform', () {
      expect(
        resolveAppBrightness(
          themeMode: ThemeMode.system,
          platformBrightness: Brightness.dark,
        ),
        Brightness.dark,
      );
      expect(
        resolveAppBrightness(
          themeMode: ThemeMode.system,
          platformBrightness: Brightness.light,
        ),
        Brightness.light,
      );
    });

    test('forced modes ignore platform', () {
      expect(
        resolveAppBrightness(
          themeMode: ThemeMode.light,
          platformBrightness: Brightness.dark,
        ),
        Brightness.light,
      );
      expect(
        resolveAppBrightness(
          themeMode: ThemeMode.dark,
          platformBrightness: Brightness.light,
        ),
        Brightness.dark,
      );
    });
  });
}
