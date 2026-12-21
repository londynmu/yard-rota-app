import 'package:flutter/material.dart';

import '../../../core/network/api_client.dart';
import '../../../core/network/models.dart';
import '../../../core/theme/app_tokens.dart';
import '../../../core/theme/home_wallpaper.dart';
import '../../../core/theme/theme_extensions.dart';
import '../../../core/ui/app_button.dart';
import '../../../core/ui/app_card.dart';
import '../../../core/ui/app_toast.dart';
import '../../../core/ui/glass_bar_surface.dart';
import '../../../core/ui/menu_group.dart';
import '../../about/presentation/about_screen.dart';
import '../../auth/presentation/security_passkeys_screen.dart';
import '../../home/data/stage_one_repository.dart';
import '../../notifications/presentation/notifications_screen.dart';
import '../../push/push_messaging_service.dart';
import '../../stage_three/data/stage_three_repository.dart';
import '../../stage_two/data/stage_two_repository.dart';
import '../../transport/presentation/transport_dashboard_screen.dart';
import 'account_layout.dart';
import 'profile_option_sheet.dart';
import 'profile_screen.dart';
import 'themes_screen.dart';

/// Last bottom-menu tab: Account settings. Admins keep a read-only Transport
/// shortcut; Admin Panel and VMU stay on the computer website.
class AccountMenuScreen extends StatelessWidget {
  const AccountMenuScreen({
    super.key,
    required this.apiClient,
    required this.session,
    required this.onLogout,
    required this.onProfileSaved,
    required this.themeMode,
    required this.onThemeModeChanged,
    required this.lightHomeWallpaper,
    required this.darkHomeWallpaper,
    required this.onLightHomeWallpaperChanged,
    required this.onDarkHomeWallpaperChanged,
    this.stageOneRepository,
    this.stageTwoRepository,
    this.stageThreeRepository,
    this.pushMessaging,
    this.onOpenPushTarget,
  });

  final ApiClient apiClient;
  final UserSession session;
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
  final StageOneRepository? stageOneRepository;
  final StageTwoRepository? stageTwoRepository;
  final StageThreeRepository? stageThreeRepository;
  final PushMessagingService? pushMessaging;
  final void Function(String type, Map<String, String> data)? onOpenPushTarget;

  void _push(BuildContext context, WidgetBuilder builder) {
    Navigator.of(context).push<void>(MaterialPageRoute<void>(builder: builder));
  }

  void _openOrWarn(BuildContext context, String title, WidgetBuilder? builder) {
    if (builder == null) {
      AppToast.error(context, '$title is unavailable. Try again later.');
      return;
    }
    _push(context, builder);
  }

  Future<void> _confirmLogout(BuildContext context) async {
    final colors = context.appColors;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: colors.bgElevated,
        surfaceTintColor: Colors.transparent,
        shape: profileDialogShape(colors),
        title: Text(
          'Log out?',
          style: Theme.of(dialogContext).textTheme.titleLarge?.copyWith(
            fontWeight: FontWeight.w600,
            color: colors.textPrimary,
          ),
        ),
        content: Text(
          'You will need to sign in again to use the app.',
          style: Theme.of(dialogContext).textTheme.bodyMedium?.copyWith(
            color: colors.textSecondary,
          ),
        ),
        actionsPadding: const EdgeInsets.fromLTRB(
          AppSpacing.lg,
          0,
          AppSpacing.lg,
          AppSpacing.lg,
        ),
        actions: [
          Row(
            children: [
              Expanded(
                child: SizedBox(
                  height: AppComponentTokens.buttonHeightMd,
                  child: AppButton(
                    label: 'Cancel',
                    variant: AppButtonVariant.secondary,
                    onPressed: () => Navigator.of(dialogContext).pop(false),
                  ),
                ),
              ),
              const SizedBox(width: AppSpacing.sm),
              Expanded(
                child: SizedBox(
                  height: AppComponentTokens.buttonHeightMd,
                  child: OutlinedButton(
                    onPressed: () => Navigator.of(dialogContext).pop(true),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: colors.danger,
                      side: BorderSide(
                        color: colors.danger,
                        width: AppStroke.medium,
                      ),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(AppRadius.md),
                      ),
                    ),
                    child: const Text('Log out'),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
    if (confirmed == true) {
      await onLogout();
    }
  }

  @override
  Widget build(BuildContext context) {
    final mq = MediaQuery.of(context);
    final colors = context.appColors;
    final topInset = mq.padding.top + AppComponentTokens.appBarHeight;
    final bottomInset =
        mq.padding.bottom +
        AppComponentTokens.bottomNavHeight +
        AppSpacing.md;
    final isAdmin = session.isAdmin;
    final isPrivileged = session.isPrivileged;
    final stageTwo = stageTwoRepository;

    return Scaffold(
      backgroundColor: Colors.transparent,
      extendBodyBehindAppBar: true,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        surfaceTintColor: Colors.transparent,
        elevation: AppElevation.level0,
        scrolledUnderElevation: AppElevation.level0,
        automaticallyImplyLeading: false,
        toolbarHeight: AppComponentTokens.appBarHeight,
        flexibleSpace: const GlassBarSurface(edge: GlassBarEdge.top),
        title: Text(
          'Account',
          style: Theme.of(context).textTheme.titleLarge?.copyWith(
            fontWeight: FontWeight.w700,
            color: colors.textPrimary,
            letterSpacing: -0.3,
          ),
        ),
      ),
      body: _AccountMenuBody(
        topInset: topInset,
        bottomInset: bottomInset,
        header: _ProfileHeaderCard(session: session),
        menuChildren: [
          if (isPrivileged) ...[
            const SizedBox(height: AppSpacing.sm),
            const _DesktopToolsNoticeCard(),
          ],
          if (isAdmin) ...[
            const _AccountSectionLabel('Management'),
            MenuGroup(
              children: [
                MenuTile(
                  icon: Icons.local_shipping_outlined,
                  title: 'Transport Dashboard',
                  subtitle: 'Today staffing, absences and breaks',
                  onTap: () => _openOrWarn(
                    context,
                    'Transport Dashboard',
                    stageTwo == null
                        ? null
                        : (_) => TransportDashboardScreen(
                            repository: stageTwo,
                            session: session,
                          ),
                  ),
                ),
              ],
            ),
          ],
          const _AccountSectionLabel('Settings'),
          MenuGroup(
            children: [
              MenuTile(
                icon: Icons.person_outline,
                title: 'Profile',
                subtitle: 'Name, shift and account details',
                onTap: () => _push(
                  context,
                  (_) => ProfileScreen(
                    apiClient: apiClient,
                    session: session,
                    onProfileSaved: onProfileSaved,
                    onLogout: onLogout,
                    lightHomeWallpaper: lightHomeWallpaper,
                    darkHomeWallpaper: darkHomeWallpaper,
                    pushMessaging: pushMessaging,
                  ),
                ),
              ),
              MenuTile(
                icon: Icons.fingerprint_rounded,
                title: 'Security',
                subtitle: 'Passkeys and sign-in options',
                onTap: () => _push(
                  context,
                  (_) => SecurityPasskeysScreen(apiClient: apiClient),
                ),
              ),
              MenuTile(
                icon: Icons.palette_outlined,
                title: 'Themes',
                subtitle: 'Light, dark and wallpapers',
                onTap: () => _push(
                  context,
                  (_) => ThemesScreen(
                    themeMode: themeMode,
                    onThemeModeChanged: onThemeModeChanged,
                    lightHomeWallpaper: lightHomeWallpaper,
                    darkHomeWallpaper: darkHomeWallpaper,
                    onLightHomeWallpaperChanged: onLightHomeWallpaperChanged,
                    onDarkHomeWallpaperChanged: onDarkHomeWallpaperChanged,
                  ),
                ),
              ),
              if (stageOneRepository != null)
                MenuTile(
                  icon: Icons.notifications_none_outlined,
                  title: 'Notifications',
                  subtitle: 'Alerts and reminders',
                  onTap: () => _push(
                    context,
                    (_) => NotificationsScreen(
                      repository: stageOneRepository!,
                      session: session,
                      lightHomeWallpaper: lightHomeWallpaper,
                      darkHomeWallpaper: darkHomeWallpaper,
                      onOpenNotification: onOpenPushTarget == null
                          ? null
                          : (item) {
                              onOpenPushTarget!(item.type, <String, String>{
                                'type': item.type,
                                'week_start':
                                    item.metadata['week_start']?.toString() ??
                                    '',
                              });
                            },
                    ),
                  ),
                ),
              MenuTile(
                icon: Icons.info_outline,
                title: 'About',
                subtitle: 'Version, support and privacy',
                onTap: () => _push(
                  context,
                  (_) => AboutScreen(
                    lightHomeWallpaper: lightHomeWallpaper,
                    darkHomeWallpaper: darkHomeWallpaper,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: AppSpacing.md),
          MenuGroup(
            children: [
              MenuTile(
                icon: Icons.logout,
                title: 'Log out',
                subtitle: 'End this session and return to sign in',
                isDestructive: true,
                onTap: () => _confirmLogout(context),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Phone: stacked scroll. Wide: sticky header rail + scrolling menus.
class _AccountMenuBody extends StatelessWidget {
  const _AccountMenuBody({
    required this.topInset,
    required this.bottomInset,
    required this.header,
    required this.menuChildren,
  });

  final double topInset;
  final double bottomInset;
  final Widget header;
  final List<Widget> menuChildren;

  @override
  Widget build(BuildContext context) {
    final padding = EdgeInsets.fromLTRB(
      AppSpacing.lg,
      topInset + AppSpacing.md,
      AppSpacing.lg,
      bottomInset,
    );
    final wide = accountIsWideLayout(context);

    if (wide) {
      return Padding(
        padding: padding,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(width: 300, child: header),
            const SizedBox(width: AppSpacing.md),
            Expanded(
              child: ListView(
                padding: EdgeInsets.zero,
                children: menuChildren,
              ),
            ),
          ],
        ),
      );
    }

    return ListView(
      padding: padding,
      children: [
        header,
        const SizedBox(height: AppSpacing.md),
        ...menuChildren,
      ],
    );
  }
}

class _AccountSectionLabel extends StatelessWidget {
  const _AccountSectionLabel(this.label);

  final String label;

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        AppSpacing.xs,
        AppSpacing.lg,
        AppSpacing.xs,
        AppSpacing.sm,
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: colors.textTertiary,
          fontWeight: FontWeight.w600,
          letterSpacing: 0.4,
        ),
      ),
    );
  }
}

class _DesktopToolsNoticeCard extends StatelessWidget {
  const _DesktopToolsNoticeCard();

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final textTheme = Theme.of(context).textTheme;
    return AppCard(
      padding: const EdgeInsets.all(AppSpacing.md),
      surfaceOpacity: AppOpacity.subtle,
      borderColor: colors.warning.withValues(alpha: AppOpacity.muted),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.computer_outlined, color: colors.warning),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Use the computer website',
                  style: textTheme.titleSmall?.copyWith(
                    color: colors.textPrimary,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: AppSpacing.xxs),
                Text(
                  'Admin tools are available on the computer website. Please sign in there.',
                  style: textTheme.bodySmall?.copyWith(
                    color: colors.textSecondary,
                    height: 1.35,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _ProfileHeaderCard extends StatelessWidget {
  const _ProfileHeaderCard({required this.session});

  final UserSession session;

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final textTheme = Theme.of(context).textTheme;
    final roleLabel = switch (session.role) {
      UserRole.admin => 'Admin',
      UserRole.vmu => 'VMU',
      UserRole.transportManager => 'Transport Manager',
      UserRole.user => 'Shunter',
    };
    final email = session.email.trim();
    return AppCard(
      padding: const EdgeInsets.all(AppSpacing.md),
      surfaceOpacity: AppOpacity.subtle,
      borderColor: colors.borderSubtle,
      child: Row(
        children: [
          IconBadge(
            icon: Icons.person_outline,
            foreground: colors.primary,
            background: Color.alphaBlend(
              colors.primary.withValues(alpha: AppOpacity.overlayLight / 2),
              colors.bgElevated,
            ),
          ),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  session.displayName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: textTheme.titleMedium?.copyWith(
                    color: colors.textPrimary,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -0.2,
                  ),
                ),
                const SizedBox(height: AppSpacing.xxs),
                Text(
                  roleLabel,
                  style: textTheme.bodySmall?.copyWith(
                    color: colors.textSecondary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                if (email.isNotEmpty) ...[
                  const SizedBox(height: AppSpacing.xxs),
                  Text(
                    email,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: textTheme.bodySmall?.copyWith(
                      color: colors.textTertiary,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
