// The Work & School reference lists: codes and their groups, reading the list
// from a gzipped file (and failing to), reloading only when it changes, and
// how the picker ranks, de-duplicates and drops suggestions.
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const zlib = require('zlib');
const { createMemoryDb } = require('./helpers/memoryDb');
const ref = require('../lib/workReference');

const FIXTURE = {
  version: 1,
  sources: { onet: { release: 'test' } },
  occupations: [
    ['29-1141.00', 'Registered Nurses', 'Assess patient health problems.'],
    ['29-1171.00', 'Nurse Practitioners'],               // no description
    ['47-2111.00', 'Electricians', ''],
    ['17-2071.00', 'Electrical Engineers', ''],
    ['11-1011.00', 'Chief Executives', ''],
  ],
  titles: [
    ['Registered Nurse Educator (RN Educator)', '29-1141.00', 'RN Educator'],
    ['CEO (Chief Executive Officer)', '11-1011.00', 'CEO'],
    ['Nurse', '29-1141.00'],
    ['Nurse', '29-1141.00'],                              // the same title twice
    ['Ghost Nurse', '29-9999.00'],                        // a code not in the list
    ['Sparky', '47-2111.00'],
    ['Wiring Electrician Helper', '47-2111.00'],
  ],
  related: { '29-1141.00': ['29-1171.00'] },
  studyFamilies: [['51', 'Health Professions and Related Programs']],
  studyPrograms: [
    ['51.3801', 'Registered Nursing/Registered Nurse'],
    ['52.0201', 'Business Administration and Management'],   // family not listed
  ],
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'work-ref-'));
const ORIGINAL_FILE = process.env.WORK_REFERENCE_FILE;

let db;
beforeEach(() => {
  ref.useData(FIXTURE);
  ref.reset();
  db = createMemoryDb();
});
afterAll(() => {
  if (ORIGINAL_FILE === undefined) delete process.env.WORK_REFERENCE_FILE; else process.env.WORK_REFERENCE_FILE = ORIGINAL_FILE;
  ref.useData(null);
  ref.reset();
});

describe('codes', () => {
  test('occupation and program codes are recognised by shape only, and anything else is not one', () => {
    expect(ref.isOccupationCode('29-1141.00')).toBe(true);
    expect(ref.isOccupationCode(null)).toBe(false);
    expect(ref.isOccupationCode('29-1141')).toBe(false);
    expect(ref.isProgramCode('51.3801')).toBe(true);
    expect(ref.isProgramCode(undefined)).toBe(false);
    expect(ref.isProgramCode('51-3801')).toBe(false);
  });

  test('a field name for a code in an unknown major group is empty', () => {
    expect(ref.fieldNameOf('29-1141.00')).toBe('Healthcare');
    expect(ref.fieldNameOf('99-1111.00')).toBe('');
    expect(ref.fieldNameOf('')).toBe('');
  });

  test('groupsOf gives the SOC groups, or null for something that is not a code', () => {
    expect(ref.groupsOf('29-1141.00')).toEqual({ field: '29', minor: '29-1', broad: '29-114', detailed: '29-1141' });
    expect(ref.groupsOf('nurse')).toBeNull();
  });

  test('displayTitle keeps the long form, whichever side of the brackets it is on', () => {
    expect(ref.displayTitle('Registered Nurse Educator (RN Educator)', 'RN Educator')).toBe('Registered Nurse Educator');
    expect(ref.displayTitle('CEO (Chief Executive Officer)', 'CEO')).toBe('Chief Executive Officer');
    expect(ref.displayTitle('Plain Title', 'PT')).toBe('Plain Title');
    expect(ref.displayTitle('Has (Brackets)', undefined)).toBe('Has (Brackets)');
  });
});

describe('reading the list from its file', () => {
  const writeGz = (name, data) => {
    const file = path.join(scratch, name);
    fs.writeFileSync(file, zlib.gzipSync(Buffer.from(JSON.stringify(data))));
    return file;
  };

  test('reads the gzipped JSON named by WORK_REFERENCE_FILE', () => {
    process.env.WORK_REFERENCE_FILE = writeGz('list.json.gz', FIXTURE);
    ref.useData(null);
    expect(ref.available()).toBe(true);
    expect(ref.occupation(db, '47-2111.00')).toMatchObject({ title: 'Electricians', field: 'Construction & Trades', fieldId: '47' });
  });

  test('a file that is missing or not gzip makes the list unavailable', () => {
    process.env.WORK_REFERENCE_FILE = path.join(scratch, 'nope.json.gz');
    ref.useData(null);
    expect(ref.available()).toBe(false);
    const bad = path.join(scratch, 'bad.json.gz');
    fs.writeFileSync(bad, 'not gzip at all');
    process.env.WORK_REFERENCE_FILE = bad;
    expect(ref.available()).toBe(false);
  });

  test('a list with no titles, related, families, programs or sources still loads', () => {
    ref.useData({ occupations: [['47-2111.00', 'Electricians']] });
    expect(ref.occupation(db, '47-2111.00').description).toBe('');
    expect(ref.related(db, '47-2111.00')).toEqual([]);
    expect(ref.studyFamilies(db)).toEqual([]);
    expect(ref.sources(db)).toEqual({});
    expect(ref.search(db, 'nurse', { kind: 'major' })).toEqual([]);
  });

  test('a list with nothing in it at all loads empty', () => {
    ref.useData({});
    expect(ref.occupation(db, '47-2111.00')).toBeNull();
    expect(ref.search(db, 'electrician')).toEqual([]);
  });

  test('a database that already holds the same list is not loaded again', () => {
    ref.ensure(db);
    // Mark the loaded rows: a reload would wipe the change.
    db.prepare("UPDATE work_occupations SET title = 'Changed' WHERE code = '47-2111.00'").run();
    ref.reset();
    ref.ensure(db);
    expect(ref.occupation(db, '47-2111.00').title).toBe('Changed');
    // A different list is loaded over it.
    ref.useData({ ...FIXTURE, version: 2 });
    ref.reset();
    expect(ref.occupation(db, '47-2111.00').title).toBe('Electricians');
  });

  test('sources that are not valid JSON read as none', () => {
    ref.ensure(db);
    db.prepare("UPDATE work_ref_meta SET value = '{broken' WHERE key = 'sources'").run();
    expect(ref.sources(db)).toEqual({});
    db.prepare("UPDATE work_ref_meta SET value = '' WHERE key = 'sources'").run();
    expect(ref.sources(db)).toEqual({});
  });
});

describe('lookups', () => {
  test('a code of the wrong shape is never looked up', () => {
    expect(ref.occupation(db, 'nurse')).toBeNull();
    expect(ref.program(db, '51-3801')).toBeNull();
    expect(ref.related(db, 'x')).toEqual([]);
  });

  test('a program carries its family, or null when the family is not listed; a missing program is null', () => {
    expect(ref.program(db, '51.3801')).toMatchObject({ family: '51', familyTitle: 'Health Professions and Related Programs' });
    expect(ref.program(db, '52.0201')).toMatchObject({ family: '52', familyTitle: null });
    expect(ref.program(db, '99.9999')).toBeNull();
  });

  test('related occupations come in rank order', () => {
    expect(ref.related(db, '29-1141.00')).toEqual(['29-1171.00']);
  });
});

describe('search', () => {
  test('nothing typed, or only punctuation, finds nothing', () => {
    expect(ref.search(db, '')).toEqual([]);
    expect(ref.search(db, '"*()')).toEqual([]);
  });

  test('a title shown twice is offered once; a title whose code is not in the list is dropped', () => {
    const nurse = ref.search(db, 'nurse', { limit: 20 });
    expect(nurse.filter(r => r.title === 'Nurse')).toHaveLength(1);
    expect(nurse.some(r => r.title === 'Ghost Nurse')).toBe(false);
    expect(nurse[0]).toEqual({ title: 'Nurse', code: '29-1141.00', occupation: 'Registered Nurses', field: 'Healthcare' });
  });

  test('ranks an exact match, then a title starting with the words, then any word starting so, then the rest', () => {
    // "electric" — "Electricians" starts with it; "Wiring Electrician Helper" has a word starting with it.
    const res = ref.search(db, 'electric', { limit: 10 }).map(r => r.title);
    expect(res.indexOf('Electricians')).toBeLessThan(res.indexOf('Wiring Electrician Helper'));
    // Two words where only the second begins a word in the title: ranked last.
    const two = ref.search(db, 'helper wiring', { limit: 10 }).map(r => r.title);
    expect(two).toEqual(['Wiring Electrician Helper']);
  });

  test('stops at the limit', () => {
    expect(ref.search(db, 'nurse', { limit: 1 })).toHaveLength(1);
  });

  test('majors carry their family, or an empty one', () => {
    expect(ref.search(db, 'nursing', { kind: 'major' })).toEqual([
      { title: 'Registered Nursing/Registered Nurse', code: '51.3801', family: 'Health Professions and Related Programs' },
    ]);
    expect(ref.search(db, 'business', { kind: 'major' })).toEqual([
      { title: 'Business Administration and Management', code: '52.0201', family: '' },
    ]);
  });

  test('a built-in short form is offered, and searching with no options defaults to occupations', () => {
    expect(ref.search(db, 'rn').map(r => r.title)).toContain('RN');
  });

  test('codesMatching gives the distinct codes behind the suggestions, up to its limit', () => {
    expect(ref.codesMatching(db, 'nurse')).toEqual(['29-1141.00', '29-1171.00']);
    expect(ref.codesMatching(db, 'nurse', 1)).toEqual(['29-1141.00']);
    expect(ref.codesMatching(db, '')).toEqual([]);
  });
});
