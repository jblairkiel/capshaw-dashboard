// lib/churchGroups.js directly: keys and labels, who leads or belongs, the
// mailing list mirror, and the refusals in creating, updating, deleting and
// filling a group, and in generating a set.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const db = require('../db');
const groups = require('../lib/churchGroups');

const addPerson = (name, { email = '', address = '', zip = '', phone = '', cell = '' } = {}) =>
  db.prepare('INSERT INTO directory (name, email, address, zip, phone, cell) VALUES (?, ?, ?, ?, ?, ?)').run(name, email, address, zip, phone, cell).lastInsertRowid;

beforeEach(() => {
  for (const table of ['church_group_members', 'church_groups', 'mail_group_members', 'user_areas', 'users', 'directory']) {
    db.prepare(`DELETE FROM "${table}"`).run();
  }
  db.prepare("DELETE FROM mail_groups WHERE key NOT IN ('announcements')").run();
});

describe('labels and keys', () => {
  test('an unknown role is labelled as itself', () => {
    expect(groups.groupRoleLabel('leader')).toBe('Leader');
    expect(groups.groupRoleLabel('captain')).toBe('captain');
    expect(groups.isGroupRole('captain')).toBe(false);
  });

  test('slugify survives nothing and trims dashes', () => {
    expect(groups.slugify(null)).toBe('');
    expect(groups.slugify('  -- Hello, World! --')).toBe('hello-world');
    expect(groups.slugify('x'.repeat(60))).toHaveLength(48);
  });
});

describe('reading', () => {
  test('a group that is not there is null; one can be found by its key', () => {
    expect(groups.getGroup(99999)).toBeNull();
    const { group } = groups.createGroup({ name: 'North Harvest' });
    expect(groups.getGroup('north-harvest').id).toBe(group.id);
  });

  test('the list can leave out retired groups', () => {
    const a = groups.createGroup({ name: 'Alpha' }).group;
    groups.createGroup({ name: 'Beta' });
    groups.updateGroup(a.id, { active: false });
    expect(groups.listGroups().map(g => g.name)).toEqual(['Beta', 'Alpha']);
    expect(groups.listGroups({ includeRetired: false }).map(g => g.name)).toEqual(['Beta']);
  });

  test('a member\'s phone falls back to their cell, then nothing', () => {
    const { group } = groups.createGroup({ name: 'Alpha' });
    groups.addMember(group.id, { directoryId: addPerson('Ann', { cell: '256-555-0101' }) });
    groups.addMember(group.id, { directoryId: addPerson('Bea') });
    expect(groups.membersOf(group.id).map(m => [m.name, m.phone, m.userId])).toEqual([['Ann', '256-555-0101', null], ['Bea', '', null]]);
  });

  test('an account with no directory entry is in no group and has no role', () => {
    expect(groups.groupsForUser({ id: 1 })).toEqual([]);
    expect(groups.groupsForUser(null)).toEqual([]);
    expect(groups.roleInGroup({ id: 1 }, 1)).toBeNull();
  });
});

describe('who leads and belongs', () => {
  test('nobody signed in, or a pending account, neither leads nor belongs', () => {
    const { group } = groups.createGroup({ name: 'Alpha' });
    const p = addPerson('Ann');
    groups.addMember(group.id, { directoryId: p, role: 'leader' });
    expect(groups.leadsGroup(null, group.id)).toBe(false);
    expect(groups.belongsToGroup(null, group.id)).toBe(false);
    const pending = { id: 1, role: 'pending', directory_id: p, areas: [] };
    expect(groups.leadsGroup(pending, group.id)).toBe(false);
    expect(groups.belongsToGroup(pending, group.id)).toBe(false);
    const approved = { ...pending, role: 'approved' };
    expect(groups.leadsGroup(approved, group.id)).toBe(true);
    expect(groups.belongsToGroup(approved, group.id)).toBe(true);
  });

  test('the group manager leads and belongs to every group', () => {
    const { group } = groups.createGroup({ name: 'Alpha' });
    const manager = { id: 1, role: 'approved', areas: ['church-groups'] };
    expect(groups.leadsGroup(manager, group.id)).toBe(true);
    expect(groups.belongsToGroup(manager, group.id)).toBe(true);
  });
});

describe('the mailing list', () => {
  test('syncing a group that is not there does nothing', () => {
    expect(groups.syncMailGroup(99999)).toEqual({ synced: 0 });
  });

  test('a group that lost its list gets one, reusing a list already under its key', () => {
    const { group } = groups.createGroup({ name: 'Alpha', description: 'Our group' });
    const listId = group.mailGroupId;
    db.prepare('UPDATE church_groups SET mail_group_id = NULL WHERE id = ?').run(group.id);
    const res = groups.syncMailGroup(group.id);
    expect(res.mailGroupId).toBe(listId);
    expect(db.prepare('SELECT mail_group_id FROM church_groups WHERE id = ?').get(group.id).mail_group_id).toBe(listId);
  });

  test('a new list is described after the group, or as "The X church group"', () => {
    const id = groups.ensureMailGroup({ key: 'gamma', name: 'Gamma' });
    expect(db.prepare('SELECT description FROM mail_groups WHERE id = ?').get(id).description).toBe('The Gamma church group');
    const id2 = groups.ensureMailGroup({ key: 'delta', name: 'Delta', description: 'Fourth' });
    expect(db.prepare('SELECT description FROM mail_groups WHERE id = ?').get(id2).description).toBe('Fourth');
  });

  test('somebody added to the list by hand who is not on the roll is taken off', () => {
    const { group } = groups.createGroup({ name: 'Alpha' });
    const stray = addPerson('Stray');
    db.prepare('INSERT INTO mail_group_members (group_id, directory_id) VALUES (?, ?)').run(group.mailGroupId, stray);
    groups.syncMailGroup(group.id);
    expect(db.prepare('SELECT COUNT(*) AS n FROM mail_group_members WHERE group_id = ?').get(group.mailGroupId).n).toBe(0);
  });
});

describe('creating, updating and deleting', () => {
  test('a name is needed, it must make a key, and the key must be free', () => {
    expect(groups.createGroup({ name: '  ' }).error).toBe('A name is required');
    expect(groups.createGroup({ name: '!!!' }).error).toMatch(/cannot be turned into a group key/);
    groups.createGroup({ name: 'Alpha' });
    expect(groups.createGroup({ name: 'Other', key: 'Alpha' }).error).toBe('A group with the key "alpha" already exists');
  });

  test('a sort order can be given', () => {
    expect(groups.createGroup({ name: 'Alpha', sortOrder: 7 }).group.sortOrder).toBe(7);
  });

  test('updating a group that is not there, or blanking its name, is refused', () => {
    expect(groups.updateGroup(99999, {}).error).toBe('No such group');
    const { group } = groups.createGroup({ name: 'Alpha' });
    expect(groups.updateGroup(group.id, { name: '  ' }).error).toBe('A name is required');
  });

  test('every field can be changed, and a bad sort order is 0', () => {
    const { group } = groups.createGroup({ name: 'Alpha' });
    const { group: after, before } = groups.updateGroup(group.id, {
      name: ' Alpha Two ', description: ' d ', meets: ' Sundays ', location: ' Hall ', email: ' A@B.ORG ', active: 0, sortOrder: 'x',
    });
    expect(before.name).toBe('Alpha');
    expect(after).toMatchObject({ name: 'Alpha Two', description: 'd', meets: 'Sundays', location: 'Hall', email: 'a@b.org', active: false, sortOrder: 0 });
    expect(db.prepare('SELECT name FROM mail_groups WHERE id = ?').get(group.mailGroupId).name).toBe('Alpha Two');
  });

  test('deleting a group that is not there is refused', () => {
    expect(groups.deleteGroup(99999)).toEqual({ error: 'No such group' });
  });
});

describe('the roll', () => {
  let group;
  beforeEach(() => { group = groups.createGroup({ name: 'Alpha' }).group; });

  test('adding: a bad role, somebody not in the directory, or somebody already on it is refused', () => {
    const p = addPerson('Ann');
    expect(groups.addMember(group.id, { directoryId: p, role: 'captain' }).error).toMatch(/not a part/);
    expect(groups.addMember(group.id, { directoryId: 99999 }).error).toBe('That person is not in the directory');
    expect(groups.addMember(group.id, { directoryId: p }).ok).toBe(true);
    expect(groups.addMember(group.id, { directoryId: p }).error).toBe('Ann is already in this group');
  });

  test('changing a role: a bad role or somebody not on it is refused', () => {
    expect(groups.setMemberRole(group.id, 1, 'captain').error).toMatch(/not a part/);
    expect(groups.setMemberRole(group.id, 99999, 'host').error).toBe('They are not in this group');
  });

  test('removing somebody not on it is refused', () => {
    expect(groups.removeMember(group.id, 99999).error).toBe('They are not in this group');
  });
});

describe('generating', () => {
  test('defaults: "Group" from 1, no email; a blank prefix or a bad start falls back', () => {
    const res = groups.generateGroups({ count: 2 });
    expect(res.created.map(g => [g.name, g.email])).toEqual([['Group 1', ''], ['Group 2', '']]);
    expect(res.assigned).toBeNull();
    const again = groups.generateGroups({ count: 1, prefix: '   ', startAt: 'x' });
    expect(again).toMatchObject({ created: [], skipped: ['group-1'] });
  });

  test('a prefix that makes no key still makes groups under "group"', () => {
    const res = groups.generateGroups({ count: 1, prefix: '***', startAt: 5, emailDomain: '@Church.ORG' });
    expect(res.created[0]).toMatchObject({ name: '*** 5', key: 'group-5', email: 'group-5@church.org' });
  });

  test('with nothing new made, assigning fills the active groups already there', () => {
    const a = groups.createGroup({ name: 'Group 1', key: 'group-1' }).group;
    const b = groups.createGroup({ name: 'Group 2', key: 'group-2' }).group;
    groups.updateGroup(b.id, { active: false });
    addPerson('Ann', { address: '1 Oak', zip: '1' });
    const res = groups.generateGroups({ count: 2, assignMembers: true, createdBy: null });
    expect(res.created).toEqual([]);
    expect(res.assigned).toEqual({ placed: 1, groups: 1 });
    expect(groups.membersOf(a.id).map(m => m.name)).toEqual(['Ann']);
  });

  test('spreading across no active groups places nobody', () => {
    expect(groups.spreadDirectoryAcross([])).toEqual({ placed: 0, groups: 0 });
    expect(groups.spreadDirectoryAcross([{ id: 1, active: false }])).toEqual({ placed: 0, groups: 0 });
  });

  test('somebody with no address is their own household', () => {
    addPerson('Ann');
    addPerson('Bea');
    addPerson('Cy', { address: '1 Oak', zip: '1' });
    addPerson('Di', { address: '1 OAK ', zip: '1' });
    const sizes = groups.unplacedHouseholds().map(h => h.length);
    expect(sizes).toEqual([2, 1, 1]);
  });
});
