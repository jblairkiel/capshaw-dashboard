// A small congregation's records for the week of Sunday 8 to Saturday 14
// November 2026, and the year before it, for the weekly report tests
// (weeklyReport.test.js and reportPdf.test.js). Every figure the tests expect
// is worked out by hand in those files from the rows written here.
//
// Foreign keys are switched off while seeding so the engagement counts
// (quiz games, verse scores, sign-ups …) can be written as bare rows: the
// report only counts them, it never follows their references.

const WEEK = { start: '2026-11-08', end: '2026-11-14' };

function seedReportData(db) {
  db.pragma('foreign_keys = OFF');
  const run = (sql, ...args) => db.prepare(sql).run(...args).lastInsertRowid;

  // ── Accounts ──
  const user = (name, role, created) => run(
    'INSERT INTO users (provider, provider_id, email, name, role, created_at) VALUES (?,?,?,?,?,?)',
    'google', `${name}-id`, `${name.toLowerCase()}@example.com`, name, role, created,
  );
  const ada = user('Ada', 'admin', '2026-01-01 09:00:00');
  const ben = user('Ben', 'approved', '2026-01-01 09:00:00');
  user('Cal', 'approved', '2026-01-01 09:00:00');
  const dot = user('Dot', 'approved', '2026-11-01 09:00:00');
  user('Eve', 'pending', '2026-01-01 09:00:00');

  // ── Portal visits and page opens ──
  const visit = (u, day, phone, computer) => run('INSERT INTO portal_visits (user_id, day, phone, computer) VALUES (?,?,?,?)', u, day, phone, computer);
  visit(ben, '2026-09-01', 0, 1);
  visit(ada, '2026-10-20', 0, 1);
  visit(ada, '2026-11-08', 1, 0);
  visit(ada, '2026-11-09', 0, 1);
  visit(dot, '2026-11-08', 1, 0);
  visit(dot, '2026-11-10', 1, 0);
  const page = (day, p, u, views) => run('INSERT INTO portal_page_views (day, page, user_id, views) VALUES (?,?,?,?)', day, p, u, views);
  page('2026-11-08', 'visitors', ada, 5);
  page('2026-11-08', 'visitors', dot, 2);
  page('2026-11-09', 'attendance', ada, 3);
  page('2026-11-10', 'some-new-page', dot, 1);

  // ── Changes made ──
  const change = (u, name, area, at) => run('INSERT INTO action_log (user_id, user_name, area, action, created_at) VALUES (?,?,?,?,?)', u, name, area, 'update', at);
  change(ada, 'Ada', 'visitors', '2026-11-09 10:00:00');
  change(ada, 'Ada', 'visitors', '2026-11-10 10:00:00');
  change(ben, 'Ben', 'attendance', '2026-11-11 10:00:00');
  change(null, 'the site', '', '2026-11-12 10:00:00');
  change(ada, 'Ada', 'songs', '2026-03-03 10:00:00');

  // ── Attendance counts ──
  const att = (date, service, count) => run('INSERT INTO attendance (date, service, count) VALUES (?,?,?)', date, service, count);
  att('2026-11-08', 'Sunday AM Worship', 212);
  att('2026-11-08', 'Sunday Bible Study', 150);
  att('2026-11-11', 'Wednesday Bible Study', 90);
  att('2026-11-12', 'Youth Devo', 30);
  att('2026-11-13', 'Sunday AM Worship', 0);     // never counted
  att('2026-10-11', 'Sunday AM Worship', 200);
  att('2026-10-18', 'Sunday AM Worship', 204);
  att('2026-11-01', 'Sunday AM Worship', 196);
  att('2026-01-04', 'Sunday AM Worship', 180);
  att('2025-11-09', 'Sunday AM Worship', 190);   // the same week last year
  att('2025-03-02', 'Sunday AM Worship', 170);
  att('2025-12-07', 'Sunday AM Worship', 999);   // after last year's "to this date"

  // ── Contributions ──
  const gift = (date, amount) => run('INSERT INTO contributions (date, amount) VALUES (?,?)', date, amount);
  gift('2026-11-08', 5000);
  gift('2026-10-11', 4000);
  gift('2026-10-25', 4400);
  gift('2026-01-04', 3500);
  gift('2025-03-01', 3000);
  gift('2025-12-01', 9999);

  // ── Guests ──
  const guest = (name, invited, city, state) => run(
    "INSERT INTO visitors (name, invited_by, city, state, created_at) VALUES (?,?,?,?,'2026-01-01')", name, invited, city, state,
  );
  const visitOf = (v, date, service) => run('INSERT INTO visitor_visits (visitor_id, date, service) VALUES (?,?,?)', v, date, service);
  const jo  = guest('Jo Reed', 'Sam', 'Toney', 'AL');
  const kim = guest('Kim Lee', '', 'Harvest', '');
  const ann = guest('Ann Fox', '', '', '');
  visitOf(jo, '11/08/26', 'Sunday AM Worship');
  visitOf(ann, '2026-11-08', 'Sunday Bible Study');
  visitOf(ann, '2025-06-01', 'Sunday AM Worship');
  visitOf(kim, '2026-10-04', 'Sunday AM Worship');
  visitOf(kim, '2026-11-11', 'Wednesday Bible Study');
  visitOf(kim, 'sometime', 'Sunday AM Worship');   // no date to read

  // ── The member roll call (status 1 counts as present, 4 does not) ──
  const person = name => run('INSERT INTO directory (name) VALUES (?)', name);
  const sam = person('Sam Hill');
  const pat = person('Pat Moss');
  const lou = person('Lou Webb');
  const mark = (p, date, service, status) => run('INSERT INTO member_attendance (person_id, date, service, status_id) VALUES (?,?,?,?)', p, date, service, status);
  mark(sam, '2026-11-08', 'Sunday AM Worship', 1);
  mark(sam, '2026-11-11', 'Wednesday Bible Study', 1);
  mark(pat, '2026-10-18', 'Sunday AM Worship', 1);
  mark(pat, '2026-10-25', 'Sunday AM Worship', 4);
  mark(pat, '2026-11-01', 'Sunday AM Worship', 4);
  mark(pat, '2026-11-08', 'Sunday AM Worship', 4);
  mark(lou, '2026-10-25', 'Sunday AM Worship', 4);
  mark(lou, '2026-11-01', 'Sunday AM Worship', 4);
  mark(lou, '2026-11-08', 'Sunday AM Worship', 4);
  mark(lou, '2026-11-11', 'Wednesday Bible Study', 4);

  // ── Songs ──
  const song = title => run('INSERT INTO songs (title) VALUES (?)', title);
  const grace = song('Amazing Grace');
  const great = song('How Great Thou Art');
  const still = song('Be Still My Soul');
  const songService = (date, service, leader, songs) => {
    const id = run('INSERT INTO song_services (date, service, leader) VALUES (?,?,?)', date, service, leader);
    songs.forEach((s, i) => run('INSERT INTO service_songs (service_id, song_id, position) VALUES (?,?,?)', id, s, i + 1));
  };
  songService('2026-11-08', 'Sunday AM Worship', 'Ray', [grace, great]);
  songService('2026-11-11', 'Wednesday Bible Study', '', [grace]);
  songService('2026-11-12', 'Youth Devo', 'Tom', []);   // no songs: left out
  songService('2026-02-01', 'Sunday AM Worship', 'Tom', [still]);

  // ── Group meetings ──
  const group = (key, name) => run('INSERT INTO church_groups (key, name) VALUES (?,?)', key, name);
  const ya = group('group-1', 'Young Adults');
  const ladies = group('group-2', 'Ladies Class');
  const meeting = (g, title, date, time, status, head) => run(
    'INSERT INTO group_events (group_id, title, event_date, event_time, status, head_count) VALUES (?,?,?,?,?,?)', g, title, date, time, status, head,
  );
  const supper = meeting(ya, 'Supper', '2026-11-10', '18:00', 'published', 12);
  meeting(ladies, 'Tea', '2026-11-13', '', 'published', null);
  meeting(ya, 'Draft thing', '2026-11-12', '', 'draft', 50);
  const springTea = meeting(ladies, 'Spring tea', '2026-04-04', '', 'published', 9);
  meeting(ya, 'Picnic', '2026-06-06', '', 'published', 20);
  const rsvp = (e, response, guests, at) => run(
    'INSERT INTO group_event_rsvps (event_id, person_name, response, guests, responded_at) VALUES (?,?,?,?,?)', e, 'Someone', response, guests, at,
  );
  rsvp(supper, 'yes', 2, '2026-11-09 08:00:00');
  rsvp(supper, 'yes', 0, '2026-11-09 09:00:00');
  rsvp(supper, 'no', 5, '2026-11-09 10:00:00');
  rsvp(springTea, 'yes', 0, '2026-04-01 10:00:00');

  // ── The serving schedule ──
  const job = (month, date, service, j, name) => run('INSERT INTO job_assignments (month, date, service, job, name) VALUES (?,?,?,?,?)', month, date, service, j, name);
  job('November 2026', 'November 8', 'Sunday AM Worship', 'Usher', 'Sam');
  job('November 2026', 'November 8', 'Sunday AM Worship', 'Greeter', '');
  job('November 2026', 'November 11', 'Wednesday Bible Study', 'Prayer', 'sam ');
  job('November 2026', '', 'Sunday AM Worship', 'Undated', 'Pat');
  job('March 2026', 'March 1', 'Sunday AM Worship', 'Usher', 'Pat');

  // ── Guest follow-ups ──
  const fu = (status, outcome, created, completed, def = 'visitor-follow-up') => run(
    'INSERT INTO workflow_instances (definition_id, status, outcome, created_at, completed_at) VALUES (?,?,?,?,?)', def, status, outcome, created, completed,
  );
  fu('active', '', '2026-11-09 10:00:00', null);
  fu('completed', 'reached', '2026-10-01 10:00:00', '2026-11-10 10:00:00');
  fu('completed', 'no-contact', '2026-11-09 11:00:00', '2026-11-12 10:00:00');
  fu('completed', 'reached', '2026-03-01 10:00:00', '2026-03-05 10:00:00');
  fu('completed', 'reached', '2026-11-09 10:00:00', '2026-11-09 12:00:00', 'something-else');

  // ── What members did ──
  const game = (u, finished) => run("INSERT INTO bible_quiz_games (user_id, question_ids, finished_at) VALUES (?, '[]', ?)", u, finished);
  game(ada, '2026-11-09 20:00:00');
  game(ben, '2026-11-10 20:00:00');
  game(ada, null);
  game(ada, '2026-05-01 20:00:00');
  run("INSERT INTO memory_scores (class_id, student_id, stars, scored_on) VALUES (1, 1, 3, '2026-11-10')");
  run("INSERT INTO memory_scores (class_id, student_id, stars, scored_on) VALUES (1, 1, 2, '2026-02-02')");
  run("INSERT INTO signup_entries (list_id, date_id, name, created_at) VALUES (1, 1, 'Sam', '2026-11-09 10:00:00')");
  run("INSERT INTO signup_entries (list_id, date_id, name, created_at) VALUES (1, 1, 'Pat', '2026-07-07 10:00:00')");
  run("INSERT INTO song_requests (song_id, created_at) VALUES (?, '2026-11-09 10:00:00')", grace);
  run("INSERT INTO event_comments (subject_type, subject_id, body, created_at) VALUES ('group-event', ?, 'See you there', '2026-11-09 10:00:00')", supper);
  run("INSERT INTO event_comments (subject_type, subject_id, body, created_at, deleted_at) VALUES ('group-event', ?, 'oops', '2026-11-09 10:00:00', '2026-11-09 11:00:00')", supper);
  run("INSERT INTO memory_practice_days (user_id, day) VALUES (?, '2026-11-09')", ada);
  run("INSERT INTO memory_practice_days (user_id, day) VALUES (?, '2026-11-10')", ada);
  run("INSERT INTO memory_practice_days (user_id, day) VALUES (?, '2026-11-10')", ben);
  run("INSERT INTO mail_outbox (to_email, subject, status, sent_at) VALUES ('a@example.com', 'Hi', 'sent', '2026-11-09 10:00:00')");
  run("INSERT INTO mail_outbox (to_email, subject, status, sent_at) VALUES ('b@example.com', 'Hi', 'sent', '2026-11-10 10:00:00')");
  run("INSERT INTO mail_outbox (to_email, subject, status) VALUES ('c@example.com', 'Hi', 'pending')");

  db.pragma('foreign_keys = ON');
  return { ada, ben, dot };
}

// Every table the fixture writes, emptied, so a test can start again.
const SEEDED_TABLES = [
  'portal_page_views', 'portal_visits', 'action_log', 'attendance', 'contributions', 'visitor_visits', 'visitors',
  'member_attendance', 'directory', 'service_songs', 'song_services', 'song_requests', 'songs', 'group_event_rsvps',
  'event_comments', 'group_events', 'church_groups', 'job_assignments', 'workflow_instances', 'bible_quiz_games',
  'memory_scores', 'signup_entries', 'memory_practice_days', 'mail_outbox', 'users',
];

function clearReportData(db) {
  db.pragma('foreign_keys = OFF');
  for (const t of SEEDED_TABLES) db.prepare(`DELETE FROM "${t}"`).run();
  db.pragma('foreign_keys = ON');
}

module.exports = { WEEK, seedReportData, clearReportData };
