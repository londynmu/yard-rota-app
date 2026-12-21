import 'package:flutter/material.dart';

import '../../core/network/api_client.dart';
import '../../core/network/models.dart';
import '../../core/theme/app_tokens.dart';
import '../../core/theme/home_wallpaper.dart';
import '../../core/ui/app_card.dart';
import '../../core/ui/shell_bottom_nav.dart';
import '../calendar/data/availability_repository.dart';
import '../calendar/data/calendar_repository.dart';
import '../home/data/stage_one_repository.dart';
import '../home/presentation/home_tab_screen.dart';
import '../my_rota/data/my_rota_repository.dart';
import '../my_rota/presentation/my_rota_screen.dart';
import '../notifications/presentation/notifications_screen.dart';
import '../pre_check/data/pre_check_repository.dart';
import '../pre_check/presentation/pre_check_screen.dart';
import '../profile/presentation/account_menu_screen.dart';
import '../push/push_messaging_service.dart';
import '../stage_three/data/stage_three_repository.dart';
import '../stage_two/data/stage_two_repository.dart';
import '../stats/data/stats_repository.dart';
import '../stats/presentation/stats_screen.dart';

enum ShellTab { home, myRota, stats, preCheck, account }

/// Signed-in layout for shunters (and privileged roles without Admin/VMU
/// panels): Home (calendar) first, with My Rota, Stats, PreCheck and Account.
class HomeShellScreen extends StatefulWidget {
  const HomeShellScreen({
    super.key,
    required this.apiClient,
    required this.session,
    required this.calendarRepository,
    required this.availabilityRepository,
    required this.myRotaRepository,
    required this.statsRepository,
    this.preCheckRepository,
    this.stageOneRepository,
    this.stageTwoRepository,
    this.stageThreeRepository,
    this.pushMessaging,
    required this.onLogout,
    required this.onProfileSaved,
    required this.themeMode,
    required this.onThemeModeChanged,
    required this.lightHomeWallpaper,
    required this.darkHomeWallpaper,
    required this.onLightHomeWallpaperChanged,
    required this.onDarkHomeWallpaperChanged,
  });

  final ApiClient apiClient;
  final UserSession session;
  final CalendarRepository calendarRepository;
  final AvailabilityRepository availabilityRepository;
  final MyRotaRepository myRotaRepository;
  final StatsRepository statsRepository;
  final PreCheckRepository? preCheckRepository;
  final StageOneRepository? stageOneRepository;
  final StageTwoRepository? stageTwoRepository;
  final StageThreeRepository? stageThreeRepository;
  final PushMessagingService? pushMessaging;
  final Future<void> Function() onLogout;
  final ValueChanged<UserProfile> onProfileSaved;
  final ThemeMode themeMode;
  final Future<void> Function(ThemeMode mode) onThemeModeChanged;
  final LightHomeWallpaper lightHomeWallpaper;
  final DarkHomeWallpaper darkHomeWallpaper;
  final Future<void> Function(LightHomeWallpaper wallpaper)
  onLightHomeWallpaperChanged;
  final Future<void> Function(DarkHomeWallpaper wallpaper)
  onDarkHomeWallpaperChanged;

  @override
  State<HomeShellScreen> createState() => _HomeShellScreenState();
}

class _HomeShellScreenState extends State<HomeShellScreen> {
  final GlobalKey<HomeTabScreenState> _homeTabKey =
      GlobalKey<HomeTabScreenState>();
  ShellTab _current = ShellTab.home;
  String? _digestWeekStartYmd;
  bool _digestMineOnly = false;

  /// Tabs are built on first visit so start-up only loads the calendar.
  final Set<ShellTab> _visited = <ShellTab>{ShellTab.home};
  late final String _trackingSessionId;

  @override
  void initState() {
    super.initState();
    _trackingSessionId =
        'flutter_${DateTime.now().millisecondsSinceEpoch}_${widget.session.userId}';
    _track('/calendar', 'Calendar');
    widget.pushMessaging?.setNavigationHandler(_onPushNavigate);
  }

  @override
  void dispose() {
    widget.pushMessaging?.setNavigationHandler(null);
    super.dispose();
  }

  void _onPushNavigate(String type, Map<String, String> data) {
    if (!mounted) return;
    switch (pushNavigationTargetForType(type)) {
      case PushNavigationTarget.breaks:
        _openBreaksFromPush();
      case PushNavigationTarget.preCheck:
        _select(ShellTab.preCheck);
      case PushNavigationTarget.notifications:
        _openNotificationsFromPush();
      case PushNavigationTarget.myRota:
        setState(() {
          _digestWeekStartYmd = data['week_start'];
          _digestMineOnly = true;
        });
        _select(ShellTab.myRota, keepDigest: true);
      case null:
        break;
    }
  }

  void _openBreaksFromPush() {
    setState(() {
      _current = ShellTab.home;
      _visited.add(ShellTab.home);
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _homeTabKey.currentState?.showBreaks();
    });
  }

  Future<void> _openNotificationsFromPush() async {
    final repository = widget.stageOneRepository;
    if (repository == null) return;
    _track('/notifications', 'Notifications');
    await Navigator.of(context).push<void>(
      MaterialPageRoute<void>(
        builder: (_) => NotificationsScreen(
          repository: repository,
          session: widget.session,
          lightHomeWallpaper: widget.lightHomeWallpaper,
          darkHomeWallpaper: widget.darkHomeWallpaper,
          onOpenNotification: (item) {
            _onPushNavigate(item.type, <String, String>{
              'type': item.type,
              'week_start': item.metadata['week_start']?.toString() ?? '',
            });
          },
        ),
      ),
    );
  }

  void _select(ShellTab tab, {bool keepDigest = false}) {
    if (tab == _current) {
      if (tab == ShellTab.home) {
        _homeTabKey.currentState?.showCalendar();
      }
      return;
    }
    final leavingPreCheck = _current == ShellTab.preCheck;
    setState(() {
      if (tab == ShellTab.myRota && !keepDigest) {
        _digestWeekStartYmd = null;
        _digestMineOnly = false;
      }
      _current = tab;
      _visited.add(tab);
    });
    final (path, title) = switch (tab) {
      ShellTab.home => ('/calendar', 'Calendar'),
      ShellTab.myRota => ('/my-rota', 'My Rota'),
      ShellTab.stats => ('/performance', 'Stats'),
      ShellTab.preCheck => ('/precheck', 'PreCheck'),
      ShellTab.account => ('/profile', 'Account'),
    };
    _track(path, title);
    // Home keeps a cached `_needsPreCheck` flag (IndexedStack). Refresh when
    // leaving PreCheck or landing on Home so the reminder hides after submit.
    if (tab == ShellTab.home || leavingPreCheck) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        _homeTabKey.currentState?.refreshPreCheckReminder();
      });
    }
  }

  void _track(String path, String title) {
    final repository = widget.stageOneRepository;
    if (repository == null) return;
    repository
        .trackPageVisit(
          userId: widget.session.userId,
          path: path,
          title: title,
          sessionId: _trackingSessionId,
        )
        .catchError((_) {});
  }

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;

    return Scaffold(
      backgroundColor: Colors.transparent,
      extendBody: true,
      body: Stack(
        fit: StackFit.expand,
        children: [
          Positioned.fill(
            child: Image.asset(
              homeBackgroundAssetPath(
                brightness: isDark ? Brightness.dark : Brightness.light,
                lightWallpaper: widget.lightHomeWallpaper,
                darkWallpaper: widget.darkHomeWallpaper,
              ),
              fit: BoxFit.cover,
              alignment: Alignment.center,
              gaplessPlayback: true,
            ),
          ),
          IndexedStack(
            index: _current.index,
            sizing: StackFit.expand,
            children: [
              for (final tab in ShellTab.values)
                _visited.contains(tab)
                    ? _buildTab(tab)
                    : const SizedBox.shrink(),
            ],
          ),
        ],
      ),
      bottomNavigationBar: ShellBottomNavBar(
        destinations: [
          for (final tab in ShellTab.values) _destinationFor(tab),
        ],
        selectedIndex: _current.index,
        onDestinationSelected: (index) => _select(ShellTab.values[index]),
      ),
    );
  }

  ShellBottomNavDestination _destinationFor(ShellTab tab) {
    return switch (tab) {
      ShellTab.home => const ShellBottomNavDestination(
        label: 'Home',
        icon: Icons.home_outlined,
      ),
      ShellTab.myRota => const ShellBottomNavDestination(
        label: 'My Rota',
        icon: Icons.calendar_view_week_outlined,
      ),
      ShellTab.stats => const ShellBottomNavDestination(
        label: 'Stats',
        icon: Icons.query_stats_outlined,
      ),
      ShellTab.preCheck => const ShellBottomNavDestination(
        label: 'PreCheck',
        icon: Icons.fact_check_outlined,
      ),
      ShellTab.account => const ShellBottomNavDestination(
        label: 'Account',
        icon: Icons.person_outline_rounded,
      ),
    };
  }

  Widget _buildTab(ShellTab tab) {
    return switch (tab) {
      ShellTab.home => HomeTabScreen(
        key: _homeTabKey,
        session: widget.session,
        calendarRepository: widget.calendarRepository,
        availabilityRepository: widget.availabilityRepository,
        stageOneRepository: widget.stageOneRepository,
        myRotaRepository: widget.myRotaRepository,
        lightHomeWallpaper: widget.lightHomeWallpaper,
        darkHomeWallpaper: widget.darkHomeWallpaper,
        onOpenPreCheck: () => _select(ShellTab.preCheck),
        onOpenMyRota: () => _select(ShellTab.myRota),
        onOpenPushTarget: _onPushNavigate,
        onTrack: _track,
      ),
      ShellTab.myRota => MyRotaScreen(
        key: ValueKey('my-rota-${_digestWeekStartYmd ?? ''}-$_digestMineOnly'),
        repository: widget.myRotaRepository,
        session: widget.session,
        lightHomeWallpaper: widget.lightHomeWallpaper,
        darkHomeWallpaper: widget.darkHomeWallpaper,
        digestWeekStartYmd: _digestWeekStartYmd,
        digestMineOnly: _digestMineOnly,
      ),
      ShellTab.stats => StatsScreen(
        repository: widget.statsRepository,
        session: widget.session,
        lightHomeWallpaper: widget.lightHomeWallpaper,
        darkHomeWallpaper: widget.darkHomeWallpaper,
      ),
      ShellTab.preCheck => _buildPreCheckTab(),
      ShellTab.account => AccountMenuScreen(
        apiClient: widget.apiClient,
        session: widget.session,
        stageOneRepository: widget.stageOneRepository,
        stageTwoRepository: widget.stageTwoRepository,
        stageThreeRepository: widget.stageThreeRepository,
        pushMessaging: widget.pushMessaging,
        onOpenPushTarget: _onPushNavigate,
        onLogout: widget.onLogout,
        onProfileSaved: widget.onProfileSaved,
        themeMode: widget.themeMode,
        onThemeModeChanged: widget.onThemeModeChanged,
        lightHomeWallpaper: widget.lightHomeWallpaper,
        darkHomeWallpaper: widget.darkHomeWallpaper,
        onLightHomeWallpaperChanged: widget.onLightHomeWallpaperChanged,
        onDarkHomeWallpaperChanged: widget.onDarkHomeWallpaperChanged,
      ),
    };
  }

  Widget _buildPreCheckTab() {
    final repository = widget.preCheckRepository;
    if (repository == null) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(AppSpacing.lg),
          child: AppCard(
            child: Text(
              'PreCheck is unavailable. Try again later.',
              textAlign: TextAlign.center,
            ),
          ),
        ),
      );
    }
    return PreCheckScreen(
      repository: repository,
      session: widget.session,
      lightHomeWallpaper: widget.lightHomeWallpaper,
      darkHomeWallpaper: widget.darkHomeWallpaper,
    );
  }
}

