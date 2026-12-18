// The numbers behind both weekly reports (server/lib/weeklyReport.js), read
// from a small hand-made congregation (helpers/reportFixture.js). Each figure
// below is worked out from the fixture's rows, so a change to how the report
// counts shows up here as a wrong number rather than a crash.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const db = require('../db');
const wr = require('../lib/weeklyReport');
const { WEEK, seedReportData, clearReportData } = require('./helpers/reportFixture');

describe('which week', () => {
  test('weekOf is the Sunday-to-Saturday week holding a day', () => {
    expect(wr.weekOf('2026-11-08')).toEqual(WEEK);
    expect(wr.weekOf('2026-11-11')).toEqual(WEEK);
    expect(wr.weekOf('2026-11-14')).toEqual(WEEK);
    expect(wr.weekOf('2027-01-01')).toEqual({ start: '2026-12-27', end: '2027-01-02' });
  });

  test('lastWeek is the week just ended, or this week when today is its Saturday', () => {
    expect(wr.lastWeek('2026-11-14')).toEqual(WEEK);                                        // Saturday
    expect(wr.lastWeek('2026-11-15')).toEqual(WEEK);                                        // Sunday after
    expect(wr.lastWeek('2026-11-18')).toEqual(WEEK);                                        // Wednesday after
    expect(wr.lastWeek('2026-11-13')).toEqual({ start: '2026-11-01', end: '2026-11-07' });  // Friday before
  });

  test('lastWeek with no day given reads the church\'s today', () => {
    const week = wr.lastWeek();
    expect(week.start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Date(`${week.start}T12:00:00Z`).getUTCDay()).toBe(0);
    expect(new Date(`${week.end}T12:00:00Z`).getUTCDay()).toBe(6);
  });

  test('the month and weekday names', () => {
    expect(wr.MONTHS).toHaveLength(12);
    expect(wr.WEEKDAYS[0]).toBe('Sunday');
    expect(wr.WEEKDAYS[6]).toBe('Saturday');
  });
});

describe('with nothing recorded', () => {
  beforeAll(() => clearReportData(db));

  test('every figure is empty or null rather than an error', () => {
    const { week, year } = wr.build({ date: '2026-11-11' });
    expect(week.attendance).toEqual({ services: [], headline: null, total: 0 });
    expect(week.giving).toEqual({ amount: null, avg4: null });
    expect(week.guests).toEqual({ visits: 0, firstTime: 0, returning: 0, list: [] });
    expect(week.roll).toEqual({ rolls: [], rate: null, missing: [] });
    expect(week.serving).toEqual({ jobs: 0, filled: 0, open: [], people: 0 });
    expect(week.followUps).toEqual({ started: 0, reached: 0, unreached: 0, open: 0 });
    expect(week.portal).toMatchObject({
      members: 0, phoneShare: null, accounts: 0, inactive: null, avg4: null,
      weekdays: { days: [0, 0, 0, 0, 0, 0, 0], busiest: null }, pages: [], keepers: [], changes: 0,
    });
    expect(week.days).toHaveLength(7);

    expect(year.attendance.services).toEqual([]);
    expect(year.giving).toMatchObject({ total: 0, average: null, lastYearToDate: null });
    expect(year.guests).toMatchObject({ visits: 0, unique: 0, returnRate: null });
    expect(year.roll.rate).toBeNull();
    expect(year.songs).toEqual({ services: 0, distinct: 0, top: [] });
    expect(year.serving.fillRate).toBeNull();
    expect(year.followUps).toEqual({ finished: 0, reached: 0, rate: null });
    expect(year.portal.weeklyAverage).toBeNull();
    expect(year.portal.since).toBeNull();
  });

  test('a week that ends in the new year is reported as the new year\'s first days', () => {
    const { year } = wr.build({ date: '2026-12-30' });
    expect(year).toMatchObject({ year: 2027, start: '2027-01-01', end: '2027-01-02' });
    expect(year.portal.byMonth.map(m => m.month)).toEqual(['Jan']);
    expect(year.giving.byMonth).toEqual([{ month: 'Jan', amount: 0 }]);
  });

  test('a week ending in late December carries the year\'s months through December', () => {
    const { year } = wr.build({ date: '2026-12-23' });
    expect(year).toMatchObject({ year: 2026, end: '2026-12-26' });
    expect(year.portal.byMonth.map(m => m.month)).toEqual(wr.MONTHS);
    expect(year.guests.byMonth).toHaveLength(12);
  });

  test('build with no date reports on the week just ended', () => {
    const { week } = wr.build();
    expect(week).toMatchObject(wr.lastWeek());
  });
});

describe('the week of 8 November 2026', () => {
  let week, year;
  beforeAll(() => {
    clearReportData(db);
    seedReportData(db);
    ({ week, year } = wr.build({ date: '2026-11-11' }));
  });

  test('covers Sunday to Saturday', () => {
    expect(week.start).toBe(WEEK.start);
    expect(week.end).toBe(WEEK.end);
  });

  describe('attendance', () => {
    test('each service in the church\'s own order, a service it does not list going last', () => {
      expect(week.attendance.services.map(s => s.service))
        .toEqual(['Sunday Bible Study', 'Sunday AM Worship', 'Wednesday Bible Study', 'Youth Devo']);
    });

    test('against the average of the four weeks before (ignoring weeks with no count) and the same week last year', () => {
      expect(week.attendance.services.find(s => s.service === 'Sunday AM Worship'))
        .toEqual({ service: 'Sunday AM Worship', count: 212, avg4: 200, lastYear: 190 });
      expect(week.attendance.services.find(s => s.service === 'Sunday Bible Study'))
        .toEqual({ service: 'Sunday Bible Study', count: 150, avg4: null, lastYear: null });
    });

    test('the headline is the best-attended service, and the total adds them all; a zero count is not a service', () => {
      expect(week.attendance.headline.service).toBe('Sunday AM Worship');
      expect(week.attendance.total).toBe(212 + 150 + 90 + 30);
    });
  });

  test('giving this week against the average of the weeks before that had a gift', () => {
    expect(week.giving).toEqual({ amount: 5000, avg4: 4200 });
  });

  test('guests, in date order, each first-time or returning, with where they are from', () => {
    expect(week.guests).toMatchObject({ visits: 3, firstTime: 1, returning: 2 });
    expect(week.guests.list).toEqual([
      { name: 'Jo Reed', date: '2026-11-08', service: 'Sunday AM Worship', invitedBy: 'Sam', place: 'Toney, AL', firstTime: true },
      { name: 'Ann Fox', date: '2026-11-08', service: 'Sunday Bible Study', invitedBy: '', place: '', firstTime: false },
      { name: 'Kim Lee', date: '2026-11-11', service: 'Wednesday Bible Study', invitedBy: '', place: 'Harvest', firstTime: false },
    ]);
  });

  test('the roll call: each service taken, the rate, and who has missed three or more in a row', () => {
    expect(week.roll.rolls).toEqual([
      { date: '2026-11-08', service: 'Sunday AM Worship', present: 1, marked: 3 },
      { date: '2026-11-11', service: 'Wednesday Bible Study', present: 1, marked: 2 },
    ]);
    expect(week.roll.rate).toBe(40);
    expect(week.roll.missing).toEqual([
      { name: 'Lou Webb', missed: 4, lastPresent: null },
      { name: 'Pat Moss', missed: 3, lastPresent: '2026-10-18' },
    ]);
  });

  test('songs sung, in order, leaving out a service with no songs', () => {
    expect(week.songs.map(s => [s.iso, s.leader, s.songs])).toEqual([
      ['2026-11-08', 'Ray', ['Amazing Grace', 'How Great Thou Art']],
      ['2026-11-11', '', ['Amazing Grace']],
    ]);
  });

  test('published group meetings, with those who said yes and the guests they bring', () => {
    expect(week.meetings).toEqual([
      { group: 'Young Adults', title: 'Supper', date: '2026-11-10', time: '18:00', headCount: 12, rsvpYes: 4 },
      { group: 'Ladies Class', title: 'Tea', date: '2026-11-13', time: '', headCount: null, rsvpYes: 0 },
    ]);
  });

  test('serving: jobs on the schedule, the open ones, and how many different men', () => {
    expect(week.serving).toEqual({
      jobs: 3, filled: 2, people: 1,
      open: [{ date: '2026-11-08', service: 'Sunday AM Worship', job: 'Greeter' }],
    });
  });

  test('guest follow-ups started, reached and not reached this week, and still open', () => {
    expect(week.followUps).toEqual({ started: 2, reached: 1, unreached: 1, open: 1 });
  });

  test('what members did in Bible class and sign-ups', () => {
    expect(week.engagement).toEqual({ quizGames: 2, quizPlayers: 2, versesScored: 1, signups: 1 });
  });

  test('a day at a time', () => {
    expect(week.days.map(d => d.weekday)).toEqual(wr.WEEKDAYS);
    expect(week.days[0]).toEqual({
      date: '2026-11-08', weekday: 'Sunday',
      attendance: [{ service: 'Sunday Bible Study', count: 150 }, { service: 'Sunday AM Worship', count: 212 }],
      guests: 2, meetings: [],
    });
    expect(week.days[2].meetings).toEqual(['Supper']);
    expect(week.days[3].guests).toBe(1);
  });

  describe('the portal', () => {
    test('members who used it, on a phone and on a computer, out of every account', () => {
      expect(week.portal).toMatchObject({ members: 2, onPhone: 2, onComputer: 1, phoneShare: 100, accounts: 4 });
    });

    test('inactive members: approved accounts older than 30 days with no visit in 30 days, longest gone first', () => {
      // Dot's account is too new to count, Eve is not approved, Ada was here this week.
      expect(week.portal.inactive).toEqual([{ name: 'Cal', lastVisit: null }, { name: 'Ben', lastVisit: '2026-09-01' }]);
    });

    test('the busiest weekday, pages opened, and the four weeks before', () => {
      expect(week.portal.weekdays).toEqual({ days: [2, 1, 1, 0, 0, 0, 0], busiest: 0 });
      expect(week.portal.pages).toEqual([
        { page: 'visitors', label: 'Guests', views: 7, people: 2 },
        { page: 'attendance', label: 'Attendance', views: 3, people: 1 },
        { page: 'some-new-page', label: 'Some new page', views: 1, people: 1 },
      ]);
      expect(week.portal.pageViews).toBe(11);
      expect(week.portal.avg4).toBe(0.3);
      expect(week.portal.trend).toEqual([0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 2]);
    });

    test('changes made, by area (a change outside any area is "Elsewhere") and by whom', () => {
      expect(week.portal.changes).toBe(4);
      expect(week.portal.changedBy).toBe(2);
      expect(week.portal.changesByArea[0]).toEqual({ area: 'visitors', label: 'Guest Tracker', changes: 2 });
      expect(week.portal.changesByArea).toEqual(expect.arrayContaining([
        { area: '', label: 'Elsewhere', changes: 1 },
        { area: 'attendance', label: 'Attendance', changes: 1 },
      ]));
      // A change the site made itself has nobody behind it.
      expect(week.portal.keepers).toEqual([{ name: 'Ada', changes: 2, areas: 1 }, { name: 'Ben', changes: 1, areas: 1 }]);
    });

    test('what members did, leaving out a deleted comment, an unfinished game and unsent mail', () => {
      expect(week.portal.did).toEqual({ rsvps: 3, signups: 1, songRequests: 1, comments: 1, quizGames: 2, versePracticers: 2, emails: 2 });
    });

    test('each day\'s members and pages opened', () => {
      expect(week.portal.daily[0]).toEqual({ date: '2026-11-08', weekday: 'Sunday', members: 2, phone: 2, computer: 0, opens: 7 });
      expect(week.portal.daily[1]).toEqual({ date: '2026-11-09', weekday: 'Monday', members: 1, phone: 0, computer: 1, opens: 3 });
    });
  });

  describe('the year so far', () => {
    test('runs from 1 January to the week\'s Saturday', () => {
      expect(year).toMatchObject({ start: '2026-01-01', end: '2026-11-14', year: 2026 });
      // The first Sunday on or after 1 January is the 4th.
      expect(year.attendance.weeks[0].start).toBe('2026-01-04');
      expect(year.attendance.weeks.at(-1).start).toBe('2026-11-08');
    });

    test('each service\'s average, high and low, against last year to the same date', () => {
      expect(year.attendance.services.find(s => s.service === 'Sunday AM Worship'))
        .toEqual({ service: 'Sunday AM Worship', average: 198.4, high: 212, low: 180, services: 5, lastYear: 180 });
      expect(year.attendance.serviceNames).toEqual(['Sunday Bible Study', 'Sunday AM Worship', 'Wednesday Bible Study', 'Youth Devo']);
    });

    test('giving: the total, the running total each week, by month, and last year to this date', () => {
      expect(year.giving).toMatchObject({ total: 16900, average: 4225, lastYearToDate: 3000 });
      expect(year.giving.weeks.at(-1)).toEqual({ start: '2026-11-08', amount: 5000, running: 16900 });
      expect(year.giving.byMonth.map(m => m.amount)).toEqual([3500, 0, 0, 0, 0, 0, 0, 0, 0, 8400, 5000]);
    });

    test('guests: visits, different people, first-timers, and how many came back', () => {
      expect(year.guests).toMatchObject({ visits: 4, unique: 3, firstTime: 2, cameBack: 1, returnRate: 33.3 });
      expect(year.guests.byMonth[9]).toEqual({ month: 'Oct', firstTime: 1, returning: 0 });
      expect(year.guests.byMonth[10]).toEqual({ month: 'Nov', firstTime: 1, returning: 2 });
    });

    test('the roll call by month', () => {
      expect(year.roll.rate).toBe(30);
      expect(year.roll.byMonth.slice(8)).toEqual([
        { month: 'Sep', rate: null }, { month: 'Oct', rate: 33.3 }, { month: 'Nov', rate: 28.6 },
      ]);
    });

    test('the most-sung songs, ties alphabetical', () => {
      expect(year.songs).toEqual({
        services: 3, distinct: 3,
        top: [{ title: 'Amazing Grace', count: 2 }, { title: 'Be Still My Soul', count: 1 }, { title: 'How Great Thou Art', count: 1 }],
      });
    });

    test('group meetings by group, ties alphabetical', () => {
      expect(year.groups).toEqual({
        meetings: 4, people: 41,
        byGroup: [{ group: 'Ladies Class', meetings: 2, people: 9 }, { group: 'Young Adults', meetings: 2, people: 32 }],
      });
    });

    test('serving, follow-ups and engagement', () => {
      expect(year.serving).toEqual({ jobs: 4, filled: 3, people: 2, fillRate: 75 });
      expect(year.followUps).toEqual({ finished: 3, reached: 2, rate: 66.7 });
      expect(year.engagement).toEqual({ quizGames: 3, quizPlayers: 2, versesScored: 2, signups: 2 });
    });

    test('the portal: weekly average over weeks anybody came, since when, and month by month', () => {
      expect(year.portal.members).toBe(3);
      expect(year.portal.weeklyAverage).toBe(1.3);
      expect(year.portal.since).toBe('2026-09-01');
      expect(year.portal.weekdays.busiest).toBe(2);
      expect(year.portal.byMonth).toHaveLength(11);
      expect(year.portal.byMonth[2]).toEqual({ month: 'Mar', members: 0, visits: 0, opens: 0, changes: 1 });
      expect(year.portal.byMonth[10]).toEqual({ month: 'Nov', members: 2, visits: 4, opens: 11, changes: 4 });
      expect(year.portal.keepers[0]).toEqual({ name: 'Ada', changes: 3, areas: 2 });
    });
  });

  test('weekReport and yearReport can be called on their own', () => {
    expect(wr.weekReport(WEEK).attendance.total).toBe(482);
    expect(wr.yearReport(WEEK).giving.total).toBe(16900);
  });

  test('open serving jobs are listed by date whatever order they were written in', () => {
    const ins = db.prepare("INSERT INTO job_assignments (month, date, service, job, name) VALUES ('November 2026', ?, 'Wednesday Bible Study', ?, '')");
    const a = ins.run('November 11', 'Song leader').lastInsertRowid;
    const b = ins.run('November 9', 'Lord\'s Supper').lastInsertRowid;
    const { serving } = wr.weekReport(WEEK);
    expect(serving.open.map(j => [j.date, j.job])).toEqual([
      ['2026-11-08', 'Greeter'], ['2026-11-09', 'Lord\'s Supper'], ['2026-11-11', 'Song leader'],
    ]);
    expect(serving).toMatchObject({ jobs: 5, filled: 2 });
    db.prepare('DELETE FROM job_assignments WHERE id IN (?, ?)').run(a, b);
  });

  test('a keeper whose account has gone is still counted, under the name the log kept', () => {
    db.pragma('foreign_keys = OFF');
    db.prepare("INSERT INTO action_log (user_id, user_name, area, action, created_at) VALUES (9999, 'Former Member', 'songs', 'update', '2026-11-13 10:00:00')").run();
    db.prepare("INSERT INTO action_log (user_id, user_name, area, action, created_at) VALUES (9998, '', 'songs', 'update', '2026-11-13 10:00:00')").run();
    db.pragma('foreign_keys = ON');
    const keepers = wr.weekReport(WEEK).portal.keepers;
    expect(keepers).toEqual(expect.arrayContaining([
      { name: 'Former Member', changes: 1, areas: 1 },
      { name: 'A member', changes: 1, areas: 1 },
    ]));
    db.prepare('DELETE FROM action_log WHERE user_id IN (9998, 9999)').run();
  });
});
