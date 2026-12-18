// How long a sign-in lasts (middleware/sessionLifetime.js): renewed by every
// visit, shorter for admins, and never past an absolute limit. The unit tests
// drive the middleware with a bare request; the app tests sign in for real and
// read the cookie the browser would be given.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const {
  sessionLifetime, applySessionLifetime, idleLimitFor, IDLE_MS, MAX_AGE_MS,
} = require('../middleware/sessionLifetime');

const DAY_MS = 24 * 60 * 60 * 1000;

// Just enough of express-session's session for the middleware: a cookie whose
// maxAge it sets, and destroy.
function fakeReq({ role = 'approved', signedInAt } = {}) {
  const session = {
    cookie: { maxAge: null },
    destroy: jest.fn(cb => { delete req.session; cb(); }),
  };
  if (signedInAt !== undefined) session.signedInAt = signedInAt;
  const req = { session, user: role ? { id: 1, role } : null };
  return req;
}

describe('the limits', () => {
  test('members get thirty days between visits, admins seven, everybody ninety in all', () => {
    expect(IDLE_MS.member).toBe(30 * DAY_MS);
    expect(IDLE_MS.admin).toBe(7 * DAY_MS);
    expect(MAX_AGE_MS).toBe(90 * DAY_MS);
    expect(idleLimitFor({ role: 'approved' })).toBe(IDLE_MS.member);
    expect(idleLimitFor({ role: 'pending' })).toBe(IDLE_MS.member);
    expect(idleLimitFor({ role: 'admin' })).toBe(IDLE_MS.admin);
    expect(idleLimitFor(null)).toBe(IDLE_MS.member);
  });
});

describe('applySessionLifetime', () => {
  const now = Date.UTC(2026, 11, 18);

  test('stamps a session with no start time and gives a member the idle limit', () => {
    const req = fakeReq();
    expect(applySessionLifetime(req, now)).toBe(true);
    expect(req.session.signedInAt).toBe(now);
    expect(req.session.cookie.maxAge).toBe(IDLE_MS.member);
  });

  test('an admin gets the shorter idle limit', () => {
    const req = fakeReq({ role: 'admin' });
    applySessionLifetime(req, now);
    expect(req.session.cookie.maxAge).toBe(IDLE_MS.admin);
  });

  test('keeps the original start time on later visits', () => {
    const started = now - 10 * DAY_MS;
    const req = fakeReq({ signedInAt: started });
    applySessionLifetime(req, now);
    expect(req.session.signedInAt).toBe(started);
    expect(req.session.cookie.maxAge).toBe(IDLE_MS.member);
  });

  test('near the absolute limit the cookie ends with it, not a full idle stretch later', () => {
    const req = fakeReq({ signedInAt: now - (MAX_AGE_MS - 2 * DAY_MS) });
    expect(applySessionLifetime(req, now)).toBe(true);
    expect(req.session.cookie.maxAge).toBe(2 * DAY_MS);
  });

  test('past the absolute limit it says the session must end', () => {
    expect(applySessionLifetime(fakeReq({ signedInAt: now - MAX_AGE_MS }), now)).toBe(false);
    expect(applySessionLifetime(fakeReq({ signedInAt: now - MAX_AGE_MS - 1 }), now)).toBe(false);
  });

  test('leaves a visitor who is not signed in alone', () => {
    const req = fakeReq({ role: null });
    expect(applySessionLifetime(req, now)).toBe(true);
    expect(req.session.signedInAt).toBeUndefined();
    expect(req.session.cookie.maxAge).toBeNull();

    expect(applySessionLifetime({ user: { role: 'approved' } }, now)).toBe(true);
  });
});

describe('sessionLifetime middleware', () => {
  test('a live session carries on with its limits set', done => {
    const req = fakeReq();
    sessionLifetime(req, {}, () => {
      expect(req.user).toEqual({ id: 1, role: 'approved' });
      expect(req.session.cookie.maxAge).toBe(IDLE_MS.member);
      done();
    });
  });

  test('a session past the absolute limit is destroyed and the request goes on signed out', done => {
    const req = fakeReq({ signedInAt: Date.now() - MAX_AGE_MS - DAY_MS });
    const { destroy } = req.session;
    sessionLifetime(req, {}, () => {
      expect(destroy).toHaveBeenCalled();
      expect(req.user).toBeNull();
      expect(req.session).toBeUndefined();
      done();
    });
  });

  test('a failed destroy is logged and the request still goes on signed out', done => {
    const req = fakeReq({ signedInAt: 0 });
    req.session.destroy = cb => cb(new Error('disk full'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    sessionLifetime(req, {}, () => {
      expect(req.user).toBeNull();
      expect(error).toHaveBeenCalledWith(expect.stringContaining('expired sign-in'), 'disk full');
      error.mockRestore();
      done();
    });
  });
});

// ─── In the real app ──────────────────────────────────────────────────────────

describe('createApp — staying signed in', () => {
  const PASSWORD = 'correct horse battery staple';
  const ORIGIN = 'http://localhost:5173';
  const ORIGINAL_ENV = { ...process.env };

  let app;
  let db;
  let hashPassword;

  function buildApp() {
    process.env = { ...ORIGINAL_ENV, NODE_ENV: 'test', SESSION_SECRET: 'test-secret' };
    jest.resetModules();
    const { createApp } = require('../app');
    return createApp();
  }

  async function addLocalUser(email, role) {
    db.prepare(`
      INSERT INTO users (provider, provider_id, email, name, role, password_hash, email_verified_at)
      VALUES ('local', ?, ?, ?, ?, ?, datetime('now'))
    `).run(email, email, email.split('@')[0], role, await hashPassword(PASSWORD));
  }

  // How many days off the session cookie's expiry is, from a response that set
  // it (express-session writes an Expires date, not a Max-Age).
  function cookieDays(res) {
    const cookie = (res.headers['set-cookie'] || []).find(c => c.startsWith('connect.sid='));
    if (!cookie) return null;
    const expires = Date.parse(/Expires=([^;]+)/i.exec(cookie)?.[1]);
    return Math.round((expires - Date.now()) / DAY_MS);
  }

  async function signIn(email) {
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').set('Origin', ORIGIN).send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return { agent, res };
  }

  // The one session row there is, as express-session stored it.
  function storedSession() {
    const row = db.prepare('SELECT sid, sess, expires_at FROM sessions').get();
    return { ...row, sess: JSON.parse(row.sess) };
  }

  beforeEach(() => {
    app = buildApp();
    db = require('../db');
    ({ hashPassword } = require('../lib/passwords'));
    db.prepare('DELETE FROM users').run();
    db.prepare('DELETE FROM sessions').run();
    require('../routes/auth').resetRateLimits();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  test('a member signs in for thirty days, and each visit sends the cookie again', async () => {
    await addLocalUser('mel@example.com', 'approved');
    const { agent, res } = await signIn('mel@example.com');
    expect(cookieDays(res)).toBe(30);

    const { sess, expires_at } = storedSession();
    expect(Number.isFinite(sess.signedInAt)).toBe(true);
    expect(expires_at - Date.now()).toBeGreaterThan(29 * DAY_MS);

    // A visit that changes nothing still renews the cookie.
    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(cookieDays(me)).toBe(30);
  });

  test('an admin signs in for seven days at a time', async () => {
    await addLocalUser('ada@example.com', 'admin');
    const { agent, res } = await signIn('ada@example.com');
    expect(cookieDays(res)).toBe(7);
    expect(cookieDays(await agent.get('/api/auth/me'))).toBe(7);
    expect(storedSession().expires_at - Date.now()).toBeLessThan(8 * DAY_MS);
  });

  test('a visit moves the stored expiry forward', async () => {
    await addLocalUser('mel@example.com', 'approved');
    const { agent } = await signIn('mel@example.com');

    // Pretend the last visit was twenty days ago: ten days left.
    const { sid } = storedSession();
    db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ?').run(Date.now() + 10 * DAY_MS, sid);

    expect((await agent.get('/api/auth/me')).status).toBe(200);
    expect(storedSession().expires_at - Date.now()).toBeGreaterThan(29 * DAY_MS);
  });

  test('ninety days after signing in, even an active member is asked to sign in again', async () => {
    await addLocalUser('mel@example.com', 'approved');
    const { agent } = await signIn('mel@example.com');

    const { sid, sess } = storedSession();
    sess.signedInAt = Date.now() - MAX_AGE_MS - DAY_MS;
    db.prepare('UPDATE sessions SET sess = ? WHERE sid = ?').run(JSON.stringify(sess), sid);

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(401);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n).toBe(0);
  });

  test('signing out still ends the session at once', async () => {
    await addLocalUser('mel@example.com', 'approved');
    const { agent } = await signIn('mel@example.com');
    expect((await agent.post('/api/auth/logout').set('Origin', ORIGIN)).status).toBe(200);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });
});
