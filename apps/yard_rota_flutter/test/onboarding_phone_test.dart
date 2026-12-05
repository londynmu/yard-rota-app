import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:yard_rota_flutter/core/network/models.dart';
import 'package:yard_rota_flutter/core/network/phone_e164.dart';
import 'package:yard_rota_flutter/core/theme/app_theme.dart';
import 'package:yard_rota_flutter/core/ui/app_toast.dart';
import 'package:yard_rota_flutter/features/profile/presentation/profile_screen.dart';

import 'support/mock_api_client.dart';

void main() {
  const session = UserSession(
    userId: 'onboard-user',
    displayName: 'onboard@example.com',
    email: 'onboard@example.com',
    profileCompleted: false,
    accountStatus: AccountStatus.pendingApproval,
  );

  Future<void> pumpOnboarding(
    WidgetTester tester, {
    required MockApiClient api,
  }) async {
    await tester.binding.setSurfaceSize(const Size(900, 1800));
    addTearDown(() async {
      await tester.binding.setSurfaceSize(null);
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: AppTheme.light(),
        home: ProfileScreen(
          apiClient: api,
          session: session,
          isRequired: true,
          onProfileSaved: (_) {},
          onLogout: () async {},
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  testWidgets('onboarding shows required phone field and hint', (tester) async {
    final api = _OnboardingApiClient();
    await pumpOnboarding(tester, api: api);

    expect(find.text('Phone (WhatsApp)'), findsOneWidget);
    expect(
      find.textContaining('Phone is required so we can confirm'),
      findsOneWidget,
    );
    expect(find.text('Complete profile'), findsOneWidget);
  });

  testWidgets('onboarding blocks complete profile without a phone', (
    tester,
  ) async {
    final api = _OnboardingApiClient();
    await pumpOnboarding(tester, api: api);

    final fields = find.byType(TextField);
    await tester.enterText(fields.at(0), 'Ada');
    await tester.enterText(fields.at(1), 'Lovelace');
    // Phone left empty; location/agency come from getProfile.
    await tester.pump();

    await tester.scrollUntilVisible(
      find.text('Complete profile'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('Complete profile'));
    await tester.pump();

    expect(api.updateProfileCallCount, 0);
    expect(
      find.text('Add a phone number to complete your profile.'),
      findsOneWidget,
    );
    AppToast.dismissPending();
  });

  testWidgets('onboarding saves E.164 phone and completeProfile flag', (
    tester,
  ) async {
    final api = _OnboardingApiClient();
    await pumpOnboarding(tester, api: api);

    final fields = find.byType(TextField);
    await tester.enterText(fields.at(0), 'Ada');
    await tester.enterText(fields.at(1), 'Lovelace');
    await tester.enterText(fields.at(2), '07700900123');
    await tester.pump();

    expect(normalizePhoneE164('07700900123'), '+447700900123');

    await tester.scrollUntilVisible(
      find.text('Complete profile'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('Complete profile'));
    await tester.pumpAndSettle();

    expect(api.updateProfileCallCount, 1);
    final req = api.lastUpdateProfileRequest!;
    expect(req.completeProfile, isTrue);
    expect(req.updateMessaging, isTrue);
    expect(req.whatsappOptIn, isFalse);
    expect(req.phoneE164, '+447700900123');
    expect(req.preferredLocation, 'Rugby');
    expect(req.agencyId, 'mock-agency');
    AppToast.dismissPending();
  });
}

/// Prefills location/agency so the test only exercises the phone gate.
class _OnboardingApiClient extends MockApiClient {
  @override
  Future<UserProfile> getProfile() async {
    return const UserProfile(
      userId: 'onboard-user',
      email: 'onboard@example.com',
      preferredLocation: 'Rugby',
      agencyId: 'mock-agency',
      shiftPreference: 'day',
      profileCompleted: false,
      accountStatus: AccountStatus.pendingApproval,
    );
  }
}
