// ─── The welcome tour ─────────────────────────────────────────────────────────
//
// The first time somebody opens the portal after an admin approves them, they
// are offered a short guided tour (client/src/components/WelcomeTour.jsx). It
// starts on their own profile, so the church has their right details, then
// walks through the pages they can use, and ends by showing where to take it
// again. This file keeps where each account stands with it, and how each run
// of it went, for Admin → Welcome Tour.
//
// What is kept is only about the tour itself: when it was offered, which steps
// were opened and for how long (counted only while the page was in front of
// them), how it ended, the kind of device, and — for the profile step — which
// of a few profile items were filled in when the run began and when it ended.
// Nothing anybody typed is kept here. An admin viewing the portal as a member
// is never counted as them, and an account still waiting for approval has no
// tour at all.

const db = require('../db');
const { churchDay } = require('./portalUsage');

// A "Not now" brings the offer back at the next sign-in or on a later day, up
// to this many times; after that it waits for the member to take it from How
// It Works or the menu.
const MAX_POSTPONES = 3;
// An open run not heard from for this long is counted as left partway.
const IDLE_MINUTES = 30;
// One report of time on a step is capped, so a tab left open all weekend
// cannot add days to somebody's tour.
const MAX_STEP_SECONDS = 15 * 60;

const STEP_ID = /^[a-z][a-z-]{0,39}$/;
const SOURCES = new Set(['first-sign-in', 'how-it-works', 'menu']);
const DEVICES = new Set(['phone', 'tablet', 'computer']);
const OUTCOMES = new Set(['completed', 'ended-early']);

// SQLite's datetime('now') is UTC without a zone: "2026-12-10 01:06:42".
const parseTime = t => (t ? Date.parse(`${String(t).replace(' ', 'T')}Z`) : NaN);

function counts(user) {
  return !!(user?.id && user.role && user.role !== 'pending' && !user.impersonatedBy);
}

const int = (value, min, max) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
};

// ─── The profile checklist ────────────────────────────────────────────────────
// A few things that make a directory entry useful to the congregation. Used
// only to say whether the profile step did its job: how many were filled in
// when the tour began, when it ended, and now.
const PROFILE_ITEMS = [
  { id: 'photo',   label: 'Photo' },
  { id: 'phone',   label: 'Phone' },
  { id: 'email',   label: 'Email' },
  { id: 'address', label: 'Address' },
  { id: 'gender',  label: 'Gender' },
  { id: 'work',    label: 'Work & School' },
];

function profileChecklist(directoryId) {
  if (!directoryId) return null;
  const d = db.prepare('SELECT * FROM directory WHERE id = ?').get(directoryId);
  if (!d) return null;
  const w = db.prepare('SELECT * FROM person_work WHERE directory_id = ?').get(directoryId);
  const filled = s => String(s || '').trim() !== '';
  const items = {
    photo:   filled(d.own_photo) || filled(d.photo),
    phone:   filled(d.cell) || filled(d.phone),
    email:   filled(d.email),
    address: filled(d.address),
    gender:  filled(d.gender),
    work:    !!w && (filled(w.occupation_title) || !!w.retired || !!w.stay_at_home || filled(w.student_level)),
  };
  return { items, done: Object.values(items).filter(Boolean).length, total: PROFILE_ITEMS.length };
}

const readChecklist = json => { try { return json ? JSON.parse(json) : null; } catch { return null; } };

// ─── Where an account stands ──────────────────────────────────────────────────

function row(userId) {
  return db.prepare('SELECT * FROM member_tour WHERE user_id = ?').get(userId);
}

// Every approved account gets a row the first time it opens the portal. Those
// already using the portal when the tour arrived were given 'not-needed' by
// server/schema.js, so for everybody else no row means "approved and not yet
// been in", which is exactly when the tour is due.
function ensure(user) {
  db.prepare("INSERT OR IGNORE INTO member_tour (user_id, status) VALUES (?, 'due')").run(user.id);
  return row(user.id);
}

// The run their standing follows: their first, or the one they started after
// an admin offered the tour again. Only while it is still open.
function openTrackedRun(tour) {
  if (!tour?.run_id) return null;
  return db.prepare('SELECT * FROM member_tour_runs WHERE id = ? AND outcome IS NULL').get(tour.run_id) || null;
}

function postponeIsOver(tour, user, now) {
  if (tour.postpones >= MAX_POSTPONES) return false;
  const at = parseTime(tour.postponed_at);
  if (!Number.isFinite(at)) return true;
  if (parseTime(user.last_login) > at) return true;           // signed in again since
  return churchDay(now) !== churchDay(new Date(at));          // or it is another day
}

/**
 * What the portal should do about the tour when this person opens it:
 *   autoStart 'welcome'  offer the tour
 *   autoStart 'resume'   they left their first tour partway: offer to carry on
 *   autoStart null       nothing; it is there in How It Works and the menu
 */
function stateFor(user, now = new Date()) {
  if (!counts(user)) return { counted: false, status: null, autoStart: null, resume: null };
  const tour = ensure(user);
  let autoStart = null;
  let resume = null;
  if (tour.status === 'due') autoStart = 'welcome';
  else if (tour.status === 'postponed' && postponeIsOver(tour, user, now)) autoStart = 'welcome';
  else if (tour.status === 'started') {
    const run = openTrackedRun(tour);
    if (run) {
      autoStart = 'resume';
      resume = { runId: run.id, step: run.last_step, index: run.last_index, stepsTotal: run.steps_total };
    }
  }
  return { counted: true, status: tour.status, autoStart, resume };
}

function touch(userId, set, params = []) {
  db.prepare(`UPDATE member_tour SET ${set}, updated_at = datetime('now') WHERE user_id = ?`).run(...params, userId);
}

function markPrompted(user) {
  if (!counts(user)) return false;
  ensure(user);
  touch(user.id, "prompts = prompts + 1, first_prompted_at = coalesce(first_prompted_at, datetime('now')), last_prompted_at = datetime('now')");
  return true;
}

function postpone(user) {
  if (!counts(user)) return false;
  const tour = ensure(user);
  if (['completed', 'ended', 'declined'].includes(tour.status)) return false;
  touch(user.id, "status = 'postponed', postponed_at = datetime('now'), postpones = postpones + 1");
  return true;
}

function decline(user) {
  if (!counts(user)) return false;
  const tour = ensure(user);
  const run = openTrackedRun(tour);
  if (run) finishRun(user, run.id, { outcome: 'ended-early', step: run.last_step, index: run.last_index, seconds: 0 });
  if (tour.status === 'completed') return false;
  touch(user.id, "status = 'declined', declined_at = datetime('now')");
  return true;
}

// ─── A run of the tour ────────────────────────────────────────────────────────

function ownRun(user, runId) {
  const run = db.prepare('SELECT * FROM member_tour_runs WHERE id = ?').get(Number(runId));
  return run && run.user_id === user.id ? run : null;
}

function startRun(user, body = {}) {
  if (!counts(user)) return null;
  const tour = ensure(user);
  const source = SOURCES.has(body.source) ? body.source : 'menu';
  const device = DEVICES.has(body.device) ? body.device : '';
  const width  = body.width == null ? null : int(body.width, 0, 10000);
  const stepsTotal = int(body.stepsTotal, 0, 50);

  // A run they leave open is closed when they start another.
  const open = db.prepare('SELECT id, last_step, last_index FROM member_tour_runs WHERE user_id = ? AND outcome IS NULL').all(user.id);
  for (const r of open) finishRun(user, r.id, { outcome: 'ended-early', step: r.last_step, index: r.last_index, seconds: 0 });

  const hadRun = !!db.prepare('SELECT 1 FROM member_tour_runs WHERE user_id = ?').get(user.id);
  const kind = hadRun ? 'again' : 'first';
  const checklist = profileChecklist(user.directory_id);
  const id = db.prepare(`
    INSERT INTO member_tour_runs (user_id, kind, source, device, screen_width, steps_total, profile_before)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(user.id, kind, source, device, width, stepsTotal, checklist ? JSON.stringify(checklist) : '').lastInsertRowid;

  // Taking it again after finishing it changes nothing about where they stand;
  // any other start is the run that now decides it.
  if (tour.status !== 'completed') touch(user.id, "status = 'started', run_id = ?", [id]);
  return { id, kind };
}

function recordStep(user, runId, body = {}) {
  if (!counts(user)) return false;
  const run = ownRun(user, runId);
  if (!run || run.outcome) return false;
  const step = String(body.step || '');
  if (!STEP_ID.test(step)) return false;
  const index = int(body.index, 0, 50);
  const seconds = int(body.seconds, 0, MAX_STEP_SECONDS);
  const arrived = body.arrived ? 1 : 0;

  db.transaction(() => {
    db.prepare(`
      INSERT INTO member_tour_steps (run_id, step, step_index, active_seconds, views) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(run_id, step) DO UPDATE SET active_seconds = active_seconds + excluded.active_seconds,
                                              views = views + excluded.views
    `).run(run.id, step, index, seconds, arrived);
    db.prepare(`
      UPDATE member_tour_runs
         SET active_seconds = active_seconds + ?,
             back_presses   = back_presses + ?,
             last_step      = CASE WHEN ? THEN ? ELSE last_step END,
             last_index     = CASE WHEN ? THEN ? ELSE last_index END,
             furthest_index = max(furthest_index, ?),
             last_seen_at   = datetime('now')
       WHERE id = ?
    `).run(seconds, body.back ? 1 : 0, arrived, step, arrived, index, index, run.id);
  })();
  return true;
}

function finishRun(user, runId, body = {}) {
  if (!counts(user)) return false;
  const run = ownRun(user, runId);
  if (!run || run.outcome) return false;
  const outcome = OUTCOMES.has(body.outcome) ? body.outcome : 'ended-early';
  if (body.step && STEP_ID.test(String(body.step))) {
    recordStep(user, run.id, { step: body.step, index: body.index, seconds: body.seconds, arrived: false });
  }
  const checklist = profileChecklist(user.directory_id);
  db.prepare(`
    UPDATE member_tour_runs
       SET outcome = ?, ended_at = datetime('now'), last_seen_at = datetime('now'), profile_after = ?
     WHERE id = ?
  `).run(outcome, checklist ? JSON.stringify(checklist) : '', run.id);

  // The run they are being followed on decides where they stand; finishing
  // any other run is still enough to make them "completed".
  const tour = ensure(user);
  if (tour.run_id === run.id) {
    touch(user.id, 'status = ?', [outcome === 'completed' ? 'completed' : 'ended']);
  } else if (outcome === 'completed' && tour.status !== 'completed') {
    touch(user.id, "status = 'completed'");
  }
  return true;
}

function resumeRun(user, runId) {
  if (!counts(user)) return false;
  const run = ownRun(user, runId);
  if (!run || run.outcome) return false;
  db.prepare("UPDATE member_tour_runs SET resumes = resumes + 1, last_seen_at = datetime('now') WHERE id = ?").run(run.id);
  return true;
}

// ─── Admin → Welcome Tour ─────────────────────────────────────────────────────

function offerAgain(actor, userId) {
  const user = db.prepare("SELECT id, name, role FROM users WHERE id = ? AND role <> 'pending'").get(Number(userId));
  if (!user) return null;
  db.prepare("INSERT OR IGNORE INTO member_tour (user_id, status) VALUES (?, 'due')").run(user.id);
  db.prepare(`
    UPDATE member_tour
       SET status = 'due', postpones = 0, postponed_at = NULL, reset_at = datetime('now'), reset_by = ?, updated_at = datetime('now')
     WHERE user_id = ?
  `).run(actor.id, user.id);
  return user;
}

const median = list => {
  const xs = list.filter(n => Number.isFinite(n)).sort((a, b) => a - b);
  if (!xs.length) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : Math.round((xs[mid - 1] + xs[mid]) / 2);
};
const mean = list => {
  const xs = list.filter(n => Number.isFinite(n));
  return xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null;
};
const medianHours = list => { const m = median(list.map(h => Math.round(h * 10))); return m == null ? null : m / 10; };
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);
const seconds = (from, to) => {
  const a = parseTime(from); const b = parseTime(to);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.round((b - a) / 1000)) : null;
};

// Where somebody stands, as the report names it. An open run not heard from
// for a while has been left, whatever its status says.
function standing(tour, run, now) {
  if (!tour) return 'not-yet-in';
  if (tour.status === 'started' && run && !run.outcome) {
    const idle = (now - parseTime(run.last_seen_at)) / 60000;
    return idle > IDLE_MINUTES ? 'left-partway' : 'taking-it-now';
  }
  return tour.status;
}

function report(now = Date.now()) {
  const members = db.prepare(`
    SELECT u.id, u.name, u.role, u.approved_at, u.last_login, u.directory_id, d.name AS directory_name
      FROM users u LEFT JOIN directory d ON d.id = u.directory_id
     WHERE u.role <> 'pending'
     ORDER BY u.name COLLATE NOCASE
  `).all();
  const tours = new Map(db.prepare('SELECT * FROM member_tour').all().map(t => [t.user_id, t]));
  const runs = db.prepare('SELECT * FROM member_tour_runs ORDER BY started_at, id').all();
  const runsByUser = new Map();
  for (const r of runs) {
    if (!runsByUser.has(r.user_id)) runsByUser.set(r.user_id, []);
    runsByUser.get(r.user_id).push(r);
  }
  const byId = new Map(runs.map(r => [r.id, r]));
  const firstRuns = runs.filter(r => r.kind === 'first');
  const againRuns = runs.filter(r => r.kind === 'again');

  // ── Each member ──
  const people = members.map(m => {
    const tour = tours.get(m.id) || null;
    const mine = runsByUser.get(m.id) || [];
    const first = mine.find(r => r.kind === 'first') || null;
    const tracked = (tour?.run_id && byId.get(tour.run_id)) || first;
    const before = readChecklist(first?.profile_before);
    const after  = readChecklist(first?.profile_after);
    const nowList = profileChecklist(m.directory_id);
    return {
      id: m.id,
      name: m.name,
      directoryName: m.directory_name || null,
      role: m.role,
      approvedAt: m.approved_at,
      status: standing(tour, tracked, now),
      prompts: tour?.prompts || 0,
      postpones: tour?.postpones || 0,
      firstPromptedAt: tour?.first_prompted_at || null,
      declinedAt: tour?.declined_at || null,
      offeredAgainAt: tour?.reset_at || null,
      first: first && {
        startedAt: first.started_at,
        endedAt: first.ended_at,
        outcome: first.outcome,
        device: first.device,
        activeSeconds: first.active_seconds,
        elapsedSeconds: seconds(first.started_at, first.ended_at || first.last_seen_at),
        stepsSeen: db.prepare('SELECT count(*) AS n FROM member_tour_steps WHERE run_id = ? AND views > 0').get(first.id).n,
        stepsTotal: first.steps_total,
        lastStep: first.last_step,
        backPresses: first.back_presses,
        resumes: first.resumes,
        hoursFromApproval: m.approved_at ? Math.round((seconds(m.approved_at, first.started_at) ?? 0) / 360) / 10 : null,
      },
      timesAgain: mine.filter(r => r.kind === 'again').length,
      lastTourAt: mine.length ? mine[mine.length - 1].started_at : null,
      profile: {
        before: before?.done ?? null,
        afterTour: after?.done ?? null,
        now: nowList?.done ?? null,
        total: PROFILE_ITEMS.length,
        addedDuringTour: before && after ? PROFILE_ITEMS.filter(i => !before.items[i.id] && after.items[i.id]).map(i => i.id) : [],
      },
    };
  });

  // ── Where everybody stands ──
  const statusCounts = {};
  for (const p of people) statusCounts[p.status] = (statusCounts[p.status] || 0) + 1;
  const offered = people.filter(p => p.prompts > 0 || p.first).length;
  const started = firstRuns.length;
  const completed = firstRuns.filter(r => r.outcome === 'completed');
  const endedEarly = firstRuns.filter(r => r.outcome === 'ended-early');

  // ── The steps of the first tour ──
  const stepRows = db.prepare(`
    SELECT s.* FROM member_tour_steps s JOIN member_tour_runs r ON r.id = s.run_id WHERE r.kind = 'first'
  `).all();
  const steps = new Map();
  for (const s of stepRows) {
    if (!steps.has(s.step)) steps.set(s.step, { step: s.step, indexes: [], seconds: [], reached: 0, views: 0 });
    const e = steps.get(s.step);
    e.indexes.push(s.step_index);
    if (s.views > 0) { e.reached += 1; e.seconds.push(s.active_seconds); }
    e.views += s.views;
  }
  const stoppedAt = {};
  for (const r of firstRuns) {
    const left = r.outcome === 'ended-early' || (!r.outcome && (now - parseTime(r.last_seen_at)) / 60000 > IDLE_MINUTES);
    if (left && r.last_step) stoppedAt[r.last_step] = (stoppedAt[r.last_step] || 0) + 1;
  }
  const funnel = [...steps.values()]
    .map(e => ({
      step: e.step,
      index: median(e.indexes),
      reached: e.reached,
      reachedPct: pct(e.reached, started),
      medianSeconds: median(e.seconds),
      averageSeconds: mean(e.seconds),
      opened: e.views,
      stoppedHere: stoppedAt[e.step] || 0,
    }))
    .sort((a, b) => a.index - b.index || a.step.localeCompare(b.step));

  // ── Devices, taking it again, the profile ──
  const devices = {};
  for (const r of runs) devices[r.device || 'unknown'] = (devices[r.device || 'unknown'] || 0) + 1;
  const sources = {};
  for (const r of againRuns) sources[r.source] = (sources[r.source] || 0) + 1;

  const withProfile = firstRuns
    .map(r => ({ before: readChecklist(r.profile_before), after: readChecklist(r.profile_after) }))
    .filter(x => x.before && x.after);
  const addedCount = Object.fromEntries(PROFILE_ITEMS.map(i => [i.id, 0]));
  for (const x of withProfile) for (const i of PROFILE_ITEMS) if (!x.before.items[i.id] && x.after.items[i.id]) addedCount[i.id] += 1;
  const improvedSince = people.filter(p => p.profile.afterTour != null && p.profile.now != null && p.profile.now > p.profile.afterTour).length;

  return {
    generatedAt: new Date(now).toISOString(),
    idleMinutes: IDLE_MINUTES,
    profileItems: PROFILE_ITEMS,
    summary: {
      members: people.length,
      offered,
      started,
      completed: completed.length,
      endedEarly: endedEarly.length,
      statusCounts,
      startRate: pct(started, offered),
      completionRate: pct(completed.length, started),
      medianActiveSeconds: median(completed.map(r => r.active_seconds)),
      averageActiveSeconds: mean(completed.map(r => r.active_seconds)),
      medianElapsedSeconds: median(completed.map(r => seconds(r.started_at, r.ended_at))),
      medianHoursFromApproval: medianHours(people.filter(p => p.first?.hoursFromApproval != null).map(p => p.first.hoursFromApproval)),
      averageBackPresses: mean(firstRuns.map(r => r.back_presses)),
      resumes: firstRuns.reduce((n, r) => n + r.resumes, 0),
      takenAgain: againRuns.length,
      membersTakingAgain: new Set(againRuns.map(r => r.user_id)).size,
      againBySource: sources,
      devices,
      profile: {
        runs: withProfile.length,
        averageBefore: mean(withProfile.map(x => x.before.done)),
        averageAfter: mean(withProfile.map(x => x.after.done)),
        addedSomething: withProfile.filter(x => x.after.done > x.before.done).length,
        addedByItem: addedCount,
        improvedSinceTour: improvedSince,
      },
    },
    funnel,
    members: people,
  };
}

module.exports = {
  stateFor, markPrompted, postpone, decline, startRun, recordStep, finishRun, resumeRun,
  offerAgain, report, profileChecklist, counts,
  PROFILE_ITEMS, MAX_POSTPONES, IDLE_MINUTES, MAX_STEP_SECONDS,
};
