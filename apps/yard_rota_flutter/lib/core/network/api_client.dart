import 'dart:async';

import '../../features/stats/domain/stats_models.dart';
import 'models.dart';
import 'my_rota_models.dart';

/// API abstraction for shunter-focused flows. Production: `SupabaseApiClient`.
abstract class ApiClient {
  Stream<AuthFlowEvent> get authEvents;
  Future<UserSession?> restoreSession();
  Future<UserSession> login({required String email, required String password});

  /// Passwordless sign-in via platform passkey (iOS / Android WebAuthn).
  ///
  /// When [preferImmediatelyAvailableCredentials] is true (auto-prompt), the
  /// platform only offers on-device passkeys. Pass false for the explicit
  /// "Sign in with passkey" button so QR / nearby / security keys can appear.
  Future<UserSession> loginWithPasskey({
    bool preferImmediatelyAvailableCredentials = true,
  });

  Future<RegistrationResult> register({
    required String email,
    required String password,
  });
  Future<void> sendPasswordReset({required String email});
  Future<void> updatePassword({required String password});
  Future<void> signOut();

  /// Registers a passkey for the currently signed-in user.
  Future<PasskeyInfo> registerPasskey({String? friendlyName});

  Future<List<PasskeyInfo>> listPasskeys();

  Future<void> deletePasskey({required String passkeyId});

  Future<PasskeyInfo> renamePasskey({
    required String passkeyId,
    required String friendlyName,
  });

  /// Re-authenticates with [password] without deleting the account.
  Future<void> confirmPassword({required String password});

  /// Re-authenticates with [password], permanently deletes the signed-in
  /// user's account and signs out locally.
  Future<void> deleteAccount({required String password});
  Future<UserProfile> getProfile();
  Future<UserProfile> updateProfile({required UpdateProfileRequest request});

  /// Reads own messaging fields via RPC (SELECT on columns is revoked).
  Future<WhatsAppMessaging> getOwnMessaging();

  /// Writes [phoneE164] / optional [whatsappOptIn] via UPDATE (not upsert).
  /// SELECT on these columns is revoked — use this after [updateProfile].
  Future<void> updateOwnMessaging({
    String? phoneE164,
    bool? whatsappOptIn,
  });

  Future<String> uploadAvatar({required AvatarUpload upload});
  Future<List<AgencyOption>> getActiveAgencies();
  Future<List<AttendanceHistoryItem>> getOwnAttendanceHistory();
  Future<List<ViolationHistoryItem>> getOwnViolationHistory();
  Future<CalendarMonthData> getCalendarMonth({
    required int year,
    required int month,
  });
  Future<List<AvailabilityEntry>> getAvailabilityRange({
    required String startYmd,
    required String endYmd,
  });
  Future<void> saveAvailability({required SaveAvailabilityRequest request});

  Future<List<LocationOption>> getActiveLocations();

  Future<MyRotaAnchorShift?> getMyRotaAnchorShift({
    required String userId,
    required String fromYmd,
  });

  Future<MyRotaWeekData> getMyRotaWeek({
    required String weekStartYmd,
    required String locationName,
    required String shiftTypeFilter,
    bool allLocations = false,
    String? onlyUserId,
  });

  /// [status] null clears attendance for the slot (admin).
  /// Empty or null [note] removes the stored reason.
  Future<void> saveMyRotaAttendance({
    required String scheduledRotaId,
    MyRotaAttendanceStatus? status,
    String? note,
  });

  Future<StatsRemoteSnapshot> getStatsPerformance({
    String? startYmd,
    String? endYmd,
  });
}
