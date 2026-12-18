// More of /api/admin (server/routes/admin.js): the action history an admin
// reads, the edges of importing the scrape cache, removing sample data that
// real records still use, and every route answering a failure with an error
// rather than a crash.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());
jest.mock('../routes/scraper', () => ({ readData: jest.fn(() => null) }));

const request = require('supertest');
const express = require('express');
const db = require('../db');
const scraper = require('../routes/scraper');
const store = require('../lib/recordStore');
const seed = require('../seed');
const actionLog = require('../lib/actionLog');
const router = require('../routes/admin');

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/admin', router);
  return app;
}

function addUser(name, role = 'approved') {
  const id = db.prepare('INSERT INTO users (provider, provider_id, email, name, role) VALUES (?,?,?,?,?)')
    .run('google', `${name}-id`, `${name.toLowerCase()}@example.com`, name, role).lastInsertRowid;
  return { id, name, role };
}

let ADMIN, BEN;
beforeEach(() => {
  jest.restoreAllMocks();
  for (const t of ['action_log', 'visitor_visits', 'visitors', 'anniversaries', 'deacon_duties', 'deacons', 'attendance', 'scraped_meta', 'users']) {
    db.prepare(`DELETE FROM "${t}"`).run();
  }
  scraper.readData.mockReset();
  scraper.readData.mockReturnValue(null);
  ADMIN = addUser('Ada', 'admin');
  BEN = addUser('Ben');
});

describe('GET /api/admin/action-log', () => {
  beforeEach(() => {
    actionLog.record(ADMIN, { area: 'visitors', action: 'create', entity: 'guest', summary: 'Added Jo Reed' });
    actionLog.record(BEN, { area: 'attendance', action: 'update', entity: 'attendance record', summary: 'Fixed the AM count' });
    actionLog.record({ ...BEN, impersonatedBy: ADMIN }, { area: 'attendance', action: 'delete', entity: 'attendance record', summary: 'Removed a duplicate' });
    actionLog.record(null, { action: 'other', summary: 'Nightly sync' });
  });

  test('lists every entry newest first, with the people and areas the filters can offer', async () => {
    const res = await request(buildApp(ADMIN)).get('/api/admin/action-log');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(4);
    expect(res.body.rows.map(r => r.summary)).toEqual(['Nightly sync', 'Removed a duplicate', 'Fixed the AM count', 'Added Jo Reed']);
    expect(res.body.actors).toEqual([
      { id: ADMIN.id, name: 'Ada', entries: 1 },
      { id: BEN.id, name: 'Ben', entries: 2 },
      { id: null, name: 'the site', entries: 1 },
    ]);
    // An entry outside any area is not offered as an area to filter on.
    expect(res.body.areas).toEqual([{ area: 'attendance', entries: 2 }, { area: 'visitors', entries: 1 }]);
    expect(res.body.impersonated).toBe(1);
  });

  test('filters from the query string, trimming the search', async () => {
    const get = q => request(buildApp(ADMIN)).get('/api/admin/action-log').query(q).then(r => r.body);
    expect((await get({ area: 'attendance' })).total).toBe(2);
    expect((await get({ action: 'create' })).rows.map(r => r.summary)).toEqual(['Added Jo Reed']);
    expect((await get({ entity: 'guest' })).total).toBe(1);
    expect((await get({ userId: String(ADMIN.id) })).rows.map(r => r.summary)).toEqual(['Removed a duplicate', 'Added Jo Reed']);
    expect((await get({ search: '  duplicate  ' })).total).toBe(1);
    expect((await get({ actingOnly: 'true' })).rows.map(r => r.summary)).toEqual(['Removed a duplicate']);
    expect((await get({ actingOnly: 'yes' })).total).toBe(4);       // only the word true switches it on
    expect((await get({ limit: '1', offset: '1' })).rows.map(r => r.summary)).toEqual(['Removed a duplicate']);
  });

  test('is admin-only', async () => {
    expect((await request(buildApp(BEN)).get('/api/admin/action-log')).status).toBe(403);
    expect((await request(buildApp(null)).get('/api/admin/action-log')).status).toBe(401);
  });

  test('a failure is a 500 with the reason', async () => {
    jest.spyOn(actionLog, 'list').mockImplementation(() => { throw new Error('no such table'); });
    const res = await request(buildApp(ADMIN)).get('/api/admin/action-log');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, error: 'no such table' });
  });
});

describe('POST /api/admin/import-cache, the edges', () => {
  test('a guest already on file is matched by name, whatever the case and spacing, and keeps their details', async () => {
    const vid = db.prepare("INSERT INTO visitors (name, phone, created_at) VALUES ('Jo Reed', '256-555-0100', '2026-01-01')").run().lastInsertRowid;
    db.prepare("INSERT INTO visitor_visits (visitor_id, date, service) VALUES (?, '01/04/26', 'AM')").run(vid);
    scraper.readData.mockReturnValue({
      visitors: [
        { name: '  jo reed ', comments: 'came with the Hills', visits: [{ date: '11/08/26', service: 'AM' }] },
        { name: 'Kim Lee' },
      ],
    });
    const res = await request(buildApp(ADMIN)).post('/api/admin/import-cache');
    expect(res.status).toBe(200);
    expect(res.body.counts.visitors).toBe(2);
    expect(db.prepare('SELECT name, phone, comments FROM visitors WHERE id = ?').get(vid))
      .toEqual({ name: 'Jo Reed', phone: '256-555-0100', comments: 'came with the Hills' });
    // The visits are the cache's, replacing what was there.
    expect(db.prepare('SELECT date FROM visitor_visits WHERE visitor_id = ?').all(vid)).toEqual([{ date: '11/08/26' }]);
    expect(db.prepare("SELECT comments FROM visitors WHERE name = 'Kim Lee'").get().comments).toBe('');
  });

  test('a birthday keeps a whole-number year and a hidden year; anything else is not known', async () => {
    scraper.readData.mockReturnValue({
      anniversaries: [
        { month: 'June', date: 'June 3', names: 'Jo', monthNum: 6, day: 3, year: 1990, hideYear: true },
        { date: 'July 4', names: 'Sam', year: '1985', hideYear: 'yes' },
      ],
    });
    await request(buildApp(ADMIN)).post('/api/admin/import-cache').expect(200);
    expect(db.prepare('SELECT names, month, month_num, day, year, hide_year FROM anniversaries ORDER BY id').all()).toEqual([
      { names: 'Jo', month: 'June', month_num: 6, day: 3, year: 1990, hide_year: 1 },
      { names: 'Sam', month: '', month_num: 0, day: 0, year: null, hide_year: 0 },
    ]);
  });

  test('a deacon with no duties listed is still a deacon, and the scrape time and warnings are kept', async () => {
    scraper.readData.mockReturnValue({
      deacons: [{ name: 'Ray' }, { name: 'Tom', duties: ['Grounds', 'Benevolence'] }],
      lastUpdated: '2026-11-08T12:00:00.000Z',
      warnings: ['sermons: page moved'],
    });
    await request(buildApp(ADMIN)).post('/api/admin/import-cache').expect(200);
    expect(db.prepare('SELECT name FROM deacons ORDER BY id').all().map(d => d.name)).toEqual(['Ray', 'Tom']);
    expect(db.prepare('SELECT duty, position FROM deacon_duties ORDER BY position').all())
      .toEqual([{ duty: 'Grounds', position: 0 }, { duty: 'Benevolence', position: 1 }]);
    expect(db.prepare('SELECT last_updated, last_warnings FROM scraped_meta WHERE id = 1').get())
      .toEqual({ last_updated: '2026-11-08T12:00:00.000Z', last_warnings: '["sermons: page moved"]' });
  });

  test('with no scrape time in the cache, the import is stamped now', async () => {
    scraper.readData.mockReturnValue({ attendance: [] });
    const before = Date.now();
    await request(buildApp(ADMIN)).post('/api/admin/import-cache').expect(200);
    const meta = db.prepare('SELECT last_updated, last_warnings FROM scraped_meta WHERE id = 1').get();
    expect(Date.parse(meta.last_updated)).toBeGreaterThanOrEqual(before - 1000);
    expect(meta.last_warnings).toBe('[]');
  });
});

describe('GET /api/admin/scrape-status, warnings', () => {
  test('a warning is filed under its section by the name before the colon, whatever the case', async () => {
    db.prepare("INSERT INTO scraped_meta (id, last_updated, last_warnings) VALUES (1, '2026-11-08', ?)")
      .run(JSON.stringify(['Attendance: table missing', 'deacons: slow', 'unrelated note']));
    const { body } = await request(buildApp(ADMIN)).get('/api/admin/scrape-status');
    const byKey = Object.fromEntries(body.sections.map(s => [s.key, s]));
    expect(byKey.attendance).toMatchObject({ status: 'error', warnings: ['Attendance: table missing'] });
    expect(byKey.deacons).toMatchObject({ status: 'error', warnings: ['deacons: slow'] });
    expect(byKey.sermons.warnings).toEqual([]);
    expect(body.allWarnings).toHaveLength(3);
  });

  test('warnings that cannot be read are a 500, not a crash', async () => {
    db.prepare("INSERT INTO scraped_meta (id, last_updated, last_warnings) VALUES (1, '2026-11-08', 'not json')").run();
    const res = await request(buildApp(ADMIN)).get('/api/admin/scrape-status');
    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });
});

describe('GET /api/admin/overview, failures', () => {
  test('a table that cannot be counted reads as 0, and the rest are still counted', async () => {
    const real = db.prepare.bind(db);
    jest.spyOn(db, 'prepare').mockImplementation(sql => {
      if (/FROM sermons$/.test(sql)) throw new Error('no such table: sermons');
      return real(sql);
    });
    db.prepare('INSERT INTO attendance (date, service, count) VALUES (?,?,?)').run('2026-11-08', 'AM', 200);
    const { body } = await request(buildApp(ADMIN)).get('/api/admin/overview');
    expect(body.success).toBe(true);
    expect(body.counts.sermons).toBe(0);
    expect(body.counts.attendance).toBe(1);
  });

  test('when the database cannot be read at all it is a 500', async () => {
    const real = db.prepare.bind(db);
    jest.spyOn(db, 'prepare').mockImplementation(sql => {
      if (/scraped_meta/.test(sql)) throw new Error('database is locked');
      return real(sql);
    });
    const res = await request(buildApp(ADMIN)).get('/api/admin/overview');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, error: 'database is locked' });
  });
});

describe('sample data, the edges', () => {
  test('asking for nothing that can be filled is a 400 with the reason, and nothing is logged', async () => {
    const res = await request(buildApp(ADMIN)).post('/api/admin/sample-data').send({ generators: ['no-such-part', 'users'] });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, error: 'sample data: none of those parts of the site can be filled' });
    expect(db.prepare('SELECT COUNT(*) n FROM action_log').get().n).toBe(0);
  });

  test('a note is trimmed to 200 characters and the batch is credited to the admin', async () => {
    const generate = jest.spyOn(seed, 'generate').mockReturnValue({ batch: 'sample-x', total: 0, made: {} });
    jest.spyOn(seed, 'batches').mockReturnValue([]);
    await request(buildApp(ADMIN)).post('/api/admin/sample-data').send({ generators: ['directory'], scale: 2, note: `  ${'n'.repeat(300)}  ` }).expect(200);
    expect(generate).toHaveBeenCalledWith({ generators: ['directory'], scale: 2, note: 'n'.repeat(200), by: 'Ada' });
  });

  test('removing a batch whose rows real records still use says how many were kept', async () => {
    jest.spyOn(seed, 'batches').mockReturnValue([{ id: 'sample-1' }]);
    jest.spyOn(seed, 'remove').mockReturnValue({ rows: 5, deleted: 3, kept: [{ table: 'directory', id: 1 }, { table: 'directory', id: 2 }] });
    const res = await request(buildApp(ADMIN)).delete('/api/admin/sample-data/sample-1');
    expect(res.body).toMatchObject({ success: true, deleted: 3, rows: 5 });
    expect(db.prepare("SELECT summary FROM action_log WHERE entity = 'sample data'").get().summary)
      .toBe('Removed 3 rows of sample data (sample-1); kept 2 that real records still use');
  });

  test('a failure listing or removing sample data is a 500', async () => {
    jest.spyOn(seed, 'catalogue').mockImplementation(() => { throw new Error('generators missing'); });
    expect((await request(buildApp(ADMIN)).get('/api/admin/sample-data')).body).toEqual({ success: false, error: 'generators missing' });
    jest.spyOn(seed, 'batches').mockImplementation(() => { throw new Error('seed tables gone'); });
    const res = await request(buildApp(ADMIN)).delete('/api/admin/sample-data/sample-1');
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('seed tables gone');
  });
});

describe('the table editor, failures', () => {
  test('an error from the store carries its own status, or 400', async () => {
    jest.spyOn(store, 'create').mockReturnValue({ error: 'Not yours to write', status: 403 });
    jest.spyOn(store, 'update').mockReturnValue({ error: 'Not found', status: 404 });
    jest.spyOn(store, 'remove').mockReturnValue({ error: 'Still in use' });
    const app = buildApp(ADMIN);
    expect((await request(app).post('/api/admin/sermons').send({ title: 'x' })).status).toBe(403);
    expect((await request(app).patch('/api/admin/sermons/1').send({ title: 'x' })).status).toBe(404);
    const del = await request(app).delete('/api/admin/sermons/1');
    expect(del.status).toBe(400);
    expect(del.body).toEqual({ success: false, error: 'Still in use' });
  });

  test('a throw anywhere in the editor is a 500 with the reason', async () => {
    for (const fn of ['list', 'create', 'update', 'remove']) {
      jest.spyOn(store, fn).mockImplementation(() => { throw new Error(`${fn} broke`); });
    }
    const app = buildApp(ADMIN);
    expect((await request(app).get('/api/admin/sermons')).body).toEqual({ success: false, error: 'list broke' });
    expect((await request(app).post('/api/admin/sermons').send({})).body.error).toBe('create broke');
    expect((await request(app).patch('/api/admin/sermons/1').send({})).body.error).toBe('update broke');
    expect((await request(app).delete('/api/admin/sermons/1')).body.error).toBe('remove broke');
  });

  test('an empty body is passed on as an empty object', async () => {
    const create = jest.spyOn(store, 'create').mockReturnValue({ row: { id: 1 } });
    const update = jest.spyOn(store, 'update').mockReturnValue({ row: { id: 1 } });
    const app = express();
    app.use((req, _res, next) => { req.user = ADMIN; next(); });
    app.use('/api/admin', router);
    expect((await request(app).post('/api/admin/sermons')).body).toEqual({ success: true, row: { id: 1 } });
    await request(app).patch('/api/admin/sermons/1').expect(200);
    expect(create).toHaveBeenCalledWith('sermons', {}, ADMIN);
    expect(update).toHaveBeenCalledWith('sermons', '1', {}, ADMIN);
  });

  test('clearing a table is recorded under its area, with how many went', async () => {
    db.prepare('INSERT INTO attendance (date, service, count) VALUES (?,?,?)').run('2026-11-08', 'AM', 200);
    db.prepare('INSERT INTO attendance (date, service, count) VALUES (?,?,?)').run('2026-11-15', 'AM', 210);
    await request(buildApp(ADMIN)).delete('/api/admin/attendance').expect(200);
    expect(db.prepare('SELECT user_id, area, action, entity, summary, details FROM action_log').get()).toEqual({
      user_id: ADMIN.id, area: 'attendance', action: 'delete', entity: 'attendance record',
      summary: 'Cleared every row from attendance (2 removed)', details: JSON.stringify({ table: 'attendance', removed: 2 }),
    });
  });

  test('clearing a table that fails is a 500', async () => {
    const real = db.prepare.bind(db);
    jest.spyOn(db, 'prepare').mockImplementation(sql => {
      if (/^DELETE FROM "sermons"$/.test(sql)) throw new Error('database is locked');
      return real(sql);
    });
    const res = await request(buildApp(ADMIN)).delete('/api/admin/sermons');
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('database is locked');
  });
});
