import 'package:supabase_flutter/supabase_flutter.dart';

import '../../breaks/domain/break_models.dart';
import '../../pre_check/domain/pre_check_models.dart';
import '../domain/my_day_logic.dart';

class MyDayData {
  const MyDayData({required this.shifts, required this.breaks});
  final List<MyShift> shifts;
  final List<MyBreak> breaks;
}

class TodayShiftSummary {
  const TodayShiftSummary({
    required this.dateYmd,
    required this.startTime,
    required this.endTime,
    required this.location,
    required this.shiftType,
  });

  final String dateYmd;
  final String startTime;
  final String endTime;
  final String location;
  final String shiftType;
}

class MonthlyShunterAward {
  const MonthlyShunterAward({
    required this.id,
    required this.monthYmd,
    required this.period,
    required this.winnerName,
  });

  final String id;
  final String monthYmd;
  final String period;
  final String winnerName;
}

class InductionSection {
  const InductionSection({
    required this.id,
    required this.sortOrder,
    required this.title,
    required this.body,
  });

  final String id;
  final int sortOrder;
  final String title;
  final String body;
}

class NotificationShiftDetail {
  const NotificationShiftDetail({
    required this.id,
    required this.label,
  });

  final String id;
  final String label;
}

class StageOneNotification {
  const StageOneNotification({
    required this.id,
    required this.title,
    required this.message,
    required this.type,
    required this.createdAt,
    required this.isRead,
    this.metadata = const <String, dynamic>{},
    this.shiftDetails = const <NotificationShiftDetail>[],
  });

  final String id;
  final String title;
  final String message;
  final String type;
  final DateTime createdAt;
  final bool isRead;
  final Map<String, dynamic> metadata;
  final List<NotificationShiftDetail> shiftDetails;

  StageOneNotification copyWith({
    bool? isRead,
    List<NotificationShiftDetail>? shiftDetails,
  }) {
    return StageOneNotification(
      id: id,
      title: title,
      message: message,
      type: type,
      createdAt: createdAt,
      isRead: isRead ?? this.isRead,
      metadata: metadata,
      shiftDetails: shiftDetails ?? this.shiftDetails,
    );
  }
}

class PendingJoinRequest {
  const PendingJoinRequest({
    required this.id,
    required this.firstName,
    required this.lastName,
    required this.email,
    this.createdAt,
  });

  final String id;
  final String firstName;
  final String lastName;
  final String email;
  final DateTime? createdAt;

  String get displayName {
    final name = '$firstName $lastName'.trim();
    return name.isEmpty ? (email.isEmpty ? 'Unknown' : email) : name;
  }
}

class MissingTookPrecheck {
  const MissingTookPrecheck({
    required this.userId,
    required this.rotaId,
    required this.firstName,
    required this.lastName,
    required this.startTime,
    required this.endTime,
  });

  final String userId;
  final String rotaId;
  final String firstName;
  final String lastName;
  final String startTime;
  final String endTime;

  String get displayName {
    final name = '$firstName $lastName'.trim();
    return name.isEmpty ? 'Unknown' : name;
  }

  String get shiftWindow {
    final start = startTime.isEmpty ? '??:??' : startTime;
    final end = endTime.isEmpty ? '??:??' : endTime;
    return '$start-$end';
  }
}

class StageOneRepository {
  StageOneRepository(this._client);

  final SupabaseClient _client;

  /// Names of active hubs, for the Breaks location filter.
  Future<List<String>> loadActiveLocations() async {
    final rows = await _client
        .from('locations')
        .select('name')
        .eq('is_active', true)
        .order('name');
    return rows
        .map((row) => row['name']?.toString().trim())
        .whereType<String>()
        .where((name) => name.isNotEmpty)
        .toList(growable: false);
  }

  Future<List<ScheduledBreak>> loadBreaks({DateTime? now}) async {
    final instant = now ?? BreakWindowLogic.yardWallClock();
    final dates = BreakWindowLogic.queryDates(instant).toList()..sort();
    final rawBreaks = await _client
        .from('scheduled_breaks')
        .select(
          'id,user_id,date,break_start_time,break_duration_minutes,break_type,shift_type,location',
        )
        .inFilter('date', dates)
        .not('user_id', 'is', null);

    final userIds = rawBreaks
        .map((row) => row['user_id']?.toString())
        .whereType<String>()
        .where((id) => id.isNotEmpty)
        .toSet()
        .toList();
    if (userIds.isEmpty) return const <ScheduledBreak>[];

    final profileRows = await _client
        .from('profiles')
        .select('id,first_name,last_name')
        .inFilter('id', userIds);
    final profiles = <String, Map<String, dynamic>>{
      for (final row in profileRows.whereType<Map<String, dynamic>>())
        if (row['id'] != null) row['id'].toString(): row,
    };

    final rotaRows = await _client
        .from('scheduled_rota')
        .select('id,user_id,date,location,shift_type')
        .inFilter('date', dates)
        .inFilter('user_id', userIds);
    final rotaIds = rotaRows
        .map((row) => row['id']?.toString())
        .whereType<String>()
        .toList();
    // Keys: userId|date|shiftType — hide break only when absence matches all three.
    final absentKeys = <String>{};
    if (rotaIds.isNotEmpty) {
      final attendanceRows = await _client
          .from('attendance')
          .select('scheduled_rota_id,status')
          .inFilter('scheduled_rota_id', rotaIds);
      const absentStatuses = {'no_show', 'sick', 'other'};
      final absentRotaIds = attendanceRows
          .where((row) => absentStatuses.contains(row['status']?.toString()))
          .map((row) => row['scheduled_rota_id']?.toString())
          .whereType<String>()
          .toSet();
      for (final row in rotaRows) {
        if (absentRotaIds.contains(row['id']?.toString())) {
          final userId = row['user_id']?.toString();
          final date = row['date']?.toString();
          final shift = row['shift_type']?.toString();
          if (userId != null && date != null && shift != null) {
            absentKeys.add('$userId|$date|$shift');
          }
        }
      }
    }

    final locationByUserDate = <String, String>{};
    final rotaKeys = <String>{};
    for (final row in rotaRows) {
      final userId = row['user_id']?.toString();
      final date = row['date']?.toString();
      final shift = row['shift_type']?.toString();
      final location = row['location']?.toString();
      if (userId != null && date != null && shift != null) {
        rotaKeys.add('$userId|$date|$shift');
      }
      if (userId != null && date != null && location != null) {
        locationByUserDate['$userId:$date'] = location;
      }
    }

    return rawBreaks
        .whereType<Map<String, dynamic>>()
        .where((row) {
          final userId = row['user_id']?.toString();
          final date = row['date']?.toString();
          final shift = row['shift_type']?.toString();
          if (userId == null || date == null || shift == null) return false;
          final key = '$userId|$date|$shift';
          return rotaKeys.contains(key) && !absentKeys.contains(key);
        })
        .map(
          (row) => mapScheduledBreak(
            row,
            profile: profiles[row['user_id']?.toString()],
            fallbackLocation:
                locationByUserDate['${row['user_id']}:${row['date']}'],
          ),
        )
        .whereType<ScheduledBreak>()
        .toList(growable: false);
  }

  Future<TodayShiftSummary?> loadTodayShift({
    required String userId,
    DateTime? now,
  }) async {
    final instant = now ?? DateTime.now();
    final today = BreakWindowLogic.dateOnly(instant);
    final dates = <String>[
      BreakWindowLogic.toYmd(today.subtract(const Duration(days: 1))),
      BreakWindowLogic.toYmd(today),
    ];
    final rows = await _client
        .from('scheduled_rota')
        .select('date,start_time,end_time,location,shift_type')
        .eq('user_id', userId)
        .inFilter('date', dates)
        .order('date', ascending: false)
        .order('start_time');
    final candidates = rows
        .whereType<Map<String, dynamic>>()
        .map(mapTodayShift)
        .whereType<TodayShiftSummary>()
        .toList();
    for (final shift in candidates) {
      final start = _dateTime(shift.dateYmd, shift.startTime);
      var end = _dateTime(shift.dateYmd, shift.endTime);
      if (!end.isAfter(start)) end = end.add(const Duration(days: 1));
      if (!instant.isBefore(start.subtract(const Duration(hours: 1))) &&
          instant.isBefore(end)) {
        return shift;
      }
    }
    for (final shift in candidates.reversed) {
      if (shift.dateYmd == dates.last) return shift;
    }
    return null;
  }

  /// The user's shifts from yesterday to a week ahead and their own breaks
  /// for yesterday and today, for the card under the calendar.
  Future<MyDayData> loadMyDay({required String userId, DateTime? now}) async {
    final today = BreakWindowLogic.dateOnly(
      now ?? BreakWindowLogic.yardWallClock(),
    );
    final yesterdayYmd = BreakWindowLogic.toYmd(
      today.subtract(const Duration(days: 1)),
    );
    final todayYmd = BreakWindowLogic.toYmd(today);
    final results = await Future.wait<List<Map<String, dynamic>>>([
      _client
          .from('scheduled_rota')
          .select('id,date,shift_type,location,start_time,end_time')
          .eq('user_id', userId)
          .gte('date', yesterdayYmd)
          .lte(
            'date',
            BreakWindowLogic.toYmd(today.add(const Duration(days: 7))),
          ),
      _client
          .from('scheduled_breaks')
          .select('date,shift_type,break_start_time,break_duration_minutes')
          .eq('user_id', userId)
          .inFilter('date', [yesterdayYmd, todayYmd]),
    ]);

    final seen = <String>{};
    final rotaRows = results[0].where((row) {
      final key = '${row['date']}-${row['start_time']}-${row['end_time']}';
      return row['id'] != null && seen.add(key);
    }).toList();

    final absenceByRotaId = <String, String>{};
    if (rotaRows.isNotEmpty) {
      final attendance = await _client
          .from('attendance')
          .select('scheduled_rota_id,status')
          .inFilter(
            'scheduled_rota_id',
            rotaRows.map((row) => row['id'].toString()).toList(),
          );
      for (final row in attendance) {
        final label = attendanceLabel(row['status']?.toString());
        final id = row['scheduled_rota_id']?.toString();
        if (id != null && label != null) absenceByRotaId[id] = label;
      }
    }

    final shifts = <MyShift>[];
    for (final row in rotaRows) {
      final date = row['date']?.toString() ?? '';
      final start = _timeText(row['start_time']);
      final end = _timeText(row['end_time']);
      if (date.isEmpty || start.isEmpty || end.isEmpty) continue;
      shifts.add(
        MyShift(
          dateYmd: date,
          startTime: start,
          endTime: end,
          shiftType: row['shift_type']?.toString() ?? '',
          location: row['location']?.toString().trim() ?? '',
          absence: absenceByRotaId[row['id'].toString()],
        ),
      );
    }

    final breaks = <MyBreak>[];
    for (final row in results[1]) {
      final date = row['date']?.toString() ?? '';
      final start = _timeText(row['break_start_time']);
      if (date.isEmpty || start.isEmpty) continue;
      breaks.add(
        MyBreak(
          dateYmd: date,
          startTime: start,
          durationMinutes:
              (row['break_duration_minutes'] as num?)?.round() ?? 0,
          shiftType: row['shift_type']?.toString(),
        ),
      );
    }
    return MyDayData(shifts: shifts, breaks: breaks);
  }

  static String? attendanceLabel(String? status) => switch (status) {
    'no_show' => 'No show',
    'sick' => 'Sick',
    'late' => 'Late',
    'other' => 'Other',
    _ => null,
  };

  /// True while an active PreCheck shift window is open and the user has no
  /// pre-shift submission in that same window.
  ///
  /// Must match [PreCheckRepository.loadInitial] / web `PreCheckReminder`:
  /// same `getPreCheckShiftWindow` bounds and the same `check_time` filter
  /// (local ISO strings — not `toUtc()`, which drifted from PreCheck queries).
  Future<bool> needsPreCheck({required String userId, DateTime? now}) async {
    final instant = now ?? DateTime.now();
    final today = BreakWindowLogic.toYmd(BreakWindowLogic.dateOnly(instant));
    final yesterday = BreakWindowLogic.toYmd(
      BreakWindowLogic.dateOnly(instant).subtract(const Duration(days: 1)),
    );
    final rows = await _client
        .from('scheduled_rota')
        .select('date,start_time,end_time,location,shift_type')
        .eq('user_id', userId)
        .inFilter('date', <String>[today, yesterday])
        .order('date', ascending: false);
    final shifts = rows
        .whereType<Map<String, dynamic>>()
        .map((row) {
          final dateYmd = row['date']?.toString() ?? '';
          final startTime = _timeText(row['start_time']);
          final endTime = _timeText(row['end_time']);
          if (dateYmd.isEmpty || startTime.isEmpty || endTime.isEmpty) {
            return null;
          }
          return PreCheckShift(
            dateYmd: dateYmd,
            startTime: startTime,
            endTime: endTime,
            location: row['location'] as String?,
            shiftType: row['shift_type'] as String?,
          );
        })
        .whereType<PreCheckShift>()
        .toList(growable: false);

    final window = getPreCheckShiftWindow(shifts, now: instant);
    if (window == null) {
      return false;
    }

    // Prefer a list read over maybeSingle — multiple matching rows must not
    // throw into the HomeTab catch (which left the banner stuck on "required").
    final existing = await _client
        .from('precheck_submissions')
        .select('id')
        .eq('user_id', userId)
        .eq('check_type', PreCheckType.preShift.dbValue)
        .gte('check_time', window.start.toIso8601String())
        .lte('check_time', window.end.toIso8601String())
        .limit(1);
    final matches = existing as List<dynamic>? ?? const <dynamic>[];
    return matches.isEmpty;
  }

  /// Full award history (no 3-month cutoff) — same as web ShunterOfTheMonthCard.
  Future<List<MonthlyShunterAward>> loadRecentAwards({DateTime? now}) async {
    final rows = await _client
        .from('monthly_shunter_awards')
        .select('id,award_month,period,profiles:user_id(first_name,last_name)')
        .order('award_month', ascending: false)
        .order('period');
    return rows
        .whereType<Map<String, dynamic>>()
        .map(mapAward)
        .whereType<MonthlyShunterAward>()
        .toList(growable: false);
  }

  Future<List<InductionSection>> loadInductionSections() async {
    final rows = await _client
        .from('shunter_induction_sections')
        .select('id,sort_order,title,body_markdown')
        .eq('is_published', true)
        .order('sort_order')
        .order('id');
    return rows
        .whereType<Map<String, dynamic>>()
        .map(mapInductionSection)
        .whereType<InductionSection>()
        .toList(growable: false);
  }

  Future<List<StageOneNotification>> loadNotifications() async {
    final userId = _client.auth.currentUser?.id;
    if (userId == null || userId.isEmpty) {
      return const <StageOneNotification>[];
    }
    final rows = await _client
        .from('notifications')
        .select('id,title,message,type,is_read,created_at,metadata')
        .eq('recipient_id', userId)
        .order('created_at', ascending: false)
        .limit(100);
    final mapped = rows
        .whereType<Map<String, dynamic>>()
        .map(mapNotification)
        .whereType<StageOneNotification>()
        .toList(growable: false);
    return enrichNotificationsWithShiftDetails(mapped);
  }

  /// Fill shift lines from metadata.shifts, else look up scheduled_rota ids.
  Future<List<StageOneNotification>> enrichNotificationsWithShiftDetails(
    List<StageOneNotification> notifications,
  ) async {
    final missingIds = <String>{};
    for (final item in notifications) {
      if (item.shiftDetails.isNotEmpty) continue;
      final ids = item.metadata['scheduled_rota_ids'];
      if (ids is! List) continue;
      for (final id in ids) {
        final text = id?.toString() ?? '';
        if (text.isNotEmpty) missingIds.add(text);
      }
    }
    if (missingIds.isEmpty) return notifications;

    final rows = await _client
        .from('scheduled_rota')
        .select('id,date,location,shift_type,start_time,end_time')
        .inFilter('id', missingIds.toList());
    final byId = <String, NotificationShiftDetail>{};
    for (final row in rows.whereType<Map<String, dynamic>>()) {
      final detail = mapNotificationShiftDetail(row);
      if (detail != null) byId[detail.id] = detail;
    }

    return [
      for (final item in notifications)
        item.shiftDetails.isNotEmpty
            ? item
            : item.copyWith(
                shiftDetails: [
                  for (final id
                      in (item.metadata['scheduled_rota_ids'] as List? ??
                          const []))
                    if (byId[id?.toString()] != null) byId[id.toString()]!,
                ],
              ),
    ];
  }

  Future<void> markNotificationsRead(List<String> ids) async {
    if (ids.isEmpty) return;
    final userId = _client.auth.currentUser?.id;
    if (userId == null || userId.isEmpty) return;
    await _client
        .from('notifications')
        .update({'is_read': true})
        .inFilter('id', ids)
        .eq('recipient_id', userId);
  }

  /// Deletes own inbox rows that are already read (RLS scopes by recipient).
  Future<void> deleteReadNotifications(List<String> ids) async {
    if (ids.isEmpty) return;
    final userId = _client.auth.currentUser?.id;
    if (userId == null || userId.isEmpty) return;
    await _client
        .from('notifications')
        .delete()
        .inFilter('id', ids)
        .eq('recipient_id', userId)
        .eq('is_read', true);
  }

  Future<int> pendingApprovalsCount() async {
    final rows = await _client
        .from('profiles')
        .select('id')
        .eq('account_status', 'pending_approval');
    return rows.length;
  }

  /// Join requests waiting for admin approval (`get_pending_users` RPC).
  Future<List<PendingJoinRequest>> loadPendingJoinRequests() async {
    final rows = await _client.rpc('get_pending_users');
    final list = rows is List ? rows : const <dynamic>[];
    return list
        .whereType<Map<String, dynamic>>()
        .map(mapPendingJoinRequest)
        .whereType<PendingJoinRequest>()
        .toList(growable: false);
  }

  Future<void> setAccountStatus({
    required String userId,
    required String status,
  }) async {
    await _client
        .from('profiles')
        .update({'account_status': status})
        .eq('id', userId);
  }

  /// On-shift shunters who have not completed a took pre-check.
  Future<List<MissingTookPrecheck>> loadMissingTookPrechecks() async {
    final rows = await _client.rpc('get_missing_precheck_reminders');
    final list = rows is List ? rows : const <dynamic>[];
    return list
        .whereType<Map<String, dynamic>>()
        .map(mapMissingTookPrecheck)
        .whereType<MissingTookPrecheck>()
        .toList(growable: false);
  }

  /// Bell badge: unread pushes; admins also add join requests + missing took.
  Future<int> loadNotificationBadgeCount({required bool isAdmin}) async {
    final notifications = await loadNotifications();
    final unread = notifications.where((item) => !item.isRead).length;
    if (!isAdmin) return unread;
    final pending = await pendingApprovalsCount();
    final missing = await loadMissingTookPrechecks();
    return unread + pending + missing.length;
  }

  Future<void> trackPageVisit({
    required String userId,
    required String path,
    required String title,
    required String sessionId,
  }) async {
    await _client.from('page_visits').insert(<String, dynamic>{
      'user_id': userId,
      'page_path': path,
      'page_title': title,
      'session_id': sessionId,
      'visited_at': DateTime.now().toUtc().toIso8601String(),
    });
  }

  static ScheduledBreak? mapScheduledBreak(
    Map<String, dynamic> row, {
    Map<String, dynamic>? profile,
    String? fallbackLocation,
  }) {
    final shift = BreakShift.fromDb(row['shift_type']?.toString());
    final id = row['id']?.toString() ?? '';
    final userId = row['user_id']?.toString() ?? '';
    final date = row['date']?.toString() ?? '';
    final start = _timeText(row['break_start_time']);
    if (shift == null ||
        id.isEmpty ||
        userId.isEmpty ||
        date.isEmpty ||
        start.isEmpty) {
      return null;
    }
    return ScheduledBreak(
      id: id,
      userId: userId,
      dateYmd: date,
      startTime: start,
      durationMinutes: (row['break_duration_minutes'] as num?)?.round() ?? 0,
      shift: shift,
      firstName: profile?['first_name']?.toString() ?? '',
      lastName: profile?['last_name']?.toString() ?? '',
      location: row['location']?.toString() ?? fallbackLocation,
      breakType: row['break_type']?.toString(),
    );
  }

  static TodayShiftSummary? mapTodayShift(Map<String, dynamic> row) {
    final date = row['date']?.toString() ?? '';
    final start = _timeText(row['start_time']);
    final end = _timeText(row['end_time']);
    if (date.isEmpty || start.isEmpty || end.isEmpty) return null;
    return TodayShiftSummary(
      dateYmd: date,
      startTime: start,
      endTime: end,
      location: row['location']?.toString() ?? 'Unknown location',
      shiftType: row['shift_type']?.toString() ?? 'shift',
    );
  }

  static MonthlyShunterAward? mapAward(Map<String, dynamic> row) {
    final id = row['id']?.toString() ?? '';
    final month = row['award_month']?.toString() ?? '';
    final period = row['period']?.toString() ?? '';
    final profile = row['profiles'];
    final profileMap = profile is Map<String, dynamic> ? profile : null;
    final winner = [
      profileMap?['first_name']?.toString(),
      profileMap?['last_name']?.toString(),
    ].whereType<String>().where((value) => value.trim().isNotEmpty).join(' ');
    if (id.isEmpty || month.isEmpty || winner.isEmpty) return null;
    return MonthlyShunterAward(
      id: id,
      monthYmd: month,
      period: period,
      winnerName: winner,
    );
  }

  static InductionSection? mapInductionSection(Map<String, dynamic> row) {
    final id = row['id']?.toString() ?? '';
    final title = row['title']?.toString() ?? '';
    if (id.isEmpty || title.isEmpty) return null;
    return InductionSection(
      id: id,
      sortOrder: (row['sort_order'] as num?)?.round() ?? 0,
      title: title,
      body: row['body_markdown']?.toString() ?? '',
    );
  }

  static StageOneNotification? mapNotification(Map<String, dynamic> row) {
    final id = row['id']?.toString() ?? '';
    final title = row['title']?.toString() ?? '';
    final createdAt = DateTime.tryParse(row['created_at']?.toString() ?? '');
    if (id.isEmpty || title.isEmpty || createdAt == null) return null;
    final metadata = row['metadata'] is Map<String, dynamic>
        ? Map<String, dynamic>.from(row['metadata'] as Map<String, dynamic>)
        : <String, dynamic>{};
    return StageOneNotification(
      id: id,
      title: title,
      message: row['message']?.toString() ?? '',
      type: row['type']?.toString() ?? 'info',
      createdAt: createdAt,
      isRead: row['is_read'] == true,
      metadata: metadata,
      shiftDetails: shiftDetailsFromMetadata(metadata),
    );
  }

  static List<NotificationShiftDetail> shiftDetailsFromMetadata(
    Map<String, dynamic> metadata,
  ) {
    final shifts = metadata['shifts'];
    if (shifts is! List) return const [];
    return shifts
        .whereType<Map>()
        .map((raw) {
          final map = Map<String, dynamic>.from(raw);
          final id = map['id']?.toString() ?? '';
          final label = map['label']?.toString().trim().isNotEmpty == true
              ? map['label']!.toString().trim()
              : formatNotificationShiftLabel(map);
          if (label.isEmpty) return null;
          return NotificationShiftDetail(id: id, label: label);
        })
        .whereType<NotificationShiftDetail>()
        .toList(growable: false);
  }

  static NotificationShiftDetail? mapNotificationShiftDetail(
    Map<String, dynamic> row,
  ) {
    final id = row['id']?.toString() ?? '';
    if (id.isEmpty) return null;
    final label = formatNotificationShiftLabel(row);
    if (label.isEmpty) return null;
    return NotificationShiftDetail(id: id, label: label);
  }

  static String formatNotificationShiftLabel(Map<String, dynamic> row) {
    final dateRaw = row['date']?.toString() ?? '';
    final date = RegExp(r'^(\d{4})-(\d{2})-(\d{2})').firstMatch(dateRaw);
    final dateLabel = date == null
        ? dateRaw
        : '${date.group(3)}/${date.group(2)}/${date.group(1)}';
    final location = row['location']?.toString().trim().isNotEmpty == true
        ? row['location']!.toString().trim()
        : 'Unknown';
    final shift = row['shift_type']?.toString().trim().isNotEmpty == true
        ? row['shift_type']!.toString().trim()
        : 'shift';
    final start = _timeText(row['start_time']).isEmpty
        ? '??:??'
        : _timeText(row['start_time']);
    final end = _timeText(row['end_time']).isEmpty
        ? '??:??'
        : _timeText(row['end_time']);
    if (dateLabel.isEmpty) return '';
    return '$dateLabel · $location · $shift · $start-$end';
  }

  static PendingJoinRequest? mapPendingJoinRequest(Map<String, dynamic> row) {
    final id = row['id']?.toString() ?? '';
    if (id.isEmpty) return null;
    return PendingJoinRequest(
      id: id,
      firstName: row['first_name']?.toString() ?? '',
      lastName: row['last_name']?.toString() ?? '',
      email: row['email']?.toString() ?? '',
      createdAt: DateTime.tryParse(row['created_at']?.toString() ?? ''),
    );
  }

  static MissingTookPrecheck? mapMissingTookPrecheck(Map<String, dynamic> row) {
    final userId = row['user_id']?.toString() ?? '';
    final rotaId = row['rota_id']?.toString() ?? '';
    if (userId.isEmpty) return null;
    return MissingTookPrecheck(
      userId: userId,
      rotaId: rotaId,
      firstName: row['first_name']?.toString() ?? '',
      lastName: row['last_name']?.toString() ?? '',
      startTime: _timeText(row['start_time']),
      endTime: _timeText(row['end_time']),
    );
  }

  static String _timeText(dynamic value) {
    final raw = value?.toString() ?? '';
    return raw.length >= 5 ? raw.substring(0, 5) : raw;
  }

  static DateTime _dateTime(String dateYmd, String time) =>
      DateTime.parse('${dateYmd}T${_timeText(time)}:00');
}
