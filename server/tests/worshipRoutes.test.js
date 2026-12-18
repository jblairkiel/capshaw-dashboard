// The Upcoming Service routes (server/routes/worship.js) on their own, with
// the service records (lib/worshipPlans.js) stood in for, so each route's own
// work can be seen: which inputs it accepts, who it tells (in the bell and by
// email), what it writes in the action history, and how it answers when the
// records refuse. worship.test.js covers the same routes end to end.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());
jest.mock('../lib/worshipPlans');
jest.mock('../lib/notifications', () => ({ notify: jest.fn(() => 1) }));
jest.mock('../lib/actionLog', () => ({ record: jest.fn() }));
jest.mock('../mail/notify', () => ({ worshipPlanSubmitted: jest.fn(() => []) }));
jest.mock('../lib/recordKeeping', () => ({ churchToday: () => '2026-11-11' }));

const request = require('supertest');
const express = require('express');
const plans = require('../lib/worshipPlans');
const notifications = require('../lib/notifications');
const actionLog = require('../lib/actionLog');
const notify = require('../mail/notify');
const router = require('../routes/worship');

const ORGANIZER = { id: 2, name: 'Olive', role: 'approved', areas: ['worship-order'] };
const LEADER    = { id: 4, name: 'Lee', role: 'approved', areas: [] };
const PENDING   = { id: 6, name: 'Pat', role: 'pending', areas: [] };

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/worship', router);
  return app;
}

const PLAN = { id: 7, date: '2026-11-15', service: 'Sunday AM Worship', status: 'submitted', submittedBy: LEADER.id, submittedByName: 'Lee' };

beforeEach(() => {
  jest.clearAllMocks();
  plans.canEdit.mockReturnValue(true);
  plans.canOrganize.mockReturnValue(false);
  plans.keepsSongs.mockReturnValue(false);
  plans.holdersOfOrganizer.mockReturnValue([{ id: ORGANIZER.id }]);
  plans.outlines.mockReturnValue({ services: [{ id: 2, name: 'Sunday AM Worship', extra: 'x' }, { id: 4, name: 'Wednesday Bible Study' }] });
});

describe('GET /overview', () => {
  test('holds the window to 1–60 days, 14 when not a number', async () => {
    plans.upcoming.mockReturnValue([]);
    plans.listRequests.mockReturnValue([]);
    plans.listParts.mockReturnValue([]);
    const app = buildApp(LEADER);
    for (const [q, days] of [['', 14], ['?days=abc', 14], ['?days=0', 14], ['?days=-3', 1], ['?days=7', 7], ['?days=500', 60]]) {
      await request(app).get(`/api/worship/overview${q}`).expect(200);
      expect(plans.upcoming).toHaveBeenLastCalledWith(LEADER, { days });
    }
  });

  test('lists services by id and name only, and says what this person may do', async () => {
    plans.upcoming.mockReturnValue([{ id: 1 }]);
    plans.listRequests.mockReturnValue([{ id: 3 }]);
    plans.listParts.mockReturnValue([{ id: 9 }]);
    plans.canOrganize.mockReturnValue(true);
    const { body } = await request(buildApp(ORGANIZER)).get('/api/worship/overview');
    expect(body).toEqual({
      success: true, today: '2026-11-11', upcoming: [{ id: 1 }], requests: [{ id: 3 }], parts: [{ id: 9 }],
      services: [{ id: 2, name: 'Sunday AM Worship' }, { id: 4, name: 'Wednesday Bible Study' }],
      canOrganize: true, keepsSongs: false,
    });
    expect(plans.listParts).toHaveBeenCalledWith({ includeRetired: false });
  });
});

describe('GET /plans', () => {
  test('a range must be written as dates; otherwise it is everything', async () => {
    plans.plansBetween.mockReturnValue([PLAN]);
    const app = buildApp(LEADER);
    await request(app).get('/api/worship/plans');
    expect(plans.plansBetween).toHaveBeenLastCalledWith('0000-01-01', '9999-12-31');
    await request(app).get('/api/worship/plans?from=2026-11-01&to=2026-11-30');
    expect(plans.plansBetween).toHaveBeenLastCalledWith('2026-11-01', '2026-11-30');
    await request(app).get('/api/worship/plans?from=11/01/2026&to=next week');
    expect(plans.plansBetween).toHaveBeenLastCalledWith('0000-01-01', '9999-12-31');
  });

  test('each plan says whether this person may change it', async () => {
    plans.plansBetween.mockReturnValue([PLAN, { ...PLAN, id: 8 }]);
    plans.canEdit.mockImplementation((_u, p) => p.id === 7);
    const { body } = await request(buildApp(LEADER)).get('/api/worship/plans');
    expect(body.plans.map(p => [p.id, p.canEdit])).toEqual([[7, true], [8, false]]);
    expect(body.today).toBe('2026-11-11');
  });
});

describe('GET /plans/for', () => {
  test('needs a date and a service', async () => {
    const app = buildApp(LEADER);
    for (const q of ['', '?date=2026-11-15', '?service=AM', '?date=Nov 15&service=AM']) {
      const res = await request(app).get(`/api/worship/plans/for${q}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Choose a date and a service');
    }
    expect(plans.planFor).not.toHaveBeenCalled();
  });

  test('a day nobody has submitted gives the blank service to fill in', async () => {
    plans.planFor.mockReturnValue(null);
    plans.template.mockReturnValue({ items: [] });
    plans.canSubmit.mockReturnValue(true);
    const { body } = await request(buildApp(LEADER)).get('/api/worship/plans/for?date=2026-11-15&service=Sunday AM Worship');
    expect(body).toEqual({ success: true, plan: null, template: { items: [] }, canSubmit: true, canOrganize: false });
    expect(plans.canSubmit).toHaveBeenCalledWith(LEADER, '2026-11-15', 'Sunday AM Worship');
  });

  test('a submitted day gives the plan with whether it can be changed', async () => {
    plans.planFor.mockReturnValue(PLAN);
    plans.canEdit.mockReturnValue(false);
    const { body } = await request(buildApp(LEADER)).get('/api/worship/plans/for?date=2026-11-15&service=AM');
    expect(body.plan).toEqual({ ...PLAN, canEdit: false });
  });
});

describe('GET /plans/:id', () => {
  test('a plan that is not there is a 404', async () => {
    plans.getPlan.mockReturnValue(null);
    const res = await request(buildApp(LEADER)).get('/api/worship/plans/99');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, error: 'No such service' });
  });

  test('a plan is given with what this person may do', async () => {
    plans.getPlan.mockReturnValue(PLAN);
    plans.canOrganize.mockReturnValue(true);
    const { body } = await request(buildApp(ORGANIZER)).get('/api/worship/plans/7');
    expect(body).toEqual({ success: true, plan: { ...PLAN, canEdit: true }, canOrganize: true });
    expect(plans.getPlan).toHaveBeenCalledWith('7');
  });
});

describe('POST /plans — submitting a service', () => {
  test('a first submission emails the organizers, rings their bell, and is logged as a submission', async () => {
    plans.submit.mockReturnValue({ plan: PLAN, created: true, planned: [], before: null });
    notify.worshipPlanSubmitted.mockReturnValue(['olive@example.com']);
    const res = await request(buildApp(LEADER)).post('/api/worship/plans').send({ date: PLAN.date, service: PLAN.service });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ success: true, plan: { ...PLAN, canEdit: true }, created: true, emailed: 1 });
    expect(notify.worshipPlanSubmitted).toHaveBeenCalledWith({ plan: PLAN, to: [{ id: ORGANIZER.id }] });
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({
      users: [{ id: ORGANIZER.id }], kind: 'worship-plan-submitted', actor: LEADER,
      title: 'Submitted: Sunday AM Worship, 2026-11-15', body: 'Lee submitted the service. It is waiting to be confirmed.',
      subjectType: 'worship-plan', subjectId: 7,
    }));
    expect(actionLog.record).toHaveBeenCalledWith(LEADER, expect.objectContaining({
      area: 'songs', action: 'create', entity: 'service', entityId: 7,
      summary: 'Submitted the Sunday AM Worship on 2026-11-15', details: { before: null, after: PLAN, emailed: 1 },
    }));
  });

  test('a change rings the bell again but sends no email, and names an unnamed leader as "A song leader"', async () => {
    const plan = { ...PLAN, submittedByName: '' };
    plans.submit.mockReturnValue({ plan, created: false, planned: [], before: PLAN });
    const res = await request(buildApp(LEADER)).post('/api/worship/plans').send({});
    expect(res.status).toBe(200);
    expect(res.body.emailed).toBe(0);
    expect(notify.worshipPlanSubmitted).not.toHaveBeenCalled();
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Changed: Sunday AM Worship, 2026-11-15', body: 'A song leader changed the service. It is waiting to be confirmed.',
    }));
    expect(actionLog.record.mock.calls[0][1]).toMatchObject({ action: 'update', summary: 'Changed the Sunday AM Worship on 2026-11-15' });
  });

  test('a change to a confirmed service rings nobody, except whoever asked for a song in it', async () => {
    const plan = { ...PLAN, status: 'confirmed' };
    plans.submit.mockReturnValue({
      plan, created: false, before: PLAN,
      planned: [{ id: 31, requestedBy: 12, song: { title: 'Amazing Grace' } }, { id: 32, requestedBy: 13, song: { title: 'Be Still' } }],
    });
    await request(buildApp(LEADER)).post('/api/worship/plans').send({}).expect(200);
    expect(notifications.notify).toHaveBeenCalledTimes(2);
    expect(notifications.notify).toHaveBeenNthCalledWith(1, expect.objectContaining({
      users: [12], kind: 'song-request-planned', title: '"Amazing Grace" is planned for Sunday AM Worship, 2026-11-15',
      subjectType: 'song-request', subjectId: 31,
    }));
    expect(notifications.notify).toHaveBeenNthCalledWith(2, expect.objectContaining({ users: [13], subjectId: 32 }));
  });

  test('a refusal from the records is passed on with its status, and nothing is announced', async () => {
    plans.submit.mockReturnValue({ error: 'That day is not yours to lead', status: 403 });
    const res = await request(buildApp(LEADER)).post('/api/worship/plans').send({});
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ success: false, error: 'That day is not yours to lead' });
    plans.submit.mockReturnValue({ error: 'Choose a date' });
    expect((await request(buildApp(LEADER)).post('/api/worship/plans').send({})).status).toBe(400);
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(actionLog.record).not.toHaveBeenCalled();
  });

  test('an account waiting for approval cannot submit', async () => {
    expect((await request(buildApp(PENDING)).post('/api/worship/plans').send({})).status).toBe(403);
    expect(plans.submit).not.toHaveBeenCalled();
  });

  test('an empty body is handed on as an empty object', async () => {
    plans.submit.mockReturnValue({ error: 'Choose a date' });
    const app = express();
    app.use((req, _res, next) => { req.user = LEADER; next(); });
    app.use('/api/worship', router);
    await request(app).post('/api/worship/plans');
    expect(plans.submit).toHaveBeenCalledWith(LEADER, {});
  });
});

describe('confirming and withdrawing', () => {
  test('only the organizer confirms; the leader is told, by name of whoever confirmed it', async () => {
    expect((await request(buildApp(LEADER)).post('/api/worship/plans/7/confirm')).status).toBe(403);
    plans.confirm.mockReturnValue({ plan: { ...PLAN, status: 'confirmed', confirmedByName: '', songServiceId: 55 } });
    const res = await request(buildApp(ORGANIZER)).post('/api/worship/plans/7/confirm');
    expect(res.status).toBe(200);
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({
      users: [LEADER.id], kind: 'worship-plan-confirmed', title: 'Confirmed: Sunday AM Worship, 2026-11-15',
      body: 'The worship organizer confirmed the service you submitted.',
    }));
    expect(actionLog.record).toHaveBeenCalledWith(ORGANIZER, expect.objectContaining({
      area: 'worship-order', summary: 'Confirmed the Sunday AM Worship on 2026-11-15', details: { songService: 55 },
    }));
  });

  test('a confirm the records refuse is passed on', async () => {
    plans.confirm.mockReturnValue({ error: 'No such service', status: 404 });
    expect((await request(buildApp(ORGANIZER)).post('/api/worship/plans/99/confirm')).status).toBe(404);
  });

  test('withdrawing is logged with what was withdrawn; a refusal is passed on', async () => {
    plans.remove.mockReturnValue({ removed: PLAN });
    await request(buildApp(LEADER)).delete('/api/worship/plans/7').expect(200);
    expect(actionLog.record).toHaveBeenCalledWith(LEADER, expect.objectContaining({
      action: 'delete', summary: 'Withdrew the Sunday AM Worship on 2026-11-15', before: PLAN,
    }));
    plans.remove.mockReturnValue({ error: 'Already sung' });
    expect((await request(buildApp(LEADER)).delete('/api/worship/plans/7')).status).toBe(400);
  });
});

describe('parts and the order of worship', () => {
  test('anybody reads the parts; only the organizer changes them', async () => {
    plans.listParts.mockReturnValue([{ id: 1 }]);
    expect((await request(buildApp(LEADER)).get('/api/worship/parts')).body.parts).toEqual([{ id: 1 }]);
    expect((await request(buildApp(LEADER)).post('/api/worship/parts').send({ name: 'x' })).status).toBe(403);
    expect((await request(buildApp(LEADER)).put('/api/worship/parts/1').send({ name: 'x' })).status).toBe(403);
  });

  test('adding and changing a part is logged; a refusal is passed on', async () => {
    plans.addPart.mockReturnValue({ part: { id: 9, name: 'Scripture' } });
    expect((await request(buildApp(ORGANIZER)).post('/api/worship/parts').send({ name: 'Scripture' })).status).toBe(201);
    plans.updatePart.mockReturnValue({ part: { id: 9, name: 'Reading' }, before: { id: 9, name: 'Scripture' } });
    await request(buildApp(ORGANIZER)).put('/api/worship/parts/9').send({ name: 'Reading' }).expect(200);
    expect(actionLog.record.mock.calls.map(c => c[1].summary)).toEqual([
      'Added the service part "Scripture"', 'Changed the service part "Reading"',
    ]);
    plans.addPart.mockReturnValue({ error: 'A part needs a name' });
    plans.updatePart.mockReturnValue({ error: 'No such part', status: 404 });
    expect((await request(buildApp(ORGANIZER)).post('/api/worship/parts').send({})).status).toBe(400);
    expect((await request(buildApp(ORGANIZER)).put('/api/worship/parts/99').send({})).status).toBe(404);
  });

  test('the default order, a service\'s own order, and putting a service back on the default', async () => {
    plans.setOutline.mockReturnValue({});
    const app = buildApp(ORGANIZER);
    await request(app).put('/api/worship/outlines/default').send({ partIds: [1, 2] }).expect(200);
    expect(plans.setOutline).toHaveBeenLastCalledWith(null, [1, 2]);
    await request(app).put('/api/worship/outlines/4').send({ partIds: [2, 1] }).expect(200);
    expect(plans.setOutline).toHaveBeenLastCalledWith(4, [2, 1]);
    await request(app).put('/api/worship/outlines/2').send({ partIds: null }).expect(200);
    await request(app).put('/api/worship/outlines/77').send({}).expect(200);
    expect(plans.setOutline).toHaveBeenLastCalledWith(77, null);
    expect(actionLog.record.mock.calls.map(c => [c[1].entityId, c[1].summary])).toEqual([
      ['default', 'Changed the default order of worship'],
      [4, 'Gave Wednesday Bible Study an order of worship of its own'],
      [2, 'Put Sunday AM Worship back on the default order of worship'],
      [77, 'Put a service back on the default order of worship'],
    ]);
  });

  test('a service id that is not a number is refused before the records are asked', async () => {
    const res = await request(buildApp(ORGANIZER)).put('/api/worship/outlines/sunday').send({ partIds: [] });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('No such service');
    expect(plans.setOutline).not.toHaveBeenCalled();
    plans.setOutline.mockReturnValue({ error: 'Unknown part', status: 422 });
    expect((await request(buildApp(ORGANIZER)).put('/api/worship/outlines/2').send({ partIds: [999] })).status).toBe(422);
  });

  test('the default everywhere names the services that had their own order', async () => {
    plans.useDefaultEverywhere.mockReturnValueOnce({ services: ['Gospel Meeting', 'Monthly Singing'] }).mockReturnValueOnce({ services: [] });
    const app = buildApp(ORGANIZER);
    await request(app).post('/api/worship/outlines/default/everywhere').expect(200);
    await request(app).post('/api/worship/outlines/default/everywhere').expect(200);
    expect(actionLog.record.mock.calls.map(c => c[1].summary)).toEqual([
      'Put every service on the default order of worship (Gospel Meeting, Monthly Singing had their own)',
      'Put every service on the default order of worship',
    ]);
  });

  test('a start time is logged, or "no set time" when cleared', async () => {
    plans.setStartTime.mockReturnValueOnce({ service: { id: 2, name: 'Sunday AM Worship', startTime: '10:00' }, before: '' })
      .mockReturnValueOnce({ service: { id: 2, name: 'Sunday AM Worship', startTime: '' }, before: '10:00' })
      .mockReturnValueOnce({ error: 'Write the time as HH:MM' });
    const app = buildApp(ORGANIZER);
    await request(app).put('/api/worship/services/2/start-time').send({ time: '10:00' }).expect(200);
    await request(app).put('/api/worship/services/2/start-time').send({ time: '' }).expect(200);
    expect((await request(app).put('/api/worship/services/2/start-time').send({ time: '25:00' })).status).toBe(400);
    expect(actionLog.record.mock.calls.map(c => c[1].summary)).toEqual([
      'Set Sunday AM Worship to start at 10:00', 'Set Sunday AM Worship to start at no set time',
    ]);
  });
});

describe('song requests', () => {
  test('open and planned by default, or the statuses asked for', async () => {
    plans.listRequests.mockReturnValue([]);
    await request(buildApp(LEADER)).get('/api/worship/requests');
    expect(plans.listRequests).toHaveBeenLastCalledWith({ statuses: ['open', 'planned'] });
    await request(buildApp(LEADER)).get('/api/worship/requests?status=done,declined');
    expect(plans.listRequests).toHaveBeenLastCalledWith({ statuses: ['done', 'declined'] });
  });

  test('asking for a song is logged, with the day when one was given', async () => {
    plans.addRequest.mockReturnValueOnce({ request: { id: 1, song: { title: 'Amazing Grace' }, forDate: '2026-11-15' } })
      .mockReturnValueOnce({ request: { id: 2, song: { title: 'Be Still' }, forDate: '' } })
      .mockReturnValueOnce({ error: 'Choose a song' });
    const app = buildApp(LEADER);
    expect((await request(app).post('/api/worship/requests').send({ songId: 1 })).status).toBe(201);
    await request(app).post('/api/worship/requests').send({ songId: 2 }).expect(201);
    expect((await request(app).post('/api/worship/requests').send({})).status).toBe(400);
    expect(actionLog.record.mock.calls.map(c => c[1].summary)).toEqual(['Asked for "Amazing Grace" on 2026-11-15', 'Asked for "Be Still"']);
  });

  test('changing a request\'s status is logged before and after; a refusal is passed on', async () => {
    plans.setRequestStatus.mockReturnValueOnce({ request: { id: 1, song: { title: 'Amazing Grace' }, status: 'withdrawn' }, before: { status: 'open' } })
      .mockReturnValueOnce({ error: 'Not your request', status: 403 });
    const app = buildApp(LEADER);
    await request(app).patch('/api/worship/requests/1').send({ status: 'withdrawn' }).expect(200);
    expect(plans.setRequestStatus).toHaveBeenLastCalledWith(LEADER, '1', 'withdrawn');
    expect(actionLog.record.mock.calls[0][1]).toMatchObject({ summary: 'Marked the request for "Amazing Grace" withdrawn', details: { before: 'open', after: 'withdrawn' } });
    expect((await request(app).patch('/api/worship/requests/1').send({})).status).toBe(403);
    expect(plans.setRequestStatus).toHaveBeenLastCalledWith(LEADER, '1', '');
  });
});
