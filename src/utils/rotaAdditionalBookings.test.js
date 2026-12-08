import {
  assignmentSlotKey,
  buildAdditionalBookingsEmail,
  buildMailtoHref,
  collectCcEmails,
  countAdditionalPeople,
  ccAgencyIdsExcludingDirectRecipients,
  defaultCcAgencyIds,
  diffAddedSlots,
  EMAIL_SIGN_OFF,
  findDefaultCcAgency,
  formatShiftClock,
  formatWeekRangeLabel,
  groupAddedSlotsByAgency,
  isDefaultCcAgencyName,
  isMailtoTooLong,
  parseAgencyEmails,
  resolveCcAgencies,
} from './rotaAdditionalBookings';

describe('formatShiftClock', () => {
  test('strips seconds from Postgres time', () => {
    expect(formatShiftClock('07:00:00')).toBe('07:00');
    expect(formatShiftClock('15:30:00')).toBe('15:30');
    expect(formatShiftClock('7:05:09')).toBe('07:05');
  });

  test('keeps HH:mm unchanged', () => {
    expect(formatShiftClock('07:00')).toBe('07:00');
    expect(formatShiftClock('23:45')).toBe('23:45');
  });

  test('handles empty values', () => {
    expect(formatShiftClock('')).toBe('');
    expect(formatShiftClock(null)).toBe('');
    expect(formatShiftClock(undefined)).toBe('');
  });
});

describe('assignmentSlotKey', () => {
  test('normalizes time and date so 07:00:00 matches 07:00', () => {
    const a = assignmentSlotKey({
      user_id: 'u1',
      date: '2026-08-29T00:00:00.000Z',
      start_time: '07:00:00',
      end_time: '15:00:00',
      location: 'Yard A',
    });
    const b = assignmentSlotKey({
      user_id: 'u1',
      date: '2026-08-29',
      start_time: '07:00',
      end_time: '15:00',
      location: 'Yard A',
    });
    expect(a).toBe(b);
  });
});

const janeWed = {
  user_id: 'jane',
  first_name: 'Jane',
  last_name: 'Doe',
  date: '2026-08-26',
  start_time: '07:00:00',
  end_time: '15:00:00',
  location: 'Dagenham',
  shift_type: 'day',
  agency_id: 'ag-1',
  agency_name: 'Agency One',
  agency_email: 'one@agency.test',
};

const janeFri = {
  ...janeWed,
  date: '2026-08-28',
  start_time: '17:00:00',
  end_time: '07:00:00',
  shift_type: 'night',
};

const johnNew = {
  user_id: 'john',
  first_name: 'John',
  last_name: 'Smith',
  date: '2026-08-27',
  start_time: '07:00:00',
  end_time: '15:00:00',
  location: 'Dagenham',
  shift_type: 'day',
  agency_id: 'ag-1',
  agency_name: 'Agency One',
  agency_email: 'one@agency.test',
};

describe('diffAddedSlots', () => {
  const sentAt = '2026-08-22T06:00:00.000Z';

  test('legacy snapshot shape still filters by assignment key', () => {
    const added = diffAddedSlots([janeWed, janeFri], [janeWed]);
    expect(added).toHaveLength(1);
    expect(added[0].date).toBe('2026-08-28');
  });

  test('returns empty when there is no send timestamp', () => {
    expect(diffAddedSlots([{ ...janeFri, assigned_at: '2026-08-22T09:00:00.000Z' }], {})).toEqual([]);
  });

  test('keeps only slots assigned after time zero', () => {
    const before = { ...janeWed, assigned_at: '2026-08-22T05:00:00.000Z' };
    const after = { ...janeFri, assigned_at: '2026-08-22T09:00:00.000Z' };
    const added = diffAddedSlots([before, after], { sentAt });
    expect(added).toHaveLength(1);
    expect(added[0].date).toBe('2026-08-28');
  });

  test('excludes acked slots even when assigned after time zero', () => {
    const sat = {
      ...janeWed,
      date: '2026-08-22',
      assigned_at: '2026-08-22T09:00:00.000Z',
    };
    const mon = {
      ...janeWed,
      date: '2026-08-24',
      assigned_at: '2026-08-24T08:00:00.000Z',
    };
    const added = diffAddedSlots([sat, mon], {
      sentAt,
      ackKeys: [assignmentSlotKey(sat)],
    });
    expect(added.map((s) => s.date)).toEqual(['2026-08-24']);
  });

  test('returns a fully new person after time zero', () => {
    const prior = { ...janeWed, assigned_at: '2026-08-22T05:00:00.000Z' };
    const newbie = { ...johnNew, assigned_at: '2026-08-22T10:00:00.000Z' };
    const added = diffAddedSlots([prior, newbie], { sentAt });
    expect(added.map((s) => s.user_id)).toEqual(['john']);
  });
});

describe('groupAddedSlotsByAgency', () => {
  test('marks extra shifts vs new bookings and sorts chronologically', () => {
    const added = [janeFri, johnNew];
    const groups = groupAddedSlotsByAgency(added, [janeWed]);
    expect(groups).toHaveLength(1);
    expect(groups[0].people).toHaveLength(2);

    const jane = groups[0].people.find((p) => p.userId === 'jane');
    const john = groups[0].people.find((p) => p.userId === 'john');
    expect(jane.kind).toBe('extra');
    expect(john.kind).toBe('new');
    expect(jane.shifts[0].start_time).toBe('17:00');
  });

  test('puts people without an agency in No agency', () => {
    const orphan = { ...johnNew, agency_id: null, agency_name: '', agency_email: '' };
    const groups = groupAddedSlotsByAgency([orphan], []);
    expect(groups[0].agencyId).toBeNull();
    expect(groups[0].agencyName).toBe('No agency');
    expect(countAdditionalPeople(groups)).toBe(1);
  });

  test('collapses identical Thursday slots to one shift line', () => {
    const thursday = {
      user_id: 'marc',
      first_name: 'Marc',
      last_name: 'Lygo',
      date: '2026-08-27',
      start_time: '17:45:00',
      end_time: '06:00:00',
      location: 'Rugby',
      shift_type: 'night',
      agency_id: 'ag-hg',
      agency_name: 'H&G',
      agency_email: 'ravi.dass@h-grecruitment.com',
    };
    const stamped = {
      ...thursday,
      assigned_at: '2026-08-22T10:00:00.000Z',
    };
    const added = diffAddedSlots(
      [stamped, { ...stamped }, stamped],
      { sentAt: '2026-08-22T06:00:00.000Z' },
    );
    expect(added).toHaveLength(1);
    const groups = groupAddedSlotsByAgency([thursday, { ...thursday }], []);
    expect(groups[0].people[0].shifts).toHaveLength(1);
    expect(groups[0].people[0].shifts[0]).toMatchObject({
      date: '2026-08-27',
      start_time: '17:45',
      end_time: '06:00',
      location: 'Rugby',
    });
  });
});

describe('additional booking email', () => {
  test('uses shunter names in subject and omits week range', () => {
    const groups = groupAddedSlotsByAgency([janeFri, johnNew], [janeWed]);
    const { subject, body } = buildAdditionalBookingsEmail({
      weekStartIso: '2026-08-22',
      people: groups[0].people,
    });
    expect(subject).not.toContain('Shunter needed');
    expect(subject).toContain('John Smith');
    expect(subject).toContain('Jane Doe');
    expect(formatWeekRangeLabel('2026-08-22')).toBe('22/08/2026 - 28/08/2026');
    expect(body).toContain(EMAIL_SIGN_OFF);
    expect(body).toContain('Thank you.');
    expect(body).toContain('as shunters for:');
    expect(body).not.toContain('for the week');
    expect(body).not.toContain('Keith Thomas');
    expect(body).toContain('17:00-07:00');
    expect(body).not.toMatch(/\d{2}:\d{2}:\d{2}/);
    expect(body).toContain('John Smith:');
    expect(body).toContain('Jane Doe:');
    expect(body).not.toContain('(new booking)');
    expect(body).not.toContain('(extra shifts)');
  });

  test('single shunter subject and no duplicated name above shifts', () => {
    const { subject, body } = buildAdditionalBookingsEmail({
      people: [{
        name: 'Klodian Ago',
        kind: 'extra',
        shifts: [{
          date: '2026-11-10',
          shift_type: 'night',
          start_time: '17:00',
          end_time: '05:15',
          location: 'Rugby',
        }],
      }],
    });
    expect(subject).toBe('Klodian Ago');
    expect(body).toContain('Please book Klodian Ago as shunter for:');
    expect(body).toContain('- Tuesday 10/11/2026, Night, 17:00-05:15, Rugby');
    expect(body).not.toMatch(/as shunter for:\n\nKlodian Ago\n/);
  });

  test('parses multiple agency emails', () => {
    expect(parseAgencyEmails('a@x.test, b@x.test;\nc@x.test')).toEqual([
      'a@x.test',
      'b@x.test',
      'c@x.test',
    ]);
  });

  test('parses space-separated and Name <email> agency emails', () => {
    expect(parseAgencyEmails('a@x.test b@x.test')).toEqual([
      'a@x.test',
      'b@x.test',
    ]);
    expect(
      parseAgencyEmails('Alice Smith <alice@staffline.test> bob@other.test'),
    ).toEqual(['alice@staffline.test', 'bob@other.test']);
    expect(
      parseAgencyEmails('Alice <a@x.test>, Bob <b@x.test>; c@x.test'),
    ).toEqual(['a@x.test', 'b@x.test', 'c@x.test']);
  });

  test('dedupes agency emails case-insensitively', () => {
    expect(parseAgencyEmails('A@x.test a@x.test, A@X.test')).toEqual([
      'A@x.test',
    ]);
  });

  test('mailto length helper', () => {
    const href = buildMailtoHref({
      emails: ['one@agency.test'],
      subject: 'Hi',
      body: 'x'.repeat(1900),
    });
    expect(isMailtoTooLong(href, 'x'.repeat(1900))).toBe(true);
    expect(isMailtoTooLong('mailto:a@b.c?subject=Hi&body=ok', 'ok')).toBe(false);
  });

  test('mailto includes cc and skips addresses already in To', () => {
    const href = buildMailtoHref({
      emails: ['to@agency.test'],
      ccEmails: ['cc@agency.test', 'to@agency.test'],
      subject: 'Hi',
      body: 'Body',
    });
    expect(href).toContain('mailto:to@agency.test?');
    expect(href).toContain(`cc=${encodeURIComponent('cc@agency.test')}`);
    expect(href).not.toMatch(/cc=[^&]*to%40agency\.test/);
  });
});

describe('default CC agency helpers', () => {
  const agencies = [
    { id: 'hng', name: 'H&G', email: 'ravi@hng.test' },
    {
      id: 'own',
      name: 'Evri',
      email: 'tide@end.test\nadine@own.test',
    },
    { id: 'dead', name: 'Evri', email: '', is_active: false },
    { id: 'legacy', name: 'Evri4you', email: 'legacy@own.test' },
  ];

  test('matches Evri only', () => {
    expect(isDefaultCcAgencyName('Evri')).toBe(true);
    expect(isDefaultCcAgencyName('evri')).toBe(true);
    expect(isDefaultCcAgencyName('Evri4you')).toBe(false);
    expect(isDefaultCcAgencyName('Every4You')).toBe(false);
    expect(isDefaultCcAgencyName('Every')).toBe(false);
    expect(isDefaultCcAgencyName('H&G')).toBe(false);
  });

  test('finds active own agency with email', () => {
    expect(findDefaultCcAgency(agencies)).toEqual({
      id: 'own',
      name: 'Evri',
      email: 'tide@end.test\nadine@own.test',
    });
  });

  test('defaultCcAgencyIds excludes primary To', () => {
    expect(defaultCcAgencyIds(agencies)).toEqual(['own']);
    expect(defaultCcAgencyIds(agencies, { excludeAgencyIds: ['own'] })).toEqual([]);
  });

  test('drops CC ids that are already direct recipients', () => {
    expect(ccAgencyIdsExcludingDirectRecipients(['own', 'hng'], ['own'])).toEqual(['hng']);
    expect(ccAgencyIdsExcludingDirectRecipients(['own', 'hng'], ['own', 'hng'])).toEqual([]);
    expect(ccAgencyIdsExcludingDirectRecipients(['own'], [])).toEqual(['own']);
  });

  test('resolveCcAgencies and collectCcEmails skip To overlap', () => {
    const resolved = resolveCcAgencies(agencies, ['own', 'hng'], {
      excludeAgencyIds: ['hng'],
    });
    expect(resolved).toEqual([
      {
        id: 'own',
        name: 'Evri',
        email: 'tide@end.test\nadine@own.test',
      },
    ]);
    expect(
      collectCcEmails(resolved, ['tide@end.test', 'other@x.test']),
    ).toEqual(['adine@own.test']);
  });
});
