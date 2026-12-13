// Member-added work categories, at the library level: names that clash or
// nearly clash, the cap on how many there can be, unknown ids, moving
// occupations that are not there, and who is credited when nobody is.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const db = require('../db');
const categories = require('../lib/workCategories');
const ref = require('../lib/workReference');

const addPerson = name => db.prepare('INSERT INTO directory (name) VALUES (?)').run(name).lastInsertRowid;
function addWork(directoryId, fields) {
  const cols = Object.keys(fields);
  db.prepare(`INSERT INTO person_work (directory_id, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`)
    .run(directoryId, ...cols.map(c => fields[c]));
}

beforeEach(() => {
  for (const t of ['person_work', 'work_categories', 'directory', 'users']) db.prepare(`DELETE FROM ${t}`).run();
});

describe('names', () => {
  test('keyOf treats capitals, spacing, punctuation, "&" and plurals alike, and survives nothing', () => {
    expect(categories.keyOf('  Arts & Crafts! ')).toBe(categories.keyOf('arts and craft'));
    expect(categories.keyOf('Glass')).toBe('glass');               // "ss" is not a plural
    expect(categories.keyOf(null)).toBe('');
    expect(categories.keyOf(undefined)).toBe('');
  });

  test('isCustomId is only "c" and a number', () => {
    expect(categories.isCustomId('c12')).toBe(true);
    expect(categories.isCustomId('29')).toBe(false);
    expect(categories.isCustomId(null)).toBe(false);
    expect(categories.isCustomId('cx')).toBe(false);
  });

  test('a short name is only ever an exact match; a 4-7 letter one allows one letter off', () => {
    expect(categories.create('Ag', 1).created).toBe(true);
    expect(categories.create('Ab', 1).created).toBe(true);     // too short to be "near" Ag
    expect(categories.create('Rancher', 1).created).toBe(true);
    expect(categories.create('Ranchez', 1).similar).toMatchObject({ name: 'Rancher' });
    expect(categories.create('Ranzhez', 1).created).toBe(true);   // two letters off a 7-letter name is different
  });

  test('a category made with no user, or whose maker is gone, is credited to nobody', () => {
    const { category } = categories.create('Homeschool Co-op');
    const listed = categories.all().find(c => c.id === category.id);
    expect(listed).toEqual(expect.objectContaining({ custom: true }));
    const raw = db.prepare('SELECT * FROM work_categories').get();
    expect(raw.created_by).toBeNull();
  });

  test('stops at 200 member-added categories', () => {
    const insert = db.prepare('INSERT INTO work_categories (name) VALUES (?)');
    for (let i = 0; i < 200; i++) insert.run(`Zz category number ${i}`);
    const res = categories.create('Brand new heading', 1);
    expect(res.error).toMatch(/already a lot of categories/);
  });
});

describe('effective', () => {
  test('a chosen category that still exists wins; otherwise the code\'s field; otherwise none', () => {
    const { category } = categories.create('Ministry Support', null);
    expect(categories.effective('29-1141.00', category.id)).toBe(category.id);
    expect(categories.effective('29-1141.00', 'c9999')).toBe('29');
    expect(categories.effective('typed', '')).toBe('');
    expect(categories.effective('99-0000.00', '')).toBe('');
  });
});

describe('renaming, merging and removing', () => {
  test('a member id that is gone says so; a built-in one says it cannot', () => {
    expect(categories.rename('c999', 'Anything').error).toBe('That category is not there any more');
    expect(categories.rename('29', 'Anything').error).toMatch(/keep their names/);
    expect(categories.merge('c999', '29').error).toBe('That category is not there any more');
    expect(categories.merge('29', '17').error).toMatch(/Only a category a member added/);
    expect(categories.remove('c999').error).toBe('That category is not there any more');
    expect(categories.remove('29').error).toMatch(/cannot be removed/);
  });

  test('a rename to a bad name is refused with the name\'s problem', () => {
    const { category } = categories.create('Ministry Support', null);
    expect(categories.rename(category.id, ' ').error).toBe('Give the category a name');
    expect(categories.rename(category.id, '12345').error).toBe('Use words for the name');
    expect(categories.rename(category.id, 'x'.repeat(41)).error).toMatch(/under 40 characters/);
  });

  test('renaming to its own name again is fine', () => {
    const { category } = categories.create('Ministry Support', null);
    expect(categories.rename(category.id, 'ministry  support')).toEqual({ from: 'Ministry Support', name: 'ministry support' });
  });

  test('merging needs a real, different target', () => {
    const { category } = categories.create('Ministry Support', null);
    expect(categories.merge(category.id, '').error).toMatch(/Pick the category/);
    expect(categories.merge(category.id, 'c9999').error).toMatch(/Pick the category/);
  });

  test('a merge or removal with no user moves everybody, crediting nobody', () => {
    const a = categories.create('Ministry Support', null).category;
    const b = categories.create('Church Office', null).category;
    const p = addPerson('Ann');
    addWork(p, { occupation_title: 'Secretary', occupation_category: a.id, second_title: 'Bookkeeper', second_category: a.id });
    expect(categories.merge(a.id, b.id)).toEqual({ from: 'Ministry Support', into: 'Church Office', changed: 2 });
    expect(db.prepare('SELECT occupation_category, second_category, updated_by FROM person_work').get())
      .toEqual({ occupation_category: b.id, second_category: b.id, updated_by: null });
    expect(categories.remove(b.id)).toEqual({ name: 'Church Office', changed: 2 });
    expect(db.prepare('SELECT occupation_category FROM person_work').get().occupation_category).toBe('');
  });
});

describe('assign', () => {
  test('nothing ticked, too many ticked, or an unknown category is refused', () => {
    expect(categories.assign(null, '29').error).toMatch(/Tick the occupations/);
    expect(categories.assign([], '29').error).toMatch(/Tick the occupations/);
    expect(categories.assign(Array.from({ length: 501 }, () => ({ directory_id: 1, slot: 'first' })), '29').error).toMatch(/at most 500/);
    expect(categories.assign([{ directory_id: 1, slot: 'first' }], 'c404').error).toBe('Pick a category');
  });

  test('skips a bad slot, an id that is not a number, a person with no work row, and an empty title', () => {
    const p = addPerson('Ann');
    const q = addPerson('Bea');
    const r = addPerson('Cal');
    addWork(p, { occupation_title: 'Nurse', occupation_code: '29-1141.00' });
    addWork(q, { occupation_title: '' });
    const res = categories.assign([
      null, { directory_id: p, slot: 'third' }, { directory_id: 'abc', slot: 'first' },
      { directory_id: r, slot: 'first' }, { directory_id: q, slot: 'first' }, { directory_id: p, slot: 'first' },
    ], '47');
    expect(res).toEqual({ moved: [{ name: 'Ann', title: 'Nurse' }], category: 'Construction & Trades' });
    expect(db.prepare('SELECT occupation_category, updated_by FROM person_work WHERE directory_id = ?').get(p))
      .toEqual({ occupation_category: '47', updated_by: null });
  });

  test('moving into the field the job already gives stores automatic', () => {
    const p = addPerson('Ann');
    addWork(p, { occupation_title: 'Nurse', occupation_code: '29-1141.00', occupation_category: '47' });
    categories.assign([{ directory_id: p, slot: 'first' }], '29', 7);
    expect(db.prepare('SELECT occupation_category FROM person_work').get().occupation_category).toBe('');
  });
});

describe('board', () => {
  test('an occupation in a category that has since gone is filed by its job, and not as by hand', () => {
    const p = addPerson('Ann');
    addWork(p, { occupation_title: 'Nurse', occupation_code: '29-1141.00', occupation_category: 'c777' });
    const q = addPerson('Bea');
    addWork(q, { occupation_title: 'Lineman' });
    const { categories: cats, none } = categories.board();
    expect(cats.find(c => c.id === '29').occupations).toEqual([
      expect.objectContaining({ name: 'Ann', slot: 'first', by_hand: false, automatic: '29' }),
    ]);
    expect(none).toEqual([expect.objectContaining({ name: 'Bea', automatic: '' })]);
    expect(cats.find(c => c.id === '29').count).toBe(1);
  });

  test('the fields come from the reference list', () => {
    expect(categories.all().slice(0, ref.FIELDS.length).map(c => c.id)).toEqual(ref.FIELDS.map(f => f.id));
  });
});
