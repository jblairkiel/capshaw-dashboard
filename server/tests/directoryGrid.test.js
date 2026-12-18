// The Member Directory's data grid (lib/directoryGrid.js, routes/directoryGrid.js):
// who may open it, what each validation report counts, how a batch of edits is
// checked and saved, conflicts, undo, "not applicable" marks and the exports.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const grid    = require('../lib/directoryGrid');
const router  = require('../routes/directoryGrid');

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/directory-grid', router);
  return app;
}

function addPerson(fields) {
  const cols = Object.keys(fields);
  const { lastInsertRowid: id } = db.prepare(
    `INSERT INTO directory (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
  ).run(...cols.map(c => fields[c]));
  return db.prepare('SELECT * FROM directory WHERE id=?').get(id);
}

const KEEPER = { id: 1, name: 'Office', role: 'approved', areas: ['directory'] };
const ADMIN  = { id: 2, name: 'Admin', role: 'admin' };
const MEMBER = { id: 3, name: 'Member', role: 'approved', areas: [] };

let RAY, JO, KID, SAM;

beforeEach(() => {
  for (const t of ['action_log', 'directory_grid_saves', 'directory_report_waivers', 'person_dates',
    'person_work', 'worship_preferences', 'users', 'directory']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  RAY = addPerson({ name: 'Ray Harris', address: '12 Oak St', city: 'Toney', state: 'AL', zip: '35773',
    phone: '256-555-0100', email: 'ray@example.com', gender: 'male', membership: 'member', own_photo: 'ray.jpg', photo: 'fam.jpg' });
  JO  = addPerson({ name: 'Jo Harris', address: '12 Oak St', city: 'Toney', state: 'AL', zip: '35773',
    cell: '256-555-0101', gender: 'female', membership: 'member', photo: 'fam.jpg' });
  KID = addPerson({ name: 'Kit Harris', address: '12 Oak St', city: 'Toney', state: '', zip: '35773' });
  SAM = addPerson({ name: 'Sam Grant', gender: 'male', membership: 'member', email: 'sam@example.com', phone: '555-0199' });
  db.prepare("INSERT INTO person_work (directory_id, student_level, grade) VALUES (?, 'k12', '4')").run(KID.id);
  db.prepare("INSERT INTO person_work (directory_id, occupation_title, retired) VALUES (?, 'Electrician', 1)").run(RAY.id);
  db.prepare('INSERT INTO person_dates (directory_id, birth_month, birth_day, birth_year) VALUES (?, 3, 14, 1962)').run(RAY.id);
  db.prepare('INSERT INTO person_dates (directory_id, birth_month, birth_day) VALUES (?, 6, 2)').run(JO.id);
  db.prepare("INSERT INTO worship_preferences (directory_id, role, level) VALUES (?, 'Song Leader', 'preferred')").run(RAY.id);
  db.prepare("INSERT INTO users (id, provider, provider_id, name, role, directory_id) VALUES (10, 'local', '10', 'Ray', 'approved', ?)").run(RAY.id);
  // The history points at the account that made the change.
  const addUser = db.prepare("INSERT INTO users (id, provider, provider_id, name, role) VALUES (?, 'local', ?, ?, ?)");
  for (const u of [KEEPER, ADMIN]) addUser.run(u.id, String(u.id), u.name, u.role);
});

const rowOf = (rows, person) => rows.find(r => r.id === person.id);

describe('who may open it', () => {
  test('a member without the directory area is refused, a keeper and an admin are let in', async () => {
    expect((await request(buildApp(MEMBER)).get('/api/directory-grid')).status).toBe(403);
    expect((await request(buildApp(null)).get('/api/directory-grid')).status).toBe(401);
    const keeper = await request(buildApp(KEEPER)).get('/api/directory-grid');
    expect(keeper.status).toBe(200);
    expect(keeper.body.total).toBe(4);
    expect((await request(buildApp(ADMIN)).get('/api/directory-grid')).status).toBe(200);
  });

  test('a member cannot save, undo, mark or export either', async () => {
    const app = buildApp(MEMBER);
    expect((await request(app).post('/api/directory-grid/changes').send({ changes: [] })).status).toBe(403);
    expect((await request(app).post('/api/directory-grid/saves/1/undo')).status).toBe(403);
    expect((await request(app).put('/api/directory-grid/waivers').send({})).status).toBe(403);
    expect((await request(app).get('/api/directory-grid/export/all')).status).toBe(403);
  });
});

describe('rows', () => {
  test('flatten each person, with dates in a cell and the read-only facts', () => {
    const rows = grid.loadRows();
    expect(rows.map(r => r.name)).toEqual(['Jo Harris', 'Kit Harris', 'Ray Harris', 'Sam Grant']);
    expect(rowOf(rows, RAY)).toMatchObject({
      birthday: '3/14/1962', birth_year: 1962, occupation: 'Electrician', retired: true,
      photo: 'own', worship: 1, roster: 'yes', has_account: 'yes', membership: 'member',
    });
    expect(rowOf(rows, JO)).toMatchObject({ birthday: '6/2', birth_year: null, photo: 'family', worship: 0, roster: 'no', has_account: 'no' });
    expect(rowOf(rows, KID)).toMatchObject({ student_level: 'k12', grade: '4', photo: 'none', birthday: '' });
  });

  test('a household left off the Member Map shows as such, and cannot be changed here', () => {
    db.prepare('UPDATE directory SET map_hidden = 1 WHERE id = ?').run(JO.id);
    const rows = grid.loadRows();
    expect(rowOf(rows, JO).map_hidden).toBe('yes');
    expect(rowOf(rows, RAY).map_hidden).toBe('no');
    const { sheet } = grid.exportSheet('all');
    const header = sheet.rows[0];
    expect(sheet.rows.find(r => r[0] === 'Jo Harris')[header.indexOf('Left off the map')]).toBe('Yes');
    expect(grid.check([{ id: JO.id, field: 'map_hidden', from: 'yes', to: 'no' }]).errors).toHaveLength(1);
  });

  test('the columns say which can be edited', () => {
    const { columns } = grid.grid();
    const byKey = Object.fromEntries(columns.map(c => [c.key, c]));
    expect(byKey.name.editable).toBe(true);
    expect(byKey.membership.editable).toBe(false);
    expect(byKey.roster.editable).toBe(false);
    expect(byKey.photo.editable).toBe(false);
    expect(byKey.worship.kind).toBe('count');
    expect(byKey.map_hidden).toMatchObject({ label: 'Left off the map', editable: false });
    expect(byKey.gender.options).toEqual([['', 'Not said'], ['male', 'Male'], ['female', 'Female']]);
  });
});

describe('validation reports', () => {
  const gaps = person => rowOf(grid.loadRows(), person).gaps;

  test('each report lists the people its rule describes', () => {
    expect(gaps(RAY)).toEqual([]);
    expect(gaps(JO)).toEqual(['no-email', 'no-work']);
    expect(gaps(KID)).toEqual(['no-birthdate', 'no-gender', 'no-photo', 'no-address']);
    expect(gaps(SAM)).toEqual(['no-birthdate', 'no-photo', 'no-address', 'no-work', 'men-no-worship']);
  });

  test('children in school are left off No phone and No email', () => {
    expect(gaps(KID)).not.toContain('no-phone');
    expect(gaps(KID)).not.toContain('no-email');
  });

  test('a cell number alone counts as a phone', () => {
    expect(gaps(JO)).not.toContain('no-phone');
  });

  test('retired, stay at home and a student level count as work or school', () => {
    expect(gaps(RAY)).not.toContain('no-work');
    expect(gaps(KID)).not.toContain('no-work');
    db.prepare('INSERT INTO person_work (directory_id, stay_at_home) VALUES (?, 1)').run(JO.id);
    expect(gaps(JO)).not.toContain('no-work');
  });

  test('men with no worship preferences means men on the roster', () => {
    db.prepare("UPDATE directory SET worship_participant = 'no' WHERE id = ?").run(SAM.id);
    expect(gaps(SAM)).not.toContain('men-no-worship');
    db.prepare("UPDATE directory SET worship_participant = '' , membership = '' WHERE id = ?").run(SAM.id);
    expect(gaps(SAM)).not.toContain('men-no-worship');
    db.prepare("UPDATE directory SET membership = 'member' WHERE id = ?").run(SAM.id);
    db.prepare("INSERT INTO worship_preferences (directory_id, role, level) VALUES (?, 'Usher', 'unavailable')").run(SAM.id);
    expect(gaps(SAM)).not.toContain('men-no-worship');
  });

  test('the second filters: no birth year, and family photo only', () => {
    const rows = grid.loadRows();
    expect(rowOf(rows, JO).variants).toEqual(['no-birth-year', 'family-photo-only']);
    expect(rowOf(rows, RAY).variants).toEqual([]);
  });

  test('counts agree with the rows', () => {
    const { counts } = grid.grid();
    const byId = Object.fromEntries(counts.map(c => [c.id, c]));
    expect(byId['no-birthdate']).toEqual({ id: 'no-birthdate', count: 2, waived: 0, variant: 1 });
    expect(byId['no-photo']).toMatchObject({ count: 2, variant: 1 });
    expect(byId['men-no-worship'].count).toBe(1);
  });
});

describe('not applicable', () => {
  test('takes a person off one report, with a reason, and back again', async () => {
    const app = buildApp(KEEPER);
    const put = await request(app).put('/api/directory-grid/waivers').send({ id: SAM.id, report: 'no-photo', reason: 'Prefers no photo' });
    expect(put.status).toBe(200);
    expect(put.body.row.gaps).not.toContain('no-photo');
    expect(put.body.row.waived['no-photo']).toMatchObject({ reason: 'Prefers no photo', by: 'Office' });
    expect(grid.grid().counts.find(c => c.id === 'no-photo')).toMatchObject({ count: 1, waived: 1 });
    expect(db.prepare("SELECT summary FROM action_log WHERE entity = 'directory report'").get().summary)
      .toBe('Marked Sam Grant not applicable on No photo: Prefers no photo');

    const del = await request(app).delete('/api/directory-grid/waivers').send({ id: SAM.id, report: 'no-photo' });
    expect(del.status).toBe(200);
    expect(del.body.row.gaps).toContain('no-photo');
    expect(db.prepare("SELECT COUNT(*) AS n FROM action_log WHERE entity = 'directory report'").get().n).toBe(2);
  });

  test('a mark on one report hides the second filter of that report too', () => {
    grid.setWaiver(JO.id, 'no-photo', 'Not needed', KEEPER);
    expect(rowOf(grid.loadRows(), JO).variants).toEqual(['no-birth-year']);
  });

  test('needs a known report, a person and a reason', async () => {
    const app = buildApp(KEEPER);
    expect((await request(app).put('/api/directory-grid/waivers').send({ id: SAM.id, report: 'nope', reason: 'x' })).body.error).toBe('There is no such report');
    expect((await request(app).put('/api/directory-grid/waivers').send({ id: 9999, report: 'no-photo', reason: 'x' })).status).toBe(404);
    expect((await request(app).put('/api/directory-grid/waivers').send({ id: SAM.id, report: 'no-photo', reason: '  ' })).body.error).toBe('Say briefly why it does not apply');
    expect((await request(app).put('/api/directory-grid/waivers').send({ id: SAM.id, report: 'no-photo', reason: 'x'.repeat(201) })).status).toBe(400);
    expect((await request(app).delete('/api/directory-grid/waivers').send({ id: SAM.id, report: 'nope' })).status).toBe(400);
    expect((await request(app).delete('/api/directory-grid/waivers').send({ id: 9999, report: 'no-photo' })).status).toBe(404);
    expect((await request(app).put('/api/directory-grid/waivers')).status).toBe(400);
    expect((await request(app).delete('/api/directory-grid/waivers')).status).toBe(400);
  });

  test('taking off a mark that was never there writes no history', () => {
    grid.clearWaiver(SAM.id, 'no-photo', KEEPER);
    expect(db.prepare('SELECT COUNT(*) AS n FROM action_log').get().n).toBe(0);
  });
});

describe('cell values', () => {
  test('dates read month/day/year or month/day', () => {
    expect(grid.parseDate('3/14/1962', 'birthday')).toEqual({ month: 3, day: 14, year: 1962 });
    expect(grid.parseDate(' 6-2 ', 'birthday')).toEqual({ month: 6, day: 2, year: null });
    expect(grid.parseDate('', 'birthday')).toEqual({ month: null, day: null, year: null });
    expect(grid.parseDate('March 3', 'birthday').error).toMatch(/month\/day\/year/);
    expect(grid.dateText(3, 14, null)).toBe('3/14');
    expect(grid.dateText(null, 14, 1990)).toBe('');
  });

  test('values are tidied or refused the way the profile does', () => {
    expect(grid.cleanValue('gender', 'Male')).toEqual({ value: 'male' });
    expect(grid.cleanValue('gender', 'other').error).toMatch(/Gender must be/);
    expect(grid.cleanValue('name', ' ')).toEqual({ error: 'Name cannot be empty' });
    expect(grid.cleanValue('email', 'nope').error).toBe('"nope" is not an email address');
    expect(grid.cleanValue('email', '')).toEqual({ value: '' });
    expect(grid.cleanValue('phone', '12').error).toBe('"12" is not a phone number');
    expect(grid.cleanValue('cell', '(256) 555-0100')).toEqual({ value: '(256) 555-0100' });
    expect(grid.cleanValue('state', 'al')).toEqual({ value: 'AL' });
    expect(grid.cleanValue('state', 'Alabama').error).toMatch(/two letters/);
    expect(grid.cleanValue('zip', '35773-1234')).toEqual({ value: '35773-1234' });
    expect(grid.cleanValue('zip', '357').error).toMatch(/five digits/);
    expect(grid.cleanValue('student_level', 'K12')).toEqual({ value: 'k12' });
    expect(grid.cleanValue('student_level', 'phd').error).toMatch(/from the list/);
    expect(grid.cleanValue('grade', 'k')).toEqual({ value: 'K' });
    expect(grid.cleanValue('retired', 'yes')).toEqual({ value: true });
    expect(grid.cleanValue('retired', '')).toEqual({ value: false });
    expect(grid.cleanValue('retired', 'maybe').error).toBe('Retired should be yes or no');
    expect(grid.cleanValue('notes', 'x'.repeat(201)).error).toMatch(/under 200/);
  });
});

describe('saving', () => {
  const change = (person, field, from, to) => ({ id: person.id, field, from, to });

  test('changes many people at once, marks the fields as edited, and keeps a history line', async () => {
    const res = await request(buildApp(KEEPER)).post('/api/directory-grid/changes').send({ changes: [
      change(KID, 'gender', '', 'female'),
      change(SAM, 'gender', 'male', 'male'),          // no change: skipped
      change(JO, 'email', '', 'jo@example.com'),
      change(KID, 'state', '', 'al'),
    ] });
    expect(res.status).toBe(200);
    expect(res.body.saved).toBe(3);
    expect(res.body.rows.map(r => r.id).sort()).toEqual([JO.id, KID.id].sort());
    const kid = db.prepare('SELECT * FROM directory WHERE id=?').get(KID.id);
    expect(kid).toMatchObject({ gender: 'female', state: 'AL' });
    expect(JSON.parse(kid.edited_fields).sort()).toEqual(['gender', 'state']);
    const log = db.prepare("SELECT * FROM action_log WHERE entity = 'directory grid'").get();
    expect(log.summary).toBe('Updated: gender, state, email for 2 people');
    expect(JSON.parse(log.details)).toMatchObject({ save: res.body.saveId, fields: ['gender', 'state', 'email'] });
    expect(res.body.saves[0]).toMatchObject({ id: res.body.saveId, by: 'Office', count: 3, undone: false });
  });

  test('a value that cannot be saved stops the whole save', async () => {
    const res = await request(buildApp(KEEPER)).post('/api/directory-grid/changes').send({ changes: [
      change(KID, 'gender', '', 'female'),
      change(JO, 'email', '', 'not-an-email'),
    ] });
    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual([{ id: JO.id, field: 'email', name: 'Jo Harris', error: '"not-an-email" is not an email address' }]);
    expect(db.prepare('SELECT gender FROM directory WHERE id=?').get(KID.id).gender).toBe('');
    expect(db.prepare('SELECT COUNT(*) AS n FROM directory_grid_saves').get().n).toBe(0);
  });

  test('refuses read-only columns, unknown people, nothing at all, and too much at once', () => {
    expect(grid.check([change(SAM, 'membership', 'member', 'not-member')]).errors[0].error).toBe('Baptized member cannot be changed here');
    expect(grid.check([change(SAM, 'bogus', '', 'x')]).errors[0].error).toBe('That column cannot be changed here');
    expect(grid.check([{ id: 9999, field: 'name', from: '', to: 'x' }]).errors[0].error).toBe('That person is no longer in the directory');
    expect(grid.check([]).errors[0].error).toBe('There are no changes to save');
    expect(grid.check(null).errors[0].error).toBe('There are no changes to save');
    const many = Array.from({ length: grid.MAX_CHANGES + 1 }, () => change(SAM, 'notes', '', 'x'));
    expect(grid.check(many).errors[0].error).toBe('Save at most 500 changes at a time');
  });

  test('a cell somebody changed since the grid loaded is a conflict, and the rest still saves', () => {
    db.prepare("UPDATE directory SET phone = '555-0111' WHERE id = ?").run(SAM.id);
    const result = grid.saveChanges([
      change(SAM, 'phone', '555-0199', '555-0122'),
      change(SAM, 'email', 'sam@example.com', 'sam@church.org'),
    ], KEEPER);
    expect(result.saved).toBe(1);
    expect(result.conflicts).toEqual([{ id: SAM.id, field: 'phone', name: 'Sam Grant', from: '555-0199', now: '555-0111', to: '555-0122' }]);
    expect(db.prepare('SELECT phone, email FROM directory WHERE id=?').get(SAM.id)).toEqual({ phone: '555-0111', email: 'sam@church.org' });
  });

  test('only conflicts: nothing saved, the rows come back fresh', () => {
    db.prepare("UPDATE directory SET phone = '555-0111' WHERE id = ?").run(SAM.id);
    const result = grid.saveChanges([change(SAM, 'phone', '555-0199', '555-0122')], KEEPER);
    expect(result).toMatchObject({ saved: 0, saveId: null });
    expect(result.rows[0].phone).toBe('555-0111');
  });

  test('work edits go through the Work & School rules', () => {
    let r = grid.saveChanges([change(SAM, 'occupation', '', 'Pharmacist'), change(SAM, 'employer', '', 'Walgreens')], KEEPER);
    expect(r.saved).toBe(2);
    expect(db.prepare('SELECT occupation_title, employer FROM person_work WHERE directory_id=?').get(SAM.id))
      .toEqual({ occupation_title: 'Pharmacist', employer: 'Walgreens' });

    r = grid.saveChanges([change(RAY, 'stay_at_home', false, true)], KEEPER);
    expect(r.errors[0].error).toBe('Pick Retired or Stay at home, not both');

    r = grid.saveChanges([change(RAY, 'retired', true, false), change(RAY, 'stay_at_home', false, true)], KEEPER);
    expect(r.saved).toBe(2);

    r = grid.saveChanges([change(SAM, 'grade', '', '5')], KEEPER);
    expect(r.errors[0]).toMatchObject({ field: 'grade', error: 'A grade is only for K-12 students. Set Student to K-12 first.' });
    r = grid.saveChanges([change(SAM, 'school', '', 'Madison')], KEEPER);
    expect(r.errors[0]).toMatchObject({ field: 'school', error: 'A school is only for students. Set Student first.' });

    r = grid.saveChanges([change(KID, 'grade', '4', '5'), change(KID, 'school', '', 'Madison Elementary')], KEEPER);
    expect(r.saved).toBe(2);
    expect(rowOf(grid.loadRows(), KID)).toMatchObject({ grade: '5', school: 'Madison Elementary' });
  });

  test('a new occupation title drops the old code and category', () => {
    db.prepare("UPDATE person_work SET occupation_code = '47-2111.00', occupation_category = 'c1' WHERE directory_id = ?").run(RAY.id);
    grid.saveChanges([change(RAY, 'occupation', 'Electrician', 'Plumber')], KEEPER);
    expect(db.prepare('SELECT occupation_title, occupation_code, occupation_category FROM person_work WHERE directory_id=?').get(RAY.id))
      .toEqual({ occupation_title: 'Plumber', occupation_code: '', occupation_category: '' });
  });

  test('birthday and anniversary edits go through the profile date rules', () => {
    let r = grid.saveChanges([change(SAM, 'birthday', '', '2/29/1964'), change(SAM, 'anniversary', '', '6/1')], KEEPER);
    expect(r.saved).toBe(2);
    expect(rowOf(grid.loadRows(), SAM)).toMatchObject({ birthday: '2/29/1964', anniversary: '6/1' });

    r = grid.saveChanges([change(JO, 'birthday', '6/2', '2/30')], KEEPER);
    expect(r.errors[0]).toMatchObject({ field: 'birthday', error: 'February 30 is not a date' });
    r = grid.saveChanges([change(JO, 'anniversary', '', '13/1')], KEEPER);
    expect(r.errors[0]).toMatchObject({ field: 'anniversary', error: 'The anniversary month should be from 1 to 12' });
    r = grid.saveChanges([change(JO, 'birthday', '6/2', 'June')], KEEPER);
    expect(r.errors[0].field).toBe('birthday');

    // Clearing the birthday puts Jo on No birthdate.
    grid.saveChanges([change(JO, 'birthday', '6/2', '')], KEEPER);
    expect(rowOf(grid.loadRows(), JO).gaps).toContain('no-birthdate');
  });

  test('the history leaves out values, so birth years never reach it', () => {
    grid.saveChanges([change(SAM, 'birthday', '', '1/5/1970')], KEEPER);
    const log = db.prepare("SELECT summary, details FROM action_log WHERE entity = 'directory grid'").get();
    expect(log.summary + log.details).not.toMatch(/1970/);
    expect(grid.getSave(JSON.parse(log.details).save).changes[0]).toMatchObject({ field: 'birthday', from: '', to: '1/5/1970' });
  });

  test('the history shortens a long list of fields', () => {
    grid.saveChanges([
      change(SAM, 'city', '', 'Toney'), change(SAM, 'state', '', 'AL'),
      change(SAM, 'zip', '', '35773'), change(SAM, 'address', '', '1 Main St'),
    ], KEEPER);
    expect(db.prepare("SELECT summary FROM action_log WHERE entity = 'directory grid'").get().summary)
      .toBe('Updated: city, state, zip and 1 more for 1 person');
  });
});

describe('undo', () => {
  const change = (person, field, from, to) => ({ id: person.id, field, from, to });

  test('puts back what a save changed, and cannot be done twice', async () => {
    const app = buildApp(KEEPER);
    const saved = grid.saveChanges([change(SAM, 'phone', '555-0199', '555-0122'), change(KID, 'gender', '', 'female')], KEEPER);
    const res = await request(app).post(`/api/directory-grid/saves/${saved.saveId}/undo`);
    expect(res.status).toBe(200);
    expect(res.body.saved).toBe(2);
    expect(db.prepare('SELECT phone FROM directory WHERE id=?').get(SAM.id).phone).toBe('555-0199');
    expect(db.prepare('SELECT gender FROM directory WHERE id=?').get(KID.id).gender).toBe('');
    expect(res.body.saves.find(s => s.id === saved.saveId).undone).toBe(true);
    expect(db.prepare("SELECT summary FROM action_log WHERE entity = 'directory grid' ORDER BY id DESC").get().summary)
      .toMatch(/^Undid a directory grid save: /);

    const again = await request(app).post(`/api/directory-grid/saves/${saved.saveId}/undo`);
    expect(again.status).toBe(400);
    expect(again.body.error).toBe('That save has already been undone');
  });

  test('leaves alone a cell changed again since', () => {
    const saved = grid.saveChanges([change(SAM, 'phone', '555-0199', '555-0122'), change(SAM, 'email', 'sam@example.com', 'sam@church.org')], KEEPER);
    db.prepare("UPDATE directory SET phone = '555-0133' WHERE id = ?").run(SAM.id);
    const result = grid.undoSave(saved.saveId, KEEPER);
    expect(result.saved).toBe(1);
    expect(result.conflicts[0]).toMatchObject({ field: 'phone', now: '555-0133' });
    expect(db.prepare('SELECT phone, email FROM directory WHERE id=?').get(SAM.id)).toEqual({ phone: '555-0133', email: 'sam@example.com' });
  });

  test('says so when everything was changed again since', () => {
    const saved = grid.saveChanges([change(SAM, 'phone', '555-0199', '555-0122')], KEEPER);
    db.prepare("UPDATE directory SET phone = '555-0133' WHERE id = ?").run(SAM.id);
    expect(grid.undoSave(saved.saveId, KEEPER)).toMatchObject({ saved: 0, nothingToUndo: true });
  });

  test('a save that is not on record, or one whose undo would be refused', async () => {
    expect((await request(buildApp(KEEPER)).post('/api/directory-grid/saves/999/undo')).status).toBe(404);
    const saved = grid.saveChanges([change(SAM, 'notes', '', 'hello')], KEEPER);
    db.prepare("UPDATE directory_grid_saves SET changes = ? WHERE id = ?")
      .run(JSON.stringify([{ id: SAM.id, field: 'email', from: 'bad', to: 'sam@example.com' }]), saved.saveId);
    const res = await request(buildApp(KEEPER)).post(`/api/directory-grid/saves/${saved.saveId}/undo`);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('"bad" is not an email address');
  });

  test('a damaged record reads as no changes', () => {
    db.prepare("INSERT INTO directory_grid_saves (id, user_name, changes) VALUES (50, 'x', 'not json')").run();
    db.prepare("INSERT INTO directory_grid_saves (id, user_name, changes) VALUES (51, 'x', '{}')").run();
    expect(grid.getSave(50).changes).toEqual([]);
    expect(grid.getSave(51).changes).toEqual([]);
    expect(grid.recentSaves().find(s => s.id === 50).summary).toBe('nothing');
  });
});

describe('the route answers', () => {
  test('a refused value comes back as 400 with every problem', async () => {
    const res = await request(buildApp(KEEPER)).post('/api/directory-grid/changes').send({ changes: [{ id: SAM.id, field: 'zip', from: '', to: '1' }] });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('ZIP should be five digits');
    expect(res.body.errors).toHaveLength(1);
  });

  test('a body with no changes is refused', async () => {
    expect((await request(buildApp(KEEPER)).post('/api/directory-grid/changes')).status).toBe(400);
  });
});

describe('exports', () => {
  test('a report as a workbook, recorded in the history', async () => {
    const res = await request(buildApp(KEEPER)).get('/api/directory-grid/export/no-photo').buffer(true).parse((r, cb) => {
      const chunks = []; r.on('data', c => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/spreadsheetml/);
    expect(res.headers['content-disposition']).toMatch(/Capshaw directory No photo/);
    expect(res.body.slice(0, 2).toString()).toBe('PK');
    expect(db.prepare("SELECT summary FROM action_log WHERE entity = 'member list'").get().summary)
      .toBe('Downloaded the directory grid: No photo (2 people)');
  });

  test('the sheet holds the report\'s people and columns', () => {
    const { sheet, count } = grid.exportSheet('no-photo');
    expect(count).toBe(2);
    expect(sheet.rows[0]).toEqual(['Name', 'Phone', 'Cell', 'Email', 'Address', 'City', 'State', 'ZIP', 'Photo']);
    expect(sheet.rows.slice(1).map(r => r[0])).toEqual(['Kit Harris', 'Sam Grant']);
    expect(sheet.rows[1][8]).toBe('None');
    expect(grid.exportSheet('no-photo', { withVariant: true }).count).toBe(3);
  });

  test('everyone, with every column, ticks as Yes', () => {
    const { sheet, count } = grid.exportSheet('all');
    expect(count).toBe(4);
    const header = sheet.rows[0];
    const ray = sheet.rows.find(r => r[0] === 'Ray Harris');
    expect(ray[header.indexOf('Retired')]).toBe('Yes');
    expect(ray[header.indexOf('Stay at home')]).toBe('');
    expect(ray[header.indexOf('Gender')]).toBe('Male');
    expect(ray[header.indexOf('Worship preferences')]).toBe(1);
  });

  test('an unknown report is refused', async () => {
    expect(grid.exportSheet('nope').error).toBe('There is no such report');
    expect((await request(buildApp(KEEPER)).get('/api/directory-grid/export/nope')).status).toBe(400);
  });

  test('a workbook that cannot be written says why, and nothing is recorded', async () => {
    const xlsx = require('../lib/xlsxWriter');
    const spy = jest.spyOn(xlsx, 'writeWorkbook').mockRejectedValueOnce(new Error('disk full'));
    const res = await request(buildApp(KEEPER)).get('/api/directory-grid/export/all');
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('The workbook could not be made: disk full');
    expect(db.prepare("SELECT COUNT(*) AS n FROM action_log WHERE entity = 'member list'").get().n).toBe(0);
  });

  test('the second filter is included when asked', async () => {
    await request(buildApp(KEEPER)).get('/api/directory-grid/export/no-photo?variant=1');
    expect(db.prepare("SELECT summary FROM action_log WHERE entity = 'member list'").get().summary)
      .toBe('Downloaded the directory grid: No photo (3 people)');
  });

  test('one person reads as person', async () => {
    await request(buildApp(KEEPER)).get('/api/directory-grid/export/men-no-worship');
    expect(db.prepare("SELECT summary FROM action_log WHERE entity = 'member list'").get().summary)
      .toBe('Downloaded the directory grid: Men with no worship preferences (1 person)');
  });
});
