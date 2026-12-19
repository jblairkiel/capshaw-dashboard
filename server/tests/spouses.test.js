// Married couples (lib/spouses.js, lib/spouseLinks.js): a couple keeps one
// wedding anniversary. Linking from the profile, saving either spouse's dates,
// the couples linked from what was already on file, Birthdays & Anniversaries,
// and the directory grid.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const dates   = require('../lib/personDates');
const spouses = require('../lib/spouses');
const grid    = require('../lib/directoryGrid');
const { sharedAnniversary, linkCouplesOnFile } = require('../lib/spouseLinks');
const profileRouter = require('../routes/profile');
const { createMemoryDb } = require('./helpers/memoryDb');

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/profile', profileRouter);
  return app;
}

function addPerson(fields, into = db) {
  const cols = Object.keys(fields);
  const { lastInsertRowid: id } = into.prepare(
    `INSERT INTO directory (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
  ).run(...cols.map(c => fields[c]));
  return into.prepare('SELECT * FROM directory WHERE id=?').get(id);
}

function addDates(person, values, into = db, updatedAt = '2026-12-01 10:00:00') {
  into.prepare(`
    INSERT INTO person_dates (directory_id, birth_month, birth_day, birth_year,
      anniversary_month, anniversary_day, anniversary_year, updated_at)
    VALUES (@id, @birth_month, @birth_day, @birth_year, @anniversary_month, @anniversary_day, @anniversary_year, @updated_at)
  `).run({ ...dates.EMPTY, ...values, id: person.id, updated_at: updatedAt });
}

const anniversary = (id, into = db) => {
  const r = into.prepare('SELECT anniversary_month m, anniversary_day d, anniversary_year y FROM person_dates WHERE directory_id = ?').get(id);
  return r ? [r.m, r.d, r.y] : null;
};

let RAY, JO, KID, SAM, MEMBER, KEEPER;

beforeEach(() => {
  for (const t of ['action_log', 'directory_grid_saves', 'spouses', 'person_dates', 'person_work', 'users', 'directory']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  RAY = addPerson({ name: 'Ray Harris', address: '12 Oak St', zip: '35749' });
  JO  = addPerson({ name: 'Jo Harris',  address: '12 Oak St', zip: '35749' });
  KID = addPerson({ name: 'Kit Harris', address: '12 Oak St', zip: '35749' });
  SAM = addPerson({ name: 'Sam Grant',  address: '9 Elm Rd',  zip: '35749' });
  MEMBER = { id: 1, name: 'Ray Harris', role: 'approved', directory_id: RAY.id };
  KEEPER = { id: 2, name: 'Office',     role: 'approved', areas: ['directory'] };
  const addUser = db.prepare("INSERT INTO users (id, provider, provider_id, name, role) VALUES (?, 'local', ?, ?, 'approved')");
  for (const u of [MEMBER, KEEPER]) addUser.run(u.id, String(u.id), u.name);
});

describe('sharedAnniversary', () => {
  const row = (id, m, d, y, at) => ({ directory_id: id, anniversary_month: m, anniversary_day: d, anniversary_year: y, updated_at: at });

  test('takes the only one given', () => {
    expect(sharedAnniversary(row(1, 6, 2, 1990, 'a'), null)).toEqual({ anniversary_month: 6, anniversary_day: 2, anniversary_year: 1990 });
    expect(sharedAnniversary(row(1, null, null, null, 'a'), row(2, 6, 2, null, 'a')))
      .toEqual({ anniversary_month: 6, anniversary_day: 2, anniversary_year: null });
  });

  test('the same day keeps a year from whichever gave one', () => {
    expect(sharedAnniversary(row(1, 6, 2, null, '2026-12-02'), row(2, 6, 2, 1990, '2026-12-01')))
      .toEqual({ anniversary_month: 6, anniversary_day: 2, anniversary_year: 1990 });
  });

  test('different days keep the one saved most recently', () => {
    expect(sharedAnniversary(row(1, 6, 2, 1990, '2026-12-01 09:00:00'), row(2, 6, 3, 1991, '2026-12-01 10:00:00')))
      .toEqual({ anniversary_month: 6, anniversary_day: 3, anniversary_year: 1991 });
  });
});

describe('linking couples already on file', () => {
  test('links two at one address, keeps the newer anniversary when they differ, and leaves others alone', () => {
    const fresh = createMemoryDb();
    fresh.prepare('DELETE FROM spouses').run();
    const a = addPerson({ name: 'Ray Harris', address: '12 Oak St', zip: '35749' }, fresh);
    const b = addPerson({ name: 'Jo Harris',  address: '12 Oak st ', zip: '35749' }, fresh);
    const c = addPerson({ name: 'Ann Lee',    address: '1 Pine Ln', zip: '35749' }, fresh);
    const d = addPerson({ name: 'Bo Lee',     address: '1 Pine Ln', zip: '35749' }, fresh);
    const e = addPerson({ name: 'Mae Lee',    address: '1 Pine Ln', zip: '35749' }, fresh);
    const f = addPerson({ name: 'Sam Grant',  address: '9 Elm Rd',  zip: '35749' }, fresh);
    const g = addPerson({ name: 'Lou Fair',   address: '7 Ash Ct',  zip: '35749' }, fresh);
    addDates(a, { anniversary_month: 6, anniversary_day: 2, anniversary_year: 1990, birth_month: 1, birth_day: 1 }, fresh, '2026-12-01 09:00:00');
    addDates(b, { anniversary_month: 6, anniversary_day: 3 }, fresh, '2026-12-02 09:00:00');
    // Three at one address: the two who share a day are the couple.
    addDates(c, { anniversary_month: 4, anniversary_day: 9, anniversary_year: 1970 }, fresh);
    addDates(d, { anniversary_month: 4, anniversary_day: 9 }, fresh);
    addDates(e, { anniversary_month: 8, anniversary_day: 1 }, fresh);
    // Different addresses are never linked.
    addDates(f, { anniversary_month: 5, anniversary_day: 5 }, fresh);
    addDates(g, { anniversary_month: 5, anniversary_day: 5 }, fresh);

    expect(linkCouplesOnFile(fresh)).toEqual({ linked: 2, reconciled: 1 });
    const pairs = fresh.prepare('SELECT directory_id, spouse_id FROM spouses ORDER BY directory_id').all();
    expect(pairs).toEqual([
      { directory_id: a.id, spouse_id: b.id }, { directory_id: b.id, spouse_id: a.id },
      { directory_id: c.id, spouse_id: d.id }, { directory_id: d.id, spouse_id: c.id },
    ]);
    expect(anniversary(a.id, fresh)).toEqual([6, 3, null]);
    expect(anniversary(b.id, fresh)).toEqual([6, 3, null]);
    expect(anniversary(d.id, fresh)).toEqual([4, 9, 1970]);
    expect(anniversary(e.id, fresh)).toEqual([8, 1, null]);
    // A birthday is never touched.
    expect(fresh.prepare('SELECT birth_month FROM person_dates WHERE directory_id = ?').get(a.id).birth_month).toBe(1);
    // Running it again finds nobody new.
    expect(linkCouplesOnFile(fresh)).toEqual({ linked: 0, reconciled: 0 });
  });
});

describe('PUT /api/profile/person/:id/dates with a spouse', () => {
  test('the profile lists who they are married to and who in the household they could be', async () => {
    spouses.link(RAY.id, JO.id);
    addDates(JO, { anniversary_month: 6, anniversary_day: 2, anniversary_year: 1990 });
    const res = await request(buildApp(MEMBER)).get(`/api/profile/person/${RAY.id}`);
    expect(res.status).toBe(200);
    expect(res.body.person.spouse).toEqual({ id: JO.id, name: 'Jo Harris' });
    expect(res.body.person.spouse_options.map(o => o.name)).toEqual(['Jo Harris', 'Kit Harris']);
    expect(res.body.person.spouse_options[0]).toMatchObject({
      spouse_id: RAY.id, dates: { anniversary_month: 6, anniversary_day: 2, anniversary_year: 1990 },
    });
  });

  test('linking a spouse puts the anniversary on both, and either can change it for both', async () => {
    addDates(JO, { birth_month: 9, birth_day: 9, anniversary_month: 1, anniversary_day: 1 });
    let res = await request(buildApp(MEMBER)).put(`/api/profile/person/${RAY.id}/dates`)
      .send({ anniversary_month: 6, anniversary_day: 2, anniversary_year: 1990, spouse_id: JO.id });
    expect(res.status).toBe(200);
    expect(res.body.person.spouse).toEqual({ id: JO.id, name: 'Jo Harris' });
    expect(spouses.spouseOf(JO.id)).toBe(RAY.id);
    expect(anniversary(RAY.id)).toEqual([6, 2, 1990]);
    expect(anniversary(JO.id)).toEqual([6, 2, 1990]);
    expect(dates.get(JO.id)).toMatchObject({ birth_month: 9, birth_day: 9 });

    // Jo changes her birthday and the anniversary, without sending spouse_id.
    res = await request(buildApp(MEMBER)).put(`/api/profile/person/${JO.id}/dates`)
      .send({ birth_month: 9, birth_day: 10, anniversary_month: 6, anniversary_day: 3, anniversary_year: 1990 });
    expect(res.status).toBe(200);
    expect(anniversary(RAY.id)).toEqual([6, 3, 1990]);
    expect(dates.get(RAY.id).birth_month).toBeNull();
    expect(spouses.spouseOf(RAY.id)).toBe(JO.id);

    const history = db.prepare('SELECT summary FROM action_log ORDER BY id').all().map(r => r.summary);
    expect(history[0]).toBe('Linked Ray Harris and Jo Harris as a married couple');
  });

  test('linking with a blank anniversary takes the spouse\'s', async () => {
    addDates(JO, { anniversary_month: 6, anniversary_day: 2, anniversary_year: 1990 });
    const res = await request(buildApp(MEMBER)).put(`/api/profile/person/${RAY.id}/dates`)
      .send({ birth_month: 3, birth_day: 14, spouse_id: JO.id });
    expect(res.status).toBe(200);
    expect(res.body.person.dates).toMatchObject({ birth_month: 3, anniversary_month: 6, anniversary_day: 2, anniversary_year: 1990 });
    expect(anniversary(JO.id)).toEqual([6, 2, 1990]);
  });

  test('clearing the anniversary clears it for both, and unlinking keeps each copy', async () => {
    spouses.link(RAY.id, JO.id);
    addDates(RAY, { anniversary_month: 6, anniversary_day: 2 });
    addDates(JO, { anniversary_month: 6, anniversary_day: 2, birth_month: 9, birth_day: 9 });

    await request(buildApp(MEMBER)).put(`/api/profile/person/${RAY.id}/dates`)
      .send({ anniversary_month: 7, anniversary_day: 4, spouse_id: null }).expect(200);
    expect(spouses.spouseOf(RAY.id)).toBeNull();
    expect(spouses.spouseOf(JO.id)).toBeNull();
    // Unlinked first, so Jo keeps the day they shared.
    expect(anniversary(JO.id)).toEqual([6, 2, null]);
    expect(anniversary(RAY.id)).toEqual([7, 4, null]);
    expect(db.prepare('SELECT summary FROM action_log ORDER BY id').get().summary)
      .toBe('Removed the link between Ray Harris and Jo Harris');

    spouses.link(RAY.id, JO.id);
    await request(buildApp(MEMBER)).put(`/api/profile/person/${RAY.id}/dates`).send({}).expect(200);
    expect(anniversary(RAY.id)).toBeNull();
    expect(anniversary(JO.id)).toEqual([null, null, null]);
    expect(dates.get(JO.id).birth_month).toBe(9);
  });

  test('a spouse has to be someone else in the household', async () => {
    const app = buildApp(KEEPER);
    let res = await request(app).put(`/api/profile/person/${RAY.id}/dates`).send({ spouse_id: SAM.id });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('A spouse has to be in the same household');
    res = await request(app).put(`/api/profile/person/${RAY.id}/dates`).send({ spouse_id: RAY.id });
    expect(res.body.error).toBe('Pick someone other than this person as their spouse');
    res = await request(app).put(`/api/profile/person/${RAY.id}/dates`).send({ spouse_id: 'x' });
    expect(res.status).toBe(400);
    expect(spouses.spouseOf(RAY.id)).toBeNull();
  });

  test('a child, who may edit only their own entry, cannot link a parent or change a parent\'s anniversary', async () => {
    db.prepare("INSERT INTO person_work (directory_id, student_level, grade) VALUES (?, 'k12', '9')").run(KID.id);
    db.prepare("INSERT INTO users (id, provider, provider_id, name, role) VALUES (5, 'local', '5', 'Kit', 'approved')").run();
    const child = { id: 5, name: 'Kit Harris', role: 'approved', directory_id: KID.id };
    addDates(JO, { anniversary_month: 6, anniversary_day: 2 });

    let res = await request(buildApp(child)).put(`/api/profile/person/${KID.id}/dates`).send({ spouse_id: JO.id });
    expect(res.status).toBe(403);
    expect(spouses.spouseOf(KID.id)).toBeNull();

    // Linked by the office, the child can still save their birthday, but not
    // a different anniversary.
    spouses.link(KID.id, JO.id);
    dates.save(KID.id, { ...dates.EMPTY, anniversary_month: 6, anniversary_day: 2 });
    res = await request(buildApp(child)).put(`/api/profile/person/${KID.id}/dates`)
      .send({ birth_month: 1, birth_day: 5, anniversary_month: 6, anniversary_day: 2 });
    expect(res.status).toBe(200);
    res = await request(buildApp(child)).put(`/api/profile/person/${KID.id}/dates`)
      .send({ anniversary_month: 7, anniversary_day: 9 });
    expect(res.status).toBe(403);
    expect(anniversary(JO.id)).toEqual([6, 2, null]);
  });

  test('the reply says which saved people this account may edit', async () => {
    const res = await request(buildApp(MEMBER)).put(`/api/profile/person/${RAY.id}/dates`)
      .send({ anniversary_month: 6, anniversary_day: 2, spouse_id: JO.id });
    expect(res.status).toBe(200);
    expect(res.body.person.can_edit).toBe(true);
    expect(res.body.related).toEqual([expect.objectContaining({ id: JO.id, can_edit: true })]);
  });

  test('linking someone new takes both off their earlier links', () => {
    spouses.link(RAY.id, JO.id);
    spouses.link(JO.id, KID.id);
    expect(spouses.spouseOf(RAY.id)).toBeNull();
    expect(spouses.spouseOf(JO.id)).toBe(KID.id);
    expect(db.prepare('SELECT COUNT(*) n FROM spouses').get().n).toBe(2);
  });

  test('removing a person from the directory removes the link', () => {
    spouses.link(RAY.id, JO.id);
    db.prepare('DELETE FROM directory WHERE id = ?').run(JO.id);
    expect(spouses.spouseOf(RAY.id)).toBeNull();
  });
});

describe('Birthdays & Anniversaries', () => {
  test('a linked couple is one row even when they no longer share an address', () => {
    spouses.link(RAY.id, SAM.id);
    dates.save(RAY.id, { ...dates.EMPTY, anniversary_month: 6, anniversary_day: 2 });
    const rows = dates.calendarRows().filter(r => r.kind === 'anniversary');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ names: 'Ray Harris & Sam Grant', date: '6/2', people: [RAY.id, SAM.id] });
  });
});

describe('the directory grid', () => {
  const change = (person, field, from, to) => ({ id: person.id, field, from, to });

  test('an anniversary edit changes the spouse too, and their row comes back', () => {
    spouses.link(RAY.id, JO.id);
    const r = grid.saveChanges([change(RAY, 'anniversary', '', '6/2/1990')], KEEPER);
    expect(r.errors).toEqual([]);
    expect(anniversary(JO.id)).toEqual([6, 2, 1990]);
    expect(r.rows.find(x => x.id === JO.id)).toMatchObject({ anniversary: '6/2/1990' });
  });

  test('editing one spouse\'s birthday in the same save does not undo the other\'s anniversary edit', () => {
    spouses.link(RAY.id, JO.id);
    dates.save(RAY.id, { ...dates.EMPTY, anniversary_month: 1, anniversary_day: 1 });
    // Jo comes after Ray in the save.
    const r = grid.saveChanges([
      change(RAY, 'anniversary', '1/1', '6/2'),
      change(JO, 'birthday', '', '9/9'),
    ], KEEPER);
    expect(r.errors).toEqual([]);
    expect(anniversary(RAY.id)).toEqual([6, 2, null]);
    expect(anniversary(JO.id)).toEqual([6, 2, null]);
    expect(dates.get(JO.id)).toMatchObject({ birth_month: 9, birth_day: 9 });
  });

  test('a couple cannot be given two different anniversaries in one save', () => {
    spouses.link(RAY.id, JO.id);
    const r = grid.saveChanges([change(RAY, 'anniversary', '', '6/2'), change(JO, 'anniversary', '', '6/3')], KEEPER);
    expect(r.saved).toBe(0);
    expect(r.errors[0]).toMatchObject({ field: 'anniversary', error: expect.stringMatching(/are married and share one anniversary/) });
    expect(anniversary(RAY.id)).toBeNull();
  });
});
