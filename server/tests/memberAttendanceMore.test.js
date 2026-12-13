// More of Member Attendance over HTTP: a roll that cannot be read, requests with
// no body, serving a photo that is on file (and refusing one that is not safe),
// the status list's 404s, and every way an upload can go wrong.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const fs      = require('fs');
const path    = require('path');
const request = require('supertest');
const express = require('express');
const db      = require('../db');
const importer = require('../lib/memberAttendanceImport');
const router  = require('../routes/memberAttendance');
const { buildXlsx } = require('./helpers/xlsxFixture');

const TRACKER = { id: 2, name: 'Roll Keeper', role: 'approved', areas: ['member-attendance'] };

function buildApp(user = TRACKER, { json = true } = {}) {
  const app = express();
  if (json) app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/member-attendance', router);
  return app;
}

const status = label => db.prepare('SELECT id FROM attendance_statuses WHERE label = ?').get(label).id;
const addPerson = (name, photo = '') => db.prepare('INSERT INTO directory (name, photo) VALUES (?, ?)').run(name, photo).lastInsertRowid;

beforeAll(() => {
  db.prepare("INSERT INTO users (id, provider, provider_id, email, name, role) VALUES (2, 'local', 'u2', 'u2@example.invalid', 'Roll Keeper', 'approved')").run();
});

beforeEach(() => {
  db.prepare('DELETE FROM member_attendance').run();
  db.prepare('DELETE FROM action_log').run();
  db.prepare('DELETE FROM directory').run();
});
afterEach(() => jest.restoreAllMocks());

describe('the roll', () => {
  test('with a date or service, a roll that cannot be read is a 400 with the reason', async () => {
    const badDate = await request(buildApp()).get('/api/member-attendance/roll?date=nope&service=Sunday%20AM%20Worship');
    expect(badDate.status).toBe(400);
    expect(badDate.body.error).toMatch(/YYYY-MM-DD/);
    const badService = await request(buildApp()).get('/api/member-attendance/roll?date=2026-09-27&service=Nope');
    expect(badService.body.error).toBe('No such service');
    const onlyService = await request(buildApp()).get('/api/member-attendance/roll?service=Sunday%20AM%20Worship');
    expect(onlyService.status).toBe(400);
  });

  test('a mark sent with no body at all is refused, not a crash', async () => {
    const res = await request(buildApp(TRACKER, { json: false })).put('/api/member-attendance/roll/mark');
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  test('marking the rest with no body, or a bad one, is refused and logs nothing', async () => {
    const none = await request(buildApp(TRACKER, { json: false })).post('/api/member-attendance/roll/mark-rest');
    expect(none.status).toBe(400);
    const bad = await request(buildApp()).post('/api/member-attendance/roll/mark-rest').send({ date: '2026-09-27', service: 'Nope', statusId: status('Absent') });
    expect(bad.status).toBe(400);
    expect(db.prepare('SELECT COUNT(*) AS n FROM action_log').get().n).toBe(0);
  });
});

describe('photos', () => {
  test('a photo on file is sent, privately cached for a day', async () => {
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    fs.writeFileSync(path.join(process.env.CAPSHAW_PHOTO_DIR, 'ada_1.jpg'), bytes);
    const ada = addPerson('Ada Archer', 'ada_1.jpg');
    const res = await request(buildApp()).get(`/api/member-attendance/photo/${ada}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, max-age=86400');
    expect(Buffer.compare(res.body, bytes)).toBe(0);
  });

  test('a name that is not a plain photo filename is never looked up', async () => {
    const eve = addPerson('Eve Evans', '../../secrets.txt');
    const res = await request(buildApp()).get(`/api/member-attendance/photo/${eve}`);
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('No photo on file');
  });

  test('a photo named but missing from disk, and a person who is not there, are 404s', async () => {
    const gus = addPerson('Gus Grey', 'gone_1.jpg');
    expect((await request(buildApp()).get(`/api/member-attendance/photo/${gus}`)).status).toBe(404);
    expect((await request(buildApp()).get('/api/member-attendance/photo/99999')).status).toBe(404);
  });
});

describe('the status list', () => {
  test('reads the statuses with the palette to choose colours from', async () => {
    const res = await request(buildApp()).get('/api/member-attendance/statuses');
    expect(res.body.statuses.map(s => s.label)).toEqual(expect.arrayContaining(['Present', 'Absent']));
    expect(Array.isArray(res.body.tones)).toBe(true);
    expect(res.body.tones.length).toBeGreaterThan(0);
  });

  test('adding with no body is a 400', async () => {
    expect((await request(buildApp(TRACKER, { json: false })).post('/api/member-attendance/statuses')).status).toBe(400);
  });

  test('changing a status that is not there is a 404; with no body, a real one is a no-op change', async () => {
    const missing = await request(buildApp()).patch('/api/member-attendance/statuses/99999').send({ label: 'x' });
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('No such status');
    const res = await request(buildApp(TRACKER, { json: false })).patch(`/api/member-attendance/statuses/${status('Present')}`);
    expect(res.status).toBe(200);
    expect(res.body.status.label).toBe('Present');
  });

  test('removing a status that is not there is a 404', async () => {
    const res = await request(buildApp()).delete('/api/member-attendance/statuses/99999');
    expect(res.status).toBe(404);
  });
});

describe('importing: what can go wrong with the upload', () => {
  const ONE_DATE = () => buildXlsx({ sheets: [{ name: '2025', rows: [
    ['Name', 45907],
    ['Ada Archer', { v: 'P' }],
  ] }] });

  test('a request that is not a file upload at all asks for a file', async () => {
    const res = await request(buildApp()).post('/api/member-attendance/import').send({ dryRun: 'true' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Choose an Excel file/);
  });

  test('a file over 10 MB is refused by size', async () => {
    const res = await request(buildApp()).post('/api/member-attendance/import')
      .attach('file', Buffer.alloc(10 * 1024 * 1024 + 1), 'huge.xlsx');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('One of those files is over 10 MB.');
  });

  test('a file under some other field name is treated as too many files', async () => {
    const res = await request(buildApp()).post('/api/member-attendance/import')
      .attach('spreadsheet', Buffer.from('x'), 'a.xlsx');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Choose at most 200 files at a time.');
  });

  test('a broken multipart body is "could not be read"', async () => {
    const res = await request(buildApp()).post('/api/member-attendance/import')
      .set('Content-Type', 'multipart/form-data; boundary=XYZ')
      .send('--XYZ\r\nContent-Disposition: form-data; name="file"; filename="a.xlsx"\r\n\r\nabc');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('The files could not be read.');
  });

  test('an error while reading the workbooks is a 400, and is logged to the console', async () => {
    jest.spyOn(importer, 'readFiles').mockRejectedValue(new Error('boom'));
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(buildApp()).post('/api/member-attendance/import').attach('file', Buffer.from('x'), 'a.xlsx');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Those workbooks could not be read.');
    expect(err.mock.calls[0].join(' ')).toMatch(/a\.xlsx - boom/);
  });

  test('JSON fields that do not parse fall back to nothing mapped', async () => {
    addPerson('Ada Archer');
    const res = await request(buildApp()).post('/api/member-attendance/import')
      .attach('file', await ONE_DATE(), 'week.xlsx')
      .field('service', 'Sunday AM Worship')
      .field('keyMap', '{not json')
      .field('personMap', '[[')
      .field('dateMap', 'nope');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/nothing to import/);
  });

  test('one file and one date are logged in the singular', async () => {
    addPerson('Ada Archer');
    const res = await request(buildApp()).post('/api/member-attendance/import')
      .attach('file', await ONE_DATE(), 'week.xlsx')
      .field('service', 'Sunday AM Worship')
      .field('keyMap', JSON.stringify({ 'text:p': status('Present') }));
    expect(res.status).toBe(200);
    expect(res.body.imported).toBe(1);
    const log = db.prepare("SELECT summary, entity_id FROM action_log WHERE entity = 'attendance import'").get();
    expect(log.summary).toBe('Imported 1 attendance marks for Sunday AM Worship from week.xlsx (1 date)');
    expect(log.entity_id).toBe('week.xlsx');
  });
});
