require('dotenv').config();

const { createApp } = require('./app');
const { runUpdate, readData } = require('./routes/scraper');

const PORT = process.env.PORT || 3001;

const app = createApp();

const SCRAPE_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours
const MAIL_SWEEP_MS     = 5 * 60 * 1000;      // 5 minutes
const REMINDER_TICK_MS  = 15 * 60 * 1000;     // 15 minutes
const PUSH_SWEEP_MS     = 30 * 1000;          // 30 seconds

const { validateDefinitions } = require('./workflows/definitions');
for (const problem of validateDefinitions()) console.error('[workflows] definition problem:', problem);

app.listen(PORT, () => {
  console.log(`Capshaw Dashboard API running on http://localhost:${PORT}`);

  // Run immediately on start if no data exists, then every 4 hours
  if (!readData()) {
    console.log('[scraper] No cached data — running initial scrape…');
    runUpdate().catch(err => console.error('[scraper] Initial scrape failed:', err.message));
  }

  setInterval(() => {
    console.log('[scraper] Scheduled 4-hour scrape starting…');
    runUpdate().catch(err => console.error('[scraper] Scheduled scrape failed:', err.message));
  }, SCRAPE_INTERVAL_MS);

  // Anything queued while the mail server was unreachable goes out here.
  const mailer = require('./mail/mailer');
  const interrupted = mailer.recoverInterrupted();
  if (interrupted) console.log(`[mail] ${interrupted} message(s) were mid-send when the server stopped; marked failed, not resent`);
  if (mailer.isRedirecting()) {
    console.log(`[mail] TEST MODE — all mail is redirected to ${mailer.config().redirectTo}`);
  }
  setInterval(() => {
    mailer.drainOutbox().catch(err => console.error('[mail] sweep failed:', err.message));
  }, MAIL_SWEEP_MS);

  // The Monday records reminder. It keeps its own note of which week it last
  // sent for, so ticking often — and once on start, in case the server was
  // down on Monday — never sends it twice.
  const recordsReminder = require('./mail/records');
  const remind = () => {
    try {
      const result = recordsReminder.tick();
      if (result) console.log(`[records] reminder: ${result.missing} missing, sent to ${result.sent.length}`);
    } catch (err) { console.error('[records] reminder failed:', err.message); }
  };
  remind();
  setInterval(remind, REMINDER_TICK_MS);

  // The song leader's reminders, four days and one day before each service.
  // Each is claimed before it is sent (worship_reminders), so ticking often is
  // safe and a restart sends nothing twice.
  const leaderReminders = require('./mail/worshipReminders');
  const remindLeaders = () => {
    try {
      for (const r of leaderReminders.tick()) console.log(`[worship] ${r.kind} reminder to ${r.leader} for ${r.service} on ${r.date}`);
    } catch (err) { console.error('[worship] song leader reminder failed:', err.message); }
  };
  remindLeaders();
  setInterval(remindLeaders, REMINDER_TICK_MS);

  // A week before the month somebody signed up to prepare communion. Each is
  // claimed on its sign-up before it is sent, so ticking often is safe.
  const communionReminders = require('./mail/communionPrep');
  const remindCommunion = () => {
    try {
      for (const r of communionReminders.tick()) console.log(`[communion-prep] reminder to ${r.name} for ${r.month}/${r.year}`);
    } catch (err) { console.error('[communion-prep] reminder failed:', err.message); }
  };
  remindCommunion();
  setInterval(remindCommunion, REMINDER_TICK_MS);

  // The weekly reports, on the day and at the time an admin set for each.
  // Each is claimed against the moment it was due, so ticking often is safe.
  const weeklyReports = require('./mail/weeklyReports');
  const sendReports = () => {
    try {
      for (const r of weeklyReports.tick()) console.log(`[reports] ${r.kind} for the week of ${r.week} sent to ${r.sent}`);
    } catch (err) { console.error('[reports] weekly report failed:', err.message); }
  };
  sendReports();
  setInterval(sendReports, REMINDER_TICK_MS);

  // A week before somebody's dated turn on a rotation. Claimed on the turn
  // before it is sent, so ticking often is safe.
  const rotationReminders = require('./mail/rotations');
  const remindRotations = () => {
    try {
      for (const r of rotationReminders.tick()) console.log(`[rotations] reminder to ${r.name} for ${r.rotation} on ${r.date}`);
    } catch (err) { console.error('[rotations] reminder failed:', err.message); }
  };
  remindRotations();
  setInterval(remindRotations, REMINDER_TICK_MS);

  // Sunday morning, each member's own week. Claimed per account per Sunday
  // (my_week_emails), so ticking often is safe.
  const myWeekMail = require('./mail/myWeek');
  const sendWeeks = () => {
    try {
      const sent = myWeekMail.tick();
      if (sent.length) console.log(`[my-week] sent to ${sent.length} member(s)`);
    } catch (err) { console.error('[my-week] weekly email failed:', err.message); }
  };
  sendWeeks();
  setInterval(sendWeeks, REMINDER_TICK_MS);

  // Phone notifications: copies of bell notifications, sent once due (after
  // a member's quiet hours). Nothing happens until the VAPID keys are set.
  const push = require('./lib/push');
  if (push.enabled() && push.config().testMode) {
    console.log('[push] TEST MODE — only admins get phone notifications (PUSH_TEST_MODE=off sends to everyone)');
  }
  setInterval(() => {
    push.drain().catch(err => console.error('[push] sweep failed:', err.message));
  }, PUSH_SWEEP_MS);
});
