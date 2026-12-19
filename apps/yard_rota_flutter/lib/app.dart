import 'dart:async';

import 'package:flutter/foundation.dart'
    show TargetPlatform, defaultTargetPlatform, kIsWeb;
import 'package:flutter/material.dart';
import 'package:passkeys/authenticator.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'core/auth/passkey_device_prefs.dart';
import 'core/network/api_client.dart';
import 'core/local_db/app_local_database.dart';
import 'core/network/models.dart';
import 'core/network/network_policy.dart';
import 'core/network/perf_metrics.dart';
import 'core/network/retry_executor.dart';
import 'core/theme/app_appearance.dart';
import 'core/theme/app_theme.dart';
import 'core/theme/app_tokens.dart';
import 'core/theme/home_wallpaper.dart';
import 'core/theme/home_wallpaper_storage.dart';
import 'core/theme/theme_mode_storage.dart';
import 'core/ui/app_toast.dart';
import 'features/auth/presentation/login_screen.dart';
import 'features/auth/presentation/auth_flow_screens.dart';
import 'features/auth/presentation/auth_scaffold.dart';
import 'features/auth/presentation/passkey_onboarding_screen.dart';
import 'features/calendar/data/availability_repository.dart';
import 'features/calendar/data/calendar_repository.dart';
import 'features/home/data/stage_one_repository.dart';
import 'features/my_rota/data/my_rota_repository.dart';
import 'features/pre_check/data/pre_check_repository.dart';
import 'features/profile/presentation/profile_screen.dart';
import 'features/push/push_messaging_service.dart';
import 'features/shell/main_shell.dart';
import 'features/stats/data/stats_repository.dart';
import 'features/stage_three/data/stage_three_repository.dart';
import 'features/stage_two/data/stage_two_repository.dart';

class YardRotaApp extends StatefulWidget {
  const YardRotaApp({
    super.key,
    required ApiClient apiClient,
    AppLocalDatabase? localDb,
    PushMessagingService? pushMessaging,
    PreCheckRepository? preCheckRepository,
    StageOneRepository? stageOneRepository,
    StageTwoRepository? stageTwoRepository,
    StageThreeRepository? stageThreeRepository,
    this.initialThemeMode = kDefaultThemeMode,
    this.initialLightHomeWallpaper = kDefaultLightHomeWallpaper,
    this.initialDarkHomeWallpaper = DarkHomeWallpaper.nightMesh,
  }) : _apiClient = apiClient,
       _localDb = localDb,
       _pushMessaging = pushMessaging,
       _preCheckRepository = preCheckRepository,
       _stageOneRepository = stageOneRepository,
       _stageTwoRepository = stageTwoRepository,
       _stageThreeRepository = stageThreeRepository;

  final ApiClient _apiClient;
  final AppLocalDatabase? _localDb;
  final PushMessagingService? _pushMessaging;
  final PreCheckRepository? _preCheckRepository;
  final StageOneRepository? _stageOneRepository;
  final StageTwoRepository? _stageTwoRepository;
  final StageThreeRepository? _stageThreeRepository;
  final ThemeMode initialThemeMode;
  final LightHomeWallpaper initialLightHomeWallpaper;
  final DarkHomeWallpaper initialDarkHomeWallpaper;

  @override
  State<YardRotaApp> createState() => _YardRotaAppState();
}

class _YardRotaAppState extends State<YardRotaApp> with WidgetsBindingObserver {
  late final ApiClient _apiClient;
  late final AppLocalDatabase _localDb;
  late final PushMessagingService _pushMessaging;
  late final CalendarRepository _calendarRepository;
  late final AvailabilityRepository _availabilityRepository;
  late final MyRotaRepository _myRotaRepository;
  late final StatsRepository _statsRepository;
  StageOneRepository? _stageOneRepository;
  StageTwoRepository? _stageTwoRepository;
  StageThreeRepository? _stageThreeRepository;
  late final Stopwatch _startupStopwatch;

  UserSession? _session;
  StreamSubscription<AuthFlowEvent>? _authSubscription;
  _AuthScreen _authScreen = _AuthScreen.login;

  bool _isBootstrapping = true;
  String? _bootstrapError;
  bool _isLoginLoading = false;
  bool _preferPasskeyLogin = false;
  bool _skipPasskeyAutoPromptOnce = false;
  bool _showPasskeyOnboarding = false;
  bool _passkeyOnboardingBusy = false;
  bool _passkeysSupported = false;
  String? _passkeyOnboardingError;
  String? _loginError;
  String? _authNotice;

  /// Dev/CI: `--dart-define=PASSKEY_SKIP_ONBOARDING=true` skips the offer sheet.
  static const bool _skipPasskeyOnboarding = bool.fromEnvironment(
    'PASSKEY_SKIP_ONBOARDING',
    defaultValue: false,
  );

  late ThemeMode _themeMode;
  late LightHomeWallpaper _lightHomeWallpaper;
  late DarkHomeWallpaper _darkHomeWallpaper;

  @override
  void initState() {
    super.initState();
    _themeMode = widget.initialThemeMode;
    _lightHomeWallpaper = widget.initialLightHomeWallpaper;
    _darkHomeWallpaper = widget.initialDarkHomeWallpaper;
    WidgetsBinding.instance.addObserver(this);
    _startupStopwatch = Stopwatch()..start();
    _apiClient = widget._apiClient;
    _localDb = widget._localDb ?? AppLocalDatabase.inMemory();
    _pushMessaging = widget._pushMessaging ?? PushMessagingService();
    _calendarRepository = CalendarRepository(
      apiClient: _apiClient,
      localDb: _localDb,
    );
    _availabilityRepository = AvailabilityRepository(
      apiClient: _apiClient,
      localDb: _localDb,
    );
    _myRotaRepository = MyRotaRepository(apiClient: _apiClient);
    _statsRepository = StatsRepository(
      apiClient: _apiClient,
      localDb: _localDb,
    );
    _stageOneRepository =
        widget._stageOneRepository ?? _resolveStageOneRepository();
    _stageTwoRepository =
        widget._stageTwoRepository ?? _resolveStageTwoRepository();
    _stageThreeRepository =
        widget._stageThreeRepository ?? _resolveStageThreeRepository();
    PerfMetrics.recorder = _recordMetric;
    _authSubscription = _apiClient.authEvents.listen(
      _handleAuthEvent,
      onError: _handleAuthLinkError,
    );
    _bootstrap();
    // Tests pump YardRotaApp without main(); production main() also calls this.
    // initialize() is idempotent.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      unawaited(_pushMessaging.initialize());
    });
  }

  @override
  void dispose() {
    _authSubscription?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  Future<void> _handleAuthEvent(AuthFlowEvent event) async {
    if (!mounted) return;
    if (event == AuthFlowEvent.passwordRecovery) {
      setState(() {
        _authNotice = null;
        _authScreen = _AuthScreen.resetPassword;
      });
      return;
    }
    if (event == AuthFlowEvent.signedOut) {
      // Best-effort local FCM teardown (DB row needs auth — prefer logout path).
      try {
        await _pushMessaging.clearTokenForCurrentUser();
      } catch (_) {}
      setState(() {
        _session = null;
        _authScreen = _AuthScreen.login;
        _showPasskeyOnboarding = false;
        _passkeyOnboardingBusy = false;
        _passkeyOnboardingError = null;
      });
      return;
    }
    if (event == AuthFlowEvent.signedIn && _session == null) {
      final restored = await _apiClient.restoreSession();
      if (mounted && restored != null) {
        setState(() => _session = restored);
        await _pushMessaging.syncTokenForCurrentUser();
      }
    }
  }

  /// Email links (sign-up confirmation, password reset) report failures here,
  /// e.g. when the link expired or was already used.
  void _handleAuthLinkError(Object error) {
    if (!mounted || _session != null) return;
    setState(() {
      _authNotice =
          'This link is invalid or has expired. Request a new one below.';
      _authScreen = _AuthScreen.login;
    });
  }

  void _showAuthScreen(_AuthScreen screen) {
    setState(() {
      _authNotice = null;
      _authScreen = screen;
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _session != null) {
      _availabilityRepository.flushOutbox();
    }
  }

  @override
  void didChangePlatformBrightness() {
    _syncSystemChrome();
  }

  void _syncSystemChrome() {
    applySystemChromeForAppearance(
      themeMode: _themeMode,
      platformBrightness:
          WidgetsBinding.instance.platformDispatcher.platformBrightness,
    );
  }

  Future<void> _bootstrap() async {
    setState(() {
      _isBootstrapping = true;
      _bootstrapError = null;
    });
    try {
      _passkeysSupported = await _probePasskeysSupported();
      final preferPasskey = await readPasskeyOnDeviceHint();
      final restored = await RetryExecutor.run(
        task: _apiClient.restoreSession,
        retryUnauthorized: false,
        requestTimeout: NetworkPolicy.authRequestTimeout,
      );
      if (!mounted) {
        return;
      }

      if (restored == null) {
        setState(() {
          _preferPasskeyLogin = preferPasskey && !_skipPasskeyAutoPromptOnce;
          _isBootstrapping = false;
          _bootstrapError = null;
        });
        _recordStartupSlo();
        return;
      }
      setState(() {
        _preferPasskeyLogin = preferPasskey && !_skipPasskeyAutoPromptOnce;
        _session = restored;
        _isBootstrapping = false;
        _bootstrapError = null;
      });
      // Do not block first paint on push / outbox.
      unawaited(_pushMessaging.syncTokenForCurrentUser());
      unawaited(_availabilityRepository.flushOutbox());
      _recordStartupSlo();
    } catch (_) {
      if (!mounted) {
        return;
      }
      setState(() {
        _isBootstrapping = false;
        _bootstrapError =
            'Could not restore your session. Check your connection and try again.';
      });
      _recordStartupSlo();
    }
  }

  Future<bool> _probePasskeysSupported() async {
    if (kIsWeb) {
      return false;
    }
    if (defaultTargetPlatform != TargetPlatform.iOS &&
        defaultTargetPlatform != TargetPlatform.android) {
      return false;
    }
    try {
      final authenticator = PasskeyAuthenticator();
      if (defaultTargetPlatform == TargetPlatform.iOS) {
        final availability = await authenticator.getAvailability().iOS();
        return availability.hasPasskeySupport;
      }
      if (defaultTargetPlatform == TargetPlatform.android) {
        final availability = await authenticator.getAvailability().android();
        return availability.hasPasskeySupport;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  Future<void> _handleLogin(String email, String password) async {
    setState(() {
      _isLoginLoading = true;
      _loginError = null;
      _authNotice = null;
    });

    final loginStopwatch = Stopwatch()..start();
    try {
      final session = await PerfMetrics.track(
        'auth.login',
        () => RetryExecutor.run(
          task: () => _apiClient.login(email: email, password: password),
          retryUnauthorized: false,
          requestTimeout: NetworkPolicy.authRequestTimeout,
        ),
      );
      await _completeLogin(
        session,
        loginStopwatch,
        offerPasskeyOnboarding: _passkeysSupported,
      );
    } catch (error) {
      _setLoginError(error, passwordFallback: true);
    } finally {
      if (mounted) {
        setState(() {
          _isLoginLoading = false;
        });
      }
    }
  }

  Future<void> _handlePasskeyLogin({bool autoPrompt = false}) async {
    setState(() {
      _isLoginLoading = true;
      _loginError = null;
      _authNotice = null;
    });

    final loginStopwatch = Stopwatch()..start();
    try {
      final session = await PerfMetrics.track(
        'auth.login_passkey',
        () => RetryExecutor.run(
          task: () => _apiClient.loginWithPasskey(
            preferImmediatelyAvailableCredentials: autoPrompt,
          ),
          retryUnauthorized: false,
          requestTimeout: NetworkPolicy.authRequestTimeout,
        ),
      );
      await writePasskeyOnDeviceHint(true);
      if (mounted) {
        setState(() {
          _preferPasskeyLogin = true;
          _skipPasskeyAutoPromptOnce = false;
        });
      }
      await _completeLogin(session, loginStopwatch);
    } catch (error) {
      // Auto-launch should fall back quietly to the normal login UI.
      if (autoPrompt && _isQuietPasskeyFallback(error)) {
        if (mounted) {
          setState(() => _showPasswordFormSafe());
        }
        return;
      }
      _setLoginError(error, passwordFallback: false);
    } finally {
      if (mounted) {
        setState(() {
          _isLoginLoading = false;
        });
      }
    }
  }

  /// PreferPasskey unlock UI lives in LoginScreen; clearing prefer shows password.
  void _showPasswordFormSafe() {
    _preferPasskeyLogin = false;
  }

  bool _isQuietPasskeyFallback(Object error) {
    if (error is PasskeyUnavailableException) {
      return true;
    }
    if (error is! UnauthorizedException) {
      return false;
    }
    final detail = error.message.toLowerCase();
    return detail.contains('cancel') ||
        detail.contains('unavailable') ||
        detail.contains('no passkey') ||
        detail.contains('not found') ||
        detail.contains('no credential');
  }

  Future<void> _completeLogin(
    UserSession session,
    Stopwatch loginStopwatch, {
    bool offerPasskeyOnboarding = false,
  }) async {
    if (!mounted) {
      return;
    }
    setState(() {
      _session = session;
      _passkeyOnboardingError = null;
    });
    await _pushMessaging.syncTokenForCurrentUser();
    await _availabilityRepository.flushOutbox();
    loginStopwatch.stop();
    _recordMetric('auth.login_to_home', loginStopwatch.elapsed);

    if (!offerPasskeyOnboarding ||
        !_passkeysSupported ||
        _skipPasskeyOnboarding) {
      return;
    }
    final hasPasskey = await readPasskeyOnDeviceHint();
    final seenOnboarding = await readPasskeyOnboardingSeen();
    if (!mounted || hasPasskey || seenOnboarding) {
      return;
    }
    setState(() {
      _showPasskeyOnboarding = true;
      _passkeyOnboardingBusy = false;
      _passkeyOnboardingError = null;
    });
  }

  Future<void> _handlePasskeyOnboardingAccept() async {
    setState(() {
      _passkeyOnboardingBusy = true;
      _passkeyOnboardingError = null;
    });
    try {
      await RetryExecutor.run(
        task: () => _apiClient.registerPasskey(
          friendlyName: defaultTargetPlatform == TargetPlatform.iOS
              ? 'iPhone'
              : 'Android phone',
        ),
        retryUnauthorized: false,
        requestTimeout: NetworkPolicy.authRequestTimeout,
      );
      await writePasskeyOnDeviceHint(true);
      await writePasskeyOnboardingSeen(true);
      if (!mounted) {
        return;
      }
      setState(() {
        _showPasskeyOnboarding = false;
        _passkeyOnboardingBusy = false;
        _preferPasskeyLogin = true;
        _passkeyOnboardingError = null;
      });
      AppToast.success(
        context,
        'Passkey saved. Your password still works as a backup.',
      );
    } catch (error) {
      if (!mounted) {
        return;
      }
      final detail = switch (error) {
        PasskeyUnavailableException(:final message) => message.trim(),
        UnauthorizedException(:final message) => message.trim(),
        _ => '',
      };
      setState(() {
        _passkeyOnboardingBusy = false;
        _passkeyOnboardingError = detail.isEmpty
            ? 'Could not create passkey. Try again or choose Not now.'
            : detail;
      });
    }
  }

  Future<void> _handlePasskeyOnboardingSkip() async {
    await writePasskeyOnboardingSeen(true);
    if (!mounted) {
      return;
    }
    setState(() {
      _showPasskeyOnboarding = false;
      _passkeyOnboardingBusy = false;
      _passkeyOnboardingError = null;
    });
  }

  void _setLoginError(Object error, {required bool passwordFallback}) {
    if (!mounted) {
      return;
    }
    setState(() {
      if (error is PasskeyUnavailableException) {
        final detail = error.message.trim();
        _loginError = detail.isEmpty
            ? 'Passkey sign-in failed. Try again or use your password.'
            : detail;
      } else if (error is UnauthorizedException) {
        final detail = error.message.trim();
        _loginError = detail.isEmpty
            ? (passwordFallback
                  ? 'Sign in failed. Please check your email and password.'
                  : 'Passkey sign-in failed. Try again or use your password.')
            : detail;
      } else if (error is TimeoutException) {
        _loginError = 'Request timed out. Check your connection and try again.';
      } else if (error is TransientNetworkException) {
        _loginError =
            'Could not reach the server. Check your connection and try again.';
      } else {
        _loginError = 'Something went wrong. Please try again.';
      }
    });
  }

  Future<void> _handleLogout() async {
    try {
      await _pushMessaging.clearTokenForCurrentUser();
    } catch (_) {}
    try {
      await RetryExecutor.run(
        task: _apiClient.signOut,
        retryUnauthorized: false,
      );
    } catch (_) {
      // Local logout still proceeds if remote sign-out fails.
    }

    if (!mounted) {
      return;
    }

    setState(() {
      _session = null;
      _loginError = null;
      _showPasskeyOnboarding = false;
      _passkeyOnboardingBusy = false;
      _passkeyOnboardingError = null;
      // After a deliberate logout, show email/password first (no auto Face ID).
      _skipPasskeyAutoPromptOnce = true;
      _preferPasskeyLogin = false;
      // Keep in-memory theme/wallpaper so AuthTheme and shell stay consistent
      // across logout/login (prefs already hold the same values).
    });
    await _localDb.clearAllUserData();
  }

  Future<UserSession?> _refreshSession() async {
    final refreshed = await _apiClient.restoreSession();
    if (mounted) {
      setState(() => _session = refreshed);
    }
    return refreshed;
  }

  void _handleProfileSaved(UserProfile profile) {
    final current = _session;
    if (current == null) return;
    setState(() {
      _session = current.copyWith(
        displayName: profile.displayName,
        email: profile.email,
        role: profile.role,
        accountStatus: profile.accountStatus,
        profileCompleted: profile.profileCompleted,
        preferredLocation: profile.preferredLocation,
        shiftPreference: profile.shiftPreference,
      );
    });
  }

  Future<void> _completePasswordReset() async {
    try {
      await _pushMessaging.clearTokenForCurrentUser();
    } catch (_) {}
    try {
      await _apiClient.signOut();
    } catch (_) {
      // The password is already updated; still return to a clean login state.
    }
    if (mounted) {
      setState(() {
        _session = null;
        _authScreen = _AuthScreen.login;
      });
    }
  }

  Future<void> _handleThemeModeChanged(ThemeMode mode) async {
    await writeSavedThemeMode(mode);
    if (!mounted) {
      return;
    }
    setState(() {
      _themeMode = mode;
    });
    _syncSystemChrome();
  }

  Future<void> _handleLightHomeWallpaperChanged(
    LightHomeWallpaper wallpaper,
  ) async {
    await writeSavedLightHomeWallpaper(wallpaper);
    if (!mounted) {
      return;
    }
    setState(() {
      _lightHomeWallpaper = wallpaper;
    });
  }

  Future<void> _handleDarkHomeWallpaperChanged(
    DarkHomeWallpaper wallpaper,
  ) async {
    await writeSavedDarkHomeWallpaper(wallpaper);
    if (!mounted) {
      return;
    }
    setState(() {
      _darkHomeWallpaper = wallpaper;
    });
  }

  void _recordStartupSlo() {
    _startupStopwatch.stop();
    _recordMetric('app.startup', _startupStopwatch.elapsed);
  }

  void _recordMetric(String name, Duration duration) {
    // Perf hook reserved for analytics; internal SLO thresholds are never shown to users.
  }

  @override
  Widget build(BuildContext context) {
    return AppAppearanceScope(
      themeMode: _themeMode,
      lightHomeWallpaper: _lightHomeWallpaper,
      darkHomeWallpaper: _darkHomeWallpaper,
      child: MaterialApp(
        title: 'Yard Rota',
        debugShowCheckedModeBanner: false,
        theme: AppTheme.light(),
        darkTheme: AppTheme.dark(),
        themeMode: _themeMode,
        builder: (context, child) => ColoredBox(
          color: Theme.of(context).scaffoldBackgroundColor,
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                maxWidth: AppComponentTokens.maxContentWidth,
              ),
              child: child,
            ),
          ),
        ),
        home: _resolveHome(),
      ),
    );
  }

  Widget _resolveHome() {
    if (_isBootstrapping || _bootstrapError != null) {
      return AuthLoadingScreen(
        errorMessage: _bootstrapError,
        onRetry: _bootstrapError == null ? null : _bootstrap,
        onContinueToLogin: _bootstrapError == null
            ? null
            : () {
                setState(() {
                  _bootstrapError = null;
                  _session = null;
                  _authScreen = _AuthScreen.login;
                });
              },
      );
    }

    if (_authScreen == _AuthScreen.resetPassword) {
      return ResetPasswordScreen(
        apiClient: _apiClient,
        onComplete: _completePasswordReset,
      );
    }

    if (_session == null) {
      void backToLogin() => _showAuthScreen(_AuthScreen.login);
      // These screens replace the home route, so the system back gesture
      // would otherwise close the app instead of returning to sign in.
      Widget backToLoginOnPop(Widget child) => PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) backToLogin();
        },
        child: child,
      );
      return switch (_authScreen) {
        _AuthScreen.register => backToLoginOnPop(
          RegisterScreen(apiClient: _apiClient, onBackToLogin: backToLogin),
        ),
        _AuthScreen.forgotPassword => backToLoginOnPop(
          ForgotPasswordScreen(
            apiClient: _apiClient,
            onBackToLogin: backToLogin,
          ),
        ),
        _ => LoginScreen(
          isLoading: _isLoginLoading,
          errorMessage: _loginError,
          noticeMessage: _authNotice,
          preferPasskey: _preferPasskeyLogin,
          onLogin: _handleLogin,
          onPasskeyLogin: _passkeysSupported ? _handlePasskeyLogin : null,
          onRegister: () => _showAuthScreen(_AuthScreen.register),
          onForgotPassword: () => _showAuthScreen(_AuthScreen.forgotPassword),
        ),
      };
    }

    if (_session!.requiresProfileCompletion) {
      // Profile onboarding uses AuthScaffold (theme + wallpaper) itself.
      return ProfileScreen(
        apiClient: _apiClient,
        session: _session!,
        isRequired: true,
        onProfileSaved: _handleProfileSaved,
        onLogout: _handleLogout,
        pushMessaging: _pushMessaging,
      );
    }

    if (_session!.isAwaitingApproval || _session!.isRejected) {
      return WaitingForApprovalScreen(
        apiClient: _apiClient,
        session: _session!,
        onRefresh: _refreshSession,
        onLogout: _handleLogout,
      );
    }

    if (_showPasskeyOnboarding) {
      return PasskeyOnboardingScreen(
        isBusy: _passkeyOnboardingBusy,
        errorMessage: _passkeyOnboardingError,
        onCreatePasskey: _handlePasskeyOnboardingAccept,
        onSkip: _handlePasskeyOnboardingSkip,
      );
    }

    return MainShell(
      apiClient: _apiClient,
      session: _session!,
      calendarRepository: _calendarRepository,
      availabilityRepository: _availabilityRepository,
      myRotaRepository: _myRotaRepository,
      preCheckRepository: _resolvePreCheckRepository(),
      statsRepository: _statsRepository,
      stageOneRepository: _stageOneRepository,
      stageTwoRepository: _stageTwoRepository,
      stageThreeRepository: _stageThreeRepository,
      pushMessaging: _pushMessaging,
      onLogout: _handleLogout,
      onProfileSaved: _handleProfileSaved,
      themeMode: _themeMode,
      onThemeModeChanged: _handleThemeModeChanged,
      lightHomeWallpaper: _lightHomeWallpaper,
      darkHomeWallpaper: _darkHomeWallpaper,
      onLightHomeWallpaperChanged: _handleLightHomeWallpaperChanged,
      onDarkHomeWallpaperChanged: _handleDarkHomeWallpaperChanged,
    );
  }

  PreCheckRepository? _resolvePreCheckRepository() {
    if (widget._preCheckRepository != null) {
      return widget._preCheckRepository;
    }
    try {
      return PreCheckRepository(
        supabaseClient: Supabase.instance.client,
        localDb: _localDb,
      );
    } catch (_) {
      return null;
    }
  }

  StageOneRepository? _resolveStageOneRepository() {
    try {
      return StageOneRepository(Supabase.instance.client);
    } catch (_) {
      return null;
    }
  }

  StageTwoRepository? _resolveStageTwoRepository() {
    try {
      return StageTwoRepository(Supabase.instance.client);
    } catch (_) {
      return null;
    }
  }

  StageThreeRepository? _resolveStageThreeRepository() {
    try {
      return StageThreeRepository(Supabase.instance.client);
    } catch (_) {
      return null;
    }
  }
}

enum _AuthScreen { login, register, forgotPassword, resetPassword }
