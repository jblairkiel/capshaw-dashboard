// More of Memory Verses over HTTP: the 404s and refusals for sets, practice and
// classes, taking a student out, bringing a class back, a teacher who leaves
// while another stays, and the wording when the actor has no name.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const recordKeeping = require('../lib/recordKeeping');
const router  = require('../routes/memoryVerses');

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/memory-verses', router);
  return app;
}

function addUser(name, { role = 'approved', directoryId = null } = {}) {
  const id = db.prepare('INSERT INTO users (provider, provider_id, email, name, role, directory_id) VALUES (?,?,?,?,?,?)')
    .run('google', `${name}-id`, `${name.toLowerCase()}@example.com`, name, role, directoryId).lastInsertRowid;
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

const as = user => request(buildApp(user));
const setId = slug => db.prepare('SELECT id FROM memory_sets WHERE slug = ?').get(slug).id;
const firstVerse = () => db.prepare('SELECT * FROM memory_verses WHERE set_id = ? ORDER BY position').get(setId('first-verses'));
const lastLog = entity => db.prepare('SELECT summary FROM action_log WHERE entity = ? ORDER BY id DESC').get(entity).summary;
const bell = (userId, kind) => db.prepare('SELECT title, body FROM notifications WHERE user_id = ? AND kind = ? ORDER BY id').all(userId, kind);

jest.spyOn(recordKeeping, 'churchToday').mockImplementation(() => '2026-11-01');

let ANN, BOB, PAT;
const ONE = { title: 'Single verse', category: 'Christian Living', difficulty: 'beginner', audience: 'children',
  verses: [{ reference: 'Psalm 56:3', text: 'When I am afraid, I will put my trust in You.' }] };

beforeEach(() => {
  for (const t of ['notifications', 'action_log', 'memory_scores', 'memory_class_students', 'memory_class_teachers', 'memory_classes', 'memory_practice_days', 'memory_progress', 'users', 'directory']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  db.prepare('DELETE FROM memory_sets WHERE built_in = 0').run();
  ANN = addUser('Ann');
  BOB = addUser('Bob');
  PAT = addUser('Pat', { role: 'pending' });
});

describe('sets', () => {
  test('one verse is logged in the singular', async () => {
    const res = await as(ANN).post('/api/memory-verses/sets').send(ONE);
    expect(res.status).toBe(200);
    expect(lastLog('memory verse set')).toBe('Added the memory verse set "Single verse" (1 verse)');
  });

  test('a set that is not there: reading, changing, removing and copying are 404s', async () => {
    for (const call of [
      as(ANN).get('/api/memory-verses/sets/99999'),
      as(ANN).put('/api/memory-verses/sets/99999').send(ONE),
      as(ANN).delete('/api/memory-verses/sets/99999'),
      as(ANN).post('/api/memory-verses/sets/99999/copy'),
    ]) {
      const res = await call;
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('No such set');
    }
  });

  test('a change the set refuses is a 400 and is not logged', async () => {
    const { id } = (await as(ANN).post('/api/memory-verses/sets').send(ONE)).body.set;
    const res = await as(ANN).put(`/api/memory-verses/sets/${id}`).send({ ...ONE, verses: [] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/at least one verse/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM action_log WHERE action = 'update'").get().n).toBe(0);
  });

  test('copying a set left with no verses is refused with the reason', async () => {
    const { id } = (await as(ANN).post('/api/memory-verses/sets').send(ONE)).body.set;
    db.prepare('DELETE FROM memory_verses WHERE set_id = ?').run(id);
    const res = await as(BOB).post(`/api/memory-verses/sets/${id}/copy`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/at least one verse/);
  });

  test('"my sets" accepts mine=1 as well as mine=true', async () => {
    await as(ANN).post('/api/memory-verses/sets').send(ONE);
    const res = await as(ANN).get('/api/memory-verses/sets?mine=1');
    expect(res.body.sets.map(s => s.title)).toEqual(['Single verse']);
    expect((await as(BOB).get('/api/memory-verses/sets?mine=1')).body.sets).toEqual([]);
  });
});

describe('practice', () => {
  test('a verse that is not there is a 404, and a request with no body too', async () => {
    expect((await as(ANN).post('/api/memory-verses/practice').send({ verseId: 99999, correct: true })).status).toBe(404);
    const bare = express();
    bare.use((req, _res, next) => { req.user = ANN; next(); });
    bare.use('/api/memory-verses', router);
    const res = await request(bare).post('/api/memory-verses/practice');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('No such verse');
  });

  test('anything but the boolean true counts as wrong', async () => {
    const res = await as(ANN).post('/api/memory-verses/practice').send({ verseId: firstVerse().id, correct: 'true' });
    expect(res.body).toMatchObject({ box: 0, learned: false });
  });

  test('a pending account is turned away before anything is read', async () => {
    expect((await as(PAT).post('/api/memory-verses/practice').send({ verseId: firstVerse().id, correct: true })).status).toBe(403);
  });
});

describe('classes', () => {
  let classId;
  beforeEach(async () => {
    classId = (await as(ANN).post('/api/memory-verses/classes').send({ name: 'Sunday juniors' })).body.id;
  });
  const url = (rest = '') => `/api/memory-verses/classes/${classId}${rest}`;

  test('a class needs a name of three letters', async () => {
    const res = await as(ANN).post('/api/memory-verses/classes').send({ name: 'ab' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/at least 3 letters/);
  });

  test('a class that is not there is a 404 for its teachers\' routes', async () => {
    const res = await as(ANN).get('/api/memory-verses/classes/99999');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('No such class');
  });

  test('a term\'s board can be bounded at both ends; a date not in YYYY-MM-DD is ignored', async () => {
    const ok = await as(ANN).get(url('?from=2026-01-01&to=2026-12-31'));
    expect(ok.status).toBe(200);
    const ignored = await as(ANN).get(url('?from=yesterday&to=12/31/2026'));
    expect(ignored.status).toBe(200);
    expect(ignored.body.class.board).toEqual(ok.body.class.board);
  });

  test('a set that is not there is a 404 on the class grid', async () => {
    const res = await as(ANN).get(url('/sets/99999'));
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('No such set');
  });

  test('a rename that is too short is refused; a plain rename is logged as a change', async () => {
    expect((await as(ANN).put(url()).send({ name: 'x' })).status).toBe(400);
    const res = await as(ANN).put(url()).send({ name: 'Sunday juniors (fall)', description: 'Ages 8-10' });
    expect(res.status).toBe(200);
    expect(lastLog('memory verse class')).toBe('Changed the memory verse class "Sunday juniors (fall)"');
  });

  test('a class put away can be brought back', async () => {
    await as(ANN).put(url()).send({ archived: true });
    expect(lastLog('memory verse class')).toBe('Put away the memory verse class "Sunday juniors"');
    const res = await as(ANN).put(url()).send({ archived: false });
    expect(res.body.class.archived).toBe(false);
    expect(lastLog('memory verse class')).toBe('Brought back the memory verse class "Sunday juniors"');
  });

  test('a student can be taken out, with their scores; one who is not there is a 404', async () => {
    const cls = (await as(ANN).post(url('/students')).send({ name: 'Ava (visitor)' })).body.class;
    const ava = cls.students[0];
    await as(ANN).post(url('/scores')).send({ studentId: ava.id, verseId: firstVerse().id, stars: 2 });
    const res = await as(ANN).delete(url(`/students/${ava.id}`));
    expect(res.status).toBe(200);
    expect(res.body.class.students).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM memory_scores').get().n).toBe(0);
    expect(lastLog('memory verse class')).toBe('Took Ava (visitor) out of the memory verse class "Sunday juniors", with their scores');
    const again = await as(ANN).delete(url(`/students/${ava.id}`));
    expect(again.status).toBe(404);
    expect(again.body.error).toBe('That student is not in this class');
  });

  test('a teacher must have an approved account', async () => {
    for (const body of [{ userId: PAT.id }, { userId: 99999 }, {}]) {
      const res = await as(ANN).post(url('/teachers')).send(body);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Choose somebody with an approved account');
    }
  });

  test('a teacher with no name on their account is "Somebody" in the bell', async () => {
    await as({ ...ANN, name: '' }).post(url('/teachers')).send({ userId: BOB.id });
    expect(bell(BOB.id, 'memory-class')[0].title).toBe('Somebody made you a teacher of the memory verse class "Sunday juniors"');
  });

  test('one teacher taking another off keeps the class; somebody not teaching is a 404', async () => {
    await as(ANN).post(url('/teachers')).send({ userId: BOB.id });
    const res = await as(ANN).delete(url(`/teachers/${BOB.id}`));
    expect(res.status).toBe(200);
    expect(res.body.class.teachers.map(t => t.name)).toEqual(['Ann']);
    expect(lastLog('memory verse class')).toBe('Took Bob off teaching the memory verse class "Sunday juniors"');
    const missing = await as(ANN).delete(url(`/teachers/${BOB.id}`));
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('They do not teach this class');
  });

  test('a score the class refuses is a 400; a score by a nameless teacher says "a teacher"', async () => {
    const joeyDir = db.prepare("INSERT INTO directory (name) VALUES ('Joey Ward')").run().lastInsertRowid;
    const joey = addUser('Joey', { directoryId: joeyDir });
    const cls = (await as(ANN).post(url('/students')).send({ directoryId: joeyDir })).body.class;
    const student = cls.students[0];
    expect((await as(ANN).post(url('/scores')).send({ studentId: 99999, verseId: firstVerse().id, stars: 2 })).status).toBe(400);
    const res = await as({ ...ANN, name: '' }).post(url('/scores')).send({ studentId: student.id, verseId: firstVerse().id, stars: 1 });
    expect(res.status).toBe(200);
    expect(bell(joey.id, 'memory-score')[0].body).toMatch(/— scored by a teacher in "Sunday juniors"\.$/);
  });

  test('taking back a score that is not there is a 404; one whose set is gone returns an empty grid', async () => {
    expect((await as(ANN).delete(url('/scores/99999'))).status).toBe(404);
    const ava = (await as(ANN).post(url('/students')).send({ name: 'Ava (visitor)' })).body.class.students[0];
    const { id } = (await as(ANN).post(url('/scores')).send({ studentId: ava.id, verseId: firstVerse().id, stars: 3 })).body;
    db.prepare('UPDATE memory_scores SET set_id = NULL WHERE id = ?').run(id);
    const res = await as(ANN).delete(url(`/scores/${id}`));
    expect(res.status).toBe(200);
    expect(res.body.grid).toEqual([]);
    expect(lastLog('memory verse score')).toBe('Took back Ava (visitor)\'s ★★★ on Genesis 1:1 in "Sunday juniors"');
  });
});
