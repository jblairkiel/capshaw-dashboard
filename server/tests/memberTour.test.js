// The welcome tour: offered once, the first time somebody opens the portal
// after being approved; "Not now" brings it back later; a run records which
// steps were opened and for how long, and how the profile changed; an admin
// viewing as a member is never counted; and Admin → Welcome Tour adds it up.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db = require('../db');
const tour = require('../lib/memberTour');
const router = require('../routes/tour');
const { initSchema } = require('../schema');

let ANN; let BOB; let ADMIN;

function addUser(name, role, extra = {}) {
  const id = db.prepare('INSERT INTO users (provider, provider_id, email, name, role, last_login, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('google', name, `${name}@example.com`, name, role, extra.last_login ?? null, extra.approved_at ?? null).lastInsertRowid;
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function addPerson(fields) {
  const cols = Object.keys(fields);
  return db.prepare(`INSERT INTO directory (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(fields)).lastInsertRowid;
}

function app(user) {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => { req.user = user; next(); });
  a.use('/api/tour', router);
  return a;
}

beforeEach(() => {
  for (const t of ['member_tour_steps', 'member_tour_runs', 'member_tour', 'person_work', 'portal_visits', 'users', 'directory']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  const dirId = addPerson({ name: 'Ann Able', email: 'ann@example.com' });
  ANN = addUser('ann', 'approved');
  db.prepare('UPDATE users SET directory_id = ? WHERE id = ?').run(dirId, ANN.id);
  ANN = db.prepare('SELECT * FROM users WHERE id = ?').get(ANN.id);
  BOB = addUser('bob', 'approved');
  ADMIN = addUser('ada', 'admin');
});

const state = user => tour.stateFor(user);
const status = user => db.prepare('SELECT status FROM member_tour WHERE user_id = ?').get(user.id)?.status;

describe('when the tour is offered', () => {
  test('a newly approved member is offered it the first time they open the portal', () => {
    expect(state(ANN)).toMatchObject({ counted: true, status: 'due', autoStart: 'welcome' });
  });

  test('an account still waiting for approval has no tour', () => {
    const pending = addUser('pat', 'pending');
    expect(state(pending)).toMatchObject({ counted: false, autoStart: null });
    expect(status(pending)).toBeUndefined();
  });

  test('an admin viewing the portal as a member neither sees it offered nor changes it', () => {
    const viewing = { ...ANN, impersonatedBy: { id: ADMIN.id } };
    expect(state(viewing).autoStart).toBeNull();
    expect(tour.startRun(viewing, { source: 'menu' })).toBeNull();
    expect(tour.markPrompted(viewing)).toBe(false);
    expect(db.prepare('SELECT count(*) AS n FROM member_tour_runs').get().n).toBe(0);
    expect(status(ANN)).toBeUndefined();
  });

  test('"Not now" waits for the next sign-in or another day, and stops asking after three', () => {
    tour.markPrompted(ANN);
    tour.postpone(ANN);
    expect(state(ANN).autoStart).toBeNull();                        // the same visit, the same day

    db.prepare("UPDATE member_tour SET postponed_at = datetime('now', '-2 days') WHERE user_id = ?").run(ANN.id);
    expect(state(ANN).autoStart).toBe('welcome');                   // another day

    db.prepare("UPDATE member_tour SET postponed_at = datetime('now', '-1 hour') WHERE user_id = ?").run(ANN.id);
    const signedInSince = { ...ANN, last_login: new Date().toISOString().slice(0, 19).replace('T', ' ') };
    expect(state(signedInSince).autoStart).toBe('welcome');         // signed in again

    db.prepare("UPDATE member_tour SET postpones = 3, postponed_at = datetime('now', '-2 days') WHERE user_id = ?").run(ANN.id);
    expect(state(ANN).autoStart).toBeNull();
  });

  test('"No thanks" is final, until an admin offers it again', () => {
    tour.decline(ANN);
    expect(state(ANN)).toMatchObject({ status: 'declined', autoStart: null });
    expect(tour.offerAgain(ADMIN, ANN.id)).toMatchObject({ id: ANN.id });
    expect(state(ANN)).toMatchObject({ status: 'due', autoStart: 'welcome' });
  });

  test('a tour left partway is offered to pick up where it stopped', () => {
    const run = tour.startRun(ANN, { source: 'first-sign-in', stepsTotal: 10 });
    tour.recordStep(ANN, run.id, { step: 'profile', index: 0, arrived: true });
    tour.recordStep(ANN, run.id, { step: 'my-week', index: 1, arrived: true });
    expect(state(ANN)).toMatchObject({ autoStart: 'resume', resume: { runId: run.id, step: 'my-week', index: 1, stepsTotal: 10 } });
  });

  test('a finished tour is not offered again on its own', () => {
    const run = tour.startRun(ANN, { source: 'first-sign-in' });
    tour.finishRun(ANN, run.id, { outcome: 'completed' });
    expect(state(ANN)).toMatchObject({ status: 'completed', autoStart: null });
  });
});

describe('members already using the portal when the tour arrived', () => {
  test('are not offered it; somebody approved and not yet in, or still waiting, is', () => {
    const Database = require('better-sqlite3');
    const fresh = new Database(':memory:');
    fresh.pragma('foreign_keys = ON');
    initSchema(fresh);
    // As the database was the day before the tour arrived.
    fresh.exec('DROP TABLE member_tour_steps; DROP TABLE member_tour_runs; DROP TABLE member_tour;');
    const add = fresh.prepare('INSERT INTO users (id, provider, provider_id, name, role, last_login, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    add.run(1, 'google', 'a', 'Visited', 'approved', null, null);
    add.run(2, 'google', 'b', 'Signed in since', 'approved', '2026-11-20 10:00:00', '2026-11-01 10:00:00');
    add.run(3, 'google', 'c', 'Approved, not yet in', 'approved', '2026-11-01 09:00:00', '2026-11-01 10:00:00');
    add.run(4, 'google', 'd', 'Old approval', 'admin', '2026-10-01 10:00:00', null);
    add.run(5, 'google', 'e', 'Waiting', 'pending', '2026-11-01 09:00:00', null);
    fresh.prepare("INSERT INTO portal_visits (user_id, day, phone, computer) VALUES (1, '2026-11-20', 0, 1)").run();
    initSchema(fresh);
    const rows = fresh.prepare('SELECT user_id, status FROM member_tour ORDER BY user_id').all();
    expect(rows).toEqual([
      { user_id: 1, status: 'not-needed' },
      { user_id: 2, status: 'not-needed' },
      { user_id: 4, status: 'not-needed' },
    ]);
    // Running the schema again later decides nothing more.
    fresh.prepare('DELETE FROM member_tour WHERE user_id = 1').run();
    initSchema(fresh);
    expect(fresh.prepare('SELECT count(*) AS n FROM member_tour').get().n).toBe(2);
  });
});

describe('a run of the tour', () => {
  test('keeps each step: when it was reached, how long it was looked at, and how often it was opened', () => {
    const run = tour.startRun(ANN, { source: 'first-sign-in', device: 'phone', width: 390, stepsTotal: 3 });
    expect(run.kind).toBe('first');
    tour.recordStep(ANN, run.id, { step: 'profile', index: 0, arrived: true });
    tour.recordStep(ANN, run.id, { step: 'profile', index: 0, seconds: 95 });
    tour.recordStep(ANN, run.id, { step: 'my-week', index: 1, arrived: true, seconds: 0 });
    tour.recordStep(ANN, run.id, { step: 'my-week', index: 1, seconds: 12 });
    tour.recordStep(ANN, run.id, { step: 'profile', index: 0, arrived: true, back: true });
    tour.recordStep(ANN, run.id, { step: 'profile', index: 0, seconds: 20 });

    const steps = db.prepare('SELECT step, step_index, active_seconds, views FROM member_tour_steps ORDER BY step_index').all();
    expect(steps).toEqual([
      { step: 'profile', step_index: 0, active_seconds: 115, views: 2 },
      { step: 'my-week', step_index: 1, active_seconds: 12, views: 1 },
    ]);
    const saved = db.prepare('SELECT * FROM member_tour_runs WHERE id = ?').get(run.id);
    expect(saved).toMatchObject({ device: 'phone', screen_width: 390, active_seconds: 127, back_presses: 1, last_step: 'profile', furthest_index: 1 });
  });

  test('caps a single report of time, and ignores anything that is not a step name', () => {
    const run = tour.startRun(ANN, { source: 'menu' });
    tour.recordStep(ANN, run.id, { step: 'profile', index: 0, seconds: 999999 });
    expect(tour.recordStep(ANN, run.id, { step: '../etc', index: 0, seconds: 5 })).toBe(false);
    expect(db.prepare('SELECT active_seconds FROM member_tour_runs').get().active_seconds).toBe(tour.MAX_STEP_SECONDS);
  });

  test('nobody can write to somebody else\'s run', () => {
    const run = tour.startRun(ANN, { source: 'menu' });
    expect(tour.recordStep(BOB, run.id, { step: 'profile', index: 0, seconds: 5 })).toBe(false);
    expect(tour.finishRun(BOB, run.id, { outcome: 'completed' })).toBe(false);
  });

  test('records the profile checklist when the run begins and ends', () => {
    const run = tour.startRun(ANN, { source: 'first-sign-in' });
    db.prepare("UPDATE directory SET cell = '256-555-0101', gender = 'female' WHERE id = ?").run(ANN.directory_id);
    db.prepare("INSERT INTO person_work (directory_id, occupation_title) VALUES (?, 'Nurse')").run(ANN.directory_id);
    tour.finishRun(ANN, run.id, { outcome: 'completed', step: 'replay', index: 2, seconds: 4 });
    const saved = db.prepare('SELECT profile_before, profile_after, outcome FROM member_tour_runs WHERE id = ?').get(run.id);
    expect(JSON.parse(saved.profile_before)).toMatchObject({ done: 1, items: { email: true, phone: false } });
    expect(JSON.parse(saved.profile_after)).toMatchObject({ done: 4, items: { phone: true, gender: true, work: true } });
    expect(saved.outcome).toBe('completed');
  });

  test('taking it again is counted apart, and a finished member stays finished', () => {
    const first = tour.startRun(ANN, { source: 'first-sign-in' });
    tour.finishRun(ANN, first.id, { outcome: 'completed' });
    const again = tour.startRun(ANN, { source: 'how-it-works' });
    expect(again.kind).toBe('again');
    tour.finishRun(ANN, again.id, { outcome: 'ended-early' });
    expect(status(ANN)).toBe('completed');
  });

  test('somebody who ended early and later finishes it from the menu is completed', () => {
    const first = tour.startRun(BOB, { source: 'first-sign-in' });
    tour.finishRun(BOB, first.id, { outcome: 'ended-early' });
    expect(status(BOB)).toBe('ended');
    const again = tour.startRun(BOB, { source: 'menu' });
    tour.finishRun(BOB, again.id, { outcome: 'completed' });
    expect(status(BOB)).toBe('completed');
  });

  test('starting another run closes one left open', () => {
    const first = tour.startRun(ANN, { source: 'first-sign-in' });
    tour.startRun(ANN, { source: 'menu' });
    expect(db.prepare('SELECT outcome FROM member_tour_runs WHERE id = ?').get(first.id).outcome).toBe('ended-early');
  });
});

describe('the routes', () => {
  test('a member walks through the whole tour over HTTP', async () => {
    const a = app(ANN);
    expect((await request(a).get('/api/tour/state')).body.tour).toMatchObject({ autoStart: 'welcome' });
    await request(a).post('/api/tour/prompt');
    const { runId } = (await request(a).post('/api/tour/runs').send({ source: 'first-sign-in', device: 'computer', width: 1440, stepsTotal: 2 })).body;
    expect(runId).toEqual(expect.any(Number));
    await request(a).post(`/api/tour/runs/${runId}/step`).send({ step: 'profile', index: 0, arrived: true });
    await request(a).post(`/api/tour/runs/${runId}/step`).send({ step: 'profile', index: 0, seconds: 30 });
    await request(a).post(`/api/tour/runs/${runId}/step`).send({ step: 'replay', index: 1, arrived: true });
    const done = await request(a).post(`/api/tour/runs/${runId}/finish`).send({ outcome: 'completed', step: 'replay', index: 1, seconds: 6 });
    expect(done.body).toEqual({ success: true, saved: true });
    expect((await request(a).get('/api/tour/state')).body.tour).toMatchObject({ status: 'completed', autoStart: null });
  });

  test('only an admin can read the report or offer the tour again', async () => {
    expect((await request(app(ANN)).get('/api/tour/report')).status).toBe(403);
    expect((await request(app(ANN)).post(`/api/tour/report/${BOB.id}/again`)).status).toBe(403);
    expect((await request(app(ADMIN)).post(`/api/tour/report/${BOB.id}/again`)).status).toBe(200);
    expect((await request(app(ADMIN)).post('/api/tour/report/9999/again')).status).toBe(404);
    const log = db.prepare("SELECT summary FROM action_log WHERE entity = 'welcome tour'").all();
    expect(log.map(l => l.summary)).toEqual(['Offered the welcome tour to bob again']);
  });

  test('an account waiting for approval is turned away', async () => {
    const pending = addUser('pat', 'pending');
    expect((await request(app(pending)).get('/api/tour/state')).status).toBe(403);
  });
});

describe('Admin → Welcome Tour', () => {
  test('adds up who was offered it, who finished, how long it took and where people stopped', () => {
    tour.stateFor(ANN); tour.markPrompted(ANN);
    const a = tour.startRun(ANN, { source: 'first-sign-in', device: 'phone', stepsTotal: 3 });
    tour.recordStep(ANN, a.id, { step: 'profile', index: 0, arrived: true, seconds: 0 });
    tour.recordStep(ANN, a.id, { step: 'profile', index: 0, seconds: 100 });
    tour.recordStep(ANN, a.id, { step: 'my-week', index: 1, arrived: true });
    tour.recordStep(ANN, a.id, { step: 'my-week', index: 1, seconds: 20 });
    tour.recordStep(ANN, a.id, { step: 'replay', index: 2, arrived: true });
    db.prepare("UPDATE directory SET cell = '256-555-0101' WHERE id = ?").run(ANN.directory_id);
    tour.finishRun(ANN, a.id, { outcome: 'completed', step: 'replay', index: 2, seconds: 10 });

    tour.stateFor(BOB); tour.markPrompted(BOB);
    const b = tour.startRun(BOB, { source: 'first-sign-in', device: 'computer', stepsTotal: 3 });
    tour.recordStep(BOB, b.id, { step: 'profile', index: 0, arrived: true, seconds: 40 });
    tour.finishRun(BOB, b.id, { outcome: 'ended-early', step: 'profile', index: 0, seconds: 0 });
    tour.startRun(BOB, { source: 'how-it-works', device: 'computer' });

    tour.stateFor(ADMIN); tour.markPrompted(ADMIN); tour.decline(ADMIN);

    const r = tour.report();
    expect(r.summary).toMatchObject({
      members: 3, offered: 3, started: 2, completed: 1, endedEarly: 1,
      startRate: 67, completionRate: 50, medianActiveSeconds: 130,
      takenAgain: 1, membersTakingAgain: 1, againBySource: { 'how-it-works': 1 },
      devices: { phone: 1, computer: 2 },
    });
    // Bob is taking it again from How It Works right now.
    expect(r.summary.statusCounts).toMatchObject({ completed: 1, 'taking-it-now': 1, declined: 1 });
    // Bob is not linked to the directory, so only Ann's runs have a checklist.
    expect(r.summary.profile).toMatchObject({ runs: 1, addedSomething: 1, addedByItem: expect.objectContaining({ phone: 1 }) });

    expect(r.funnel.map(s => [s.step, s.reached, s.stoppedHere])).toEqual([
      ['profile', 2, 1], ['my-week', 1, 0], ['replay', 1, 0],
    ]);
    expect(r.funnel[0]).toMatchObject({ reachedPct: 100, medianSeconds: 70 });

    const ann = r.members.find(m => m.id === ANN.id);
    expect(ann).toMatchObject({ status: 'completed', first: { outcome: 'completed', device: 'phone', activeSeconds: 130, stepsSeen: 3, stepsTotal: 3 } });
    expect(ann.profile).toMatchObject({ before: 1, afterTour: 2, now: 2, addedDuringTour: ['phone'] });
    const bob = r.members.find(m => m.id === BOB.id);
    expect(bob).toMatchObject({ timesAgain: 1, first: { outcome: 'ended-early', lastStep: 'profile' } });
  });

  test('says who has not been in yet, and who left a tour partway', () => {
    const run = tour.startRun(ANN, { source: 'first-sign-in' });
    tour.recordStep(ANN, run.id, { step: 'calendar', index: 5, arrived: true });
    db.prepare("UPDATE member_tour_runs SET last_seen_at = datetime('now', '-2 hours') WHERE id = ?").run(run.id);
    const r = tour.report();
    expect(r.members.find(m => m.id === ANN.id).status).toBe('left-partway');
    expect(r.members.find(m => m.id === BOB.id).status).toBe('not-yet-in');
    expect(r.funnel.find(s => s.step === 'calendar').stoppedHere).toBe(1);
  });
});
