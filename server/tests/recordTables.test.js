// The registry of the congregation's records (server/lib/recordTables.js):
// which area looks after each table, which columns may be written, how a row
// is described in the history, and how the birthdays table cleans its year.
const { TABLES, TABLE_NAMES, tableDef, areasForTable, describeRow } = require('../lib/recordTables');
const { createMemoryDb } = require('./helpers/memoryDb');

describe('the registry', () => {
  test('every table it names exists with every column it lists', () => {
    const db = createMemoryDb();
    for (const name of TABLE_NAMES) {
      const cols = db.prepare(`PRAGMA table_info("${name}")`).all().map(c => c.name);
      expect(cols.length).toBeGreaterThan(0);
      for (const col of TABLES[name].columns) expect(cols).toContain(col);
    }
    db.close();
  });

  test('writable columns are always readable columns, and never the id', () => {
    for (const name of TABLE_NAMES) {
      const def = TABLES[name];
      for (const col of def.writable) expect(def.columns).toContain(col);
      expect(def.writable).not.toContain('id');
      expect(def.columns).toContain(def.search);
      expect(typeof def.describe).toBe('function');
    }
  });

  test('photos and a church group key are readable but cannot be typed in', () => {
    expect(TABLES.directory.columns).toEqual(expect.arrayContaining(['photo', 'own_photo']));
    expect(TABLES.directory.writable).not.toContain('photo');
    expect(TABLES.directory.writable).not.toContain('own_photo');
    expect(TABLES.church_groups.writable).not.toContain('key');
  });
});

describe('tableDef', () => {
  test('hands back the definition with our own name for it', () => {
    const def = tableDef('sermons');
    expect(def.name).toBe('sermons');
    expect(def.area).toBe('worship-order');
    expect(def).not.toBe(TABLES.sermons); // a copy, so a caller cannot change the registry
  });

  test('anything not in the registry is refused, however it is spelled', () => {
    for (const bad of ['users', 'SERMONS', 'sermons; DROP TABLE users', '', null, undefined, 'constructor', '__proto__']) {
      expect(tableDef(bad)).toBeNull();
    }
  });
});

describe('areasForTable', () => {
  test('the area a table is filed under, and a second one where it has one', () => {
    expect(areasForTable('attendance')).toEqual(['attendance']);
    expect(areasForTable('announcements')).toEqual(['announcements', 'calendar']);
  });

  test('an admin-only table belongs to no area, and an unknown table to none', () => {
    expect(areasForTable('service_types')).toEqual([]);
    expect(areasForTable('nope')).toEqual([]);
  });
});

describe('describeRow', () => {
  const cases = [
    ['service_types', { name: 'Sunday AM Worship' }, 'Sunday AM Worship'],
    ['service_types', {}, 'a service type'],
    ['attendance', { date: '2026-11-08', service: 'AM', count: 212 }, '2026-11-08 · AM · 212'],
    ['attendance', {}, 'undated · service · 0'],
    ['contributions', { date: '2026-11-08', amount: 1234.5 }, '2026-11-08 · $1234.50'],
    ['contributions', {}, 'undated · $0.00'],
    ['sermons', { title: 'Living Water', speaker: 'Ray Harris' }, 'Living Water — Ray Harris'],
    ['sermons', {}, 'Untitled'],
    ['job_assignments', { job: 'Usher', date: 'April 6', name: 'Sam' }, 'Usher on April 6 — Sam'],
    ['job_assignments', { month: 'April 2026' }, 'job on April 2026 — nobody yet'],
    ['job_assignments', {}, 'job on an unset date — nobody yet'],
    ['visitors', { name: 'Jo Reed' }, 'Jo Reed'],
    ['visitors', {}, 'a guest'],
    ['visitor_visits', { date: '2026-11-08', service: 'AM' }, 'visit on 2026-11-08 · AM'],
    ['visitor_visits', {}, 'visit on an unset date'],
    ['anniversaries', { names: 'Jo & Sam', date: 'June 3', year: 1990 }, 'Jo & Sam on June 3, 1990'],
    ['anniversaries', {}, 'somebody on an unset date'],
    ['elders', { name: 'Tom' }, 'Tom'],
    ['elders', {}, 'an elder'],
    ['elder_duties', { duty: 'Missions' }, 'Missions'],
    ['elder_duties', {}, 'a responsibility'],
    ['deacons', { name: 'Ray' }, 'Ray'],
    ['deacons', {}, 'a deacon'],
    ['deacon_duties', { duty: 'Grounds' }, 'Grounds'],
    ['deacon_duties', {}, 'a responsibility'],
    ['bulletins', { label: 'Nov 8' }, 'Nov 8'],
    ['bulletins', { url: 'https://example.com/b.pdf' }, 'https://example.com/b.pdf'],
    ['bulletins', {}, 'a bulletin'],
    ['directory', { name: 'Sam Smith' }, 'Sam Smith'],
    ['directory', {}, 'a member'],
    ['announcements', { title: 'Potluck' }, 'Potluck'],
    ['announcements', {}, 'an announcement'],
    ['church_groups', { name: 'Young Adults' }, 'Young Adults'],
    ['church_groups', {}, 'a church group'],
    ['church_group_members', { directory_id: 4, group_id: 2, role: 'leader' }, 'member #4 of group #2 (leader)'],
    ['church_group_members', { directory_id: 4, group_id: 2 }, 'member #4 of group #2 (member)'],
    ['group_events', { title: 'Supper', event_date: '2026-11-08' }, 'Supper on 2026-11-08'],
    ['group_events', {}, 'a meeting'],
    ['songs', { title: 'Amazing Grace' }, 'Amazing Grace'],
    ['songs', {}, 'a song'],
    ['song_services', { date: '2026-11-08', service: 'AM', leader: 'Ray' }, '2026-11-08 · AM — Ray'],
    ['song_services', {}, 'undated · service'],
  ];

  test.each(cases)('%s %j reads "%s"', (table, row, expected) => {
    expect(describeRow(table, row)).toBe(expected);
  });

  test('every table is described in the cases above', () => {
    expect(new Set(cases.map(c => c[0]))).toEqual(new Set(TABLE_NAMES));
  });

  test('an unknown table or no row describes as nothing', () => {
    expect(describeRow('nope', { name: 'x' })).toBe('');
    expect(describeRow('sermons', null)).toBe('');
  });

  test('a describer that throws is caught and describes as nothing', () => {
    const bad = { get amount() { throw new Error('boom'); } };
    expect(describeRow('contributions', bad)).toBe('');
  });
});

describe('the birthdays table', () => {
  const { clean, forReader } = TABLES.anniversaries;
  const thisYear = new Date().getFullYear();

  test('a body without a year or hide_year passes through untouched', () => {
    const body = { names: 'Jo' };
    expect(clean(body)).toEqual({ body });
  });

  test('hide_year becomes 1 for a yes in any of its forms, otherwise 0', () => {
    for (const yes of [true, 1, '1']) expect(clean({ hide_year: yes }).body.hide_year).toBe(1);
    for (const no of [false, 0, '0', 'yes', null]) expect(clean({ hide_year: no }).body.hide_year).toBe(0);
  });

  test('a blank year is stored as not known', () => {
    expect(clean({ year: '' })).toEqual({ body: { year: null } });
    expect(clean({ year: null, hide_year: '1' })).toEqual({ body: { year: null, hide_year: 1 } });
  });

  test('a four-digit year from 1900 to this year is kept as a number', () => {
    expect(clean({ year: '1990' })).toEqual({ body: { year: 1990 } });
    expect(clean({ year: 1900 }).body.year).toBe(1900);
    expect(clean({ year: thisYear }).body.year).toBe(thisYear);
  });

  test('a year out of range or not a whole number is refused', () => {
    for (const bad of ['1899', thisYear + 1, '19x0', 1990.5, 'abc']) {
      const out = clean({ year: bad });
      expect(out.body).toBeUndefined();
      expect(out.error).toBe(`The year should be four digits, from 1900 to ${thisYear}`);
    }
  });

  test('a reader who cannot write the table does not see a hidden year', () => {
    expect(forReader({ names: 'Jo', year: 1990, hide_year: 1 })).toEqual({ names: 'Jo', year: null, hide_year: 1 });
    const shown = { names: 'Sam', year: 1985, hide_year: 0 };
    expect(forReader(shown)).toBe(shown);
  });
});
