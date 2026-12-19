// Who may edit a household: every parent at the address may change everybody
// there and the things the household shares, and a child only their own entry
// (lib/householdRights.js).
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const rights  = require('../lib/householdRights');
const profileRouter = require('../routes/profile');
const mapRouter     = require('../routes/memberMap');

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/profile', profileRouter);
  app.use('/api/member-map', mapRouter);
  return app;
}

function addPerson(fields) {
  const cols = Object.keys(fields);
  const { lastInsertRowid } = db.prepare(
    `INSERT INTO directory (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
  ).run(...cols.map(c => fields[c]));
  return db.prepare('SELECT * FROM directory WHERE id = ?').get(lastInsertRowid);
}

const markK12 = id => db.prepare("INSERT INTO person_work (directory_id, student_level, grade) VALUES (?, 'k12', '9')").run(id);
const bornIn  = (id, year, month = null, day = null) => db.prepare(
  'INSERT INTO person_dates (directory_id, birth_year, birth_month, birth_day) VALUES (?, ?, ?, ?)'
).run(id, year, month, day);

// The Harris household: two parents, a teenager marked K-12, a younger child
// known only by a birthday, and a grown son still living at home.
let DAD, MUM, TEEN, LITTLE, GROWN, STRANGER;
let DAD_USER, MUM_USER, TEEN_USER, LITTLE_USER, GROWN_USER, KEEPER, PENDING_MUM;

beforeEach(() => {
  for (const t of ['person_work', 'person_dates', 'worship_preferences', 'action_log', 'users', 'directory']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  const home = { address: '12 Oak St', city: 'Harvest', state: 'AL', zip: '35749' };
  DAD      = addPerson({ name: 'Ray Harris', ...home });
  MUM      = addPerson({ name: 'Jo Harris',  ...home });
  TEEN     = addPerson({ name: 'Sam Harris', ...home });
  LITTLE   = addPerson({ name: 'Bea Harris', ...home });
  GROWN    = addPerson({ name: 'Tom Harris', ...home });
  STRANGER = addPerson({ name: 'Pat Nolan',  address: '99 Elm St', zip: '35749' });
  markK12(TEEN.id);
  bornIn(LITTLE.id, new Date().getFullYear() - 8);
  bornIn(GROWN.id, new Date().getFullYear() - 22);

  // Real account rows, so the action history can name who made each change.
  const addUser = db.prepare("INSERT INTO users (id, provider, provider_id, email, name, role) VALUES (?, 'local', ?, ?, ?, ?)");
  [1, 2, 3, 4, 5, 6].forEach(id => addUser.run(id, String(id), `u${id}@example.org`, `User ${id}`, 'approved'));
  addUser.run(7, '7', 'u7@example.org', 'User 7', 'pending');

  DAD_USER    = { id: 1, role: 'approved', directory_id: DAD.id,    areas: [] };
  MUM_USER    = { id: 2, role: 'approved', directory_id: MUM.id,    areas: [] };
  TEEN_USER   = { id: 3, role: 'approved', directory_id: TEEN.id,   areas: [] };
  LITTLE_USER = { id: 4, role: 'approved', directory_id: LITTLE.id, areas: [] };
  GROWN_USER  = { id: 5, role: 'approved', directory_id: GROWN.id,  areas: [] };
  KEEPER      = { id: 6, role: 'approved', directory_id: null,      areas: ['directory'] };
  PENDING_MUM = { id: 7, role: 'pending',  directory_id: MUM.id,    areas: [] };
});

// ─── Who counts as a parent ──────────────────────────────────────────────────

describe('isParent', () => {
  test('a grown-up with nothing recorded counts as a parent', () => {
    expect(rights.isParent(DAD)).toBe(true);
    expect(rights.isParent(MUM)).toBe(true);
  });

  test('a K-12 student is a child', () => {
    expect(rights.isChild(TEEN)).toBe(true);
    expect(rights.isParent(TEEN)).toBe(false);
  });

  test('a recorded birthday under 18 is a child, 18 and over is not', () => {
    expect(rights.isChild(LITTLE)).toBe(true);
    expect(rights.isParent(GROWN)).toBe(true);
  });

  test('turning 18 counts from the birthday itself', () => {
    const someone = addPerson({ name: 'Almost Eighteen', address: '12 Oak St', zip: '35749' });
    bornIn(someone.id, 2008, 6, 15);
    expect(rights.isChild(someone, new Date(2026, 5, 14))).toBe(true);
    expect(rights.isChild(someone, new Date(2026, 5, 15))).toBe(false);
  });
});

// ─── Both parents edit everybody ─────────────────────────────────────────────

describe('both parents', () => {
  test.each([['Dad', () => DAD_USER], ['Mum', () => MUM_USER]])('%s may change every person in the household', async (_who, user) => {
    for (const person of [DAD, MUM, TEEN, LITTLE, GROWN]) {
      const res = await request(buildApp(user())).patch(`/api/profile/person/${person.id}`).send({ cell: '256-555-0100' });
      expect(res.status).toBe(200);
      expect(res.body.person.can_edit).toBe(true);
    }
  });

  test('each parent may change the other parent\'s worship preferences and dates', async () => {
    const prefs = await request(buildApp(MUM_USER)).put(`/api/profile/person/${DAD.id}/worship`)
      .send({ preferences: { 'Song Leader': 'preferred' } });
    expect(prefs.status).toBe(200);
    const dates = await request(buildApp(DAD_USER)).put(`/api/profile/person/${MUM.id}/dates`)
      .send({ birth_month: 3, birth_day: 4 });
    expect(dates.status).toBe(200);
  });

  test('neither parent reaches another household', async () => {
    const res = await request(buildApp(MUM_USER)).patch(`/api/profile/person/${STRANGER.id}`).send({ cell: 'x' });
    expect(res.status).toBe(403);
  });

  test('My Household marks every card editable for a parent', async () => {
    const res = await request(buildApp(MUM_USER)).get('/api/profile/me');
    expect(res.body.canEditHousehold).toBe(true);
    expect(res.body.household.every(p => p.can_edit)).toBe(true);
  });

  test('either parent may take down the family photo', async () => {
    const res = await request(buildApp(MUM_USER)).delete(`/api/profile/person/${DAD.id}/family-photo`);
    expect(res.status).toBe(200);
  });

  test('either parent may leave the household off the Member Map', async () => {
    const res = await request(buildApp(MUM_USER)).put(`/api/member-map/household/${DAD.id}`).send({ hidden: true });
    expect(res.status).toBe(200);
  });
});

// ─── Children edit only themselves ───────────────────────────────────────────

describe('a child', () => {
  test.each([['a K-12 student', () => TEEN_USER, () => TEEN], ['a child by birthday', () => LITTLE_USER, () => LITTLE]])(
    '%s may change their own entry but nobody else\'s', async (_who, user, self) => {
      const own = await request(buildApp(user())).patch(`/api/profile/person/${self().id}`).send({ cell: '256-555-0101' });
      expect(own.status).toBe(200);
      const parent = await request(buildApp(user())).patch(`/api/profile/person/${DAD.id}`).send({ cell: 'x' });
      expect(parent.status).toBe(403);
      expect(db.prepare('SELECT cell FROM directory WHERE id = ?').get(DAD.id).cell).toBe('');
    });

  test('still sees the household, with only their own card editable', async () => {
    const res = await request(buildApp(TEEN_USER)).get('/api/profile/me');
    expect(res.body.household).toHaveLength(5);
    expect(res.body.canEditHousehold).toBe(false);
    const editable = res.body.household.filter(p => p.can_edit).map(p => p.name);
    expect(editable).toEqual(['Sam Harris']);
  });

  test('may still look at a parent\'s profile', async () => {
    const res = await request(buildApp(TEEN_USER)).get(`/api/profile/person/${DAD.id}`);
    expect(res.status).toBe(200);
    expect(res.body.person.can_edit).toBe(false);
  });

  test('may not change the family photo or the Member Map choice', async () => {
    const photo = await request(buildApp(TEEN_USER)).delete(`/api/profile/person/${TEEN.id}/family-photo`);
    expect(photo.status).toBe(403);
    const map = await request(buildApp(TEEN_USER)).put(`/api/member-map/household/${TEEN.id}`).send({ hidden: true });
    expect(map.status).toBe(403);
    const mine = await request(buildApp(TEEN_USER)).get('/api/member-map');
    expect(mine.body.mine.canChange).toBe(false);
  });

  test('a grown son at home keeps a parent\'s rights', async () => {
    const res = await request(buildApp(GROWN_USER)).patch(`/api/profile/person/${TEEN.id}`).send({ cell: 'y' });
    expect(res.status).toBe(200);
  });
});

// ─── Everyone else, unchanged ────────────────────────────────────────────────

describe('the church office and waiting accounts', () => {
  test('whoever keeps the directory may still change anybody', async () => {
    const res = await request(buildApp(KEEPER)).patch(`/api/profile/person/${TEEN.id}`).send({ cell: 'z' });
    expect(res.status).toBe(200);
    expect(res.body.person.can_edit).toBe(true);
  });

  test('a parent whose account is still waiting cannot change anything yet', async () => {
    const res = await request(buildApp(PENDING_MUM)).patch(`/api/profile/person/${DAD.id}`).send({ cell: 'x' });
    expect(res.status).toBe(403);
    const me = await request(buildApp(PENDING_MUM)).get('/api/profile/me');
    expect(me.body.canEdit).toBe(false);
    expect(me.body.canEditHousehold).toBe(false);
  });
});
