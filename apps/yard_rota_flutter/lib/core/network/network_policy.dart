class NetworkPolicy {
  const NetworkPolicy._();

  static const Duration requestTimeout = Duration(milliseconds: 1800);

  /// All Time stats download pages thousands of performance rows.
  static const Duration statsAllTimeRequestTimeout = Duration(seconds: 30);

  /// Auth (password grant) can be slower on cold TLS / mobile networks than REST reads.
  static const Duration authRequestTimeout = Duration(seconds: 25);
  static const int maxRetryAttempts = 2;
  static const Duration initialBackoff = Duration(milliseconds: 150);
  static const double backoffMultiplier = 2.0;

  static const Duration loginToHomeSlo = Duration(milliseconds: 800);
  static const Duration monthSwitchCachedSlo = Duration(milliseconds: 100);
  static const Duration startupInteractiveSlo = Duration(milliseconds: 1500);
}

class UnauthorizedException implements Exception {
  const UnauthorizedException(this.message);

  final String message;

  @override
  String toString() => 'UnauthorizedException(message: $message)';
}

enum AccountDeletionFailure { incorrectPassword, reauthRequired, lastAdmin }

class AccountDeletionException implements Exception {
  const AccountDeletionException(this.reason);

  final AccountDeletionFailure reason;

  @override
  String toString() => 'AccountDeletionException(reason: ${reason.name})';
}

class TransientNetworkException implements Exception {
  const TransientNetworkException(this.message);

  final String message;

  @override
  String toString() => 'TransientNetworkException(message: $message)';
}

/// Platform/passkey ceremony failed in a way that is not a network outage.
/// Do not retry these with [RetryExecutor] as TransientNetworkException.
class PasskeyUnavailableException implements Exception {
  const PasskeyUnavailableException(this.message);

  final String message;

  @override
  String toString() => 'PasskeyUnavailableException(message: $message)';
}

/// Profile messaging write failed because the phone is already used.
class DuplicatePhoneException implements Exception {
  const DuplicatePhoneException([
    this.message = 'This phone number is already used by another account.',
  ]);

  final String message;

  @override
  String toString() => 'DuplicatePhoneException(message: $message)';
}
