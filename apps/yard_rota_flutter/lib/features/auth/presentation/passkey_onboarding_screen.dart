import 'package:flutter/material.dart';

import '../../../core/theme/app_tokens.dart';
import '../../../core/theme/theme_extensions.dart';
import '../../../core/ui/app_button.dart';
import 'auth_scaffold.dart';

/// One-time offer to create a passkey after a password sign-in.
class PasskeyOnboardingScreen extends StatelessWidget {
  const PasskeyOnboardingScreen({
    super.key,
    required this.isBusy,
    this.errorMessage,
    required this.onCreatePasskey,
    required this.onSkip,
  });

  final bool isBusy;
  final String? errorMessage;
  final Future<void> Function() onCreatePasskey;
  final VoidCallback onSkip;

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final textTheme = Theme.of(context).textTheme;

    return AuthScaffold(
      title: 'Yard Rota',
      subtitle: '',
      icon: Icons.fingerprint_rounded,
      showHeaderCard: false,
      showLegalFooter: false,
      children: [
        Container(
          width: 96,
          height: 96,
          decoration: BoxDecoration(
            color: colors.primary.withValues(alpha: AppOpacity.overlayLight / 2),
            shape: BoxShape.circle,
          ),
          child: Icon(
            Icons.fingerprint_rounded,
            size: 72,
            color: colors.primary,
          ),
        ),
        const SizedBox(height: AppSpacing.lg),
        Text(
          'Sign in faster next time?',
          textAlign: TextAlign.center,
          style: textTheme.headlineSmall?.copyWith(
            color: colors.textPrimary,
            fontWeight: FontWeight.w700,
            letterSpacing: -0.4,
            height: 1.15,
          ),
        ),
        const SizedBox(height: AppSpacing.sm),
        Text(
          'Create a passkey and unlock Yard Rota with Face ID, Touch ID, or your device screen lock. Your password still works as a backup.',
          textAlign: TextAlign.center,
          style: textTheme.bodyMedium?.copyWith(
            color: colors.textSecondary,
            height: 1.4,
          ),
        ),
        if (errorMessage != null) ...[
          const SizedBox(height: AppSpacing.lg),
          Text(
            errorMessage!,
            textAlign: TextAlign.center,
            style: textTheme.bodySmall?.copyWith(color: colors.danger),
          ),
        ],
        const SizedBox(height: AppSpacing.xxxl),
        AppButton(
          label: isBusy ? 'Creating passkey...' : 'Create a passkey',
          onPressed: isBusy ? null : () => onCreatePasskey(),
        ),
        const SizedBox(height: AppSpacing.sm),
        AppButton(
          label: 'Not now',
          variant: AppButtonVariant.ghost,
          onPressed: isBusy ? null : onSkip,
        ),
      ],
    );
  }
}
