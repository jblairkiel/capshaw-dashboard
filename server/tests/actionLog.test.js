// The action history (server/lib/actionLog.js): every change made through the
// portal is written down, and an admin reads it back filtered by area, person,
// action or a search. Recording is a side effect that must never make a save
// fail, so a write that cannot be logged is only reported.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const db = require('../db');
const actionLog = require('../lib/actionLog');

function addUser(name, role = 'approved') {
  return db.prepare('INSERT INTO users (provider, provider_id, email, name, role) VALUES (?,?,?,?,?)')
    .run('google', `${name}-id`, `${name.toLowerCase()}@example.com`, name, role).lastInsertRowid;
}

const rows = () => db.prepare('SELECT * FROM action_log ORDER BY id').all();

let ADA, BEN;
beforeEach(() => {
  db.prepare('DELETE FROM action_log').run();
  db.prepare('DELETE FROM users').run();
  ADA = { id: addUser('Ada', 'admin'), name: 'Ada' };
  BEN = { id: addUser('Ben'), name: 'Ben' };
});

describe('diffOf', () => {
  test('keeps only the fields that changed, with what they were and became', () => {
    expect(actionLog.diffOf({ name: 'Jo', city: 'Toney' }, { name: 'Jo', city: 'Harvest' }))
      .toEqual({ city: { from: 'Toney', to: 'Harvest' } });
  });

  test('compares as text, so 3 and "3" are the same and null matches empty', () => {
    expect(actionLog.diffOf({ count: 3, note: null }, { count: '3', note: '' })).toBeNull();
  });

  test('ignores a field the before row never had', () => {
    expect(actionLog.diffOf({ name: 'Jo' }, { name: 'Jo', extra: 'x' })).toBeNull();
  });

  test('a missing side means there is nothing to diff', () => {
    expect(actionLog.diffOf(null, { a: 1 })).toBeNull();
    expect(actionLog.diffOf({ a: 1 }, undefined)).toBeNull();
  });

  test('a change to or from null is still a change', () => {
    expect(actionLog.diffOf({ year: null }, { year: 1990 })).toEqual({ year: { from: null, to: 1990 } });
  });
});

describe('record', () => {
  test('files a change under the person who made it, with the changed fields', () => {
    actionLog.record(BEN, {
      area: 'visitors', action: 'update', entity: 'guest', entityId: 7,
      summary: 'Edited Jo Reed', before: { name: 'Jo', city: 'Toney' }, after: { name: 'Jo', city: 'Harvest' },
    });
    const [row] = rows();
    expect(row).toMatchObject({
      user_id: BEN.id, user_name: 'Ben', area: 'visitors', action: 'update',
      entity: 'guest', entity_id: '7', summary: 'Edited Jo Reed',
      acting_user_id: null, acting_user_name: '',
    });
    expect(JSON.parse(row.details)).toEqual({ changes: { city: { from: 'Toney', to: 'Harvest' } } });
  });

  test('a deletion keeps the row that was removed; a creation keeps the new row', () => {
    actionLog.record(ADA, { action: 'delete', before: { id: 1, name: 'Gone' } });
    actionLog.record(ADA, { action: 'create', after: { id: 2, name: 'New' } });
    const [del, add] = rows();
    expect(JSON.parse(del.details)).toEqual({ removed: { id: 1, name: 'Gone' } });
    expect(JSON.parse(add.details)).toEqual({ created: { id: 2, name: 'New' } });
  });

  test('an update that changed nothing records neither changes, removed nor created', () => {
    actionLog.record(ADA, { action: 'update', before: { a: 1 }, after: { a: '1' }, details: { note: 'saved again' } });
    expect(JSON.parse(rows()[0].details)).toEqual({ note: 'saved again' });
  });

  test('extra details are kept beside the diff', () => {
    actionLog.record(ADA, { action: 'update', details: { count: 4 }, before: { a: 1 }, after: { a: 2 } });
    expect(JSON.parse(rows()[0].details)).toEqual({ count: 4, changes: { a: { from: 1, to: 2 } } });
  });

  test('an unknown action is filed as "other", and missing fields are blank', () => {
    actionLog.record(ADA, { action: 'explode' });
    actionLog.record(ADA);
    for (const row of rows()) {
      expect(row).toMatchObject({ action: 'other', area: '', entity: '', entity_id: '', summary: '', details: '{}' });
    }
  });

  test('every allowed action is kept as it is', () => {
    for (const action of actionLog.ACTIONS) actionLog.record(ADA, { action });
    expect(rows().map(r => r.action)).toEqual(actionLog.ACTIONS);
  });

  test('a change the site made itself is filed under "the site" with no user', () => {
    actionLog.record(null, { action: 'create', summary: 'Nightly sync' });
    expect(rows()[0]).toMatchObject({ user_id: null, user_name: 'the site' });
  });

  test('an account with no name is filed with a blank name rather than "the site"', () => {
    actionLog.record({ id: BEN.id }, { action: 'update' });
    expect(rows()[0]).toMatchObject({ user_id: BEN.id, user_name: '' });
  });

  test('entity id 0 is kept, null is blank', () => {
    actionLog.record(ADA, { entityId: 0 });
    actionLog.record(ADA, { entityId: null });
    expect(rows().map(r => r.entity_id)).toEqual(['0', '']);
  });

  test('an admin viewing as a member is filed under the member and named as the one at the keyboard', () => {
    actionLog.record({ ...BEN, impersonatedBy: ADA }, { action: 'update', summary: 'Changed a phone number' });
    expect(rows()[0]).toMatchObject({
      user_id: BEN.id, user_name: 'Ben', acting_user_id: ADA.id, acting_user_name: 'Ada',
    });
  });

  test('details that cannot be turned into JSON are stored as an empty object', () => {
    const loop = {}; loop.self = loop;
    actionLog.record(ADA, { details: { loop } });
    expect(rows()[0].details).toBe('{}');
  });

  test('a write that fails is reported and never thrown', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    // No such user: the foreign key refuses the row.
    expect(() => actionLog.record({ id: 999999, name: 'Ghost' }, { action: 'update' })).not.toThrow();
    expect(rows()).toHaveLength(0);
    expect(spy).toHaveBeenCalledWith('[action-log] could not record an entry:', expect.any(String));
    spy.mockRestore();
  });
});

describe('list', () => {
  beforeEach(() => {
    actionLog.record(ADA, { area: 'visitors', action: 'create', entity: 'guest', summary: 'Added Jo Reed' });
    actionLog.record(BEN, { area: 'attendance', action: 'update', entity: 'attendance record', summary: 'Fixed a count' });
    actionLog.record({ ...BEN, impersonatedBy: ADA }, { area: 'directory', action: 'update', entity: 'directory entry', summary: 'Phone for Sam' });
    actionLog.record(null, { area: 'visitors', action: 'delete', entity: 'guest', summary: 'Removed a duplicate' });
  });

  test('newest first with a total, and details parsed back into objects', () => {
    const { rows: list, total } = actionLog.list();
    expect(total).toBe(4);
    expect(list.map(r => r.summary)).toEqual(['Removed a duplicate', 'Phone for Sam', 'Fixed a count', 'Added Jo Reed']);
    expect(list[0].details).toEqual({});
  });

  test('filters by area, action and entity', () => {
    expect(actionLog.list({ area: 'visitors' }).total).toBe(2);
    expect(actionLog.list({ action: 'update' }).rows.map(r => r.summary)).toEqual(['Phone for Sam', 'Fixed a count']);
    expect(actionLog.list({ entity: 'guest', action: 'delete' }).rows.map(r => r.summary)).toEqual(['Removed a duplicate']);
  });

  test('a person filter includes what they did while viewing as somebody else', () => {
    expect(actionLog.list({ userId: ADA.id }).rows.map(r => r.summary)).toEqual(['Phone for Sam', 'Added Jo Reed']);
    expect(actionLog.list({ userId: String(BEN.id) }).rows.map(r => r.summary)).toEqual(['Phone for Sam', 'Fixed a count']);
  });

  test('actingOnly keeps just the changes made while impersonating', () => {
    const { rows: list, total } = actionLog.list({ actingOnly: true });
    expect(total).toBe(1);
    expect(list[0]).toMatchObject({ summary: 'Phone for Sam', acting_user_name: 'Ada' });
  });

  test('search matches the summary, either name, or the entity', () => {
    expect(actionLog.list({ search: 'Jo Reed' }).total).toBe(1);
    expect(actionLog.list({ search: 'Ben' }).total).toBe(2);
    expect(actionLog.list({ search: 'Ada' }).total).toBe(2); // her own row, and the one she was behind
    expect(actionLog.list({ search: 'attendance rec' }).total).toBe(1);
    expect(actionLog.list({ search: 'nothing like it' })).toEqual({ rows: [], total: 0 });
  });

  test('limit and offset page through, the total counting every match', () => {
    const page = actionLog.list({ limit: 2, offset: 1 });
    expect(page.total).toBe(4);
    expect(page.rows.map(r => r.summary)).toEqual(['Phone for Sam', 'Fixed a count']);
  });

  test('a nonsense limit falls back to 100 and an oversized one is held to 500', () => {
    for (let i = 0; i < 3; i++) actionLog.record(ADA, { summary: `extra ${i}` });
    expect(actionLog.list({ limit: 'lots', offset: 'x' }).rows).toHaveLength(7);
    expect(actionLog.list({ limit: 100000 }).rows).toHaveLength(7);
  });

  test('a details column that is not JSON reads back as an empty object', () => {
    db.prepare("UPDATE action_log SET details = 'not json' WHERE summary = 'Fixed a count'").run();
    db.prepare("UPDATE action_log SET details = '' WHERE summary = 'Added Jo Reed'").run();
    const list = actionLog.list().rows;
    expect(list.find(r => r.summary === 'Fixed a count').details).toEqual({});
    expect(list.find(r => r.summary === 'Added Jo Reed').details).toEqual({});
  });
});
