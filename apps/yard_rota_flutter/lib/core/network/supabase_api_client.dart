import 'api_client.dart';
import 'models.dart';
import 'my_rota_models.dart';
import 'network_policy.dart';
import '../../features/my_rota/domain/my_rota_week_logic.dart';
import '../../features/stats/domain/stats_models.dart';
import 'package:passkeys/authenticator.dart';
import 'package:passkeys/types.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:supabase_flutter/src/passkey/passkey_options_mapper.dart';

// Passkey helpers are @experimental in supabase_flutter / gotrue.
// ignore_for_file: experimental_member_use
// ignore_for_file: implementation_imports

class SupabaseApiClient implements ApiClient {
  SupabaseApiClient(this._client, {PasskeyAuthenticator? passkeyAuthenticator})
    : _passkeyAuthenticator = passkeyAuthenticator ?? PasskeyAuthenticator();

  final SupabaseClient _client;
  final PasskeyAuthenticator _passkeyAuthenticator;

  @override
  Stream<AuthFlowEvent> get authEvents {
    return _client.auth.onAuthStateChange.map((event) {
      return switch (event.event) {
        AuthChangeEvent.passwordRecovery => AuthFlowEvent.passwordRecovery,
        AuthChangeEvent.signedIn => AuthFlowEvent.signedIn,
        AuthChangeEvent.signedOut => AuthFlowEvent.signedOut,
        _ => AuthFlowEvent.tokenRefreshed,
      };
    });
  }

  @override
  Future<UserSession?> restoreSession() async {
    final session = _client.auth.currentSession;
    final user = session?.user;
    if (user == null) {
      return null;
    }

    return _buildUserSession(user);
  }

  @override
  Future<UserSession> login({
    required String email,
    required String password,
  }) async {
    late final AuthResponse response;
    try {
      response = await _client.auth.signInWithPassword(
        email: email,
        password: password,
      );
    } on AuthException catch (error) {
      throw UnauthorizedException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }

    final user = response.user;
    if (user == null) {
      throw const UnauthorizedException('No user returned from auth.');
    }

    return _buildUserSession(user);
  }

  @override
  Future<UserSession> loginWithPasskey({
    bool preferImmediatelyAvailableCredentials = true,
  }) async {
    late final AuthResponse response;
    try {
      response = await _signInWithPasskey(
        preferImmediatelyAvailableCredentials:
            preferImmediatelyAvailableCredentials,
      );
    } on PasskeyAuthCancelledException {
      throw const UnauthorizedException('Passkey sign-in was cancelled.');
    } on AuthException catch (error) {
      throw UnauthorizedException(error.message);
    } on PasskeyUnavailableException {
      rethrow;
    } catch (error) {
      _rethrowPasskeyPlatformError(error, registering: false);
    }

    final user = response.user;
    if (user == null) {
      throw const UnauthorizedException('No user returned from passkey auth.');
    }

    return _buildUserSession(user);
  }

  @override
  Future<PasskeyInfo> registerPasskey({String? friendlyName}) async {
    try {
      final passkey = await _client.auth.registerPasskey(
        _passkeyAuthenticator,
        friendlyName: friendlyName,
      );
      return _mapPasskey(passkey);
    } on PasskeyAuthCancelledException {
      throw const UnauthorizedException('Passkey registration was cancelled.');
    } on AuthException catch (error) {
      throw UnauthorizedException(error.message);
    } on PasskeyUnavailableException {
      rethrow;
    } catch (error) {
      _rethrowPasskeyPlatformError(error, registering: true);
    }
  }

  /// Mirrors [GoTrueClientPasskey.signInWithPasskey] but sets
  /// [preferImmediatelyAvailableCredentials] for auto-prompt vs button.
  Future<AuthResponse> _signInWithPasskey({
    required bool preferImmediatelyAvailableCredentials,
  }) async {
    final authentication = await _client.auth.passkey.startAuthentication();
    final mapped = passkeyAuthenticateRequestFromOptions(
      authentication.options,
    );
    final request = AuthenticateRequestType(
      relyingPartyId: mapped.relyingPartyId,
      challenge: mapped.challenge,
      mediation: mapped.mediation,
      preferImmediatelyAvailableCredentials:
          preferImmediatelyAvailableCredentials,
      timeout: mapped.timeout,
      userVerification: mapped.userVerification,
      allowCredentials: mapped.allowCredentials,
      prf: mapped.prf,
      canBeSecurityKey: !preferImmediatelyAvailableCredentials,
    );
    final assertion = await _passkeyAuthenticator.authenticate(request);
    return _client.auth.passkey.verifyAuthentication(
      challengeId: authentication.challengeId,
      credential: assertion.toJson(),
    );
  }

  Never _rethrowPasskeyPlatformError(
    Object error, {
    required bool registering,
  }) {
    if (error is NoCredentialsAvailableException) {
      throw const PasskeyUnavailableException(
        'No passkey found on this device. Sign in with email and password, '
        'or use a passkey from another device.',
      );
    }
    if (error is DeviceNotSupportedException ||
        error is PasskeyUnsupportedException) {
      throw const PasskeyUnavailableException(
        'Passkeys need iOS 16 or later (or a supported Android device).',
      );
    }
    if (error is DomainNotAssociatedException) {
      throw const PasskeyUnavailableException(
        'Passkeys are not set up for this app build. Use email and password.',
      );
    }
    if (error is ExcludeCredentialsCanNotBeRegisteredException) {
      throw const PasskeyUnavailableException(
        'A passkey already exists on this device. Try signing in with it.',
      );
    }
    if (error is NoCreateOptionException) {
      throw PasskeyUnavailableException(
        registering
            ? 'Turn on a device passcode (or Face ID) in Settings to create a passkey.'
            : 'Turn on a device passcode (or Face ID) in Settings to use passkeys.',
      );
    }
    if (error is MissingGoogleSignInException ||
        error is SyncAccountNotAvailableException) {
      throw const PasskeyUnavailableException(
        'Passkeys need a Google account on this device. Use email and password.',
      );
    }
    if (error is TimeoutException) {
      throw const PasskeyUnavailableException(
        'Passkey timed out. Try again or use email and password.',
      );
    }
    final text = error.toString().toLowerCase();
    if (text.contains('passcode') ||
        text.contains('not enrolled') ||
        text.contains('no passcode') ||
        text.contains('lock screen')) {
      throw const PasskeyUnavailableException(
        'Turn on a device passcode (or Face ID) in Settings to use passkeys.',
      );
    }
    throw TransientNetworkException(error.toString());
  }

  @override
  Future<List<PasskeyInfo>> listPasskeys() async {
    try {
      final passkeys = await _client.auth.passkey.list();
      return passkeys.map(_mapPasskey).toList(growable: false);
    } on AuthException catch (error) {
      throw UnauthorizedException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<void> deletePasskey({required String passkeyId}) async {
    try {
      await _client.auth.passkey.delete(passkeyId: passkeyId);
    } on AuthException catch (error) {
      throw UnauthorizedException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<PasskeyInfo> renamePasskey({
    required String passkeyId,
    required String friendlyName,
  }) async {
    try {
      final passkey = await _client.auth.passkey.update(
        passkeyId: passkeyId,
        friendlyName: friendlyName,
      );
      return _mapPasskey(passkey);
    } on AuthException catch (error) {
      throw UnauthorizedException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  PasskeyInfo _mapPasskey(Passkey passkey) {
    return PasskeyInfo(
      id: passkey.id,
      friendlyName: passkey.friendlyName,
      createdAt: passkey.createdAt,
      lastUsedAt: passkey.lastUsedAt,
    );
  }

  @override
  Future<RegistrationResult> register({
    required String email,
    required String password,
  }) async {
    try {
      final response = await _client.auth.signUp(
        email: email,
        password: password,
        emailRedirectTo: 'yardrota://auth-confirmation',
      );
      return RegistrationResult(
        requiresEmailConfirmation: response.session == null,
      );
    } on AuthException catch (error) {
      throw UnauthorizedException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<void> sendPasswordReset({required String email}) async {
    try {
      await _client.auth.resetPasswordForEmail(
        email,
        redirectTo: 'yardrota://reset-password',
      );
    } on AuthException catch (error) {
      throw UnauthorizedException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<void> updatePassword({required String password}) async {
    try {
      await _client.auth.updateUser(UserAttributes(password: password));
    } on AuthException catch (error) {
      throw UnauthorizedException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<void> signOut() async {
    try {
      await _client.auth.signOut(scope: SignOutScope.global);
    } on AuthException catch (error) {
      throw UnauthorizedException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<void> confirmPassword({required String password}) async {
    final user = _client.auth.currentUser;
    final email = user?.email;
    if (user == null || email == null || email.isEmpty) {
      throw const UnauthorizedException('User session not found.');
    }

    try {
      await _client.auth.signInWithPassword(email: email, password: password);
    } on AuthRetryableFetchException catch (error) {
      throw TransientNetworkException(error.message);
    } on AuthException {
      throw const AccountDeletionException(
        AccountDeletionFailure.incorrectPassword,
      );
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<void> deleteAccount({required String password}) async {
    await confirmPassword(password: password);
    final user = _client.auth.currentUser;
    if (user == null) {
      throw const UnauthorizedException('User session not found.');
    }

    try {
      await _client.rpc<void>('delete_own_account');
    } on PostgrestException catch (error) {
      if (error.message.contains('REAUTH_REQUIRED')) {
        throw const AccountDeletionException(
          AccountDeletionFailure.reauthRequired,
        );
      }
      if (error.message.contains('LAST_ADMIN')) {
        throw const AccountDeletionException(AccountDeletionFailure.lastAdmin);
      }
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
    await _removeOwnAvatars(user.id);
    try {
      await _client.auth.signOut(scope: SignOutScope.local);
    } catch (_) {
      // The auth user no longer exists; the local session is cleared either way.
    }
  }

  /// Best effort: the account is already anonymised, so a storage failure
  /// must not surface as a failed deletion.
  Future<void> _removeOwnAvatars(String userId) async {
    try {
      final bucket = _client.storage.from('avatars');
      final files = await bucket.list(
        path: 'avatars',
        searchOptions: SearchOptions(search: userId),
      );
      final paths = [
        for (final file in files)
          if (file.name.startsWith('$userId-')) 'avatars/${file.name}',
      ];
      if (paths.isNotEmpty) {
        await bucket.remove(paths);
      }
    } catch (_) {}
  }

  @override
  Future<UserProfile> getProfile() async {
    final user = _client.auth.currentUser;
    if (user == null) {
      throw const UnauthorizedException('User session not found.');
    }
    final row = await _fetchProfileRow(user.id);
    return _profileFromRow(user, row);
  }

  @override
  Future<UserProfile> updateProfile({
    required UpdateProfileRequest request,
  }) async {
    final userId = _currentUserId();
    final basePayload = <String, dynamic>{
      'id': userId,
      'first_name': request.firstName.trim(),
      'last_name': request.lastName.trim(),
      'shift_preference': request.shiftPreference,
      'custom_start_time': request.customStartTime?.trim().isEmpty ?? true
          ? null
          : request.customStartTime,
      'preferred_location': request.preferredLocation,
      'agency_id': request.agencyId,
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    };
    if (request.avatarUrl != null) {
      basePayload['avatar_url'] = request.avatarUrl;
    }
    try {
      // Ensure the profile row exists before messaging UPDATE (0-row safe).
      await _client.from('profiles').upsert(basePayload);

      // Messaging columns cannot be upserted (SELECT revoked). Write phone
      // before marking the profile complete so a failed phone save cannot
      // leave profile_completed=true without a number.
      if (request.updateMessaging) {
        await updateOwnMessaging(
          phoneE164: request.phoneE164,
          whatsappOptIn: request.whatsappOptIn,
        );
      }

      if (request.completeProfile) {
        await _client.from('profiles').upsert({
          ...basePayload,
          'profile_completed': true,
          'account_status': AccountStatus.pendingApproval.dbValue,
        });
      }
      return await getProfile();
    } on DuplicatePhoneException {
      rethrow;
    } on TransientNetworkException {
      rethrow;
    } on UnauthorizedException {
      rethrow;
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<WhatsAppMessaging> getOwnMessaging() async {
    try {
      final raw = await _client.rpc('get_own_whatsapp_messaging');
      final row = raw is Map
          ? Map<String, dynamic>.from(raw)
          : (raw is List && raw.isNotEmpty && raw.first is Map)
          ? Map<String, dynamic>.from(raw.first as Map)
          : <String, dynamic>{};
      final phone = row['phone_e164']?.toString().trim();
      return WhatsAppMessaging(
        phoneE164: (phone == null || phone.isEmpty) ? null : phone,
        whatsappOptIn: row['whatsapp_opt_in'] == true,
      );
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<void> updateOwnMessaging({
    String? phoneE164,
    bool? whatsappOptIn,
  }) async {
    final userId = _currentUserId();
    final payload = <String, dynamic>{
      'phone_e164': phoneE164,
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    };
    if (whatsappOptIn != null) {
      payload['whatsapp_opt_in'] = whatsappOptIn;
    }
    try {
      await _client.from('profiles').update(payload).eq('id', userId);
    } on PostgrestException catch (error) {
      if (_isUniquePhoneViolation(error)) {
        throw const DuplicatePhoneException();
      }
      throw TransientNetworkException(error.message);
    } catch (error) {
      if (error is DuplicatePhoneException) rethrow;
      throw TransientNetworkException(error.toString());
    }
  }

  bool _isUniquePhoneViolation(PostgrestException error) {
    final code = error.code?.toString() ?? '';
    final text = '${error.message} ${error.details ?? ''}'.toLowerCase();
    return code == '23505' ||
        (text.contains('phone_e164') && text.contains('unique')) ||
        (text.contains('duplicate') && text.contains('phone'));
  }

  @override
  Future<String> uploadAvatar({required AvatarUpload upload}) async {
    final userId = _currentUserId();
    final path =
        'avatars/$userId-${DateTime.now().millisecondsSinceEpoch}.${upload.fileExtension}';
    try {
      await _client.storage
          .from('avatars')
          .uploadBinary(
            path,
            upload.bytes,
            fileOptions: FileOptions(contentType: upload.contentType),
          );
      return _client.storage.from('avatars').getPublicUrl(path);
    } on StorageException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<List<AgencyOption>> getActiveAgencies() async {
    try {
      final rows = await _client
          .from('agencies')
          .select('id,name')
          .eq('is_active', true)
          .order('name');
      return rows
          .whereType<Map<String, dynamic>>()
          .map(
            (row) => AgencyOption(
              id: row['id'].toString(),
              name: (row['name'] as String?) ?? '',
            ),
          )
          .where((agency) => agency.name.isNotEmpty)
          .toList(growable: false);
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<List<AttendanceHistoryItem>> getOwnAttendanceHistory() async {
    final userId = _currentUserId();
    try {
      final rotaRows = await _client
          .from('scheduled_rota')
          .select('id,date')
          .eq('user_id', userId);
      final dates = <String, String>{};
      for (final row in rotaRows) {
        final id = row['id']?.toString();
        final date = row['date'] as String?;
        if (id != null && date != null) {
          dates[id] = date;
        }
      }
      if (dates.isEmpty) {
        return const [];
      }
      final rows = await _client
          .from('attendance')
          .select('scheduled_rota_id,status,recorded_at')
          .inFilter('scheduled_rota_id', dates.keys.toList())
          .order('recorded_at', ascending: false);
      return rows
          .whereType<Map<String, dynamic>>()
          .map(
            (row) => AttendanceHistoryItem(
              dateYmd: dates[row['scheduled_rota_id']?.toString()] ?? '',
              status: (row['status'] as String?) ?? '',
              recordedAt: DateTime.tryParse(
                (row['recorded_at'] as String?) ?? '',
              ),
            ),
          )
          .where((item) => item.dateYmd.isNotEmpty)
          .toList(growable: false);
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<List<ViolationHistoryItem>> getOwnViolationHistory() async {
    final userId = _currentUserId();
    try {
      final rows = await _client
          .from('shunter_violations')
          .select('id,body,category,created_at')
          .eq('user_id', userId)
          .order('created_at', ascending: false);
      return rows
          .whereType<Map<String, dynamic>>()
          .map(
            (row) => ViolationHistoryItem(
              id: row['id'].toString(),
              body: (row['body'] as String?) ?? '',
              category: row['category'] as String?,
              createdAt:
                  DateTime.tryParse((row['created_at'] as String?) ?? '') ??
                  DateTime.fromMillisecondsSinceEpoch(0),
            ),
          )
          .where((item) => item.body.isNotEmpty)
          .toList(growable: false);
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<CalendarMonthData> getCalendarMonth({
    required int year,
    required int month,
  }) async {
    final userId = _currentUserId();

    final startDate = DateTime(year, month, 1);
    final endDate = DateTime(year, month + 1, 0);
    final fromDate = _toYmd(startDate);
    final toDate = _toYmd(endDate);

    late final List<dynamic> rows;
    try {
      rows = await _client
          .from('scheduled_rota')
          .select('date,start_time,end_time,location,shift_type')
          .eq('user_id', userId)
          .gte('date', fromDate)
          .lte('date', toDate)
          .order('date')
          .order('start_time');
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }

    final grouped = <DateTime, List<CalendarShift>>{};
    for (final dynamic row in rows) {
      if (row is! Map<String, dynamic>) {
        continue;
      }
      final rawDate = row['date'] as String?;
      if (rawDate == null) {
        continue;
      }
      final date = DateTime.tryParse(rawDate);
      if (date == null) {
        continue;
      }

      final shiftType = (row['shift_type'] as String?) ?? 'Shift';
      final shift = CalendarShift(
        title: _capitalize(shiftType),
        startTime: (row['start_time'] as String?) ?? '--:--',
        endTime: (row['end_time'] as String?) ?? '--:--',
        location: (row['location'] as String?) ?? 'Unknown location',
        status: 'On time',
      );

      grouped.putIfAbsent(date, () => <CalendarShift>[]).add(shift);
    }

    final schedules =
        grouped.entries
            .map(
              (entry) =>
                  CalendarDaySchedule(date: entry.key, shifts: entry.value),
            )
            .toList()
          ..sort((a, b) => a.date.compareTo(b.date));

    return CalendarMonthData(
      year: year,
      month: month,
      scheduledDays: schedules,
      fetchedAt: DateTime.now(),
    );
  }

  @override
  Future<List<AvailabilityEntry>> getAvailabilityRange({
    required String startYmd,
    required String endYmd,
  }) async {
    final userId = _currentUserId();

    late final List<dynamic> rows;
    try {
      rows = await _client
          .from('availability')
          .select('id,date,status,comment')
          .eq('user_id', userId)
          .gte('date', startYmd)
          .lte('date', endYmd)
          .order('date');
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }

    return rows
        .whereType<Map<String, dynamic>>()
        .map((row) {
          return AvailabilityEntry(
            id: row['id'] as String?,
            dateYmd: (row['date'] as String?) ?? '',
            status: AvailabilityStatus.fromDbValue(
              (row['status'] as String?) ??
                  AvailabilityStatus.available.dbValue,
            ),
            comment: row['comment'] as String?,
          );
        })
        .where((entry) => entry.dateYmd.isNotEmpty)
        .toList(growable: false);
  }

  @override
  Future<void> saveAvailability({
    required SaveAvailabilityRequest request,
  }) async {
    if (request.items.isEmpty) {
      return;
    }

    final userId = _currentUserId();
    final dates = request.items.map((item) => item.dateYmd).toSet().toList()
      ..sort();
    final startYmd = dates.first;
    final endYmd = dates.last;

    final existing = await getAvailabilityRange(
      startYmd: startYmd,
      endYmd: endYmd,
    );
    final byDate = <String, AvailabilityEntry>{
      for (final item in existing) item.dateYmd: item,
    };

    for (final item in request.items) {
      final payload = <String, dynamic>{'status': item.status.dbValue};
      final applyComment =
          item.applyComment ||
          (request.applyComment && request.items.length == 1);
      if (applyComment) {
        payload['comment'] =
            (item.applyComment ? (item.comment ?? '') : request.comment)
                .trim();
      }

      final current = byDate[item.dateYmd];
      try {
        if (current?.id != null) {
          await _client
              .from('availability')
              .update(payload)
              .eq('id', current!.id!);
        } else {
          await _client.from('availability').insert({
            'user_id': userId,
            'date': item.dateYmd,
            ...payload,
          });
        }
      } on PostgrestException catch (error) {
        throw TransientNetworkException(error.message);
      } catch (error) {
        throw TransientNetworkException(error.toString());
      }
    }
  }

  String _toYmd(DateTime date) {
    final y = date.year.toString().padLeft(4, '0');
    final m = date.month.toString().padLeft(2, '0');
    final d = date.day.toString().padLeft(2, '0');
    return '$y-$m-$d';
  }

  String _capitalize(String value) {
    if (value.isEmpty) {
      return value;
    }
    return '${value[0].toUpperCase()}${value.substring(1)} shift';
  }

  String _currentUserId() {
    final user = _client.auth.currentSession?.user;
    if (user == null) {
      throw const UnauthorizedException('User session not found.');
    }
    return user.id;
  }

  Future<UserSession> _buildUserSession(User user) async {
    final row = await _fetchProfileRow(user.id);
    final profile = _profileFromRow(user, row);
    final isPrivileged = profile.role != UserRole.user;
    return UserSession(
      preferredLocation: profile.preferredLocation,
      shiftPreference: row?['shift_preference'] as String?,
      userId: user.id,
      displayName: profile.displayName,
      email: user.email ?? '',
      role: profile.role,
      accountStatus: isPrivileged
          ? AccountStatus.approved
          : profile.accountStatus,
      profileCompleted: isPrivileged || profile.profileCompleted,
    );
  }

  Future<Map<String, dynamic>?> _fetchProfileRow(String userId) async {
    try {
      final data = await _client
          .from('profiles')
          .select(
            'first_name,last_name,avatar_url,shift_preference,custom_start_time,preferred_location,agency_id,role,account_status,profile_completed',
          )
          .eq('id', userId)
          .maybeSingle();
      if (data is! Map<String, dynamic>) {
        return null;
      }
      return data;
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  UserProfile _profileFromRow(User user, Map<String, dynamic>? row) {
    if (row == null) {
      return UserProfile(userId: user.id, email: user.email ?? '');
    }
    final role = UserRole.fromDb(row['role'] as String?);
    return UserProfile(
      userId: user.id,
      email: user.email ?? '',
      firstName: (row['first_name'] as String?) ?? '',
      lastName: (row['last_name'] as String?) ?? '',
      avatarUrl: row['avatar_url'] as String?,
      shiftPreference: (row['shift_preference'] as String?) ?? 'day',
      customStartTime: _timeText(row['custom_start_time']),
      preferredLocation: row['preferred_location'] as String?,
      agencyId: row['agency_id']?.toString(),
      role: role,
      accountStatus: role == UserRole.user
          ? AccountStatus.fromDb(row['account_status'] as String?)
          : AccountStatus.approved,
      profileCompleted:
          role != UserRole.user || row['profile_completed'] == true,
    );
  }

  String? _timeText(dynamic value) {
    final raw = value?.toString();
    if (raw == null || raw.isEmpty) {
      return null;
    }
    return raw.length >= 5 ? raw.substring(0, 5) : raw;
  }

  @override
  Future<List<LocationOption>> getActiveLocations() async {
    try {
      final rows = await _client
          .from('locations')
          .select('id, name')
          .eq('is_active', true)
          .order('name');
      final list = <LocationOption>[];
      for (final dynamic row in rows) {
        if (row is! Map<String, dynamic>) {
          continue;
        }
        final id = row['id']?.toString();
        final name = row['name'] as String?;
        if (id == null || name == null || name.isEmpty) {
          continue;
        }
        list.add(LocationOption(id: id, name: name));
      }
      if (list.isNotEmpty) {
        return list;
      }
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
    // No hardcoded fallback: hub names are matched verbatim against the rota, so
    // a stale name silently returns an empty schedule.
    return const [];
  }

  @override
  Future<MyRotaAnchorShift?> getMyRotaAnchorShift({
    required String userId,
    required String fromYmd,
  }) async {
    final trimmedUserId = userId.trim();
    if (trimmedUserId.isEmpty) {
      return null;
    }

    try {
      final now = DateTime.now();
      final windowStart = myRotaDateOnly(now).subtract(const Duration(days: 1));
      final windowEnd = myRotaDateOnly(now).add(const Duration(days: 14));
      final rows = await _client
          .from('scheduled_rota')
          .select('date,location,shift_type,start_time,end_time')
          .eq('user_id', trimmedUserId)
          .gte('date', _toYmd(windowStart))
          .lte('date', _toYmd(windowEnd))
          .order('date')
          .order('start_time');

      if (rows.isEmpty) {
        return null;
      }

      final shifts = <MyRotaAnchorShift>[];
      for (final row in rows) {
        final dateYmd = row['date'] as String?;
        final location = row['location'] as String?;
        final shiftType = row['shift_type'] as String?;
        if (dateYmd == null ||
            dateYmd.trim().isEmpty ||
            location == null ||
            location.trim().isEmpty ||
            shiftType == null ||
            shiftType.trim().isEmpty) {
          continue;
        }

        shifts.add(
          MyRotaAnchorShift(
            dateYmd: dateYmd,
            location: location,
            shiftType: shiftType,
            startTime: (row['start_time'] as String?) ?? '',
            endTime: (row['end_time'] as String?) ?? '',
          ),
        );
      }

      return pickMyRotaAnchorShift(shifts: shifts, now: now);
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<MyRotaWeekData> getMyRotaWeek({
    required String weekStartYmd,
    required String locationName,
    required String shiftTypeFilter,
    bool allLocations = false,
    String? onlyUserId,
  }) async {
    final startParts = weekStartYmd.split('-');
    if (startParts.length != 3) {
      throw const TransientNetworkException('Invalid week start date.');
    }
    final ws = DateTime(
      int.parse(startParts[0]),
      int.parse(startParts[1]),
      int.parse(startParts[2]),
    );
    final end = ws.add(const Duration(days: 6));
    final startStr = _toYmd(ws);
    final endStr = _toYmd(end);

    late final List<dynamic> rotaRows;
    try {
      var query = _client
          .from('scheduled_rota')
          .select(
            'id,date,shift_type,location,start_time,end_time,user_id,task',
          )
          .gte('date', startStr)
          .lte('date', endStr);
      if (!allLocations) {
        query = query.eq('location', locationName);
      }
      if (onlyUserId != null && onlyUserId.isNotEmpty) {
        query = query.eq('user_id', onlyUserId);
      }
      if (!allLocations && shiftTypeFilter != 'all') {
        query = query.eq('shift_type', shiftTypeFilter);
      }
      rotaRows = await query;
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }

    final rawSlots = <Map<String, dynamic>>[];
    for (final dynamic row in rotaRows) {
      if (row is Map<String, dynamic>) {
        rawSlots.add(row);
      }
    }

    final userIds = rawSlots
        .map((r) => (r['user_id'] as String?)?.trim())
        .whereType<String>()
        .where((id) => id.isNotEmpty)
        .toSet()
        .toList();

    final profilesMap = <String, Map<String, String>>{};
    if (userIds.isNotEmpty) {
      try {
        final profRows = await _client
            .from('profiles')
            .select('id, first_name, last_name, avatar_url')
            .inFilter('id', userIds);
        for (final dynamic row in profRows) {
          if (row is! Map<String, dynamic>) {
            continue;
          }
          final id = (row['id'] as String?)?.trim();
          if (id == null || id.isEmpty) {
            continue;
          }
          profilesMap[id] = {
            'first_name': ((row['first_name'] as String?) ?? '').trim(),
            'last_name': ((row['last_name'] as String?) ?? '').trim(),
            'avatar_url': ((row['avatar_url'] as String?) ?? '').trim(),
          };
        }
      } on PostgrestException catch (error) {
        throw TransientNetworkException(error.message);
      } catch (error) {
        throw TransientNetworkException(error.toString());
      }
    }

    final seenKeys = <String>{};
    final uniqueSlots = <MyRotaSlot>[];

    for (final row in rawSlots) {
      final id = row['id']?.toString();
      final dateYmd = row['date'] as String?;
      final userId = (row['user_id'] as String?)?.trim();
      if (id == null || dateYmd == null || userId == null || userId.isEmpty) {
        continue;
      }
      final prof = profilesMap[userId];
      if (prof == null) {
        continue;
      }
      final firstName = (prof['first_name'] ?? '').trim();
      final lastName = (prof['last_name'] ?? '').trim();
      if (firstName.isEmpty && lastName.isEmpty) {
        continue;
      }
      final key = '$userId-$dateYmd-${row['start_time']}-${row['end_time']}';
      if (seenKeys.contains(key)) {
        continue;
      }
      seenKeys.add(key);
      uniqueSlots.add(
        MyRotaSlot(
          id: id,
          dateYmd: dateYmd,
          shiftType: (row['shift_type'] as String?) ?? 'day',
          location: (row['location'] as String?) ?? locationName,
          startTime: (row['start_time'] as String?) ?? '',
          endTime: (row['end_time'] as String?) ?? '',
          userId: userId,
          firstName: firstName,
          lastName: lastName,
          avatarUrl: (prof['avatar_url'] ?? '').trim().isEmpty
              ? null
              : prof['avatar_url'],
          task: row['task'] as String?,
        ),
      );
    }

    uniqueSlots.sort((a, b) {
      final c1 = a.startTime.compareTo(b.startTime);
      if (c1 != 0) {
        return c1;
      }
      final c2 = a.endTime.compareTo(b.endTime);
      if (c2 != 0) {
        return c2;
      }
      return a.displayNameOrNull!.compareTo(b.displayNameOrNull!);
    });

    final grouped = <String, List<MyRotaSlot>>{};
    for (final slot in uniqueSlots) {
      grouped.putIfAbsent(slot.dateYmd, () => <MyRotaSlot>[]).add(slot);
    }

    final attendanceBySlotId = <String, MyRotaAttendanceStatus>{};
    if (uniqueSlots.isNotEmpty) {
      final slotIds = uniqueSlots.map((s) => s.id).toList();
      try {
        final attRows = await _client
            .from('attendance')
            .select('scheduled_rota_id, status')
            .inFilter('scheduled_rota_id', slotIds);
        for (final dynamic row in attRows) {
          if (row is! Map<String, dynamic>) {
            continue;
          }
          final sid = row['scheduled_rota_id']?.toString();
          final st = row['status'] as String?;
          final parsed = MyRotaAttendanceStatus.fromDbValue(st);
          if (sid != null && parsed != null) {
            attendanceBySlotId[sid] = parsed;
          }
        }
      } on PostgrestException catch (error) {
        throw TransientNetworkException(error.message);
      } catch (error) {
        throw TransientNetworkException(error.toString());
      }
    }

    final attendanceNoteBySlotId = <String, String>{};
    if (attendanceBySlotId.isNotEmpty) {
      try {
        final noteRows = await _client
            .from('attendance_notes')
            .select('scheduled_rota_id, note')
            .inFilter('scheduled_rota_id', attendanceBySlotId.keys.toList());
        for (final dynamic row in noteRows) {
          if (row is! Map<String, dynamic>) {
            continue;
          }
          final sid = row['scheduled_rota_id']?.toString();
          final note = (row['note'] as String?)?.trim() ?? '';
          if (sid != null && note.isNotEmpty) {
            attendanceNoteBySlotId[sid] = note;
          }
        }
      } catch (_) {
        // Notes are optional (RLS: admins only); statuses still load without them.
      }
    }

    return MyRotaWeekData(
      slotsByDateYmd: grouped,
      attendanceBySlotId: attendanceBySlotId,
      attendanceNoteBySlotId: attendanceNoteBySlotId,
      fetchedAt: DateTime.now(),
    );
  }

  @override
  Future<void> saveMyRotaAttendance({
    required String scheduledRotaId,
    MyRotaAttendanceStatus? status,
    String? note,
  }) async {
    final userId = _currentUserId();
    try {
      if (status == null) {
        await _client
            .from('attendance')
            .delete()
            .eq('scheduled_rota_id', scheduledRotaId);
        return;
      }
      await _client.from('attendance').upsert(<String, dynamic>{
        'scheduled_rota_id': scheduledRotaId,
        'status': status.dbValue,
        'recorded_by': userId,
      }, onConflict: 'scheduled_rota_id');

      final trimmedNote = note?.trim() ?? '';
      if (trimmedNote.isEmpty) {
        await _client
            .from('attendance_notes')
            .delete()
            .eq('scheduled_rota_id', scheduledRotaId);
      } else {
        await _client.from('attendance_notes').upsert(<String, dynamic>{
          'scheduled_rota_id': scheduledRotaId,
          'note': trimmedNote,
          'updated_by': userId,
          'updated_at': DateTime.now().toUtc().toIso8601String(),
        }, onConflict: 'scheduled_rota_id');
      }
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  @override
  Future<StatsRemoteSnapshot> getStatsPerformance({
    String? startYmd,
    String? endYmd,
  }) async {
    final currentUserId = _currentUserId();
    final fetchedAt = DateTime.now();
    final currentProfile = await _fetchStatsProfile(currentUserId, fetchedAt);
    final rows = <dynamic>[];
    const batchSize = 1000;
    var from = 0;

    try {
      while (true) {
        var query = _client.from('shunter_performance').select('''
          user_id,
          report_date,
          number_of_moves,
          avg_time_to_collect,
          avg_time_to_travel,
          number_of_full_locations,
          profiles:user_id (
            id,
            first_name,
            last_name,
            yard_system_id,
            shift_preference,
            is_active
          )
        ''');
        if (startYmd != null) {
          query = query.gte('report_date', startYmd);
        }
        if (endYmd != null) {
          query = query.lte('report_date', endYmd);
        }
        final batch = await query
            .order('report_date', ascending: true)
            .range(from, from + batchSize - 1);
        rows.addAll(batch);
        if (batch.length < batchSize) {
          break;
        }
        from += batchSize;
      }
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }

    final records = <StatsPerformanceRecord>[];
    for (final dynamic row in rows) {
      if (row is! Map<String, dynamic>) {
        continue;
      }
      final userId = (row['user_id'] as String?)?.trim();
      final reportDate = row['report_date'] as String?;
      if (userId == null ||
          userId.isEmpty ||
          reportDate == null ||
          reportDate.isEmpty) {
        continue;
      }
      records.add(
        StatsPerformanceRecord(
          userId: userId,
          reportDateYmd: reportDate,
          numberOfMoves: (row['number_of_moves'] as num?)?.round() ?? 0,
          avgTimeToCollect: (row['avg_time_to_collect'] as String?) ?? '0:00',
          avgTimeToTravel: (row['avg_time_to_travel'] as String?) ?? '0:00',
          numberOfFullLocations:
              (row['number_of_full_locations'] as num?)?.round() ?? 0,
          profile: _statsProfileFromRow(row['profiles'], fetchedAt),
          fetchedAt: fetchedAt,
        ),
      );
    }

    return StatsRemoteSnapshot(
      records: records,
      currentProfile: currentProfile,
      fetchedAt: fetchedAt,
    );
  }

  Future<StatsProfileSnapshot?> _fetchStatsProfile(
    String userId,
    DateTime fetchedAt,
  ) async {
    try {
      final row = await _client
          .from('profiles')
          .select(
            'id, first_name, last_name, yard_system_id, shift_preference, is_active',
          )
          .eq('id', userId)
          .maybeSingle();
      return _statsProfileFromRow(row, fetchedAt);
    } on PostgrestException catch (error) {
      throw TransientNetworkException(error.message);
    } catch (error) {
      throw TransientNetworkException(error.toString());
    }
  }

  StatsProfileSnapshot? _statsProfileFromRow(dynamic row, DateTime fetchedAt) {
    if (row is! Map<String, dynamic>) {
      return null;
    }
    final id = (row['id'] as String?)?.trim();
    if (id == null || id.isEmpty) {
      return null;
    }
    return StatsProfileSnapshot(
      userId: id,
      firstName: row['first_name'] as String?,
      lastName: row['last_name'] as String?,
      yardSystemId: row['yard_system_id'] as String?,
      shiftPreference: row['shift_preference'] as String?,
      isActive: row['is_active'] != false,
      fetchedAt: fetchedAt,
    );
  }
}
