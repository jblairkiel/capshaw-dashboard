// More of /api/work over HTTP: the majors picker, moving more than five
// occupations or none, a download for one person or with an empty title, the
// keeper's refusals, and a workbook that cannot be written.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const ref     = require('../lib/workReference');
const work    = require('../lib/personWork');

const FIXTURE = {
  version: 3,
  sources: { onet: { release: 'test' } },
  occupations: [
    ['29-1141.00', 'Registered Nurses', ''],
    ['47-2111.00', 'Electricians', ''],
  ],
  titles: [['Nurse', '29-1141.00']],
  related: {},
  studyFamilies: [['51', 'Health Professions']],
  studyPrograms: [['51.3801', 'Registered Nursing']],
};

const workRouter = require('../routes/work');
beforeAll(() => {
  ref.useData(FIXTURE);
  ref.reset();
});
afterAll(() => { ref.useData(null); ref.reset(); });

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/work', workRouter);
  return app;
}

const MEMBER = { id: 1, name: 'Mel', role: 'approved', directory_id: null, areas: [] };
const KEEPER = { id: 3, name: 'Keeper', role: 'approved', directory_id: null, areas: ['directory'] };

const addPerson = name => db.prepare('INSERT INTO directory (name) VALUES (?)').run(name).lastInsertRowid;
const give = (id, body) => work.save(id, work.normalize(body).work, null);
const lastLog = () => db.prepare('SELECT summary FROM action_log ORDER BY id DESC').get()?.summary;
const download = (qs, user = KEEPER) => request(buildApp(user)).get(`/api/work/export${qs ? `?${qs}` : ''}`)
  .buffer(true).parse((r, cb) => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });

beforeEach(() => {
  for (const t of ['person_work', 'work_local_terms', 'work_categories', 'directory', 'action_log', 'users']) db.prepare(`DELETE FROM ${t}`).run();
  const add = db.prepare("INSERT INTO users (id, provider, provider_id, email, name, role) VALUES (?, 'local', ?, ?, ?, 'approved')");
  add.run(1, '1', 'm@example.org', 'Mel');
  add.run(3, '3', 'k@example.org', 'Keeper');
});
afterEach(() => jest.restoreAllMocks());

test('the picker offers majors when asked, and occupations for anything else', async () => {
  const majors = await request(buildApp(MEMBER)).get('/api/work/titles?kind=major&q=nursing');
  expect(majors.body.results).toEqual([{ title: 'Registered Nursing', code: '51.3801', family: 'Health Professions' }]);
  const jobs = await request(buildApp(MEMBER)).get('/api/work/titles?kind=sports&q=nurse');
  expect(jobs.body.results[0]).toMatchObject({ title: 'Nurse', code: '29-1141.00' });
  const notText = await request(buildApp(MEMBER)).get('/api/work/titles?q[]=nurse');
  expect(notText.body.results).toEqual([]);
});

test('find with a bad choice is a 400', async () => {
  const res = await request(buildApp(MEMBER)).get('/api/work/find?field=nope');
  expect(res.status).toBe(400);
  expect(res.body.error).toBe('Unknown field');
});

test('adding a category with a bad name is a 400 and is not logged', async () => {
  const res = await request(buildApp(MEMBER)).post('/api/work/categories').send({ name: 42 });
  expect(res.status).toBe(400);
  expect(lastLog()).toBeUndefined();
});

describe('moving occupations', () => {
  test('more than five are summarised as "and N more"', async () => {
    const items = [];
    for (let i = 1; i <= 7; i++) {
      const id = addPerson(`Person ${i}`);
      give(id, { occupation_title: `Job ${i}` });
      items.push({ directory_id: id, slot: 'first' });
    }
    const res = await request(buildApp(KEEPER)).post('/api/work/categories/move').send({ items, category: '47' });
    expect(res.body.moved).toBe(7);
    expect(lastLog()).toBe('Moved Person 1 (Job 1), Person 2 (Job 2), Person 3 (Job 3), Person 4 (Job 4), Person 5 (Job 5) and 2 more to the work category "Construction & Trades"');
  });

  test('putting people back says so', async () => {
    const id = addPerson('Ann');
    give(id, { occupation_title: 'Lineman', occupation_category: '47' });
    await request(buildApp(KEEPER)).post('/api/work/categories/move').send({ items: [{ directory_id: id, slot: 'first' }], category: '' });
    expect(lastLog()).toBe('Put Ann (Lineman) back in the category their job gives');
  });

  test('when nothing ticked could be moved, nothing is logged', async () => {
    const id = addPerson('Kid');
    const res = await request(buildApp(KEEPER)).post('/api/work/categories/move').send({ items: [{ directory_id: id, slot: 'first' }], category: '47' });
    expect(res.status).toBe(200);
    expect(res.body.moved).toBe(0);
    expect(lastLog()).toBeUndefined();
  });

  test('a request with no body is refused', async () => {
    const res = await request(buildApp(KEEPER)).post('/api/work/categories/move');
    expect(res.status).toBe(400);
  });
});

test('merging one occupation is logged in the singular, removing one too', async () => {
  const a = (await request(buildApp(MEMBER)).post('/api/work/categories').send({ name: 'Ministry Support' })).body.category;
  const b = (await request(buildApp(MEMBER)).post('/api/work/categories').send({ name: 'Church Office' })).body.category;
  const id = addPerson('Ann');
  give(id, { occupation_title: 'Secretary', occupation_category: a.id });
  await request(buildApp(KEEPER)).post(`/api/work/categories/${a.id}/merge`).send({ into: b.id });
  expect(lastLog()).toBe('Merged the work category "Ministry Support" into "Church Office" (1 occupation)');
  await request(buildApp(KEEPER)).delete(`/api/work/categories/${b.id}`);
  expect(lastLog()).toBe('Removed the work category "Church Office" (1 occupation moved back)');
});

describe('the download', () => {
  test('one person is logged as "1 person"', async () => {
    give(addPerson('Ann'), { occupation_title: 'Nurse', occupation_code: '29-1141.00' });
    const res = await download('field=29');
    expect(res.status).toBe(200);
    expect(lastLog()).toBe('Downloaded Healthcare (1 person)');
  });

  test('a title with nothing a file name can carry is named "members"', async () => {
    const res = await download(`q=${encodeURIComponent('αβγ')}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/filename="Capshaw members \d{4}-\d{2}-\d{2}\.xlsx"/);
    expect(lastLog()).toMatch(/\(0 people\)$/);
  });

  test('a workbook that cannot be written is a 500 with the reason, and nothing is logged', async () => {
    let isolated;
    jest.isolateModules(() => {
      jest.doMock('../db', () => db);
      jest.doMock('../lib/xlsxWriter', () => ({ writeWorkbook: () => Promise.reject(new Error('disk full')) }));
      isolated = require('../routes/work');
    });
    const app = express();
    app.use((req, _res, next) => { req.user = KEEPER; next(); });
    app.use('/api/work', isolated);
    const res = await request(app).get('/api/work/export');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, error: 'Could not make the file: disk full' });
    expect(lastLog()).toBeUndefined();
  });
});

describe('typed titles and terms', () => {
  test('matching to a code that is not on the list is a 400', async () => {
    const res = await request(buildApp(KEEPER)).post('/api/work/typed/match').send({ title: 'Lineman', code: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Pick an occupation from the list');
  });

  test('matching one person is logged in the singular', async () => {
    give(addPerson('Ann'), { occupation_title: 'Lineman' });
    const res = await request(buildApp(KEEPER)).post('/api/work/typed/match').send({ title: ' Lineman ', code: '47-2111.00' });
    expect(res.body.changed).toBe(1);
    expect(lastLog()).toBe('Matched the typed title "Lineman" to Electricians (1 person)');
  });

  test('removing a term that is not on the list is a 404', async () => {
    const res = await request(buildApp(KEEPER)).delete('/api/work/terms/99999');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('That term is not on the list');
  });

  test('a member who does not keep the directory cannot add terms', async () => {
    expect((await request(buildApp(MEMBER)).post('/api/work/terms').send({ term: 'Sparky', code: '47-2111.00' })).status).toBe(403);
  });
});
