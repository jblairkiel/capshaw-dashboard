jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const ref     = require('../lib/workReference');
const work    = require('../lib/personWork');
const profileRouter = require('../routes/profile');
const workRouter    = require('../routes/work');
const directoryVcard = require('../lib/directoryVcard');
const { readWorkbook } = require('../lib/xlsxReader');

// A small stand-in for the O*NET and CIP lists, in the build script's shape.
const FIXTURE = {
  version: 1,
  sources: { onet: { release: 'test' }, cip: { edition: 'test' } },
  occupations: [
    ['29-1141.00', 'Registered Nurses', 'Assess patient health problems.'],
    ['29-1171.00', 'Nurse Practitioners', ''],
    ['29-2061.00', 'Licensed Practical and Licensed Vocational Nurses', ''],
    ['29-1051.00', 'Pharmacists', ''],
    ['31-1131.00', 'Nursing Assistants', ''],
    ['17-2071.00', 'Electrical Engineers', ''],
    ['17-2072.00', 'Electronics Engineers, Except Computer', ''],
    ['47-2111.00', 'Electricians', ''],
    ['45-2093.00', 'Farmworkers, Farm, Ranch, and Aquacultural Animals', ''],
    ['21-2011.00', 'Clergy', ''],
    ['21-2021.00', 'Directors, Religious Activities and Education', ''],
    ['17-2011.00', 'Aerospace Engineers', ''],
  ],
  titles: [
    ['Registered Nurse', '29-1141.00'],
    ['Staff Nurse', '29-1141.00'],
    ['Nurse', '29-1141.00'],
    ['Electrical Engineer', '17-2071.00'],
    ['Electrician', '47-2111.00'],
    ['Journeyman Electrician', '47-2111.00'],
    ['Preacher', '21-2011.00'],
    ['Cattle Farmer', '45-2093.00'],
    ['CEO (Chief Executive Officer)', '17-2011.00', 'CEO'],
  ],
  related: {
    '29-1141.00': ['29-1171.00', '31-1131.00'],
    '17-2071.00': ['17-2072.00', '47-2111.00'],
  },
  studyFamilies: [['51', 'Health Professions and Related Programs'], ['14', 'Engineering']],
  studyPrograms: [['51.3801', 'Registered Nursing/Registered Nurse'], ['14.1001', 'Electrical and Electronics Engineering']],
};

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/profile', profileRouter);
  app.use('/api/work', workRouter);
  return app;
}

function addPerson(fields) {
  const cols = Object.keys(fields);
  const { lastInsertRowid } = db.prepare(
    `INSERT INTO directory (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
  ).run(...cols.map(c => fields[c]));
  return db.prepare('SELECT * FROM directory WHERE id = ?').get(lastInsertRowid);
}

let DAD, MUM, KID, NEIGHBOUR, ENGINEER;
let MEMBER, OUTSIDER, KEEPER, PENDING;

beforeAll(() => {
  ref.useData(FIXTURE);
  ref.reset();
});
afterAll(() => {
  ref.useData(null);
  ref.reset();
});

beforeEach(() => {
  db.prepare('DELETE FROM person_work').run();
  db.prepare('DELETE FROM work_local_terms').run();
  db.prepare('DELETE FROM work_categories').run();
  db.prepare('DELETE FROM directory').run();
  db.prepare('DELETE FROM action_log').run();
  db.prepare('DELETE FROM users').run();
  const addUser = db.prepare("INSERT INTO users (id, provider, provider_id, email, name, role) VALUES (?, 'local', ?, ?, ?, ?)");
  [[1, 'Ray Harris', 'approved'], [2, 'Pat Nolan', 'approved'], [3, 'Keeper', 'approved'], [4, 'New', 'pending']]
    .forEach(([id, name, role]) => addUser.run(id, String(id), `u${id}@example.org`, name, role));

  DAD       = addPerson({ name: 'Ray Harris', address: '12 Oak St', zip: '35749', cell: '256-555-0101' });
  MUM       = addPerson({ name: 'Jo Harris',  address: '12 Oak St', zip: '35749' });
  KID       = addPerson({ name: 'Sam Harris', address: '12 Oak St', zip: '35749' });
  NEIGHBOUR = addPerson({ name: 'Pat Nolan',  address: '99 Elm St', zip: '35749' });
  ENGINEER  = addPerson({ name: 'Lee Grant',  address: '5 Pine Rd', zip: '35749' });

  MEMBER   = { id: 1, name: 'Ray Harris', role: 'approved', directory_id: DAD.id, areas: [] };
  OUTSIDER = { id: 2, name: 'Pat Nolan',  role: 'approved', directory_id: NEIGHBOUR.id, areas: [] };
  KEEPER   = { id: 3, name: 'Keeper',     role: 'approved', directory_id: null, areas: ['directory'] };
  PENDING  = { id: 4, name: 'New',        role: 'pending',  directory_id: MUM.id, areas: [] };
});

const put = (user, id, body) => request(buildApp(user)).put(`/api/profile/person/${id}/work`).send(body);

// ─── The card line ───────────────────────────────────────────────────────────

describe('displayLine', () => {
  const line = w => work.displayLine({ ...work.EMPTY, ...w });

  test('a job with its employer', () => {
    expect(line({ occupation_title: 'Registered Nurse', employer: 'Huntsville Hospital' }))
      .toBe('Registered Nurse · Huntsville Hospital');
  });
  test('retired puts the tick in parentheses before the prior occupation', () => {
    expect(line({ occupation_title: 'Electrical Engineer', retired: true })).toBe('(Retired) Electrical Engineer');
  });
  test('stay at home can stand alone', () => {
    expect(line({ stay_at_home: true })).toBe('(Stay at home)');
    expect(line({ stay_at_home: true, occupation_title: 'Teacher' })).toBe('(Stay at home) Teacher');
  });
  test('students show grade or major, and a job after', () => {
    expect(line({ student_level: 'k12', grade: '8' })).toBe('Student · 8th grade');
    expect(line({ student_level: 'k12', grade: 'K' })).toBe('Student · Kindergarten');
    expect(line({ student_level: 'k12', grade: 'PK' })).toBe('Student · Pre-K');
    expect(line({ student_level: 'college', major_title: 'Nursing', school: 'UAH', occupation_title: 'Nursing Assistant' }))
      .toBe('Student · Nursing major · UAH · Nursing Assistant');
    expect(line({ student_level: 'graduate', major_title: 'Divinity' })).toBe('Graduate student · Divinity');
  });
  test('a second occupation follows', () => {
    expect(line({ occupation_title: 'Pharmacist', second_title: 'Cattle Farmer' })).toBe('Pharmacist · also Cattle Farmer');
  });
  test('nothing filled in is an empty line', () => {
    expect(line({})).toBe('');
  });
  test('ordinal grades', () => {
    expect(['1', '2', '3', '4', '11', '12'].map(work.gradeLabel))
      .toEqual(['1st grade', '2nd grade', '3rd grade', '4th grade', '11th grade', '12th grade']);
  });
});

// ─── The reference lists ─────────────────────────────────────────────────────

describe('workReference', () => {
  test('finds everyday titles, short forms and local terms', () => {
    expect(ref.search(db, 'nurs')[0]).toMatchObject({ title: 'Nurse', code: '29-1141.00', field: 'Healthcare' });
    expect(ref.search(db, 'RN')[0]).toMatchObject({ title: 'RN', code: '29-1141.00' });
    expect(ref.search(db, 'ceo')[0]).toMatchObject({ title: 'Chief Executive Officer' });
    expect(ref.search(db, 'journeyman elec')[0]).toMatchObject({ title: 'Journeyman Electrician' });
  });
  test('finds majors with their family', () => {
    expect(ref.search(db, 'nursing', { kind: 'major' })[0])
      .toMatchObject({ code: '51.3801', family: 'Health Professions and Related Programs' });
  });
  test('ignores punctuation that would break full-text search', () => {
    expect(() => ref.search(db, '"nurse* OR (')).not.toThrow();
    expect(ref.search(db, '')).toEqual([]);
  });
  test('groups come from the code', () => {
    expect(ref.groupsOf('29-1141.00')).toEqual({ field: '29', minor: '29-1', broad: '29-114', detailed: '29-1141' });
    expect(ref.fieldNameOf('55-1011.00')).toBe('Military');
  });
});

// ─── Saving ──────────────────────────────────────────────────────────────────

describe('PUT /api/profile/person/:id/work', () => {
  test('a member saves their own work and gets the card line back', async () => {
    const res = await put(MEMBER, DAD.id, {
      occupation_title: 'Registered Nurse', occupation_code: '29-1141.00', employer: 'Huntsville Hospital',
    });
    expect(res.status).toBe(200);
    expect(res.body.line).toBe('Registered Nurse · Huntsville Hospital');
    expect(res.body.person.work).toMatchObject({ occupation_code: '29-1141.00', retired: false });
    const log = db.prepare("SELECT * FROM action_log WHERE entity = 'work and school'").get();
    expect(log.summary).toContain('Ray Harris');
  });

  test('a member saves for their own household but not for another', async () => {
    expect((await put(MEMBER, KID.id, { student_level: 'k12', grade: '8' })).status).toBe(200);
    expect((await put(MEMBER, NEIGHBOUR.id, { occupation_title: 'Farmer' })).status).toBe(403);
    expect((await put(KEEPER, NEIGHBOUR.id, { occupation_title: 'Farmer' })).status).toBe(200);
    expect((await put(PENDING, MUM.id, { occupation_title: 'Farmer' })).status).toBe(403);
  });

  test('Retired and Stay at home together are refused', async () => {
    const res = await put(MEMBER, DAD.id, { occupation_title: 'Teacher', retired: true, stay_at_home: true });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not both/);
  });

  test('a typed title with no code is kept as typed', async () => {
    const res = await put(MEMBER, DAD.id, { occupation_title: 'Redstone test conductor' });
    expect(res.body.person.work).toMatchObject({ occupation_title: 'Redstone test conductor', occupation_code: '' });
  });

  test('a code that is not on the list is refused', async () => {
    expect((await put(MEMBER, DAD.id, { occupation_title: 'X', occupation_code: '99-9999.00' })).status).toBe(400);
    expect((await put(MEMBER, DAD.id, { student_level: 'college', major_title: 'X', major_code: '99.9999' })).status).toBe(400);
  });

  test('grades and levels are checked', async () => {
    expect((await put(MEMBER, KID.id, { student_level: 'k12', grade: '13' })).status).toBe(400);
    expect((await put(MEMBER, KID.id, { student_level: 'middle' })).status).toBe(400);
  });

  test('a second occupation with no first moves up', async () => {
    const res = await put(MEMBER, DAD.id, { second_title: 'Cattle Farmer', second_code: '45-2093.00' });
    expect(res.body.person.work).toMatchObject({ occupation_title: 'Cattle Farmer', second_title: '' });
  });

  test('saving it empty clears the row', async () => {
    await put(MEMBER, DAD.id, { occupation_title: 'Teacher' });
    await put(MEMBER, DAD.id, {});
    expect(db.prepare('SELECT COUNT(*) AS n FROM person_work').get().n).toBe(0);
  });
});

// ─── What other members see ──────────────────────────────────────────────────

describe('privacy', () => {
  beforeEach(async () => {
    await put(MEMBER, KID.id, { student_level: 'k12', grade: '8', school: 'Madison Academy' });
    await put(MEMBER, DAD.id, { occupation_title: 'Registered Nurse', occupation_code: '29-1141.00', employer: 'Crestwood' });
  });

  test('a K-12 school name is hidden from other households', async () => {
    const theirs = await request(buildApp(OUTSIDER)).get('/api/work/directory');
    expect(theirs.body.lines[KID.id].line).toBe('Student · 8th grade');
    expect(theirs.body.lines[DAD.id].line).toBe('Registered Nurse · Crestwood');

    const own = await request(buildApp(MEMBER)).get('/api/work/directory');
    expect(own.body.lines[KID.id].line).toBe('Student · 8th grade · Madison Academy');

    const keeper = await request(buildApp(KEEPER)).get('/api/work/directory');
    expect(keeper.body.lines[KID.id].line).toContain('Madison Academy');
  });

  test('a parent can choose to show it', async () => {
    await put(MEMBER, KID.id, { student_level: 'k12', grade: '8', school: 'Madison Academy', show_school: true });
    const res = await request(buildApp(OUTSIDER)).get('/api/work/directory');
    expect(res.body.lines[KID.id].line).toContain('Madison Academy');
  });

  test('a hidden school is not found by searching for it', async () => {
    const res = await request(buildApp(OUTSIDER)).get('/api/work/find?q=madison');
    expect(res.body.bands[0].people).toEqual([]);
  });

  test('the vCard carries the line, without the hidden school', () => {
    const { vcf } = directoryVcard.directoryVcf({ photos: false });
    expect(vcf).toContain('TITLE:Registered Nurse · Crestwood');
    expect(vcf).toContain('TITLE:Student · 8th grade');
    expect(vcf).not.toContain('Madison');
  });

  test('a pending account sees nothing', async () => {
    expect((await request(buildApp(PENDING)).get('/api/work/directory')).status).toBe(403);
  });

  test('counts how many filled it in', async () => {
    const res = await request(buildApp(OUTSIDER)).get('/api/work/directory');
    expect(res.body).toMatchObject({ filled: 2, total: 5 });
  });
});

// ─── Find by work ────────────────────────────────────────────────────────────

describe('GET /api/work/find', () => {
  beforeEach(async () => {
    await put(MEMBER, DAD.id, { occupation_title: 'Registered Nurse', occupation_code: '29-1141.00' });
    await put(MEMBER, MUM.id, { occupation_title: 'Pharmacist', occupation_code: '29-1051.00', retired: true });
    await put(KEEPER, NEIGHBOUR.id, { occupation_title: 'Nursing Assistant', occupation_code: '31-1131.00' });
    await put(KEEPER, ENGINEER.id, { occupation_title: 'Electrical Engineer', occupation_code: '17-2071.00', second_title: 'Cattle Farmer', second_code: '45-2093.00' });
    await put(MEMBER, KID.id, { student_level: 'college', major_title: 'Registered Nursing', major_code: '51.3801' });
  });

  const find = (qs, user = OUTSIDER) => request(buildApp(user)).get(`/api/work/find?${qs}`);
  const names = band => band.people.map(p => p.name);

  test('by occupation: same job, same group, related', async () => {
    const res = await find('code=29-1141.00');
    const [same, group, related] = res.body.bands;
    expect(names(same)).toEqual(['Ray Harris']);
    expect(names(group)).toEqual(['Jo Harris']);       // 29-1 healthcare practitioners
    expect(names(related)).toEqual(['Pat Nolan']);      // nursing assistants are related
  });

  test('by words: titles, majors and occupations', async () => {
    const res = await find('q=nurse');
    expect(names(res.body.bands[0])).toEqual(['Ray Harris', 'Sam Harris']);   // the job, and a nursing major
    expect(names(res.body.bands[2])).toEqual(['Pat Nolan']);                  // nursing assistants are related
    const nursing = await find('q=nursing');
    expect(names(nursing.body.bands[0])).toContain('Sam Harris');
  });

  test('a second occupation counts', async () => {
    const res = await find('field=45');
    expect(names(res.body.bands[0])).toEqual(['Lee Grant']);
  });

  test('leaving out retired people', async () => {
    const res = await find('code=29-1141.00&retired=0');
    expect(names(res.body.bands[1])).toEqual([]);
  });

  test('students', async () => {
    const res = await find('students=all');
    expect(names(res.body.bands[0])).toEqual(['Sam Harris']);
    expect((await find('students=nursery')).status).toBe(400);
  });

  test('results carry what the card needs but not photo filenames', async () => {
    const res = await find('code=29-1141.00');
    const ray = res.body.bands[0].people[0];
    expect(ray).toMatchObject({ name: 'Ray Harris', cell: '256-555-0101', line: 'Registered Nurse', field: '29' });
    expect(ray).not.toHaveProperty('photo');
    expect(ray).not.toHaveProperty('address');
  });

  test('field counts', async () => {
    const res = await request(buildApp(OUTSIDER)).get('/api/work/fields');
    const healthcare = res.body.fields.find(f => f.id === '29');
    expect(healthcare).toMatchObject({ name: 'Healthcare', count: 2 });
    expect(res.body.students.college).toBe(1);
    expect(res.body.fields).toHaveLength(23);
  });
});

// ─── Picker and keeper tools ─────────────────────────────────────────────────

describe('titles and keeper tools', () => {
  test('the picker endpoint', async () => {
    const res = await request(buildApp(MEMBER)).get('/api/work/titles?q=preach');
    expect(res.body.results[0]).toMatchObject({ title: 'Preacher', field: 'Ministry & Social Services' });
  });

  test('only the directory keeper sees typed titles', async () => {
    await put(MEMBER, DAD.id, { occupation_title: 'Lineman' });
    expect((await request(buildApp(MEMBER)).get('/api/work/typed')).status).toBe(403);
    const res = await request(buildApp(KEEPER)).get('/api/work/typed');
    expect(res.body.typed).toEqual([{ title: 'Lineman', count: 1 }]);
  });

  test('matching a typed title codes everyone who typed it and teaches the picker', async () => {
    await put(MEMBER, DAD.id, { occupation_title: 'Lineman' });
    await put(KEEPER, NEIGHBOUR.id, { occupation_title: 'lineman' });
    const res = await request(buildApp(KEEPER)).post('/api/work/typed/match').send({ title: 'Lineman', code: '47-2111.00' });
    expect(res.body).toMatchObject({ changed: 2, typed: [] });
    expect(work.get(NEIGHBOUR.id).occupation_code).toBe('47-2111.00');
    expect(ref.search(db, 'linem')[0]).toMatchObject({ title: 'Lineman', code: '47-2111.00' });
  });

  test('adding and removing a local term', async () => {
    const app = buildApp(KEEPER);
    const added = await request(app).post('/api/work/terms').send({ term: 'Test Conductor', code: '17-2011.00' });
    expect(added.body.terms).toHaveLength(1);
    expect((await request(app).post('/api/work/terms').send({ term: 'X', code: 'nope' })).status).toBe(400);
    const gone = await request(app).delete(`/api/work/terms/${added.body.terms[0].id}`);
    expect(gone.body.terms).toEqual([]);
  });
});

// ─── Download by field ───────────────────────────────────────────────────────

describe('GET /api/work/export', () => {
  beforeEach(async () => {
    await put(MEMBER, DAD.id, { occupation_title: 'Registered Nurse', occupation_code: '29-1141.00', employer: 'Huntsville Hospital' });
    await put(MEMBER, MUM.id, { occupation_title: 'Pharmacist', occupation_code: '29-1051.00', retired: true });
    await put(KEEPER, NEIGHBOUR.id, { occupation_title: 'Lineman' });
    await put(KEEPER, ENGINEER.id, { occupation_title: 'Electrical Engineer', occupation_code: '17-2071.00', second_title: 'Cattle Farmer', second_code: '45-2093.00' });
    await put(MEMBER, KID.id, { student_level: 'k12', grade: '8', school: 'Madison Middle' });
  });

  const download = (qs = '', user = KEEPER) => request(buildApp(user)).get(`/api/work/export${qs ? `?${qs}` : ''}`)
    .buffer(true).parse((r, cb) => {
      const chunks = []; r.on('data', c => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
  const values = row => Array.from(row || [], c => c?.value ?? '');
  const column = (rows, heading) => {
    const i = values(rows[0]).indexOf(heading);
    return rows.slice(1).map(r => values(r)[i] ?? '');
  };

  test('only whoever looks after the directory may download', async () => {
    expect((await request(buildApp(MEMBER)).get('/api/work/export')).status).toBe(403);
    expect((await request(buildApp(PENDING)).get('/api/work/export')).status).toBe(403);
  });

  test('with nothing picked: everybody by field, then the students', async () => {
    const res = await download();
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/spreadsheetml/);
    expect(res.headers['content-disposition']).toMatch(/Capshaw Members by field \d{4}-\d{2}-\d{2}\.xlsx/);

    const book = await readWorkbook(res.body);
    expect(book.sheets.map(s => s.name)).toEqual(['By field', 'Students']);
    const [byField, students] = book.sheets.map(s => s.rows);
    expect(values(byField[0]).slice(0, 4)).toEqual(['Field', 'Name', 'Status', 'Occupation']);
    // Lee Grant is in two fields; the typed title with no field comes last.
    expect(column(byField, 'Name')).toEqual(['Lee Grant', 'Jo Harris', 'Ray Harris', 'Lee Grant', 'Pat Nolan']);
    expect(column(byField, 'Field')).toEqual([
      'Engineering & Architecture', 'Healthcare', 'Healthcare', 'Farming & Forestry', 'No field given',
    ]);
    expect(column(byField, 'Status')).toEqual(['Working', 'Retired', 'Working', 'Working', 'Working']);
    expect(column(byField, 'Employer')[2]).toBe('Huntsville Hospital');
    expect(column(byField, 'Cell')[2]).toBe('256-555-0101');
    expect(column(students, 'Name')).toEqual(['Sam Harris']);
    expect(column(students, 'Grade or major')).toEqual(['8th grade']);
    expect(column(students, 'School')).toEqual(['Madison Middle']);   // the keeper sees a child's school
  });

  test('the status chips and retired tick narrow it', async () => {
    const book = await readWorkbook((await download('retired=0')).body);
    expect(column(book.sheets[0].rows, 'Name')).not.toContain('Jo Harris');
  });

  test('with a field picked: just that list, as Find by work shows it', async () => {
    const res = await download('field=29');
    expect(res.headers['content-disposition']).toMatch(/Capshaw Healthcare /);
    const book = await readWorkbook(res.body);
    expect(book.sheets.map(s => s.name)).toEqual(['Healthcare']);
    expect(column(book.sheets[0].rows, 'Name')).toEqual(['Jo Harris', 'Ray Harris']);
  });

  test('with a search: each band, labelled', async () => {
    const book = await readWorkbook((await download('code=29-1141.00')).body);
    const rows = book.sheets[0].rows;
    expect(column(rows, 'Match')).toEqual(['Same work', 'Same line of work']);
    expect(column(rows, 'Name')).toEqual(['Ray Harris', 'Jo Harris']);
  });

  test('a bad choice is an error, not a file', async () => {
    const res = await request(buildApp(KEEPER)).get('/api/work/export?field=99');
    expect(res.status).toBe(400);
  });

  test('the download is in the action history', async () => {
    await download('field=29');
    const row = db.prepare("SELECT summary FROM action_log ORDER BY id DESC LIMIT 1").get();
    expect(row.summary).toBe('Downloaded Healthcare (2 people)');
  });
});

// ─── Categories ──────────────────────────────────────────────────────────────

describe('work categories', () => {
  const app = user => request(buildApp(user));
  const addCategory = (user, name, force) => app(user).post('/api/work/categories').send({ name, force });

  test('any approved member can add one, and it is live at once', async () => {
    expect((await addCategory(PENDING, 'Homeschool Co-op')).status).toBe(403);
    const res = await addCategory(MEMBER, '  Homeschool   Co-op ');
    expect(res.status).toBe(200);
    expect(res.body.category).toMatchObject({ name: 'Homeschool Co-op', custom: true });
    expect(res.body.category.id).toMatch(/^c\d+$/);
    const list = (await app(OUTSIDER).get('/api/work/categories')).body.categories;
    expect(list).toHaveLength(ref.FIELDS.length + 1);
    expect(list.at(-1)).toMatchObject({ name: 'Homeschool Co-op', custom: true });
    const log = db.prepare('SELECT summary FROM action_log ORDER BY id DESC LIMIT 1').get();
    expect(log.summary).toBe('Added the work category "Homeschool Co-op"');
  });

  test('the same name picks the one already there, a near spelling asks first', async () => {
    const first = (await addCategory(MEMBER, 'Homeschool Co-ops')).body.category;
    const again = await addCategory(OUTSIDER, 'homeschool co op');
    expect(again.body).toMatchObject({ existing: true, category: { id: first.id } });
    expect((await addCategory(MEMBER, 'Health care & Wellness')).body.category.name).toBe('Health care & Wellness');
    expect((await addCategory(MEMBER, 'Health Care and Wellness')).body.existing).toBe(true);

    // A built-in field counts too.
    expect((await addCategory(MEMBER, 'healthcare')).body).toMatchObject({ existing: true, category: { id: '29' } });
    const near = await addCategory(MEMBER, 'Helthcare');
    expect(near.body.similar).toMatchObject({ id: '29', name: 'Healthcare' });
    expect(near.body.category).toBeUndefined();
    const forced = await addCategory(MEMBER, 'Helthcare', true);
    expect(forced.body.category).toMatchObject({ name: 'Helthcare', custom: true });

    expect((await addCategory(MEMBER, ' ')).status).toBe(400);
    expect((await addCategory(MEMBER, '1234')).status).toBe(400);
    expect((await addCategory(MEMBER, 'x'.repeat(41))).status).toBe(400);
  });

  test('an occupation saved in a category is found there', async () => {
    const coop = (await addCategory(MEMBER, 'Homeschool Co-op')).body.category;
    await put(MEMBER, MUM.id, { occupation_title: 'Co-op Teacher', stay_at_home: true, occupation_category: coop.id });
    await put(MEMBER, DAD.id, { occupation_title: 'Registered Nurse', occupation_code: '29-1141.00', occupation_category: '29' });
    await put(KEEPER, NEIGHBOUR.id, { occupation_title: 'Electrician', occupation_code: '47-2111.00', second_title: 'Co-op Tutor', second_category: coop.id });

    expect(work.get(MUM.id).occupation_category).toBe(coop.id);
    // Picking the field the job already gives is left to the job.
    expect(work.get(DAD.id).occupation_category).toBe('');

    const found = await app(OUTSIDER).get(`/api/work/find?field=${coop.id}`);
    expect(found.body.title).toBe('Homeschool Co-op');
    expect(found.body.bands[0].people.map(p => p.name)).toEqual(['Jo Harris', 'Pat Nolan']);

    const fields = (await app(OUTSIDER).get('/api/work/fields')).body;
    expect(fields.fields.find(f => f.id === coop.id)).toMatchObject({ count: 2, custom: true });
    expect(fields.unmatched).toBe(0);

    const lines = (await app(OUTSIDER).get('/api/work/directory')).body.lines;
    expect(lines[MUM.id]).toMatchObject({ field: coop.id, field_name: 'Homeschool Co-op' });
    expect(lines[DAD.id]).toMatchObject({ field: '29', field_name: 'Healthcare' });
  });

  test('a category nobody is in stays off the browse list', async () => {
    await addCategory(MEMBER, 'Homeschool Co-op');
    const fields = (await app(OUTSIDER).get('/api/work/fields')).body.fields;
    expect(fields.some(f => f.custom)).toBe(false);
    expect(fields).toHaveLength(ref.FIELDS.length);
  });

  test('a category that is not there is refused', async () => {
    const res = await put(MEMBER, DAD.id, { occupation_title: 'Lineman', occupation_category: 'c999' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not there any more/);
  });

  test('a new job picked from the list keeps a hand-picked category the person sends', async () => {
    const coop = (await addCategory(MEMBER, 'Ministry Support')).body.category;
    await put(MEMBER, DAD.id, { occupation_title: 'Preacher', occupation_code: '21-2011.00', occupation_category: coop.id });
    expect(work.get(DAD.id)).toMatchObject({ occupation_code: '21-2011.00', occupation_category: coop.id });
  });

  test('only whoever looks after the directory sees the board and moves people', async () => {
    expect((await app(MEMBER).get('/api/work/categories/board')).status).toBe(403);
    expect((await app(MEMBER).post('/api/work/categories/move').send({ items: [], category: '29' })).status).toBe(403);
  });

  test('the keeper moves anybody\'s occupations and puts them back', async () => {
    await put(MEMBER, DAD.id, { occupation_title: 'Lineman' });
    await put(KEEPER, ENGINEER.id, { occupation_title: 'Electrical Engineer', occupation_code: '17-2071.00', second_title: 'Cattle Farmer', second_code: '45-2093.00' });

    let board = (await app(KEEPER).get('/api/work/categories/board')).body;
    expect(board.none.map(o => o.title)).toEqual(['Lineman']);
    expect(board.categories.find(c => c.id === '17').occupations).toEqual([
      expect.objectContaining({ name: 'Lee Grant', slot: 'first', title: 'Electrical Engineer', by_hand: false }),
    ]);

    const moved = await app(KEEPER).post('/api/work/categories/move').send({
      items: [{ directory_id: DAD.id, slot: 'first' }, { directory_id: ENGINEER.id, slot: 'second' }, { directory_id: KID.id, slot: 'first' }],
      category: '47',
    });
    expect(moved.status).toBe(200);
    expect(moved.body.moved).toBe(2);   // the child has no occupation to move
    expect(moved.body.none).toEqual([]);
    const trades = moved.body.categories.find(c => c.id === '47').occupations;
    expect(trades.map(o => `${o.name}:${o.slot}`)).toEqual(['Lee Grant:second', 'Ray Harris:first']);
    expect(trades.every(o => o.by_hand)).toBe(true);
    expect(work.get(DAD.id).occupation_category).toBe('47');

    const log = db.prepare('SELECT summary FROM action_log ORDER BY id DESC LIMIT 1').get();
    expect(log.summary).toBe('Moved Ray Harris (Lineman), Lee Grant (Cattle Farmer) to the work category "Construction & Trades"');

    const back = await app(KEEPER).post('/api/work/categories/move').send({
      items: [{ directory_id: ENGINEER.id, slot: 'second' }], category: '',
    });
    expect(back.body.categories.find(c => c.id === '45').occupations.map(o => o.name)).toEqual(['Lee Grant']);
    expect(work.get(ENGINEER.id).second_category).toBe('');

    expect((await app(KEEPER).post('/api/work/categories/move').send({ items: [{ directory_id: DAD.id, slot: 'first' }], category: 'c999' })).status).toBe(400);
    expect((await app(KEEPER).post('/api/work/categories/move').send({ items: [], category: '29' })).status).toBe(400);
  });

  test('renaming, merging and removing a member\'s category', async () => {
    const coop  = (await addCategory(MEMBER, 'Homeschool Coop')).body.category;
    const other = (await addCategory(MEMBER, 'Home Educators')).body.category;
    await put(MEMBER, MUM.id, { occupation_title: 'Co-op Teacher', occupation_category: coop.id });
    await put(KEEPER, NEIGHBOUR.id, { occupation_title: 'Tutor', occupation_category: other.id });

    const renamed = await app(KEEPER).put(`/api/work/categories/${coop.id}`).send({ name: 'Homeschool Co-op' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.categories.find(c => c.id === coop.id).name).toBe('Homeschool Co-op');
    const clash = await app(KEEPER).put(`/api/work/categories/${coop.id}`).send({ name: 'home educator' });
    expect(clash.status).toBe(400);
    expect(clash.body.error).toMatch(/Merge into it/);
    expect((await app(KEEPER).put('/api/work/categories/29').send({ name: 'Medicine' })).status).toBe(400);
    expect((await app(MEMBER).put(`/api/work/categories/${coop.id}`).send({ name: 'Mine' })).status).toBe(403);

    const merged = await app(KEEPER).post(`/api/work/categories/${other.id}/merge`).send({ into: coop.id });
    expect(merged.status).toBe(200);
    expect(merged.body.categories.find(c => c.id === other.id)).toBeUndefined();
    expect(merged.body.categories.find(c => c.id === coop.id).occupations.map(o => o.name)).toEqual(['Jo Harris', 'Pat Nolan']);
    expect(db.prepare('SELECT summary FROM action_log ORDER BY id DESC LIMIT 1').get().summary)
      .toBe('Merged the work category "Home Educators" into "Homeschool Co-op" (1 occupation)');
    expect((await app(KEEPER).post('/api/work/categories/29/merge').send({ into: coop.id })).status).toBe(400);
    expect((await app(KEEPER).post(`/api/work/categories/${coop.id}/merge`).send({ into: coop.id })).status).toBe(400);

    const removed = await app(KEEPER).delete(`/api/work/categories/${coop.id}`);
    expect(removed.status).toBe(200);
    expect(removed.body.none.map(o => o.name)).toEqual(['Jo Harris', 'Pat Nolan']);
    expect(work.get(MUM.id).occupation_category).toBe('');
    expect((await app(KEEPER).delete('/api/work/categories/29')).status).toBe(400);
    expect((await app(KEEPER).delete(`/api/work/categories/${coop.id}`)).status).toBe(400);
  });

  test('the download lists a member\'s category with the fields', async () => {
    const coop = (await addCategory(MEMBER, 'Homeschool Co-op')).body.category;
    await put(MEMBER, MUM.id, { occupation_title: 'Co-op Teacher', occupation_category: coop.id });
    await put(MEMBER, DAD.id, { occupation_title: 'Registered Nurse', occupation_code: '29-1141.00' });
    const res = await request(buildApp(KEEPER)).get('/api/work/export')
      .buffer(true).parse((r, cb) => {
        const chunks = []; r.on('data', c => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const book = await readWorkbook(res.body);
    const rows = book.sheets[0].rows.slice(1).map(r => Array.from(r || [], c => c?.value ?? '').slice(0, 2));
    expect(rows).toEqual([['Healthcare', 'Ray Harris'], ['Homeschool Co-op', 'Jo Harris']]);
  });
});
