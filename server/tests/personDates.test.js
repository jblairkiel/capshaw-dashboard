// Birthdays and anniversaries typed on a profile (lib/personDates.js): what is
// accepted, who may save them, what the history says, and how they join the
// church website's list on Birthdays & Anniversaries.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const dates   = require('../lib/personDates');
const profileRouter = require('../routes/profile');

function buildApp(user = null) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/profile', profileRouter);
  return app;
}

function addPerson(fields) {
  const cols = Object.keys(fields);
  const { lastInsertRowid: id } = db.prepare(
    `INSERT INTO directory (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
  ).run(...cols.map(c => fields[c]));
  return db.prepare('SELECT * FROM directory WHERE id=?').get(id);
}

const NOW = new Date(2026, 11, 17);
let RAY, JO, SAM, KEEPER, MEMBER, OUTSIDER;

beforeEach(() => {
  db.prepare('DELETE FROM action_log').run();
  db.prepare('DELETE FROM person_dates').run();
  db.prepare('DELETE FROM users').run();
  db.prepare('DELETE FROM directory').run();
  RAY = addPerson({ name: 'Ray Harris', address: '12 Oak St', zip: '35749' });
  JO  = addPerson({ name: 'Jo Harris',  address: '12 Oak St', zip: '35749' });
  SAM = addPerson({ name: 'Sam Grant',  address: '9 Elm Rd',  zip: '35749' });
  MEMBER   = { id: 1, name: 'Ray Harris', role: 'approved', directory_id: RAY.id };
  OUTSIDER = { id: 2, name: 'Sam Grant',  role: 'approved', directory_id: SAM.id };
  KEEPER   = { id: 3, name: 'Office',     role: 'approved', areas: ['directory'] };
  // The history points at the account that made the change.
  const addUser = db.prepare("INSERT INTO users (id, provider, provider_id, name, role) VALUES (?, 'local', ?, ?, 'approved')");
  for (const u of [MEMBER, OUTSIDER, KEEPER]) addUser.run(u.id, String(u.id), u.name);
});

describe('normalize', () => {
  const ok = body => dates.normalize(body, NOW);

  test('takes numbers or numeric strings, and blanks clear a date', () => {
    expect(ok({ birth_month: '3', birth_day: 14, birth_year: '1962', anniversary_month: '', anniversary_day: null }))
      .toEqual({ dates: { ...dates.EMPTY, birth_month: 3, birth_day: 14, birth_year: 1962 } });
    expect(ok({})).toEqual({ dates: { ...dates.EMPTY } });
    expect(ok(null)).toEqual({ dates: { ...dates.EMPTY } });
  });

  test('a year is optional', () => {
    expect(ok({ anniversary_month: 6, anniversary_day: 2 }).dates)
      .toMatchObject({ anniversary_month: 6, anniversary_day: 2, anniversary_year: null });
  });

  test('February 29 is fine without a year or in a leap year, not otherwise', () => {
    expect(ok({ birth_month: 2, birth_day: 29 }).dates.birth_day).toBe(29);
    expect(ok({ birth_month: 2, birth_day: 29, birth_year: 1964 }).dates.birth_year).toBe(1964);
    expect(ok({ birth_month: 2, birth_day: 29, birth_year: 1963 })).toEqual({ error: 'February 29, 1963 is not a date' });
    expect(ok({ birth_month: 4, birth_day: 31 })).toEqual({ error: 'April 31 is not a date' });
    expect(ok({ birth_month: 4, birth_day: 0 })).toEqual({ error: 'April 0 is not a date' });
  });

  test('refuses half a date, a year alone, or what is not a number', () => {
    expect(ok({ birth_month: 3 })).toEqual({ error: 'Pick both the month and the day of the birthday' });
    expect(ok({ anniversary_day: 3 })).toEqual({ error: 'Pick both the month and the day of the anniversary' });
    expect(ok({ birth_year: 1980 })).toEqual({ error: 'Pick both the month and the day of the birthday' });
    expect(ok({ birth_month: 'March', birth_day: 3 })).toEqual({ error: 'The birthday should be given as numbers' });
    expect(ok({ anniversary_month: 1.5, anniversary_day: 3 })).toEqual({ error: 'The anniversary should be given as numbers' });
  });

  test('refuses a month out of range and a year that is too early or in the future', () => {
    expect(ok({ birth_month: 13, birth_day: 1 })).toEqual({ error: 'The birthday month should be from 1 to 12' });
    expect(ok({ birth_month: 1, birth_day: 1, birth_year: 1899 }).error).toBe('The birthday year should be four digits, from 1900 to 2026');
    expect(ok({ anniversary_month: 1, anniversary_day: 1, anniversary_year: 2027 }).error).toBe('The anniversary year should be four digits, from 1900 to 2026');
  });

  test('refuses a wedding year before the birth year', () => {
    expect(ok({ birth_month: 1, birth_day: 1, birth_year: 1990, anniversary_month: 1, anniversary_day: 1, anniversary_year: 1980 }))
      .toEqual({ error: 'The anniversary year is before the birth year' });
  });

  test('uses today when no clock is given', () => {
    expect(dates.normalize({ birth_month: 1, birth_day: 1, birth_year: new Date().getFullYear() }).dates.birth_year)
      .toBe(new Date().getFullYear());
  });
});

describe('saving and reading', () => {
  test('a person with nothing has no row, and saving blanks removes the row', () => {
    expect(dates.get(RAY.id)).toEqual(dates.EMPTY);
    dates.save(RAY.id, { ...dates.EMPTY, birth_month: 3, birth_day: 14 }, 1);
    expect(dates.get(RAY.id)).toMatchObject({ birth_month: 3, birth_day: 14, birth_year: null });
    dates.save(RAY.id, { ...dates.EMPTY, birth_month: 3, birth_day: 15, birth_year: 1960 });
    expect(dates.get(RAY.id)).toMatchObject({ birth_day: 15, birth_year: 1960 });
    expect(dates.save(RAY.id, { ...dates.EMPTY }, 1)).toEqual(dates.EMPTY);
    expect(db.prepare('SELECT COUNT(*) AS n FROM person_dates').get().n).toBe(0);
  });

  test('describe names the days without the years', () => {
    expect(dates.describe({ ...dates.EMPTY, birth_month: 3, birth_day: 14, birth_year: 1962, anniversary_month: 6, anniversary_day: 2, anniversary_year: 1985 }))
      .toBe('birthday March 14 and anniversary June 2');
    expect(dates.describe(dates.EMPTY)).toBe('');
  });

  test('the row goes with the person', () => {
    dates.save(SAM.id, { ...dates.EMPTY, birth_month: 1, birth_day: 2 }, 1);
    db.prepare('DELETE FROM directory WHERE id = ?').run(SAM.id);
    expect(db.prepare('SELECT COUNT(*) AS n FROM person_dates').get().n).toBe(0);
  });
});

describe('PUT /api/profile/person/:id/dates', () => {
  const put = (user, id, body) => request(buildApp(user)).put(`/api/profile/person/${id}/dates`).send(body);

  test('a member saves their own household, and the profile carries the years back', async () => {
    const res = await put(MEMBER, JO.id, { birth_month: 7, birth_day: 4, birth_year: 1964, anniversary_month: 6, anniversary_day: 2, anniversary_year: 1985 });
    expect(res.status).toBe(200);
    expect(res.body.person.dates).toEqual({
      birth_month: 7, birth_day: 4, birth_year: 1964,
      anniversary_month: 6, anniversary_day: 2, anniversary_year: 1985,
    });
    const log = db.prepare('SELECT * FROM action_log ORDER BY id DESC').get();
    expect(log.summary).toBe("Updated Jo Harris's birthday July 4 and anniversary June 2");
    expect(log.summary).not.toMatch(/19\d\d/);
    expect(log.area).toBe('my-household');

    const me = await request(buildApp(MEMBER)).get('/api/profile/me');
    expect(me.body.household.find(p => p.id === JO.id).dates.birth_year).toBe(1964);
  });

  test('clearing both says so in the history', async () => {
    await put(MEMBER, RAY.id, { birth_month: 1, birth_day: 1 });
    const res = await put(MEMBER, RAY.id, {});
    expect(res.status).toBe(200);
    expect(res.body.person.dates).toEqual(dates.EMPTY);
    expect(db.prepare('SELECT summary FROM action_log ORDER BY id DESC').get().summary)
      .toBe("Cleared Ray Harris's birthday and anniversary");
  });

  test('a directory keeper may save anybody, filed under the directory', async () => {
    const res = await put(KEEPER, SAM.id, { birth_month: 2, birth_day: 9 });
    expect(res.status).toBe(200);
    expect(db.prepare('SELECT area FROM action_log ORDER BY id DESC').get().area).toBe('directory');
  });

  test('refuses another household, an unknown person and a bad date', async () => {
    expect((await put(OUTSIDER, RAY.id, { birth_month: 1, birth_day: 1 })).status).toBe(403);
    expect((await put(MEMBER, 99999, { birth_month: 1, birth_day: 1 })).status).toBe(404);
    const bad = await put(MEMBER, RAY.id, { birth_month: 2, birth_day: 30 });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('February 30 is not a date');
    expect(dates.get(RAY.id)).toEqual(dates.EMPTY);
  });
});

describe('the Birthdays & Anniversaries page', () => {
  test('couples share a surname or keep their own', () => {
    expect(dates.coupleNames(['Ray Harris'])).toBe('Ray Harris');
    expect(dates.coupleNames(['Ray Harris', 'Jo Harris'])).toBe('Ray & Jo Harris');
    expect(dates.coupleNames(['Ray Harris', 'Jo Smith'])).toBe('Ray Harris & Jo Smith');
    expect(dates.coupleNames(['Cher', 'Sonny Bono'])).toBe('Cher & Sonny Bono');
    expect(dates.coupleNames([])).toBe('');
  });

  test('one row per birthday and one per couple, years kept to the office', () => {
    dates.save(RAY.id, { ...dates.EMPTY, birth_month: 3, birth_day: 14, birth_year: 1962, anniversary_month: 6, anniversary_day: 2, anniversary_year: 1985 });
    dates.save(JO.id,  { ...dates.EMPTY, anniversary_month: 6, anniversary_day: 2 });
    dates.save(SAM.id, { ...dates.EMPTY, anniversary_month: 6, anniversary_day: 2 });

    const rows = dates.calendarRows();
    expect(rows.map(r => [r.kind, r.names, r.date, r.year])).toEqual([
      ['birthday', 'Ray Harris', '3/14', 1962],
      ['anniversary', 'Ray & Jo Harris', '6/2', 1985],
      ['anniversary', 'Sam Grant', '6/2', null],
    ]);
    expect(rows.every(r => r.hideYear && r.fromProfile)).toBe(true);
    expect(rows[0]).toMatchObject({ month: 'March', monthNum: 3, day: 14, key: `b-${RAY.id}` });
  });

  test('leaves the list alone when nobody has given a date, and when there is no list', () => {
    const data = { anniversaries: [{ names: 'Lee Grant', monthNum: 1, day: 1 }] };
    expect(dates.withProfileDates(data)).toBe(data);
    expect(dates.withProfileDates(null)).toBeNull();
  });

  test("a profile date replaces the site's row for the same person and day, and joins the rest", () => {
    dates.save(RAY.id, { ...dates.EMPTY, birth_month: 3, birth_day: 14, birth_year: 1962, anniversary_month: 6, anniversary_day: 2, anniversary_year: 1985 });
    dates.save(JO.id,  { ...dates.EMPTY, anniversary_month: 6, anniversary_day: 2 });
    const site = [
      { id: 1, names: 'Ray Harris',       monthNum: 3, day: 14, month: 'March', date: '3/14' },
      { id: 2, names: 'Ray & Jo Harris',  monthNum: 6, day: 2,  month: 'June',  date: '6/2' },
      { id: 3, names: 'Ray Harris Jr.',   monthNum: 3, day: 20, month: 'March', date: '3/20' },
      { id: 4, names: 'Lee Grant',        monthNum: 1, day: 5,  month: 'January', date: '1/5' },
      { id: 5, names: 'Ray & Ann Harris', monthNum: 3, day: 14, month: 'March', date: '3/14' },
    ];
    const out = dates.withProfileDates({ lastUpdated: 'x', anniversaries: site }).anniversaries;
    expect(out.map(r => r.names)).toEqual(['Lee Grant', 'Ray & Ann Harris', 'Ray Harris', 'Ray Harris Jr.', 'Ray & Jo Harris']);
    expect(out.map(r => r.id ?? r.key)).toEqual([4, 5, `b-${RAY.id}`, 3, `a-${RAY.id}-${JO.id}`]);
    expect(out.find(r => r.key === `a-${RAY.id}-${JO.id}`)).not.toHaveProperty('people');
  });

  test('copes with a list that has no rows yet', () => {
    dates.save(SAM.id, { ...dates.EMPTY, birth_month: 2, birth_day: 9 });
    expect(dates.withProfileDates({}).anniversaries.map(r => r.names)).toEqual(['Sam Grant']);
  });

  test('sameEntry needs the day, the kind and both names', () => {
    const profile = { kind: 'birthday', monthNum: 3, day: 14, people: [RAY.id] };
    const nameOf = new Map([[RAY.id, 'Ray Harris']]);
    expect(dates.sameEntry({ names: 'Ray Harris', monthNum: '3', day: '14' }, profile, nameOf)).toBe(true);
    expect(dates.sameEntry({ names: 'Ray Harris', monthNum: 3, day: 15 }, profile, nameOf)).toBe(false);
    expect(dates.sameEntry({ names: 'Ray Harris 40 yrs', monthNum: 3, day: 14 }, profile, nameOf)).toBe(false);
    expect(dates.sameEntry({ names: 'Ray Smith', monthNum: 3, day: 14 }, profile, nameOf)).toBe(false);
    expect(dates.sameEntry({ names: 'Ray Harris', monthNum: 3, day: 14 }, profile, new Map([[RAY.id, 'Cher']]))).toBe(false);
    expect(dates.sameEntry({ names: 'Ray Harris', monthNum: 3, day: 14 }, profile, new Map())).toBe(false);
  });
});
