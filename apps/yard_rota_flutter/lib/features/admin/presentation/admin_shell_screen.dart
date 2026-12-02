import 'package:flutter/material.dart';

import '../../../core/network/models.dart';
import '../../../core/theme/app_tokens.dart';
import '../../stage_three/data/stage_three_repository.dart';
import '../../stage_two/data/stage_two_repository.dart';

/// Kept for deep links / old navigation. Admin Panel is website-only.
class AdminShellScreen extends StatelessWidget {
  const AdminShellScreen({
    super.key,
    required this.repository,
    required this.stageThreeRepository,
    required this.session,
    this.initialArea = AdminTopArea.management,
  });

  final StageTwoRepository repository;
  final StageThreeRepository stageThreeRepository;
  final UserSession session;
  final AdminTopArea initialArea;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Admin')),
      body: const Padding(
        padding: EdgeInsets.all(AppSpacing.lg),
        child: Center(
          child: Text(
            'Admin tools are available on the computer website. Please sign in there.',
            textAlign: TextAlign.center,
          ),
        ),
      ),
    );
  }
}

/// Retained so older call sites that pass [AdminTopArea] still compile.
enum AdminTopArea { management, vmu, transport }
