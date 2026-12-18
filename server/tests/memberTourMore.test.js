// More of the welcome tour (server/lib/memberTour.js and server/routes/tour.js):
// carrying on with a run left open, an admin viewing as a member over HTTP,
// a write that fails while recording, the profile checklist's Work & School
// item, and the edges of "Not now", "No thanks" and finishing a run.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db = require('../db');
const tour = require('../lib/memberTour');
const router = require('../routes/tour');

function addUser(name, role = 'approved', extra = {}) {
  const id = db.prepare('INSERT INTO users (provider, provider_id, email, name, role, last_login, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('google', name, `${name}@example.com`, name, role, extra.last_login ?? null, extra.approved_at ?? null).lastInsertRowid;
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function app(user, impersonator = null) {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => { req.user = user; if (impersonator) req.impersonator = impersonator; next(); });
  a.use('/api/tour', router);
  return a;
}

const tourRow = user => db.prepare('SELECT * FROM member_tour WHERE user_id = ?').get(user.id);
const runRow = id => db.prepare('SELECT * FROM member_tour_runs WHERE id = ?').get(id);

let ANN; let BOB; let ADMIN;
beforeEach(() => {
  jest.restoreAllMocks();
  for (const t of ['member_tour_steps', 'member_tour_runs', 'member_tour', 'person_work', 'action_log', 'users', 'directory']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  ANN = addUser('ann');
  BOB = addUser('bob');
  ADMIN = addUser('ada', 'admin');
});

describe('carrying on with a run', () => {
  test('a run left partway is offered back where it stopped, and carrying on is counted', async () => {
    const a = app(ANN);
    const { runId } = (await request(a).post('/api/tour/runs').send({ source: 'first-sign-in', stepsTotal: 5 })).body;
    await request(a).post(`/api/tour/runs/${runId}/step`).send({ step: 'directory', index: 2, arrived: true });

    const state = (await request(a).get('/api/tour/state')).body.tour;
    expect(state).toEqual({ counted: true, status: 'started', autoStart: 'resume', resume: { runId, step: 'directory', index: 2, stepsTotal: 5 } });

    expect((await request(a).post(`/api/tour/runs/${runId}/resume`)).body).toEqual({ success: true, saved: true });
    expect((await request(a).post(`/api/tour/runs/${runId}/resume`)).body.saved).toBe(true);
    expect(runRow(runId).resumes).toBe(2);
  });

  test('nobody can carry on somebody else\'s run, a finished one, or one that does not exist', () => {
    const run = tour.startRun(ANN, {});
    expect(tour.resumeRun(BOB, run.id)).toBe(false);
    expect(tour.resumeRun(ANN, 99999)).toBe(false);
    expect(tour.resumeRun({ ...ANN, impersonatedBy: ADMIN }, run.id)).toBe(false);
    tour.finishRun(ANN, run.id, { outcome: 'completed' });
    expect(tour.resumeRun(ANN, run.id)).toBe(false);
    expect(runRow(run.id).resumes).toBe(0);
  });

  test('a started tour whose run is gone offers nothing', () => {
    const run = tour.startRun(ANN, {});
    db.prepare('DELETE FROM member_tour_runs WHERE id = ?').run(run.id);
    expect(tour.stateFor(ANN)).toEqual({ counted: true, status: 'started', autoStart: null, resume: null });
  });
});

describe('an admin viewing as a member, over HTTP', () => {
  test('is answered as if saved, and nothing is', async () => {
    const a = app(ANN, ADMIN);
    expect((await request(a).get('/api/tour/state')).body.tour).toEqual({ counted: false, status: null, autoStart: null, resume: null });
    expect((await request(a).post('/api/tour/prompt')).body).toEqual({ success: true, saved: false });
    expect((await request(a).post('/api/tour/postpone')).body).toEqual({ success: true, saved: false });
    expect((await request(a).post('/api/tour/decline')).body).toEqual({ success: true, saved: false });
    expect((await request(a).post('/api/tour/runs').send({})).body).toEqual({ success: true, saved: false, runId: null, kind: null });
    expect((await request(a).post('/api/tour/runs/1/step').send({ step: 'profile' })).body).toEqual({ success: true, saved: false });
    expect((await request(a).post('/api/tour/runs/1/finish').send({})).body).toEqual({ success: true, saved: false });
    expect((await request(a).post('/api/tour/runs/1/resume')).body).toEqual({ success: true, saved: false });
    expect(tourRow(ANN)).toBeUndefined();
    expect(db.prepare('SELECT COUNT(*) n FROM member_tour_runs').get().n).toBe(0);
  });

  test('a user already marked as impersonated is not marked twice', async () => {
    const a = app({ ...ANN, impersonatedBy: { id: ADMIN.id } }, ADMIN);
    expect((await request(a).post('/api/tour/prompt')).body.saved).toBe(false);
  });
});

describe('a write that fails', () => {
  test('is reported and answered as not saved, never as an error', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(tour, 'markPrompted').mockImplementation(() => { throw new Error('database is locked'); });
    jest.spyOn(tour, 'startRun').mockImplementation(() => { throw new Error('database is locked'); });
    expect((await request(app(ANN)).post('/api/tour/prompt')).body).toEqual({ success: true, saved: false });
    const res = await request(app(ANN)).post('/api/tour/runs').send({});
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, saved: false });
    expect(spy).toHaveBeenCalledWith('[tour] could not record:', 'database is locked');
  });

  test('after the answer has gone, only the report is left', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(tour, 'resumeRun').mockImplementation(() => true);
    // The route answers, and then whatever it does next throws.
    const realJson = express.response.json;
    let calls = 0;
    jest.spyOn(express.response, 'json').mockImplementation(function (body) {
      calls += 1;
      const out = realJson.call(this, body);
      if (calls === 1) throw new Error('after sending');
      return out;
    });
    const res = await request(app(ANN)).post('/api/tour/runs/1/resume');
    expect(res.body).toEqual({ success: true, saved: true });
    expect(calls).toBe(1);
    expect(spy).toHaveBeenCalledWith('[tour] could not record:', 'after sending');
  });
});

describe('without a JSON body parser in front', () => {
  test('each write is treated as an empty body rather than failing', async () => {
    const a = express();
    a.use((req, _res, next) => { req.user = ANN; next(); });
    a.use('/api/tour', router);
    const started = (await request(a).post('/api/tour/runs')).body;
    expect(started).toEqual({ success: true, saved: true, runId: expect.any(Number), kind: 'first' });
    expect(runRow(started.runId)).toMatchObject({ source: 'menu', steps_total: 0 });
    expect((await request(a).post(`/api/tour/runs/${started.runId}/step`)).body.saved).toBe(false);   // no step named
    expect((await request(a).post(`/api/tour/runs/${started.runId}/finish`)).body.saved).toBe(true);
    expect(runRow(started.runId).outcome).toBe('ended-early');
  });
});

describe('Admin → Welcome Tour over HTTP', () => {
  test('the report lists every approved account', async () => {
    const res = await request(app(ADMIN)).get('/api/tour/report');
    expect(res.status).toBe(200);
    expect(res.body.report.members.map(p => p.name)).toEqual(['ada', 'ann', 'bob']);
    expect(res.body.report.summary.members).toBe(3);
  });

  test('offering it again to an account still waiting for approval is refused, and nothing is logged', async () => {
    const pending = addUser('pat', 'pending');
    const res = await request(app(ADMIN)).post(`/api/tour/report/${pending.id}/again`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, error: 'No approved account by that id' });
    expect(db.prepare('SELECT COUNT(*) n FROM action_log').get().n).toBe(0);
  });

  test('offering it again resets "Not now" and "No thanks"', async () => {
    tour.postpone(BOB); tour.postpone(BOB); tour.decline(BOB);
    await request(app(ADMIN)).post(`/api/tour/report/${BOB.id}/again`).expect(200);
    expect(tourRow(BOB)).toMatchObject({ status: 'due', postpones: 0, postponed_at: null, reset_by: ADMIN.id });
    expect(db.prepare('SELECT user_id, area, entity, entity_id FROM action_log').get())
      .toEqual({ user_id: ADMIN.id, area: 'accounts', entity: 'welcome tour', entity_id: String(BOB.id) });
  });
});

describe('the edges of each answer', () => {
  test('"Not now" after finishing, ending or declining changes nothing', () => {
    for (const status of ['completed', 'ended', 'declined']) {
      tour.stateFor(ANN);
      db.prepare('UPDATE member_tour SET status = ? WHERE user_id = ?').run(status, ANN.id);
      expect(tour.postpone(ANN)).toBe(false);
      expect(tourRow(ANN).status).toBe(status);
    }
  });

  test('"No thanks" during a run ends the run early, where it had got to', () => {
    const run = tour.startRun(ANN, { stepsTotal: 4 });
    tour.recordStep(ANN, run.id, { step: 'groups', index: 1, arrived: true });
    expect(tour.decline(ANN)).toBe(true);
    expect(runRow(run.id)).toMatchObject({ outcome: 'ended-early', last_step: 'groups' });
    // finishing the tracked run marks it ended, and the decline then wins
    expect(tourRow(ANN).status).toBe('declined');
  });

  test('"No thanks" after finishing is not recorded', () => {
    const run = tour.startRun(ANN, {});
    tour.finishRun(ANN, run.id, { outcome: 'completed' });
    expect(tour.decline(ANN)).toBe(false);
    expect(tourRow(ANN).status).toBe('completed');
  });

  test('nothing counts for nobody or for an account waiting for approval', () => {
    const pending = addUser('pat', 'pending');
    for (const user of [null, undefined, pending, { id: ANN.id }]) {
      expect(tour.markPrompted(user)).toBe(false);
      expect(tour.postpone(user)).toBe(false);
      expect(tour.decline(user)).toBe(false);
      expect(tour.startRun(user)).toBeNull();
      expect(tour.recordStep(user, 1)).toBe(false);
      expect(tour.finishRun(user, 1)).toBe(false);
    }
  });

  test('a run records only a known source and device, and keeps a width within bounds', () => {
    const a = tour.startRun(ANN, { source: 'somewhere', device: 'fridge', width: 99999, stepsTotal: 'x' });
    expect(runRow(a.id)).toMatchObject({ source: 'menu', device: '', screen_width: 10000, steps_total: 0, kind: 'first' });
    const b = tour.startRun(ANN, { source: 'how-it-works', device: 'tablet', width: -5, stepsTotal: 99 });
    expect(runRow(b.id)).toMatchObject({ source: 'how-it-works', device: 'tablet', screen_width: 0, steps_total: 50, kind: 'again' });
    const c = tour.startRun(ANN);
    expect(runRow(c.id).screen_width).toBeNull();
  });

  test('a step with no name, or on a finished run, is not recorded; a back press is counted', () => {
    const run = tour.startRun(ANN, {});
    expect(tour.recordStep(ANN, run.id)).toBe(false);
    expect(tour.recordStep(ANN, run.id, { step: 'profile', back: true, seconds: 'abc' })).toBe(true);
    expect(runRow(run.id)).toMatchObject({ back_presses: 1, active_seconds: 0 });
    tour.finishRun(ANN, run.id, { outcome: 'nonsense' });
    expect(runRow(run.id).outcome).toBe('ended-early');
    expect(tour.recordStep(ANN, run.id, { step: 'profile' })).toBe(false);
    expect(tour.finishRun(ANN, run.id, { outcome: 'completed' })).toBe(false);
  });

  test('finishing an older run completes somebody who had not finished, without touching one who had', () => {
    const first = tour.startRun(ANN, {});
    db.prepare('UPDATE member_tour SET run_id = NULL WHERE user_id = ?').run(ANN.id);
    expect(tour.finishRun(ANN, first.id, { outcome: 'completed' })).toBe(true);
    expect(tourRow(ANN).status).toBe('completed');

    // An early end of a run nobody is following changes nothing.
    const second = tour.startRun(BOB, {});
    db.prepare("UPDATE member_tour SET run_id = NULL, status = 'postponed' WHERE user_id = ?").run(BOB.id);
    tour.finishRun(BOB, second.id, { outcome: 'ended-early' });
    expect(tourRow(BOB).status).toBe('postponed');
  });
});

describe('the profile checklist', () => {
  function personWithWork(work) {
    const dirId = db.prepare("INSERT INTO directory (name, cell, photo) VALUES ('Ann Able', '256-555-0100', 'ann.jpg')").run().lastInsertRowid;
    if (work) {
      const cols = Object.keys(work);
      db.prepare(`INSERT INTO person_work (directory_id, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`).run(dirId, ...Object.values(work));
    }
    db.prepare('UPDATE users SET directory_id = ? WHERE id = ?').run(dirId, ANN.id);
    return { ...ANN, directory_id: dirId };
  }
  const before = user => JSON.parse(runRow(tour.startRun(user, {}).id).profile_before);

  test('counts a family photo and a cell phone, and no work without a work record', () => {
    const b = before(personWithWork(null));
    expect(b.items).toEqual({ photo: true, phone: true, email: false, address: false, gender: false, work: false });
    expect(b).toMatchObject({ done: 2, total: 6 });
  });

  test.each([
    [{ occupation_title: 'Nurse' }, true],
    [{ retired: 1 }, true],
    [{ stay_at_home: 1 }, true],
    [{ student_level: 'college' }, true],
    [{ occupation_title: '   ' }, false],
  ])('Work & School with %j counts as %s', (work, expected) => {
    expect(before(personWithWork(work)).items.work).toBe(expected);
  });

  test('an account whose directory entry has gone has no checklist', () => {
    const run = tour.startRun({ ...ANN, directory_id: 424242 }, {});
    expect(runRow(run.id).profile_before).toBe('');
  });
});
