// More of the database session store (server/lib/sessionStore.js): what it
// does when the database cannot be read or written, the callbacks it may be
// called without, and the hourly sweep of expired sessions.
const Database = require('better-sqlite3');
const { initSchema } = require('../schema');
const { SqliteSessionStore } = require('../lib/sessionStore');

function freshDb() {
  const db = new Database(':memory:');
  initSchema(db);
  return db;
}

const inAWeek = () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
const anHourAgo = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();

function call(store, method, ...args) {
  return new Promise(resolve => {
    store[method](...args, (err, value) => resolve({ err, value }));
  });
}

describe('when the database is gone', () => {
  let db, store;
  beforeEach(() => {
    db = freshDb();
    store = new SqliteSessionStore(db, { pruneEveryMs: 0 });
    db.close();
  });
  afterEach(() => store.close());

  test.each([
    ['get', ['abc']],
    ['set', ['abc', { cookie: { expires: inAWeek() } }]],
    ['touch', ['abc', { cookie: { expires: inAWeek() } }]],
    ['destroy', ['abc']],
    ['clear', []],
    ['length', []],
    ['all', []],
  ])('%s hands the error to its callback instead of throwing', async (method, args) => {
    const { err, value } = await call(store, method, ...args);
    // better-sqlite3's own error, from outside Jest's sandbox, so matched by message.
    expect(err?.message).toMatch(/database connection is not open/);
    expect(value).toBeUndefined();
  });

  test('a failed sweep is reported and counts as none removed', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(store.prune()).toBe(0);
    expect(spy).toHaveBeenCalledWith('[sessions] Pruning expired sessions failed:', expect.any(String));
    spy.mockRestore();
  });
});

describe('a session that cannot be read back', () => {
  test('a row that is not JSON is an error for get and all, not a crash', async () => {
    const db = freshDb();
    const store = new SqliteSessionStore(db, { pruneEveryMs: 0 });
    db.prepare('INSERT INTO sessions (sid, sess, expires_at) VALUES (?, ?, ?)').run('bad', '{not json', Date.now() + 60000);
    expect((await call(store, 'get', 'bad')).err).toBeInstanceOf(SyntaxError);
    expect((await call(store, 'all')).err).toBeInstanceOf(SyntaxError);
    store.close();
    db.close();
  });
});

describe('callbacks are optional', () => {
  let db, store;
  beforeEach(() => {
    db = freshDb();
    store = new SqliteSessionStore(db, { pruneEveryMs: 0 });
  });
  afterEach(() => { store.close(); db.close(); });

  test('set, touch, destroy and clear work without one', async () => {
    store.set('a', { cookie: { expires: inAWeek() }, n: 1 });
    store.set('b', { cookie: { expires: inAWeek() }, n: 2 });
    expect((await call(store, 'length')).value).toBe(2);

    const later = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    store.touch('a', { cookie: { expires: later } });
    expect(db.prepare('SELECT expires_at FROM sessions WHERE sid = ?').get('a').expires_at).toBe(new Date(later).getTime());

    store.destroy('a');
    expect((await call(store, 'get', 'a')).value).toBeNull();

    store.clear();
    expect((await call(store, 'length')).value).toBe(0);
  });

  test('all hands back every live session keyed by id, and leaves out expired ones', async () => {
    store.set('live', { cookie: { expires: inAWeek() }, who: 'Ada' });
    store.set('dead', { cookie: { expires: anHourAgo() }, who: 'Ben' });
    expect((await call(store, 'all')).value).toEqual({ live: { cookie: { expires: expect.any(String) }, who: 'Ada' } });
    expect((await call(store, 'length')).value).toBe(1);
    expect(store.prune()).toBe(1);
    expect(store.prune()).toBe(0);
  });
});

describe('expiresAt', () => {
  test('uses the cookie\'s own expiry when it has one', () => {
    const when = '2030-01-01T00:00:00.000Z';
    expect(SqliteSessionStore.expiresAt({ cookie: { expires: when } })).toBe(Date.parse(when));
  });

  test('otherwise a week from now, also for no session at all', () => {
    const before = Date.now();
    for (const sess of [undefined, null, {}, { cookie: {} }]) {
      const at = SqliteSessionStore.expiresAt(sess);
      expect(at).toBeGreaterThanOrEqual(before + 7 * 24 * 60 * 60 * 1000);
      expect(at).toBeLessThanOrEqual(Date.now() + 7 * 24 * 60 * 60 * 1000);
    }
  });
});

describe('the sweep timer', () => {
  afterEach(() => jest.useRealTimers());

  test('runs every hour by default, and close stops it', () => {
    jest.useFakeTimers();
    const db = freshDb();
    const store = new SqliteSessionStore(db);
    const prune = jest.spyOn(store, 'prune');
    expect(store.pruneTimer).toBeDefined();
    expect(store.pruneTimer.hasRef()).toBe(false); // never what keeps the process alive

    jest.advanceTimersByTime(60 * 60 * 1000 - 1);
    expect(prune).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(prune).toHaveBeenCalledTimes(1);

    store.close();
    jest.advanceTimersByTime(3 * 60 * 60 * 1000);
    expect(prune).toHaveBeenCalledTimes(1);
    db.close();
  });

  test('sweeps expired sessions out on its own schedule', () => {
    jest.useFakeTimers();
    const db = freshDb();
    const store = new SqliteSessionStore(db, { pruneEveryMs: 1000 });
    db.prepare('INSERT INTO sessions (sid, sess, expires_at) VALUES (?, ?, ?)').run('old', '{}', Date.now() - 1);
    db.prepare('INSERT INTO sessions (sid, sess, expires_at) VALUES (?, ?, ?)').run('new', '{}', Date.now() + 10 * 60 * 1000);
    jest.advanceTimersByTime(1000);
    expect(db.prepare('SELECT sid FROM sessions').all().map(r => r.sid)).toEqual(['new']);
    store.close();
    db.close();
  });

  test('no timer at all when sweeping is switched off, and close is still safe', () => {
    const db = freshDb();
    const store = new SqliteSessionStore(db, { pruneEveryMs: 0 });
    expect(store.pruneTimer).toBeUndefined();
    expect(() => store.close()).not.toThrow();
    db.close();
  });
});
