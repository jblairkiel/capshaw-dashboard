// In-portal notifications (server/lib/notifications.js): who is told, which
// page the bell opens, reading and marking them read — only ever your own —
// and that a notification that cannot be written or read never breaks the
// change that caused it.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const db = require('../db');
const n = require('../lib/notifications');

function addUser(name, { role = 'approved', directoryId = null } = {}) {
  return db.prepare('INSERT INTO users (provider, provider_id, email, name, role, directory_id) VALUES (?,?,?,?,?,?)')
    .run('google', `${name}-id`, `${name.toLowerCase()}@example.com`, name, role, directoryId).lastInsertRowid;
}

const stored = () => db.prepare('SELECT * FROM notifications ORDER BY id').all();

let ADA, BEN, CAL;
beforeEach(() => {
  jest.restoreAllMocks();
  db.prepare('DELETE FROM notifications').run();
  db.prepare('DELETE FROM users').run();
  db.prepare('DELETE FROM directory').run();
  ADA = addUser('Ada');
  BEN = addUser('Ben');
  CAL = addUser('Cal');
});

describe('pageForSubject', () => {
  test('each kind of subject opens its own page', () => {
    expect(n.pageForSubject('group-event')).toBe('groups');
    expect(n.pageForSubject('announcement')).toBe('announcements');
    expect(n.pageForSubject('serving-slot')).toBe('service-roster');
    expect(n.pageForSubject('memory-class')).toBe('bible-class');
  });

  test('anything else opens no page', () => {
    expect(n.pageForSubject('')).toBe('');
    expect(n.pageForSubject('nonsense')).toBe('');
    expect(n.pageForSubject(undefined)).toBe('');
  });

  test('every kind has a description', () => {
    expect(n.KIND_IDS).toEqual(Object.keys(n.KINDS));
    for (const id of n.KIND_IDS) expect(n.KINDS[id]).toEqual(expect.any(String));
  });
});

describe('notify', () => {
  test('writes one per person, by id or by account, and says how many', () => {
    const count = n.notify({
      users: [ADA, { id: BEN }], kind: 'group-event-published', title: 'Supper on Tuesday', body: 'Bring a dish',
      subjectType: 'group-event', subjectId: 12,
    });
    expect(count).toBe(2);
    const rows = stored();
    expect(rows.map(r => r.user_id)).toEqual([ADA, BEN]);
    expect(rows[0]).toMatchObject({
      kind: 'group-event-published', title: 'Supper on Tuesday', body: 'Bring a dish',
      subject_type: 'group-event', subject_id: 12, page: 'groups', actor_id: null, actor_name: '', read_at: null,
    });
  });

  test('the same person named twice is told once', () => {
    expect(n.notify({ users: [ADA, String(ADA), { id: ADA }], kind: 'group-event-rsvp', title: 'x' })).toBe(1);
  });

  test('whoever caused it is never told about their own doing, and is named to the rest', () => {
    expect(n.notify({ users: [ADA, BEN], kind: 'group-event-comment', title: 'A reply', actor: { id: ADA, name: 'Ada' } })).toBe(1);
    expect(stored()[0]).toMatchObject({ user_id: BEN, actor_id: ADA, actor_name: 'Ada' });
  });

  test('an actor with no name is stored with a blank name', () => {
    n.notify({ users: [BEN], kind: 'group-event-comment', title: 'A reply', actor: { id: ADA } });
    expect(stored()[0]).toMatchObject({ actor_id: ADA, actor_name: '' });
  });

  test('ids that are not accounts are dropped', () => {
    expect(n.notify({ users: [0, -1, 'abc', 1.5, null, undefined, {}, { id: null }], kind: 'group-event-rsvp', title: 'x' })).toBe(0);
    expect(stored()).toHaveLength(0);
  });

  test('nothing is written without a title, or with nobody to tell', () => {
    expect(n.notify({ users: [ADA], kind: 'group-event-rsvp', title: '' })).toBe(0);
    expect(n.notify({ users: [], kind: 'group-event-rsvp', title: 'x' })).toBe(0);
    expect(n.notify({ users: [ADA], kind: 'group-event-rsvp', title: 'x', actor: { id: ADA } })).toBe(0);
    expect(n.notify()).toBe(0);
    expect(stored()).toHaveLength(0);
  });

  test('an unknown kind is stored as a reply on a meeting', () => {
    n.notify({ users: [ADA], kind: 'made-up', title: 'x' });
    expect(stored()[0].kind).toBe('group-event-comment');
  });

  test('a page given outright wins over the subject\'s page, even a blank one', () => {
    n.notify({ users: [ADA], kind: 'areas-changed', title: 'x', subjectType: 'group-event', page: 'profile' });
    n.notify({ users: [BEN], kind: 'areas-changed', title: 'x', subjectType: 'group-event', page: '' });
    n.notify({ users: [CAL], kind: 'areas-changed', title: 'x' });
    expect(stored().map(r => r.page)).toEqual(['profile', '', '']);
  });

  test('a write that fails is reported, writes nothing and returns 0', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    // The second account does not exist: the foreign key refuses it, and the
    // whole batch is rolled back with it.
    expect(n.notify({ users: [ADA, 999999], kind: 'group-event-rsvp', title: 'x' })).toBe(0);
    expect(stored()).toHaveLength(0);
    expect(spy).toHaveBeenCalledWith('[notifications] could not write:', expect.any(String));
  });
});

describe('reading', () => {
  beforeEach(() => {
    n.notify({ users: [ADA], kind: 'group-event-published', title: 'First', subjectType: 'group-event', subjectId: 1, actor: { id: BEN, name: 'Ben' } });
    n.notify({ users: [ADA], kind: 'announcement-comment', title: 'Second', subjectType: 'announcement', subjectId: 2 });
    n.notify({ users: [ADA, BEN], kind: 'group-membership', title: 'Third' });
  });

  test('listFor gives a person their own, newest first, shaped for the page', () => {
    const list = n.listFor(ADA);
    expect(list.map(x => x.title)).toEqual(['Third', 'Second', 'First']);
    expect(list[2]).toEqual({
      id: expect.any(Number), kind: 'group-event-published', title: 'First', body: '',
      subjectType: 'group-event', subjectId: 1, page: 'groups', actorName: 'Ben', read: false, createdAt: expect.any(String),
    });
    expect(n.listFor(BEN).map(x => x.title)).toEqual(['Third']);
  });

  test('limit, an oversized limit held to 200, and a nonsense one falling back to 50', () => {
    expect(n.listFor(ADA, { limit: 2 }).map(x => x.title)).toEqual(['Third', 'Second']);
    expect(n.listFor(ADA, { limit: 9999 })).toHaveLength(3);
    expect(n.listFor(ADA, { limit: 'lots' })).toHaveLength(3);
  });

  test('nobody signed in has nothing', () => {
    expect(n.listFor(null)).toEqual([]);
    expect(n.unreadCount(undefined)).toBe(0);
    expect(n.markRead(null, [1])).toBe(0);
    expect(n.markAllRead(0)).toBe(0);
  });

  test('marking read: only your own, only unread ones, and only real ids', () => {
    const [third, second] = n.listFor(ADA);
    const bensThird = n.listFor(BEN)[0];
    expect(n.unreadCount(ADA)).toBe(3);

    expect(n.markRead(ADA, [third.id, String(second.id), bensThird.id, 'x', 1.5])).toBe(2);
    expect(n.markRead(ADA, [third.id])).toBe(0);           // already read
    expect(n.markRead(ADA, [])).toBe(0);
    expect(n.markRead(ADA)).toBe(0);
    expect(n.unreadCount(ADA)).toBe(1);
    expect(n.unreadCount(BEN)).toBe(1);                    // Ada could not mark Ben's

    expect(n.listFor(ADA, { unreadOnly: true }).map(x => x.title)).toEqual(['First']);
    expect(n.listFor(ADA).find(x => x.id === third.id).read).toBe(true);
  });

  test('marking all read touches only that person\'s unread ones', () => {
    expect(n.markAllRead(ADA)).toBe(3);
    expect(n.markAllRead(ADA)).toBe(0);
    expect(n.unreadCount(ADA)).toBe(0);
    expect(n.unreadCount(BEN)).toBe(1);
  });

  test('a read that fails is reported and comes back empty', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(db, 'prepare').mockImplementation(() => { throw new Error('disk I/O error'); });
    expect(n.listFor(ADA)).toEqual([]);
    expect(n.unreadCount(ADA)).toBe(0);
    expect(spy).toHaveBeenCalledWith('[notifications] could not read:', 'disk I/O error');
    expect(spy).toHaveBeenCalledWith('[notifications] could not count:', 'disk I/O error');
  });
});

describe('accountsForDirectory', () => {
  test('the signed-in accounts behind directory people, leaving out pending ones', () => {
    const d = name => db.prepare('INSERT INTO directory (name) VALUES (?)').run(name).lastInsertRowid;
    const sam = d('Sam'); const pat = d('Pat'); const lou = d('Lou'); const kim = d('Kim');
    const samAcct = addUser('Sam', { directoryId: sam });
    addUser('Pat', { directoryId: pat, role: 'pending' });
    const louAcct = addUser('Lou', { directoryId: lou, role: 'admin' });

    const found = n.accountsForDirectory([sam, String(sam), pat, lou, kim, 0, 'x']);
    expect(found.map(a => a.id).sort()).toEqual([samAcct, louAcct].sort());
    expect(found.find(a => a.id === samAcct)).toEqual({ id: samAcct, name: 'Sam', email: 'sam@example.com', directory_id: sam });
  });

  test('nobody asked for is nobody found', () => {
    expect(n.accountsForDirectory()).toEqual([]);
    expect(n.accountsForDirectory([0, null, 'x'])).toEqual([]);
  });
});
