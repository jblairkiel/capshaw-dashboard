// More of the sign-up lists: who hears what when names, dates and lists change
// (checked through the notices module), and the corners of emailing about a list.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db = require('../db');
const recordKeeping = require('../lib/recordKeeping');
const notices = require('../mail/notices');
const router = require('../routes/signups');

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/signups', router);
  return app;
}

const addPerson = (name, email = '') => db.prepare('INSERT INTO directory (name, email) VALUES (?, ?)').run(name, email).lastInsertRowid;
function addUser(name, { directoryId = null, areas = [], role = 'approved' } = {}) {
  const id = db.prepare('INSERT INTO users (provider, provider_id, email, name, role, directory_id) VALUES (?,?,?,?,?,?)')
    .run('google', `${name}-id`, `${name.toLowerCase()}@example.com`, name, role, directoryId).lastInsertRowid;
  for (const a of areas) db.prepare('INSERT INTO user_areas (user_id, area) VALUES (?, ?)').run(id, a);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

let MANAGER, MAKER, JOE, NED, joe, ned;
const MEAL = {
  title: 'Fellowship meal', kind: 'one-date',
  dates: [{ date: '2026-11-15' }],
  items: [{ label: 'Main dish', needed: 2 }],
  allowFree: true, freeLabel: 'Something else',
};

beforeEach(() => {
  for (const t of ['mail_outbox', 'action_log', 'signup_entries', 'signup_items', 'signup_dates', 'signup_lists', 'mail_group_members', 'user_areas', 'users', 'directory']) db.prepare(`DELETE FROM ${t}`).run();
  jest.spyOn(recordKeeping, 'churchToday').mockReturnValue('2026-10-11');
  jest.spyOn(notices, 'signups');
  joe = addPerson('Joe Carter', 'joe.carter@example.com');
  ned = addPerson('Ned Long', '');
  MANAGER = addUser('Mona', { areas: ['signups'] });
  MAKER = addUser('Mia');
  JOE = addUser('Joe', { directoryId: joe });
  NED = addUser('Ned', { directoryId: ned });
});
afterEach(() => jest.restoreAllMocks());

const make = (body = MEAL, user = MAKER) => request(buildApp(user)).post('/api/signups').send(body);
const signUp = (user, id, body) => request(buildApp(user)).post(`/api/signups/${id}/entries`).send(body);
const lastLog = entity => db.prepare('SELECT summary FROM action_log WHERE entity = ? ORDER BY id DESC').get(entity).summary;
const subjects = () => notices.signups.mock.calls.map(c => c[1].subject);

describe('reading one list', () => {
  test('a list that is not there is a 404', async () => {
    const res = await request(buildApp(JOE)).get('/api/signups/9999');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not here/);
  });

  test('nobody signed in is turned away; a pending account cannot make one', async () => {
    expect((await request(buildApp(undefined)).get('/api/signups')).status).toBe(401);
    const pending = addUser('Pat', { role: 'pending' });
    expect((await make(MEAL, pending)).status).toBe(403);
  });
});

describe('closing and reopening', () => {
  test('closing is the default; closed: false reopens, and each is logged', async () => {
    const { list } = (await make()).body;
    const closed = await request(buildApp(MAKER)).post(`/api/signups/${list.id}/close`).send({});
    expect(closed.body.list.closed).toBe(true);
    expect(lastLog('sign-up list')).toBe('Closed the sign-up “Fellowship meal”');
    const reopened = await request(buildApp(MAKER)).post(`/api/signups/${list.id}/close`).send({ closed: false });
    expect(reopened.body.list.closed).toBe(false);
    expect(lastLog('sign-up list')).toBe('Reopened the sign-up “Fellowship meal”');
  });

  test('somebody else cannot close it', async () => {
    const { list } = (await make()).body;
    expect((await request(buildApp(NED)).post(`/api/signups/${list.id}/close`).send({})).status).toBe(403);
  });
});

describe('deleting a list', () => {
  test('deleting a list that is not there fails without telling anybody', async () => {
    const res = await request(buildApp(MAKER)).delete('/api/signups/9999');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(notices.signups).not.toHaveBeenCalled();
  });

  test('an empty list is deleted with no names counted', async () => {
    const { list } = (await make()).body;
    expect((await request(buildApp(MAKER)).delete(`/api/signups/${list.id}`)).status).toBe(200);
    expect(lastLog('sign-up list')).toBe('Deleted the sign-up “Fellowship meal”');
    expect(notices.signups.mock.calls[0][0]).toEqual([]);
  });

  test('one name is counted as "name", and that person is told it is gone', async () => {
    const { list } = (await make()).body;
    await signUp(JOE, list.id, { dateId: list.dates[0].id, itemId: list.items[0].id });
    await request(buildApp(MAKER)).delete(`/api/signups/${list.id}`);
    expect(lastLog('sign-up list')).toBe('Deleted the sign-up “Fellowship meal” and its 1 name');
    const [people, notice, ref] = notices.signups.mock.calls[0];
    expect(people).toEqual([expect.objectContaining({ directoryId: joe, name: 'Joe Carter' })]);
    expect(notice).toMatchObject({ subject: 'The sign-up “Fellowship meal” has been taken down', params: {} });
    expect(ref).toBe(`${list.id}:deleted`);
  });

  test('two names are counted as "names"', async () => {
    const { list } = (await make()).body;
    await signUp(JOE, list.id, { dateId: list.dates[0].id, itemId: list.items[0].id });
    await signUp(NED, list.id, { dateId: list.dates[0].id, note: 'Ice' });
    await request(buildApp(MAKER)).delete(`/api/signups/${list.id}`);
    expect(lastLog('sign-up list')).toBe('Deleted the sign-up “Fellowship meal” and its 2 names');
  });
});

describe('moving a date', () => {
  test('somebody down for a free sign-up hears about the move, with the time it now has', async () => {
    const { list } = (await make()).body;
    await signUp(JOE, list.id, { dateId: list.dates[0].id, note: 'Paper plates' });
    const res = await request(buildApp(MAKER)).put(`/api/signups/${list.id}`)
      .send({ ...MEAL, dates: [{ id: list.dates[0].id, date: '2026-11-22', time: '17:30' }], items: [{ id: list.items[0].id, label: 'Main dish', needed: 2 }] });
    expect(res.status).toBe(200);
    expect(subjects()).toEqual(['Date changed on “Fellowship meal”: now 2026-11-22 at 17:30']);
    expect(notices.signups.mock.calls[0][1].lines[0]).toMatch(/You are down for “Paper plates”, which was 2026-11-15 and is now 2026-11-22 at 17:30/);
  });

  test('a change that leaves the date alone tells nobody', async () => {
    const { list } = (await make()).body;
    await signUp(JOE, list.id, { dateId: list.dates[0].id, itemId: list.items[0].id });
    await request(buildApp(MAKER)).put(`/api/signups/${list.id}`)
      .send({ ...MEAL, title: 'Fellowship lunch', dates: [{ id: list.dates[0].id, date: '2026-11-15' }], items: [{ id: list.items[0].id, label: 'Main dish', needed: 2 }] });
    expect(notices.signups).not.toHaveBeenCalled();
  });

  test('a change refused by the list is a 4xx and tells nobody', async () => {
    const { list } = (await make()).body;
    const res = await request(buildApp(MAKER)).put(`/api/signups/${list.id}`).send({ ...MEAL, title: '' });
    expect(res.status).toBe(400);
    expect(notices.signups).not.toHaveBeenCalled();
  });
});

describe('putting somebody else down', () => {
  test('for a free sign-up on a date with a time: they hear what and when', async () => {
    const { list } = (await make({ ...MEAL, dates: [{ date: '2026-11-15', time: '12:00' }] })).body;
    const res = await signUp(MAKER, list.id, { dateId: list.dates[0].id, note: 'Napkins', name: 'Joe Carter' });
    expect(res.status).toBe(200);
    const [, notice] = notices.signups.mock.calls[0];
    expect(notice.subject).toBe('You are down for “Napkins” on “Fellowship meal”');
    expect(notice.lines[0]).toBe('Mia has put you down for “Napkins” on “Fellowship meal”, 2026-11-15 at 12:00.');
  });

  test('for an item on a date with no time: no "at"', async () => {
    const { list } = (await make()).body;
    await signUp(MAKER, list.id, { dateId: list.dates[0].id, itemId: list.items[0].id, name: 'Joe Carter' });
    expect(notices.signups.mock.calls[0][1].lines[0]).toBe('Mia has put you down for “Main dish” on “Fellowship meal”, 2026-11-15.');
    expect(lastLog('sign-up')).toBe('Joe Carter signed up for “Main dish” on “Fellowship meal”, 2026-11-15');
  });

  test('signing yourself up tells nobody', async () => {
    const { list } = (await make()).body;
    await signUp(JOE, list.id, { dateId: list.dates[0].id, note: 'Cups' });
    expect(notices.signups).not.toHaveBeenCalled();
    expect(lastLog('sign-up')).toBe('Joe Carter signed up for “Cups” on “Fellowship meal”, 2026-11-15');
  });
});

describe('taking a name off', () => {
  test('taking your own free sign-up off tells the maker, with the time', async () => {
    const { list } = (await make({ ...MEAL, dates: [{ date: '2026-11-15', time: '12:00' }] })).body;
    const entry = (await signUp(JOE, list.id, { dateId: list.dates[0].id, note: 'Ice' })).body.list.dates[0].free[0];
    await request(buildApp(JOE)).delete(`/api/signups/entries/${entry.id}`);
    const [people, notice, ref] = notices.signups.mock.calls[0];
    expect(people).toEqual([{ userId: MAKER.id }]);
    expect(notice.subject).toBe('Joe Carter took their name off “Fellowship meal”');
    expect(notice.lines[0]).toBe('Joe Carter is no longer down for “Ice” on “Fellowship meal”, 2026-11-15 at 12:00.');
    expect(ref).toBe(`${list.id}:entry:${entry.id}:withdrawn`);
  });

  test('a name you were put down under by someone else is still yours to take off, by your directory entry', async () => {
    const { list } = (await make()).body;
    const entry = (await signUp(MAKER, list.id, { dateId: list.dates[0].id, itemId: list.items[0].id, name: 'Joe Carter' })).body.list.dates[0].items[0].entries[0];
    notices.signups.mockClear();
    const res = await request(buildApp(JOE)).delete(`/api/signups/entries/${entry.id}`);
    expect(res.status).toBe(200);
    expect(subjects()).toEqual(['Joe Carter took their name off “Fellowship meal”']);
  });

  test('when the maker\'s account is gone, taking your own name off tells nobody', async () => {
    const { list } = (await make()).body;
    const entry = (await signUp(JOE, list.id, { dateId: list.dates[0].id, itemId: list.items[0].id })).body.list.dates[0].items[0].entries[0];
    db.prepare('UPDATE signup_lists SET created_by = NULL WHERE id = ?').run(list.id);
    const res = await request(buildApp(JOE)).delete(`/api/signups/entries/${entry.id}`);
    expect(res.status).toBe(200);
    expect(notices.signups).not.toHaveBeenCalled();
  });

  test('the maker taking somebody off tells that person', async () => {
    const { list } = (await make()).body;
    const entry = (await signUp(NED, list.id, { dateId: list.dates[0].id, itemId: list.items[0].id })).body.list.dates[0].items[0].entries[0];
    await request(buildApp(MAKER)).delete(`/api/signups/entries/${entry.id}`);
    expect(subjects()).toEqual(['You are no longer down for “Main dish” on “Fellowship meal”']);
    expect(notices.signups.mock.calls[0][1].lines[0]).toBe('Mia has taken your name off “Main dish” on “Fellowship meal”, 2026-11-15.');
  });

  test('a name on a date that has passed comes off without telling anybody', async () => {
    const { list } = (await make()).body;
    const entry = (await signUp(NED, list.id, { dateId: list.dates[0].id, itemId: list.items[0].id })).body.list.dates[0].items[0].entries[0];
    recordKeeping.churchToday.mockReturnValue('2026-12-01');
    const res = await request(buildApp(MAKER)).delete(`/api/signups/entries/${entry.id}`);
    expect(res.status).toBe(200);
    expect(notices.signups).not.toHaveBeenCalled();
    expect(lastLog('sign-up')).toBe('Took Ned Long off “Fellowship meal”');
  });

  test('a name that is not there fails', async () => {
    const res = await request(buildApp(MAKER)).delete('/api/signups/entries/9999');
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe('emailing about a list', () => {
  let list;
  beforeEach(async () => { list = (await make()).body.list; });
  const email = (user, body, path = 'email') => request(buildApp(user)).post(`/api/signups/${list.id}/${path}`).send(body);

  test('a list that is not there is a 404, for the preview and the send', async () => {
    expect((await request(buildApp(MAKER)).post('/api/signups/9999/email/preview').send({})).status).toBe(404);
    expect((await request(buildApp(MAKER)).post('/api/signups/9999/email').send({ message: 'Hi' })).status).toBe(404);
  });

  test('the preview is refused to somebody who did not make it', async () => {
    expect((await email(NED, {}, 'email/preview')).status).toBe(403);
  });

  test('a group that does not exist is a 400', async () => {
    const res = await email(MANAGER, { to: 'no-such-group', message: 'Hi' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('No such email group');
  });

  test('with no message and no subject, the preview still builds, for nobody yet', async () => {
    const res = await request(buildApp({ ...MAKER, name: '' })).post(`/api/signups/${list.id}/email/preview`).send({});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ audience: 'everyone signed up', count: 0 });
  });

  test('nobody to send to: nobody signed up has an email address', async () => {
    db.prepare("UPDATE users SET email = '' WHERE id = ?").run(NED.id);
    await signUp(NED, list.id, { dateId: list.dates[0].id, itemId: list.items[0].id });
    const res = await email(MAKER, { message: 'Hi all' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Nobody there has an email address/);
    const preview = await email(MAKER, { message: 'Hi all' }, 'email/preview');
    expect(preview.body.missing.length).toBe(1);
  });

  test('one recipient is logged as one "person"', async () => {
    await signUp(JOE, list.id, { dateId: list.dates[0].id, itemId: list.items[0].id });
    const res = await email(MAKER, { message: 'See you there' });
    expect(res.body.sent).toBe(1);
    expect(lastLog('sign-up email')).toBe('Emailed everyone signed up about “Fellowship meal” (1 person)');
  });

  test('two recipients are logged as "people", and a long message is cut to 5000 characters', async () => {
    const amy = addPerson('Amy Bell', 'amy@example.com');
    const AMY = addUser('Amy', { directoryId: amy });
    await signUp(JOE, list.id, { dateId: list.dates[0].id, itemId: list.items[0].id });
    await signUp(AMY, list.id, { dateId: list.dates[0].id, itemId: list.items[0].id });
    const preview = await email(MAKER, { message: 'x'.repeat(6000) }, 'email/preview');
    expect(preview.body.body).toContain('x'.repeat(5000));
    expect(preview.body.body).not.toContain('x'.repeat(5001));
    const res = await email(MAKER, { message: 'See you there' });
    expect(res.body.sent).toBe(2);
    expect(lastLog('sign-up email')).toBe('Emailed everyone signed up about “Fellowship meal” (2 people)');
  });
});
