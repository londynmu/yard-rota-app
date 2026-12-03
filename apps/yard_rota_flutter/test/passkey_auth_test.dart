import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:yard_rota_flutter/core/auth/passkey_device_prefs.dart';
import 'package:yard_rota_flutter/core/network/models.dart';
import 'package:yard_rota_flutter/core/theme/app_theme.dart';
import 'package:yard_rota_flutter/features/auth/presentation/login_screen.dart';
import 'package:yard_rota_flutter/features/auth/presentation/passkey_onboarding_screen.dart';

import 'support/mock_api_client.dart';

void main() {
  testWidgets('password-first login keeps passkey as a quiet option', (
    tester,
  ) async {
    var passwordLoginCalls = 0;
    var passkeyLoginCalls = 0;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: LoginScreen(
          onLogin: (email, password) async {
            passwordLoginCalls += 1;
          },
          onPasskeyLogin: ({bool autoPrompt = false}) async {
            passkeyLoginCalls += 1;
          },
        ),
      ),
    );
    await tester.pump();

    expect(find.text('Continue with passkey'), findsNothing);
    expect(find.text('Email'), findsOneWidget);
    expect(find.text('Password'), findsOneWidget);
    expect(find.text('Sign in with passkey'), findsOneWidget);
    expect(find.text('Create account'), findsOneWidget);

    await tester.tap(find.text('Sign in with passkey'));
    await tester.pump();
    expect(passkeyLoginCalls, 1);
    expect(passwordLoginCalls, 0);
  });

  testWidgets('prefer-passkey unlock auto-prompts and hides password fields', (
    tester,
  ) async {
    var passkeyLoginCalls = 0;
    var autoPromptFlags = <bool>[];

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: LoginScreen(
          preferPasskey: true,
          onLogin: (email, password) async {},
          onPasskeyLogin: ({bool autoPrompt = false}) async {
            passkeyLoginCalls += 1;
            autoPromptFlags.add(autoPrompt);
          },
        ),
      ),
    );
    await tester.pump();
    await tester.pump();

    expect(passkeyLoginCalls, 1);
    expect(autoPromptFlags, [true]);
    expect(find.text('Continue with passkey'), findsOneWidget);
    expect(find.text('Use email and password'), findsOneWidget);
    expect(find.text('Email'), findsNothing);
    expect(find.text('Sign in'), findsNothing);

    await tester.tap(find.text('Use email and password'));
    await tester.pump();

    expect(find.text('Email'), findsOneWidget);
    expect(find.text('Password'), findsOneWidget);
    expect(find.text('Sign in'), findsOneWidget);
  });

  testWidgets('passkey onboarding offers create and skip', (tester) async {
    var createCalls = 0;
    var skipCalls = 0;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: PasskeyOnboardingScreen(
          isBusy: false,
          onCreatePasskey: () async {
            createCalls += 1;
          },
          onSkip: () {
            skipCalls += 1;
          },
        ),
      ),
    );

    expect(find.text('Sign in faster next time?'), findsOneWidget);
    expect(find.text('Create a passkey'), findsOneWidget);
    expect(find.text('Not now'), findsOneWidget);

    await tester.tap(find.text('Not now'));
    await tester.pump();
    expect(skipCalls, 1);

    await tester.tap(find.text('Create a passkey'));
    await tester.pump();
    expect(createCalls, 1);
  });

  test('passkey device prefs round-trip', () async {
    SharedPreferences.setMockInitialValues({});
    expect(await readPasskeyOnDeviceHint(), isFalse);
    expect(await readPasskeyOnboardingSeen(), isFalse);
    await writePasskeyOnDeviceHint(true);
    await writePasskeyOnboardingSeen(true);
    expect(await readPasskeyOnDeviceHint(), isTrue);
    expect(await readPasskeyOnboardingSeen(), isTrue);
  });

  test('MockApiClient passkey register list and delete', () async {
    final api = MockApiClient();
    expect(await api.listPasskeys(), isEmpty);

    final created = await api.registerPasskey(friendlyName: 'Android phone');
    expect(created.friendlyName, 'Android phone');
    expect(await api.listPasskeys(), hasLength(1));

    await api.deletePasskey(passkeyId: created.id);
    expect(await api.listPasskeys(), isEmpty);
  });

  test('PasskeyInfo displayName falls back to Passkey', () {
    final info = PasskeyInfo(
      id: '1',
      createdAt: DateTime.utc(2026, 1, 1),
    );
    expect(info.displayName, 'Passkey');
  });
}
