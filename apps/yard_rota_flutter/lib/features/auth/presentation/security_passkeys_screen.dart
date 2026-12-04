import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../../core/auth/passkey_device_prefs.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/models.dart';
import '../../../core/network/network_policy.dart';
import '../../../core/theme/app_tokens.dart';
import '../../../core/theme/theme_extensions.dart';
import '../../../core/ui/app_button.dart';
import '../../../core/ui/app_card.dart';
import '../../../core/ui/app_toast.dart';
import '../../../core/ui/glass_bar_surface.dart';
import '../../../core/ui/menu_group.dart';

/// Manage device passkeys for the signed-in user (register / list / remove).
class SecurityPasskeysScreen extends StatefulWidget {
  const SecurityPasskeysScreen({super.key, required this.apiClient});

  final ApiClient apiClient;

  @override
  State<SecurityPasskeysScreen> createState() => _SecurityPasskeysScreenState();
}

class _SecurityPasskeysScreenState extends State<SecurityPasskeysScreen> {
  bool _loading = true;
  bool _busy = false;
  String? _error;
  List<PasskeyInfo> _passkeys = const [];

  @override
  void initState() {
    super.initState();
    _reload();
  }

  Future<void> _reload() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await widget.apiClient.listPasskeys();
      await writePasskeyOnDeviceHint(list.isNotEmpty);
      if (!mounted) return;
      setState(() {
        _passkeys = list;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = _friendlyError(error, fallback: 'Could not load passkeys.');
      });
    }
  }

  Future<void> _addPasskey() async {
    setState(() => _busy = true);
    try {
      await widget.apiClient.registerPasskey(
        friendlyName: defaultTargetPlatform == TargetPlatform.iOS
            ? 'iPhone'
            : 'Android phone',
      );
      await writePasskeyOnDeviceHint(true);
      if (!mounted) return;
      AppToast.success(
        context,
        'Passkey added. You can sign in with it next time.',
      );
      await _reload();
    } catch (error) {
      if (!mounted) return;
      AppToast.warning(
        context,
        _friendlyError(error, fallback: 'Could not add passkey.'),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _removePasskey(PasskeyInfo passkey) async {
    final colors = context.appColors;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: colors.bgElevated,
        title: const Text('Remove passkey?'),
        content: Text(
          'Remove "${passkey.displayName}"? You can still sign in with your password.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text('Remove', style: TextStyle(color: colors.danger)),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    setState(() => _busy = true);
    try {
      await widget.apiClient.deletePasskey(passkeyId: passkey.id);
      if (!mounted) return;
      AppToast.success(context, 'Passkey removed.');
      await _reload();
      if (_passkeys.isEmpty) {
        await writePasskeyOnDeviceHint(false);
      }
    } catch (error) {
      if (!mounted) return;
      AppToast.warning(
        context,
        _friendlyError(error, fallback: 'Could not remove passkey.'),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _friendlyError(Object error, {required String fallback}) {
    if (error is UnauthorizedException) {
      final detail = error.message.trim();
      return detail.isEmpty ? fallback : detail;
    }
    if (error is TransientNetworkException) {
      return 'Could not reach the server. Check your connection and try again.';
    }
    return fallback;
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final mq = MediaQuery.of(context);
    final topContentInset =
        mq.padding.top + AppComponentTokens.appBarHeight + AppSpacing.md;

    return Scaffold(
      backgroundColor: Colors.transparent,
      extendBodyBehindAppBar: true,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        surfaceTintColor: Colors.transparent,
        elevation: AppElevation.level0,
        scrolledUnderElevation: AppElevation.level0,
        toolbarHeight: AppComponentTokens.appBarHeight,
        flexibleSpace: const GlassBarSurface(edge: GlassBarEdge.top),
        title: Text(
          'Security',
          style: Theme.of(context).textTheme.titleLarge?.copyWith(
            fontWeight: FontWeight.w700,
            color: colors.textPrimary,
            letterSpacing: -0.3,
          ),
        ),
      ),
      body: ListView(
        padding: EdgeInsets.fromLTRB(
          AppSpacing.lg,
          topContentInset,
          AppSpacing.lg,
          mq.padding.bottom + AppSpacing.xxl,
        ),
        children: [
          AppCard(
            surfaceOpacity: AppOpacity.subtle,
            borderColor: colors.info.withValues(alpha: 0.28),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Passkeys',
                  style: Theme.of(context).textTheme.titleSmall?.copyWith(
                    color: colors.textPrimary,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: AppSpacing.xs),
                Text(
                  'Sign in with Face ID, Touch ID, fingerprint, or screen lock '
                  'on this device. Your password stays available as a backup.',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: colors.textSecondary,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.lg),
          AppButton(
            label: _busy ? 'Please wait...' : 'Add passkey',
            onPressed: _busy || _loading ? null : _addPasskey,
          ),
          const SizedBox(height: AppSpacing.lg),
          if (_loading)
            const Center(child: CircularProgressIndicator())
          else if (_error != null)
            AppCard(
              surfaceOpacity: AppOpacity.subtle,
              borderColor: colors.warning.withValues(alpha: 0.35),
              child: Text(
                _error!,
                style: Theme.of(context).textTheme.bodySmall,
              ),
            )
          else if (_passkeys.isEmpty)
            AppCard(
              surfaceOpacity: AppOpacity.subtle,
              child: Text(
                'No passkeys yet. Add one after you can unlock this phone.',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: colors.textSecondary,
                ),
              ),
            )
          else
            MenuGroup(
              children: [
                for (final passkey in _passkeys)
                  MenuTile(
                    icon: Icons.fingerprint_rounded,
                    title: passkey.displayName,
                    subtitle:
                        'Added ${_formatDate(passkey.createdAt)} · Tap to remove',
                    isDestructive: true,
                    onTap: _busy ? null : () => _removePasskey(passkey),
                  ),
              ],
            ),
        ],
      ),
    );
  }

  String _formatDate(DateTime value) {
    final local = value.toLocal();
    final y = local.year.toString().padLeft(4, '0');
    final m = local.month.toString().padLeft(2, '0');
    final d = local.day.toString().padLeft(2, '0');
    return '$y-$m-$d';
  }
}
