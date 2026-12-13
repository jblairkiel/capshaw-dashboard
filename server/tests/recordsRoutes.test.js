// The generic record endpoints: which tables a person may write, and what the
// client is told when a write is refused or fails.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const store   = require('../lib/recordStore');
const { TABLES } = require('../lib/recordTables');
const router  = require('../routes/records');

function buildApp(user = null, { json = true } = {}) {
  const app = express();
  if (json) app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/records', router);
  return app;
}

const ADMIN      = { id: 1, role: 'admin',    name: 'Ada' };
const MEMBER     = { id: 2, role: 'approved', name: 'Mel', areas: [] };
const ATTENDANCE = { id: 3, role: 'approved', name: 'Ann', areas: ['attendance'] };
const PENDING    = { id: 4, role: 'pending',  name: 'Pat', areas: [] };

beforeEach(() => {
  for (const t of ['action_log', 'sermons', 'user_areas', 'users']) db.prepare(`DELETE FROM ${t}`).run();
  const insert = db.prepare('INSERT INTO users (id, provider, provider_id, email, name, role) VALUES (?,?,?,?,?,?)');
  for (const u of [ADMIN, MEMBER, ATTENDANCE, PENDING]) insert.run(u.id, 'google', `${u.name}-id`, `${u.name}@example.com`, u.name, u.role);
  db.prepare("INSERT INTO user_areas (user_id, area) VALUES (3, 'attendance')").run();
});
afterEach(() => jest.restoreAllMocks());

describe('GET /api/records — what this person may write', () => {
  test('nobody signed in is turned away', async () => {
    expect((await request(buildApp()).get('/api/records')).status).toBe(401);
  });

  test('a member with no areas may write nothing, but is told which area owns each table', async () => {
    const res = await request(buildApp(MEMBER)).get('/api/records');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.tables).sort()).toEqual(Object.keys(TABLES).sort());
    expect(Object.values(res.body.tables).every(t => t.canWrite === false)).toBe(true);
    expect(res.body.tables.attendance.areas).toContain('attendance');
    // A role-kept table names no area.
    expect(res.body.tables.service_types).toEqual({ areas: [], canWrite: false });
  });

  test('the attendance keeper writes attendance only; the admin writes everything', async () => {
    const mine = (await request(buildApp(ATTENDANCE)).get('/api/records')).body.tables;
    expect(mine.attendance.canWrite).toBe(true);
    expect(mine.sermons.canWrite).toBe(false);
    expect(mine.service_types.canWrite).toBe(false);
    const all = (await request(buildApp(ADMIN)).get('/api/records')).body.tables;
    expect(Object.values(all).every(t => t.canWrite)).toBe(true);
  });
});

describe('refusals', () => {
  test('writing to a table that does not exist is a 404, and reading one too', async () => {
    expect((await request(buildApp(ADMIN)).post('/api/records/nope').send({})).status).toBe(404);
    expect((await request(buildApp(ADMIN)).get('/api/records/nope')).status).toBe(404);
  });

  test('a pending account may not write even a table whose area it holds', async () => {
    const res = await request(buildApp({ ...PENDING, areas: ['attendance'] })).post('/api/records/attendance').send({});
    expect(res.status).toBe(403);
  });

  test('a role-kept table with no entity name is "This is kept by an admin"', async () => {
    const saved = TABLES.service_types.entity;
    delete TABLES.service_types.entity;
    try {
      const res = await request(buildApp(MEMBER)).post('/api/records/service_types').send({ name: 'Gospel meeting' });
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ success: false, error: 'This is kept by an admin. Ask one to change it.', areas: [] });
    } finally {
      TABLES.service_types.entity = saved;
    }
  });
});

describe('writes the store turns down', () => {
  test('a create with no body at all is sent to the store as an empty row', async () => {
    const res = await request(buildApp(ADMIN, { json: false })).post('/api/records/sermons');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, error: 'No valid fields' });
  });

  test('an update with no body at all fails the same way, on a row that exists', async () => {
    const id = db.prepare("INSERT INTO sermons (date, title) VALUES ('2026-11-01', 'Grace')").run().lastInsertRowid;
    const res = await request(buildApp(ADMIN, { json: false })).patch(`/api/records/sermons/${id}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('No valid fields');
  });

  test('an update to a row that is gone is a 404', async () => {
    const res = await request(buildApp(ADMIN)).patch('/api/records/sermons/9999').send({ title: 'x' });
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Not found');
  });

  test('an error with no status of its own is a 400, for create, update and delete', async () => {
    jest.spyOn(store, 'create').mockReturnValue({ error: 'Broken create' });
    jest.spyOn(store, 'update').mockReturnValue({ error: 'Broken update' });
    jest.spyOn(store, 'remove').mockReturnValue({ error: 'Broken delete' });
    const app = buildApp(ADMIN);
    expect((await request(app).post('/api/records/sermons').send({ title: 'x' })).body).toEqual({ success: false, error: 'Broken create' });
    const upd = await request(app).patch('/api/records/sermons/1').send({ title: 'x' });
    expect(upd.status).toBe(400);
    expect(upd.body.error).toBe('Broken update');
    const del = await request(app).delete('/api/records/sermons/1');
    expect(del.status).toBe(400);
    expect(del.body.error).toBe('Broken delete');
  });

  test('a store error carries its own status through', async () => {
    jest.spyOn(store, 'remove').mockReturnValue({ error: 'Locked', status: 409 });
    const res = await request(buildApp(ADMIN)).delete('/api/records/sermons/1');
    expect(res.status).toBe(409);
  });

  test('deleting a row that is already gone succeeds quietly', async () => {
    const res = await request(buildApp(ADMIN)).delete('/api/records/sermons/9999');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(db.prepare('SELECT COUNT(*) AS n FROM action_log').get().n).toBe(0);
  });

  test('a write is logged under the area the writer holds', async () => {
    const res = await request(buildApp(ATTENDANCE)).post('/api/records/attendance').send({ date: '2026-11-01', service_type: 'Sunday AM', count: 120 });
    expect(res.status).toBe(200);
    expect(db.prepare('SELECT area FROM action_log ORDER BY id DESC').get().area).toBe('attendance');
  });
});
