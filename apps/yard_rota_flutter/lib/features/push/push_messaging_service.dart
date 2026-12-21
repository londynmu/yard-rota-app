import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// Android notification channel used for FCM + foreground local display.
/// New ID so devices pick up system default sound (channel settings are immutable).
const String kPushChannelId = 'yard_rota_alerts';
const String kPushChannelName = 'Yard Rota alerts';

/// FCM / local-notification `data.type` for break reminders.
const String kPushTypeBreakReminder = 'break_reminder';

/// FCM `data.type` for missing / unfinished took pre-check nudges.
const String kPushTypePrecheckReminder = 'precheck_reminder';

/// FCM `data.type` for rota assignment digests (added-to-shift).
const String kPushTypeRotaAssignmentDigest = 'rota_assignment_digest';

/// Where a push tap should land in the signed-in shell.
enum PushNavigationTarget { breaks, preCheck, notifications, myRota }

/// Maps FCM `data.type` to an in-app destination. System tray text stays short.
PushNavigationTarget? pushNavigationTargetForType(String type) {
  return switch (type) {
    kPushTypeBreakReminder => PushNavigationTarget.breaks,
    kPushTypePrecheckReminder => PushNavigationTarget.preCheck,
    kPushTypeRotaAssignmentDigest => PushNavigationTarget.myRota,
    _ => null,
  };
}

/// Called when the user opens a push (tap). [type] is `data.type`.
typedef PushNavigationHandler =
    void Function(String type, Map<String, String> data);

@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  // Background isolate — Firebase may need init before other plugins.
  try {
    await Firebase.initializeApp();
  } catch (_) {}
}

/// Registers FCM on Android and iOS, syncs tokens to `device_tokens`, shows
/// foreground notifications via [flutter_local_notifications], and routes taps.
class PushMessagingService {
  /// [client] may be null in widget tests (no Supabase). Production passes a
  /// client or relies on [Supabase.instance] after [Supabase.initialize].
  PushMessagingService({SupabaseClient? client}) : _clientOverride = client;

  final SupabaseClient? _clientOverride;
  final FlutterLocalNotificationsPlugin _local =
      FlutterLocalNotificationsPlugin();

  bool _ready = false;
  String? _currentToken;
  PushNavigationHandler? _onNavigate;
  Map<String, String>? _queuedNavigation;

  /// Completes when [initialize] finishes setup (or fails early).
  final Completer<void> _initCompleter = Completer<void>();

  /// In-flight sync so concurrent login/bootstrap callers do not overlap.
  Future<void>? _syncInFlight;

  /// Shared so [main] and tests can call [initialize] more than once.
  Future<void>? _initFuture;

  bool get isReady => _ready;

  /// Resolves after [initialize] marks the service ready (or gives up).
  Future<void> get whenReady => _initCompleter.future;

  SupabaseClient? get _client {
    if (_clientOverride != null) return _clientOverride;
    try {
      return Supabase.instance.client;
    } catch (_) {
      return null;
    }
  }

  /// Wire UI navigation. Replays a cold-start tap that arrived before the
  /// signed-in shell was ready.
  void setNavigationHandler(PushNavigationHandler? handler) {
    _onNavigate = handler;
    final queued = _queuedNavigation;
    if (handler != null && queued != null) {
      _queuedNavigation = null;
      final type = queued['type'] ?? '';
      handler(type, queued);
    }
  }

  Future<void> initialize() {
    return _initFuture ??= _initializeBody();
  }

  Future<void> _initializeBody() async {
    try {
      await _initializeBodyInner();
    } finally {
      _markInitDone();
    }
  }

  Future<void> _initializeBodyInner() async {
    if (kIsWeb || !(Platform.isAndroid || Platform.isIOS)) {
      return;
    }
    try {
      await Firebase.initializeApp();
    } catch (error, stack) {
      debugPrint('Firebase.initializeApp failed: $error\n$stack');
      return;
    }

    FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);

    const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
    const darwinInit = DarwinInitializationSettings();
    await _local.initialize(
      const InitializationSettings(android: androidInit, iOS: darwinInit),
      onDidReceiveNotificationResponse: _onLocalNotificationResponse,
    );
    if (Platform.isAndroid) {
      await _local
          .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin
          >()
          ?.createNotificationChannel(
            const AndroidNotificationChannel(
              kPushChannelId,
              kPushChannelName,
              description: 'Break, pre-check and rota reminders',
              importance: Importance.high,
              playSound: true,
            ),
          );
    }

    final messaging = FirebaseMessaging.instance;
    try {
      // Timeout: permission sheet must not hang forever if UI is not ready.
      await messaging
          .requestPermission(alert: true, badge: true, sound: true)
          .timeout(const Duration(seconds: 12));
      // iPhone already shows the local notification while the app is open.
      // A second system banner would duplicate the same alert.
      final iosForeground = !kIsWeb && Platform.isIOS;
      await messaging.setForegroundNotificationPresentationOptions(
        alert: !iosForeground,
        badge: true,
        sound: !iosForeground,
      );
    } catch (error) {
      debugPrint('FCM permission / presentation options failed: $error');
    }

    FirebaseMessaging.onMessage.listen(_showForegroundNotification);
    FirebaseMessaging.onMessageOpenedApp.listen(_handleRemoteOpen);
    try {
      final initial = await messaging.getInitialMessage().timeout(
        const Duration(seconds: 5),
      );
      if (initial != null) {
        _handleRemoteOpen(initial);
      }
    } catch (error) {
      debugPrint('FCM getInitialMessage failed: $error');
    }

    messaging.onTokenRefresh.listen((token) {
      unawaited(_handleTokenRefresh(token));
    });

    _ready = true;
    _markInitDone();
    await syncTokenForCurrentUser();
  }

  void _markInitDone() {
    if (!_initCompleter.isCompleted) {
      _initCompleter.complete();
    }
  }

  /// Waits for [initialize] instead of dropping early callers, then upserts.
  /// Concurrent callers wait and then run again, so a sync that started
  /// before sign-in cannot swallow the login/bootstrap sync.
  Future<void> syncTokenForCurrentUser() async {
    while (_syncInFlight != null) {
      await _syncInFlight;
    }

    final future = _syncTokenForCurrentUserBody();
    _syncInFlight = future;
    try {
      await future;
    } finally {
      if (identical(_syncInFlight, future)) {
        _syncInFlight = null;
      }
    }
  }

  Future<void> _syncTokenForCurrentUserBody() async {
    if (!_ready) {
      try {
        await whenReady.timeout(const Duration(seconds: 20));
      } catch (error) {
        debugPrint('FCM wait for init failed: $error');
        return;
      }
    }
    if (!_ready) return;

    final client = _client;
    final userId = client?.auth.currentUser?.id;
    if (client == null || userId == null) return;

    // Retry: iOS may return null until APNs is ready.
    for (var attempt = 0; attempt < 3; attempt++) {
      try {
        final token = await FirebaseMessaging.instance.getToken().timeout(
          const Duration(seconds: 15),
        );
        if (token == null || token.isEmpty) {
          if (attempt < 2) {
            await Future<void>.delayed(Duration(seconds: 1 + attempt));
            continue;
          }
          return;
        }
        final previous = _currentToken;
        await _upsertToken(token);
        _currentToken = token;
        if (previous != null && previous.isNotEmpty && previous != token) {
          await _deleteTokenRow(userId: userId, token: previous);
        }
        return;
      } catch (error) {
        debugPrint('FCM getToken/upsert failed (attempt $attempt): $error');
        if (attempt < 2) {
          await Future<void>.delayed(Duration(seconds: 1 + attempt));
        }
      }
    }
  }

  Future<void> _handleTokenRefresh(String token) async {
    final previous = _currentToken;
    try {
      await _upsertToken(token);
      _currentToken = token;
      final client = _client;
      final userId = client?.auth.currentUser?.id;
      if (previous != null &&
          previous.isNotEmpty &&
          previous != token &&
          userId != null) {
        await _deleteTokenRow(userId: userId, token: previous);
      }
    } catch (error) {
      debugPrint('FCM onTokenRefresh upsert failed: $error');
    }
  }

  /// Deletes only this device's token row. Never wipes every device for the user.
  Future<void> clearTokenForCurrentUser() async {
    final client = _client;
    final userId = client?.auth.currentUser?.id;
    var token = _currentToken;
    if (client == null || userId == null) {
      try {
        await FirebaseMessaging.instance.deleteToken();
      } catch (_) {}
      _currentToken = null;
      return;
    }

    if (token == null || token.isEmpty) {
      try {
        token = await FirebaseMessaging.instance.getToken().timeout(
          const Duration(seconds: 8),
        );
      } catch (_) {
        token = null;
      }
    }

    if (token != null && token.isNotEmpty) {
      await _deleteTokenRow(userId: userId, token: token);
    }

    try {
      await FirebaseMessaging.instance.deleteToken();
    } catch (_) {}
    _currentToken = null;
  }

  Future<void> _deleteTokenRow({
    required String userId,
    required String token,
  }) async {
    final client = _client;
    if (client == null) return;
    try {
      await client
          .from('device_tokens')
          .delete()
          .eq('user_id', userId)
          .eq('token', token);
    } catch (error) {
      debugPrint('FCM token delete failed: $error');
    }
  }

  Future<bool> fetchPushOptIn() async {
    final client = _client;
    final userId = client?.auth.currentUser?.id;
    if (client == null || userId == null) return true;
    final row = await client
        .from('profiles')
        .select('push_opt_in')
        .eq('id', userId)
        .maybeSingle();
    final value = row?['push_opt_in'];
    if (value is bool) return value;
    return true;
  }

  Future<void> setPushOptIn(bool enabled) async {
    final client = _client;
    final userId = client?.auth.currentUser?.id;
    if (client == null || userId == null) {
      throw StateError('Not signed in');
    }
    await client
        .from('profiles')
        .update(<String, dynamic>{
          'push_opt_in': enabled,
          'updated_at': DateTime.now().toUtc().toIso8601String(),
        })
        .eq('id', userId);
    if (enabled) {
      await syncTokenForCurrentUser();
    } else if (_currentToken != null) {
      await _deleteTokenRow(userId: userId, token: _currentToken!);
    }
  }

  Future<void> _upsertToken(String token) async {
    final client = _client;
    final userId = client?.auth.currentUser?.id;
    if (client == null || userId == null) return;
    final now = DateTime.now().toUtc().toIso8601String();
    final platform = Platform.isIOS ? 'ios' : 'android';
    final row = <String, dynamic>{
      'user_id': userId,
      'token': token,
      'platform': platform,
      'updated_at': now,
    };
    Object? claimError;
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        await client.rpc(
          'claim_device_token',
          params: <String, dynamic>{
            'p_token': token,
            'p_platform': platform,
          },
        );
        return;
      } catch (error) {
        claimError = error;
      }
    }
    debugPrint('FCM token claim failed, falling back to own-row upsert: $claimError');
    try {
      await client.from('device_tokens').upsert(row, onConflict: 'token');
    } catch (fallbackError) {
      debugPrint('FCM token upsert failed: $fallbackError');
      rethrow;
    }
    final owned = await client
        .from('device_tokens')
        .select('user_id')
        .eq('token', token)
        .maybeSingle();
    if (owned == null || owned['user_id']?.toString() != userId) {
      throw StateError('Device token is still registered to another account');
    }
  }

  void _handleRemoteOpen(RemoteMessage message) {
    _emitNavigation(_stringData(message.data));
  }

  void _onLocalNotificationResponse(NotificationResponse response) {
    final payload = response.payload;
    if (payload == null || payload.isEmpty) {
      _emitNavigation(<String, String>{'type': kPushTypeBreakReminder});
      return;
    }
    try {
      final decoded = jsonDecode(payload);
      if (decoded is Map) {
        _emitNavigation(
          decoded.map(
            (key, value) => MapEntry(key.toString(), value?.toString() ?? ''),
          ),
        );
        return;
      }
    } catch (_) {
      // Legacy payload was a bare break_id string.
    }
    _emitNavigation(<String, String>{
      'type': kPushTypeBreakReminder,
      'break_id': payload,
    });
  }

  void _emitNavigation(Map<String, String> data) {
    final type = data['type'] ?? '';
    final handler = _onNavigate;
    if (handler == null) {
      _queuedNavigation = data;
      return;
    }
    handler(type, data);
  }

  Map<String, String> _stringData(Map<String, dynamic> raw) {
    return raw.map((key, value) => MapEntry(key, value?.toString() ?? ''));
  }

  Future<void> _showForegroundNotification(RemoteMessage message) async {
    final notification = message.notification;
    final title = notification?.title ?? message.data['title']?.toString();
    final body = notification?.body ?? message.data['body']?.toString();
    if (title == null && body == null) return;

    final data = _stringData(message.data);
    if ((data['type'] ?? '').isEmpty) {
      data['type'] = kPushTypeBreakReminder;
    }

    await _local.show(
      message.hashCode,
      title ?? 'Yard Rota',
      body ?? '',
      const NotificationDetails(
        android: AndroidNotificationDetails(
          kPushChannelId,
          kPushChannelName,
          channelDescription: 'Break, pre-check and rota reminders',
          importance: Importance.high,
          priority: Priority.high,
          playSound: true,
        ),
        iOS: DarwinNotificationDetails(
          presentAlert: true,
          presentBadge: true,
          presentSound: true,
        ),
      ),
      payload: jsonEncode(data),
    );
  }
}
