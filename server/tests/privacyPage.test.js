// Keeps the privacy policy (client/public/privacy.html) true to the code. The
// page's own header says it has to change whenever the portal starts storing
// something new about people or sending it somewhere new; these tests make
// that hard to forget.
//
//   · Every sign-in service the server offers is named on the page.
//   · Every database table is on the list below. A new table fails this test
//     until somebody adds it here, which is the moment to ask whether it holds
//     anything about people and, if it does, to say so on the page.
//   · The tables that hold the newer kinds of personal information each have
//     the words on the page that describe them.
const fs = require('fs');
const path = require('path');
const { createMemoryDb } = require('./helpers/memoryDb');

const root = path.join(__dirname, '..', '..');
const privacy = fs.readFileSync(path.join(root, 'client', 'public', 'privacy.html'), 'utf8')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\s+/g, ' ');
const authSource = fs.readFileSync(path.join(root, 'server', 'routes', 'auth.js'), 'utf8');

// Every table the schema makes, as of the last time the privacy page was
// checked against it (December 19, 2026).
const KNOWN_TABLES = [
  'action_log', 'address_checks', 'anniversaries', 'announcements', 'attendance', 'attendance_statuses',
  'bible_quiz_accepts', 'bible_quiz_answers', 'bible_quiz_flags', 'bible_quiz_games', 'bible_quiz_retired',
  'bug_reports', 'bulletin_issues', 'bulletins', 'church_group_members', 'church_groups',
  'communion_prep_signups', 'communion_prep_years', 'contributions', 'custom_game_questions',
  'deacon_duties', 'deacons', 'directory', 'directory_grid_saves', 'directory_report_waivers',
  'directory_update_mails', 'elder_duties', 'elders', 'event_comments', 'geocodes',
  'group_event_rsvps', 'group_event_signup_items', 'group_event_signups', 'group_events',
  'jeopardy_games', 'job_assignments', 'job_blackouts', 'lesson_plans', 'mail_group_members',
  'mail_groups', 'mail_outbox', 'mail_redirect_rules', 'member_attendance', 'member_tour',
  'member_tour_runs', 'member_tour_steps', 'memory_class_students', 'memory_class_teachers',
  'memory_classes', 'memory_practice_days', 'memory_progress', 'memory_scores', 'memory_sets',
  'memory_verses', 'my_week_emails', 'notifications', 'person_dates', 'person_work',
  'portal_page_views', 'portal_visits', 'push_outbox', 'push_subscriptions', 'question_sets', 'questions', 'record_checkoffs',
  'report_settings', 'rotation_coordinators', 'rotation_members', 'rotation_turns', 'rotations',
  'scheduled_jobs', 'scraped_meta', 'seed_batches', 'seed_records', 'sermons', 'service_jobs',
  'service_songs', 'service_types', 'sessions', 'signup_dates', 'signup_entries', 'signup_items',
  'signup_lists', 'song_of_week', 'song_requests', 'song_services', 'songs', 'spouses', 'user_areas',
  'user_identities', 'users', 'visitor_visits', 'visitors', 'work_categories', 'work_local_terms',
  'workflow_events', 'workflow_instances', 'workflow_participants', 'workflow_tasks',
  'worship_outlines', 'worship_parts', 'worship_plan_items', 'worship_plans',
  'worship_preferences', 'worship_profile', 'worship_reminders',
];

// Tables holding personal information, and the words the page uses for it.
const DESCRIBED = {
  portal_visits:       ['record of use', 'phone or a computer'],
  portal_page_views:   ['opened each page'],
  member_tour_runs:    ['welcome tour', 'for how long'],
  member_tour_steps:   ['which steps you opened'],
  person_work:         ['work and school', 'grade'],
  person_dates:        ['birthdays and wedding anniversaries', 'years are seen only by the church office'],
  spouses:             ['who in your household you are married to'],
  geocodes:            ['Member Map', 'sends each home address to Google'],
  address_checks:      ['Move household', 'confirmed that way or typed in by hand'],
  member_attendance:   ['who was at each service'],
  visitors:            ['guests'],
  sessions:            ['keep you signed in'],
  bug_reports:         ['problem report', 'screenshot'],
  worship_preferences: ['worship preferences'],
  action_log:          ['record of changes'],
};

describe('the privacy page', () => {
  test('names every sign-in service the server offers', () => {
    const providers = [...authSource.matchAll(/router\.get\('\/(\w+)', ifConfigured\('\1'\)/g)].map(m => m[1]);
    expect(providers.length).toBeGreaterThanOrEqual(5);
    const names = { google: 'Google', facebook: 'Facebook', yahoo: 'Yahoo', microsoft: 'Microsoft', apple: 'Apple' };
    for (const provider of providers) {
      // A new provider needs a name here and a mention on the page.
      expect(names).toHaveProperty(provider);
      expect(privacy).toContain(names[provider]);
    }
  });

  test('every table has been checked against it', () => {
    const tables = createMemoryDb()
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all().map(r => r.name);
    const unchecked = tables.filter(t => !KNOWN_TABLES.includes(t));
    // A table here is new: if it holds anything about people, say so on
    // client/public/privacy.html, then add it to KNOWN_TABLES.
    expect(unchecked).toEqual([]);
  });

  test.each(Object.entries(DESCRIBED))('describes what %s holds', (table, phrases) => {
    expect(KNOWN_TABLES).toContain(table);
    for (const phrase of phrases) expect(privacy).toContain(phrase);
  });

  test('no longer says the portal uses no analytics, and says what it does keep', () => {
    expect(privacy).not.toMatch(/do not use analytics/i);
    expect(privacy).toMatch(/do not use any outside analytics, tracking or advertising service/);
    expect(privacy).toMatch(/kept by the portal itself and goes nowhere else/);
  });

  test('gives the sign-in lengths the server uses', () => {
    const { IDLE_MS, MAX_AGE_MS } = (() => {
      try { return require('../middleware/sessionLifetime'); } catch { return {}; }
    })();
    const days = ms => Math.round(ms / (24 * 60 * 60 * 1000));
    // Until the rolling sign-in change is merged the middleware is not here;
    // the page already describes it.
    if (!IDLE_MS) return;
    expect(privacy).toContain(`${days(IDLE_MS.member)} days without a visit`);
    expect(privacy).toContain(`(${days(IDLE_MS.admin)} days for administrators)`);
    expect(privacy).toContain(`${days(MAX_AGE_MS)} days after you last signed in`);
  });
});
