import 'package:flutter/material.dart';

import '../../../core/theme/app_tokens.dart';
import '../../../core/theme/theme_extensions.dart';
import '../../../core/ui/app_button.dart';
import '../../../core/ui/app_toast.dart';
import 'auth_scaffold.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({
    super.key,
    this.isLoading = false,
    this.errorMessage,
    this.noticeMessage,
    required this.onLogin,
    this.onPasskeyLogin,
    this.preferPasskey = false,
    this.onRegister,
    this.onForgotPassword,
  });

  final bool isLoading;
  final String? errorMessage;

  /// Persistent message above the form, e.g. after an expired email link.
  final String? noticeMessage;
  final Future<void> Function(String email, String password) onLogin;

  /// Optional passwordless passkey sign-in (Android). Password remains available.
  /// [autoPrompt] is true when the screen kicks off biometrics on launch.
  final Future<void> Function({bool autoPrompt})? onPasskeyLogin;

  /// When true, this device previously used a passkey — lead with biometrics
  /// and keep email/password as a secondary path.
  final bool preferPasskey;

  final VoidCallback? onRegister;
  final VoidCallback? onForgotPassword;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  final _emailFocus = FocusNode();
  final _passwordFocus = FocusNode();
  bool _isSubmitEnabled = false;
  bool _obscurePassword = true;
  bool _showPasswordForm = false;
  bool _didAutoPrompt = false;

  @override
  void initState() {
    super.initState();
    _showPasswordForm = !widget.preferPasskey;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _maybeAutoPromptPasskey();
      final message = widget.errorMessage;
      if (message != null && mounted) {
        AppToast.warning(context, message);
      }
    });
  }

  @override
  void didUpdateWidget(LoginScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!oldWidget.preferPasskey &&
        widget.preferPasskey &&
        !_didAutoPrompt &&
        !widget.isLoading) {
      setState(() => _showPasswordForm = false);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _maybeAutoPromptPasskey();
      });
    }
    final message = widget.errorMessage;
    if (message != null && message != oldWidget.errorMessage) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) AppToast.warning(context, message);
      });
    }
  }

  void _maybeAutoPromptPasskey() {
    final passkeyLogin = widget.onPasskeyLogin;
    if (!mounted ||
        passkeyLogin == null ||
        !widget.preferPasskey ||
        widget.isLoading ||
        _didAutoPrompt ||
        _showPasswordForm) {
      return;
    }
    _didAutoPrompt = true;
    passkeyLogin(autoPrompt: true);
  }

  @override
  void dispose() {
    _emailController.dispose();
    _passwordController.dispose();
    _emailFocus.dispose();
    _passwordFocus.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final email = _emailController.text.trim();
    final password = _passwordController.text;

    if (email.isEmpty || password.isEmpty) {
      AppToast.warning(context, 'Email and password are required.');
      return;
    }

    if (!email.contains('@')) {
      AppToast.warning(context, 'Please enter a valid email address.');
      return;
    }

    await widget.onLogin(email, password);
  }

  void _refreshSubmitState() {
    final canSubmit =
        _emailController.text.trim().isNotEmpty &&
        _passwordController.text.isNotEmpty;
    if (_isSubmitEnabled != canSubmit) {
      setState(() {
        _isSubmitEnabled = canSubmit;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final notice = widget.noticeMessage;
    final passkeyLogin = widget.onPasskeyLogin;
    final preferPasskey = widget.preferPasskey && passkeyLogin != null;
    final unlockMode = preferPasskey && !_showPasswordForm;
    final colors = context.appColors;
    final textTheme = Theme.of(context).textTheme;

    return AuthScaffold(
      title: 'Yard Rota',
      subtitle: '',
      icon: Icons.fingerprint_rounded,
      showHeaderCard: false,
      showLegalFooter: true,
      alignToTop: _showPasswordForm,
      children: [
        if (notice != null) ...[
          AuthNoticeCard(message: notice, icon: Icons.link_off_rounded),
          const SizedBox(height: AppSpacing.xl),
        ],
        if (unlockMode) ...[
          _LoginHero(
            icon: Icons.fingerprint_rounded,
            title: 'Yard Rota',
            subtitle: widget.isLoading
                ? 'Waiting for fingerprint…'
                : 'Unlock with your passkey',
          ),
          const SizedBox(height: AppSpacing.xxxl),
          AppButton(
            label: widget.isLoading ? 'Signing in...' : 'Continue with passkey',
            onPressed: widget.isLoading
                ? null
                : () => passkeyLogin(autoPrompt: false),
          ),
          const SizedBox(height: AppSpacing.sm),
          AppButton(
            label: 'Use email and password',
            variant: AppButtonVariant.ghost,
            onPressed: widget.isLoading
                ? null
                : () => setState(() => _showPasswordForm = true),
          ),
        ] else ...[
          _LoginHero(
            icon: preferPasskey
                ? Icons.fingerprint_rounded
                : Icons.local_shipping_outlined,
            title: 'Yard Rota',
            subtitle: 'Sign in to your account',
            compact: true,
          ),
          const SizedBox(height: AppSpacing.xxl),
          AutofillGroup(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextField(
                  controller: _emailController,
                  focusNode: _emailFocus,
                  enabled: !widget.isLoading,
                  keyboardType: TextInputType.emailAddress,
                  textInputAction: TextInputAction.next,
                  autofillHints: const [AutofillHints.email],
                  onChanged: (_) => _refreshSubmitState(),
                  onSubmitted: (_) => _passwordFocus.requestFocus(),
                  decoration: InputDecoration(
                    labelText: 'Email',
                    hintText: 'name@yardrota.com',
                    prefixIcon: Icon(
                      Icons.mail_outline_rounded,
                      color: colors.textSecondary,
                    ),
                  ),
                ),
                const SizedBox(height: AppSpacing.md),
                TextField(
                  controller: _passwordController,
                  focusNode: _passwordFocus,
                  enabled: !widget.isLoading,
                  obscureText: _obscurePassword,
                  textInputAction: TextInputAction.done,
                  autofillHints: const [AutofillHints.password],
                  onChanged: (_) => _refreshSubmitState(),
                  onSubmitted: (_) {
                    if (!widget.isLoading && _isSubmitEnabled) {
                      _submit();
                    }
                  },
                  decoration: InputDecoration(
                    labelText: 'Password',
                    prefixIcon: Icon(
                      Icons.lock_outline_rounded,
                      color: colors.textSecondary,
                    ),
                    suffixIcon: IconButton(
                      tooltip: _obscurePassword
                          ? 'Show password'
                          : 'Hide password',
                      onPressed: () {
                        setState(() => _obscurePassword = !_obscurePassword);
                      },
                      icon: Icon(
                        _obscurePassword
                            ? Icons.visibility_outlined
                            : Icons.visibility_off_outlined,
                        color: colors.textSecondary,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          Align(
            alignment: Alignment.centerRight,
            child: AppButton(
              label: 'Forgot password?',
              variant: AppButtonVariant.ghost,
              isExpanded: false,
              onPressed: widget.isLoading ? null : widget.onForgotPassword,
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          AppButton(
            label: widget.isLoading ? 'Signing in...' : 'Sign in',
            onPressed: widget.isLoading || !_isSubmitEnabled ? null : _submit,
          ),
          if (passkeyLogin != null) ...[
            const SizedBox(height: AppSpacing.sm),
            AppButton(
              label: preferPasskey
                  ? 'Continue with passkey'
                  : 'Sign in with passkey',
              variant: AppButtonVariant.ghost,
              onPressed: widget.isLoading
                  ? null
                  : () {
                      if (preferPasskey) {
                        setState(() => _showPasswordForm = false);
                        WidgetsBinding.instance.addPostFrameCallback((_) {
                          passkeyLogin(autoPrompt: false);
                        });
                      } else {
                        passkeyLogin(autoPrompt: false);
                      }
                    },
            ),
          ],
          const SizedBox(height: AppSpacing.xl),
          Text(
            'New here?',
            textAlign: TextAlign.center,
            style: textTheme.bodySmall?.copyWith(color: colors.textSecondary),
          ),
          AppButton(
            label: 'Create account',
            variant: AppButtonVariant.ghost,
            onPressed: widget.isLoading ? null : widget.onRegister,
          ),
        ],
      ],
    );
  }
}

class _LoginHero extends StatelessWidget {
  const _LoginHero({
    required this.icon,
    required this.title,
    required this.subtitle,
    this.compact = false,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final textTheme = Theme.of(context).textTheme;
    final iconSize = compact ? 40.0 : 72.0;

    return Column(
      children: [
        Container(
          width: compact ? AppComponentTokens.buttonHeightLg : 96,
          height: compact ? AppComponentTokens.buttonHeightLg : 96,
          decoration: BoxDecoration(
            color: colors.primary.withValues(alpha: AppOpacity.overlayLight / 2),
            shape: BoxShape.circle,
          ),
          child: Icon(icon, size: iconSize, color: colors.primary),
        ),
        SizedBox(height: compact ? AppSpacing.md : AppSpacing.lg),
        Text(
          title,
          textAlign: TextAlign.center,
          style: textTheme.headlineSmall?.copyWith(
            color: colors.textPrimary,
            fontWeight: FontWeight.w700,
            letterSpacing: -0.4,
            height: 1.15,
          ),
        ),
        const SizedBox(height: AppSpacing.xs),
        Text(
          subtitle,
          textAlign: TextAlign.center,
          style: textTheme.bodyMedium?.copyWith(
            color: colors.textSecondary,
            height: 1.35,
          ),
        ),
      ],
    );
  }
}
