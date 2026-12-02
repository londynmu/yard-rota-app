import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:yard_rota_flutter/core/network/models.dart';
import 'package:yard_rota_flutter/core/theme/app_theme.dart';
import 'package:yard_rota_flutter/features/auth/presentation/login_screen.dart';

import 'support/mock_api_client.dart';

void main() {
  testWidgets('LoginScreen keeps password form when passkey is offered', (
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
          onPasskeyLogin: () async {
            passkeyLoginCalls += 1;
          },
        ),
      ),
    );

    expect(find.text('Sign in with passkey'), findsOneWidget);
    expect(find.text('Or use email and password'), findsOneWidget);
    expect(find.text('Email'), findsOneWidget);
    expect(find.text('Password'), findsOneWidget);

    await tester.tap(find.text('Sign in with passkey'));
    await tester.pump();
    expect(passkeyLoginCalls, 1);
    expect(passwordLoginCalls, 0);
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
