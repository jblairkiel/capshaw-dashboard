// Work & School at the library level: what normalize refuses and tidies, the
// card line's corner cases, Find by work's status chips, student lists and
// empty searches, the download's student sheet, and the keeper's typed titles.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const db   = require('../db');
const ref  = require('../lib/workReference');
const work = require('../lib/personWork');

const FIXTURE = {
  version: 7,
  sources: {},
  occupations: [
    ['29-1141.00', 'Registered Nurses', ''],
    ['29-1171.00', 'Nurse Practitioners', ''],
    ['29-1051.00', 'Pharmacists', ''],
    ['47-2111.00', 'Electricians', ''],
    ['17-2071.00', 'Electrical Engineers', ''],
  ],
  titles: [['Nurse', '29-1141.00'], ['Electrician', '47-2111.00']],
  related: { '29-1141.00': ['29-1171.00'] },
  studyFamilies: [['51', 'Health Professions']],
  studyPrograms: [['51.3801', 'Registered Nursing'], ['14.1001', 'Electrical Engineering']],
};

beforeAll(() => { ref.useData(FIXTURE); ref.reset(); });
afterAll(() => { ref.useData(null); ref.reset(); });

const addPerson = (name, extra = {}) => {
  const fields = { name, ...extra };
  const cols = Object.keys(fields);
  return db.prepare(`INSERT INTO directory (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(c => fields[c])).lastInsertRowid;
};
const saveFor = (id, body, userId) => {
  const { work: w, error } = work.normalize(body);
  if (error) throw new Error(error);
  return work.save(id, w, userId);
};

beforeEach(() => {
  for (const t of ['person_work', 'work_local_terms', 'work_categories', 'directory']) db.prepare(`DELETE FROM ${t}`).run();
});

describe('gradeLabel', () => {
  test.each([['PK', 'Pre-K'], ['K', 'Kindergarten'], ['1', '1st grade'], ['2', '2nd grade'], ['3', '3rd grade'],
    ['11', '11th grade'], ['12', '12th grade'], ['13', ''], ['0', ''], ['x', ''], ['', '']])('%s', (g, label) => {
    expect(work.gradeLabel(g)).toBe(label);
  });
});

describe('normalize', () => {
  test('something that is not an object is read as an empty form', () => {
    expect(work.normalize(null)).toEqual({ work: { ...work.EMPTY } });
    expect(work.normalize('nurse')).toEqual({ work: { ...work.EMPTY } });
  });

  test('an answer over 120 characters is refused', () => {
    expect(work.normalize({ employer: 'x'.repeat(121) }).error).toMatch(/under 120 characters/);
  });

  test('a code with no title is ignored; a title with a code of the wrong shape is refused', () => {
    expect(work.normalize({ occupation_code: '29-1141.00' }).work.occupation_code).toBe('');
    expect(work.normalize({ occupation_title: 'Nurse', occupation_code: 'nurse' }).error).toMatch(/not on the list/);
    expect(work.normalize({ second_title: 'Nurse', second_code: '29-9999.00' }).error).toMatch(/not on the list/);
  });

  test('a category with no title is ignored', () => {
    expect(work.normalize({ occupation_category: '29' }).work.occupation_category).toBe('');
  });

  test('a student level that is not one of the four is refused; a grade outside Pre-K–12 too', () => {
    expect(work.normalize({ student_level: 'phd' }).error).toMatch(/Student level must be/);
    expect(work.normalize({ student_level: 'k12', grade: '13' }).error).toMatch(/Pre-K to 12/);
    expect(work.normalize({ student_level: 'k12', grade: 'k' }).work.grade).toBe('K');
  });

  test('a K-12 student keeps no major; the school can be shown', () => {
    const { work: w } = work.normalize({ student_level: 'k12', grade: '', major_title: 'Nursing', school: 'Madison', show_school: true });
    expect(w).toMatchObject({ grade: '', major_title: '', school: 'Madison', show_school: true });
  });

  test('a major code is checked only with a title; a bad one is refused', () => {
    expect(work.normalize({ student_level: 'college', major_code: '51.3801' }).work.major_code).toBe('');
    expect(work.normalize({ student_level: 'college', major_title: 'Nursing', major_code: '51-3801' }).error).toMatch(/major is not on the list/);
    expect(work.normalize({ student_level: 'college', major_title: 'Nursing', major_code: '99.9999' }).error).toMatch(/major is not on the list/);
    expect(work.normalize({ student_level: 'college', major_title: 'Nursing', major_code: '51.3801' }).work.major_code).toBe('51.3801');
  });

  test('not a student: major and school are dropped', () => {
    expect(work.normalize({ major_title: 'Nursing', school: 'UAH' }).work).toMatchObject({ major_title: '', school: '' });
  });
});

describe('save', () => {
  test('saved with no user records nobody as the one who changed it', () => {
    const p = addPerson('Ann');
    saveFor(p, { occupation_title: 'Lineman' });
    expect(db.prepare('SELECT updated_by FROM person_work WHERE directory_id = ?').get(p).updated_by).toBeNull();
  });

  test('isEmpty is false for each single thing filled in', () => {
    for (const filled of [{ occupation_title: 'x' }, { second_title: 'x' }, { employer: 'x' }, { retired: true }, { stay_at_home: true }, { student_level: 'trade' }]) {
      expect(work.isEmpty({ ...work.EMPTY, ...filled })).toBe(false);
    }
    expect(work.isEmpty(work.EMPTY)).toBe(true);
  });
});

describe('school visibility and the card line', () => {
  test('no school is never visible; a college school always is; a K-12 one to household or keeper or when shown', () => {
    expect(work.schoolVisible({ ...work.EMPTY })).toBe(false);
    expect(work.schoolVisible({ ...work.EMPTY, school: 'UAH', student_level: 'college' })).toBe(true);
    const kid = { ...work.EMPTY, school: 'Madison', student_level: 'k12' };
    expect(work.schoolVisible(kid)).toBe(false);
    expect(work.schoolVisible(kid, { keeper: true })).toBe(true);
    expect(work.schoolVisible(kid, { ownHousehold: true })).toBe(true);
    expect(work.schoolVisible({ ...kid, show_school: true })).toBe(true);
  });

  test('the line for each kind of student and job', () => {
    const line = w => work.displayLine({ ...work.EMPTY, ...w });
    expect(work.displayLine(null)).toBe('');
    expect(line({ student_level: 'k12' })).toBe('Student');
    expect(line({ student_level: 'graduate', major_title: 'Divinity', school: 'Harding' })).toBe('Graduate student · Divinity · Harding');
    expect(line({ student_level: 'trade' })).toBe('Trade school student');
    expect(line({ student_level: 'mystery' })).toBe('Student');
    expect(line({ second_title: 'Farmer' })).toBe('Farmer');
    expect(line({ employer: 'Boeing' })).toBe('');
    expect(line({ retired: true, employer: 'Boeing' })).toBe('(Retired)');
  });
});

describe('find', () => {
  let ann, bea, cal, dee, eve, fay, gus;
  beforeEach(() => {
    ann = addPerson('Ann Nurse', { phone: '555-0001', own_photo: 'ann_face_123456789.jpg' });
    bea = addPerson('Bea Retired');
    cal = addPerson('Cal Home');
    dee = addPerson('Dee College');
    eve = addPerson('Eve Kid');
    fay = addPerson('Fay Trade');
    gus = addPerson('Gus Typed');
    saveFor(ann, { occupation_title: 'Nurse', occupation_code: '29-1141.00' });
    saveFor(bea, { occupation_title: 'Pharmacist', occupation_code: '29-1051.00', retired: true });
    saveFor(cal, { occupation_title: 'Nurse', stay_at_home: true });
    saveFor(dee, { student_level: 'college', major_title: 'Nursing', major_code: '51.3801' });
    saveFor(eve, { student_level: 'k12', grade: '3' });
    saveFor(fay, { student_level: 'trade', major_title: 'Welding' });
    saveFor(gus, { occupation_title: 'Lineman' });
  });
  const names = band => band.people.map(p => p.name);

  test('with nothing asked for, there are no bands', () => {
    expect(work.find({})).toEqual({ title: '', bands: [] });
    expect(work.find({}, { q: '  ' })).toEqual({ title: '', bands: [] });
  });

  test('an occupation code that is not on the list is an error; so is an unknown field or level', () => {
    expect(work.find({}, { code: '29-9999.00' }).error).toBe('Unknown occupation');
    expect(work.find({}, { field: 'c404' }).error).toBe('Unknown field');
    expect(work.find({}, { students: 'phd' }).error).toBe('Unknown student level');
  });

  test('each status chip keeps only its own people', () => {
    const in29 = status => names(work.find({}, { field: '29', status }).bands[0]);
    expect(in29('working')).toEqual(['Ann Nurse']);
    expect(in29('retired')).toEqual(['Bea Retired']);
    expect(in29('')).toEqual(['Ann Nurse', 'Bea Retired']);
    expect(names(work.find({}, { students: 'all', status: 'student' }).bands[0]).sort()).toEqual(['Dee College', 'Eve Kid', 'Fay Trade']);
    // Stay at home, by a typed search.
    expect(names(work.find({}, { q: 'nurse', status: 'home' }).bands[0])).toEqual(['Cal Home']);
  });

  test('leaving out retired people keeps them when the retired chip is on', () => {
    expect(names(work.find({}, { field: '29', includeRetired: false }).bands[0])).toEqual(['Ann Nurse']);
    expect(names(work.find({}, { field: '29', status: 'retired', includeRetired: false }).bands[0])).toEqual(['Bea Retired']);
  });

  test('one student level is labelled by its name, and only K-12 carries a grade', () => {
    const college = work.find({}, { students: 'college' });
    expect(college.title).toBe('College students');
    expect(college.bands[0].people).toEqual([expect.objectContaining({ name: 'Dee College', grade: '', status: '' })]);
    const all = work.find({}, { students: 'all' });
    expect(all.title).toBe('Students');
    expect(all.bands[0].people.find(p => p.name === 'Eve Kid').grade).toBe('3');
  });

  test('a typed search matches a major by its code, and results carry the photo flags', () => {
    const res = work.find({}, { q: 'nursing' });
    expect(names(res.bands[0])).toContain('Dee College');
    const byCode = work.find({}, { code: '29-1141.00' });
    expect(byCode.bands[0].people[0]).toMatchObject({
      name: 'Ann Nurse', phone: '555-0001', occupation: 'Registered Nurses', field: '29',
      has_photo: true, has_own_photo: true, has_family_photo: false, photo_version: 'ann_face_123',
    });
  });

  test('an occupation whose code has left the list shows no occupation name', () => {
    db.prepare("UPDATE person_work SET occupation_code = '29-1999.00' WHERE directory_id = ?").run(ann);
    const res = work.find({}, { field: '29' });
    expect(res.bands[0].people.find(p => p.name === 'Ann Nurse').occupation).toBe('');
  });

  test('field counts: a typed title with no field is counted as unmatched', () => {
    const counts = work.fieldCounts();
    expect(counts.unmatched).toBe(2);   // Cal's typed "Nurse" and Gus's "Lineman"
    expect(counts.students).toEqual({ k12: 1, college: 1, graduate: 0, trade: 1 });
  });
});

describe('exportSheets', () => {
  test('the students sheet: by level, then grade, then name, with grade or major', () => {
    const p = name => addPerson(name);
    saveFor(p('Zed Kid'), { student_level: 'k12', grade: '5' });
    saveFor(p('Amy Kid'), { student_level: 'k12', grade: '5' });
    saveFor(p('Bo Kid'), { student_level: 'k12', grade: 'K' });
    saveFor(p('Cy Grad'), { student_level: 'graduate', major_title: 'Divinity' });
    saveFor(p('Di College'), { student_level: 'college', major_title: 'Nursing' });
    const { sheets, count, title } = work.exportSheets({});
    expect(title).toBe('Members by field');
    expect(count).toBe(5);
    const rows = sheets[1].rows.slice(1).map(r => [r[0], r[1], r[7]]);
    expect(rows).toEqual([
      ['K-12', 'Bo Kid', 'Kindergarten'], ['K-12', 'Amy Kid', '5th grade'], ['K-12', 'Zed Kid', '5th grade'],
      ['College', 'Di College', 'Nursing'], ['Graduate school', 'Cy Grad', 'Divinity'],
    ]);
  });

  test('a search with an error is an error; a search\'s sheet name drops what Excel will not take', () => {
    expect(work.exportSheets({}, { field: 'nope' }).error).toBe('Unknown field');
    const p = addPerson('Ann');
    saveFor(p, { occupation_title: 'Electrician', occupation_code: '47-2111.00' });
    const res = work.exportSheets({}, { q: 'electri*/[]?' });
    expect(res.sheets[0].name).toBe('electri');
    expect(res.count).toBe(1);
  });

  test('a search made only of forbidden characters still gets a sheet name', () => {
    const res = work.exportSheets({}, { q: '[/]' });
    expect(res.sheets[0].name).toBe('Members');
  });

  test('a student filter exports that list', () => {
    saveFor(addPerson('Dee'), { student_level: 'college', major_title: 'Nursing' });
    const res = work.exportSheets({}, { students: 'college' });
    expect(res).toMatchObject({ title: 'College students', count: 1 });
  });

  test('the address is street, city and state with zip, leaving out what is blank', () => {
    const p = addPerson('Ann', { address: '1 Elm', city: 'Toney', state: 'AL', zip: '35773' });
    const q = addPerson('Bea', { zip: '35773' });
    saveFor(p, { occupation_title: 'Lineman' });
    saveFor(q, { occupation_title: 'Lineman' });
    const rows = work.exportSheets({}).sheets[0].rows.slice(1);
    expect(rows.map(r => r[12])).toEqual(['1 Elm, Toney, AL 35773', '35773']);
  });
});

describe('typed titles and terms', () => {
  test('typed titles are counted case-insensitively, most used first, ties by name', () => {
    saveFor(addPerson('A'), { occupation_title: 'Lineman' });
    saveFor(addPerson('B'), { occupation_title: 'lineman', second_title: 'Beekeeper' });
    saveFor(addPerson('C'), { occupation_title: 'Auctioneer' });
    saveFor(addPerson('D'), { occupation_title: 'Nurse', occupation_code: '29-1141.00' });
    expect(work.typedTitles()).toEqual([
      { title: 'Lineman', count: 2 }, { title: 'Auctioneer', count: 1 }, { title: 'Beekeeper', count: 1 },
    ]);
  });

  test('matching a typed title needs a real occupation and a title; with no user it credits nobody', () => {
    expect(work.matchTyped('Lineman', 'nope').error).toBe('Pick an occupation from the list');
    expect(work.matchTyped('  ', '47-2111.00').error).toBe('Which typed title?');
    const p = addPerson('A');
    saveFor(p, { occupation_title: 'Hobby', second_title: 'Lineman' });
    expect(work.matchTyped('lineman', '47-2111.00')).toEqual({ changed: 1, occupation: 'Electricians' });
    expect(db.prepare('SELECT second_code, updated_by FROM person_work').get()).toEqual({ second_code: '47-2111.00', updated_by: null });
    expect(db.prepare('SELECT added_by FROM work_local_terms').get().added_by).toBeNull();
  });

  test('a term needs words under 120 characters and a real occupation', () => {
    expect(work.addTerm('', '47-2111.00').error).toMatch(/Type the word/);
    expect(work.addTerm('x'.repeat(121), '47-2111.00').error).toMatch(/Type the word/);
    expect(work.addTerm('Sparky', '47-9999.00').error).toBe('Pick an occupation from the list');
  });

  test('a term whose occupation has left the list shows no occupation name; removing one that is not there is false', () => {
    db.prepare("INSERT INTO work_local_terms (term, code) VALUES ('Old job', '11-9999.00')").run();
    expect(work.terms()).toEqual([expect.objectContaining({ term: 'Old job', occupation: '' })]);
    expect(work.removeTerm(99999)).toBe(false);
  });
});
