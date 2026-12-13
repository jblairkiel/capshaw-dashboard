// More of routes/auth.js: the refusals and races the main suites leave — the
// sign-in callbacks failing outright, two first sign-ins or registrations at
// once, a session that will not regenerate, and the admin screens given ids,
// roles, areas and providers they do not expect.
jest.mock('../db', () => {
  globalThis.__authMoreDb ||= require('./helpers/memoryDb').createMemoryDb();
  return globalThis.__authMoreDb;
});

const crypto  = require('crypto');
const request = require('supertest');
const express = require('express');
const db      = require('../db');
const { hashPassword, createToken } = require('../lib/passwords');

const ORIGINAL_ENV = { ...process.env };
const NONE = {
  GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', FACEBOOK_APP_ID: '', FACEBOOK_APP_SECRET: '',
  YAHOO_CLIENT_ID: '', MICROSOFT_CLIENT_ID: '', APPLE_CLIENT_ID: '', ADMIN_EMAIL: '',
};

const appleKeys = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const APPLE = {
  APPLE_CLIENT_ID: 'org.capshaw.members', APPLE_TEAM_ID: 'TEAM123456', APPLE_KEY_ID: 'KEY1234567',
  APPLE_PRIVATE_KEY: appleKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/\n/g, '\\n'),
};

// Loads routes/auth.js afresh with the given credentials, catching the
// strategies it registers rather than handing them to passport.
function loadAuth(env = {}) {
  jest.resetModules();
  process.env = { ...ORIGINAL_ENV, ...NONE, ...env };
  const passport   = require('passport');
  const registered = {};
  jest.spyOn(passport, 'use').mockImplementation(strategy => { registered[strategy.name] = strategy; return passport; });
  jest.spyOn(passport, 'serializeUser').mockImplementation(() => {});
  jest.spyOn(passport, 'deserializeUser').mockImplementation(() => {});
  const router = require('../routes/auth');
  router.resetRateLimits();
  return { router, registered };
}

function buildApp(router, user = null, { json = true, session, logIn, impersonator } = {}) {
  const app = express();
  if (json) app.use(express.json());
  app.use((req, _res, next) => {
    req.user = user;
    if (impersonator) req.impersonator = impersonator;
    req.logIn = logIn || ((u, cb) => { app.loggedInUser = u; cb(null); });
    if (session) req.session = session;
    next();
  });
  app.use('/api/auth', router);
  // Errors become a plain 500 without a stack trace on the console.
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => res.status(500).json({ success: false, error: err.message }));
  return app;
}

function addUser({ provider = 'google', providerId, email, name, role = 'approved', directoryId = null }) {
  const { lastInsertRowid: id } = db.prepare(
    'INSERT INTO users (provider, provider_id, email, name, role, directory_id) VALUES (?,?,?,?,?,?)'
  ).run(provider, providerId || `${name}-id`, email, name, role, directoryId);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function addPerson(name, email = '') {
  const { lastInsertRowid: id } = db.prepare('INSERT INTO directory (name, email) VALUES (?, ?)').run(name, email);
  return id;
}

function addIdentity(userId, provider, providerId, email, status = 'pending') {
  return db.prepare('INSERT INTO user_identities (user_id, provider, provider_id, email, status) VALUES (?,?,?,?,?)')
    .run(userId, provider, providerId, email, status).lastInsertRowid;
}

const lastLog = () => db.prepare('SELECT summary FROM action_log ORDER BY id DESC LIMIT 1').get()?.summary;

// Wraps db.prepare so one statement, picked by its SQL, fails the way a race
// or a broken disk would.
function failStatement(match, error) {
  const real = db.prepare.bind(db);
  return jest.spyOn(db, 'prepare').mockImplementation(sql =>
    (match(sql) ? { run: () => { throw error; }, get: () => { throw error; }, all: () => { throw error; } } : real(sql)));
}

let auth, ADMIN, logSpy, errSpy;

beforeEach(() => {
  jest.restoreAllMocks();
  for (const t of ['action_log', 'user_identities', 'user_areas', 'mail_outbox', 'users', 'directory']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  auth = loadAuth();
  ADMIN = addUser({ name: 'Ada', email: 'ada@example.com', role: 'admin' });
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterAll(() => { process.env = ORIGINAL_ENV; });

// ─── Signing in through a joined identity ────────────────────────────────────

describe('upsertUser through a joined sign-in', () => {
  test('no address from the provider keeps the identity\'s own, and an existing directory link stays', () => {
    const person = addPerson('Ray Harris', 'ray@example.com');
    const ray = addUser({ name: 'Ray', email: 'ray@example.com', directoryId: person });
    const identity = addIdentity(ray.id, 'facebook', 'fb-1', 'ray.fb@example.com', 'approved');

    const user = auth.router.upsertUser('facebook', 'fb-1', null, 'Ray H', null);
    expect(user.id).toBe(ray.id);
    expect(user.directory_id).toBe(person);
    expect(db.prepare('SELECT email FROM user_identities WHERE id = ?').get(identity).email).toBe('ray.fb@example.com');
  });

  test('an account with no address of its own is matched to the directory by the provider\'s', () => {
    const person = addPerson('Jo Lee', 'jo@example.com');
    const jo = addUser({ provider: 'facebook', name: 'Jo', email: '' });
    addIdentity(jo.id, 'google', 'g-jo', 'old@example.com', 'approved');

    const user = auth.router.upsertUser('google', 'g-jo', 'jo@example.com', 'Jo Lee', 'https://p.example/jo.jpg');
    expect(user.directory_id).toBe(person);
    expect(user.photo).toBe('https://p.example/jo.jpg');
  });

  test('two first sign-ins at once: the loser is told a join is waiting', () => {
    addUser({ name: 'Ray', email: 'ray@example.com' });
    failStatement(sql => sql.includes('INSERT INTO user_identities'), new Error('UNIQUE constraint failed: user_identities.provider'));
    expect(auth.router.upsertUser('facebook', 'fb-2', 'ray@example.com', 'Ray', null))
      .toEqual({ refusal: 'link_pending', message: expect.stringContaining('an admin has to confirm') });
  });

  test('any other failure asking for a join is thrown', () => {
    addUser({ name: 'Ray', email: 'ray@example.com' });
    failStatement(sql => sql.includes('INSERT INTO user_identities'), new Error('disk I/O error'));
    expect(() => auth.router.upsertUser('facebook', 'fb-3', 'ray@example.com', 'Ray', null)).toThrow('disk I/O error');
  });
});

// ─── Strategy callbacks that fail outright ───────────────────────────────────

describe('sign-in callbacks that fail', () => {
  test('a Facebook profile that cannot be read is handed back to passport as an error', async () => {
    const { registered } = loadAuth({ FACEBOOK_APP_ID: 'fb', FACEBOOK_APP_SECRET: 'secret' });
    const broken = { id: 'fb-x', get emails() { throw new Error('profile unreadable'); } };
    const err = await new Promise(resolve => registered.facebook._verify('a', 'r', broken, e => resolve(e)));
    expect(err.message).toBe('profile unreadable');
  });

  test('a Yahoo id_token that cannot be read is handed back to passport as an error', async () => {
    const { registered } = loadAuth({ YAHOO_CLIENT_ID: 'yid', YAHOO_CLIENT_SECRET: 'ys' });
    const err = await new Promise(resolve =>
      registered.yahoo._verify({}, 'a', 'r', { id_token: 'garbage' }, {}, e => resolve(e)));
    expect(err.message).toBe('The provider returned no usable id_token');
  });

  test('Apple posting back nothing at all is reported as an Apple failure', async () => {
    const { router } = loadAuth(APPLE);
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const res = await request(buildApp(router)).post('/api/auth/apple/callback').type('form').send('');
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/auth_error=apple$/);
    expect(logSpy).toHaveBeenCalledWith('[auth] Apple: no code —', 'nothing posted');
  });
});

// ─── Registering, confirming, resetting ──────────────────────────────────────

describe('email and password accounts — refusals', () => {
  const GOOD = 'harvest-oak-1963';

  test('no name, or a name over 120 characters, is refused', async () => {
    const app = buildApp(auth.router);
    expect((await request(app).post('/api/auth/register').send({ email: 'pat@example.com', password: GOOD })).body)
      .toEqual({ success: false, error: 'Please tell us your name.' });
    expect((await request(app).post('/api/auth/register').send({ email: 'pat@example.com', name: 'P'.repeat(121), password: GOOD })).body)
      .toEqual({ success: false, error: 'That name is too long.' });
  });

  test('two registrations racing for one address: the loser hears what the winner did', async () => {
    failStatement(sql => sql.includes('INSERT INTO users') && sql.includes('password_hash'),
      new Error('UNIQUE constraint failed: users.provider, users.provider_id'));
    const res = await request(buildApp(auth.router)).post('/api/auth/register')
      .send({ email: 'pat@example.com', name: 'Pat Nolan', password: GOOD });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toMatch(/email/i);
  });

  test('any other failure making the account is a server error', async () => {
    failStatement(sql => sql.includes('INSERT INTO users') && sql.includes('password_hash'), new Error('disk full'));
    const res = await request(buildApp(auth.router)).post('/api/auth/register')
      .send({ email: 'pat@example.com', name: 'Pat Nolan', password: GOOD });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('disk full');
  });

  test('resending a confirmation or a reset needs a real address', async () => {
    const app = buildApp(auth.router);
    for (const path of ['/api/auth/resend-verification', '/api/auth/forgot-password']) {
      const res = await request(app).post(path).send({ email: 'not-an-address' });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Please enter a valid email address.');
    }
  });

  test('a reset with no token at all is a dead link', async () => {
    const res = await request(buildApp(auth.router)).post('/api/auth/reset-password').send({ password: GOOD });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('reset_invalid');
  });

  test('a confirmation link for an added address that has since been cleared is invalid', async () => {
    const { token, hash } = createToken();
    const fb = addUser({ provider: 'facebook', name: 'Fay', email: '' });
    db.prepare("UPDATE users SET email_verify_hash = ?, email_verify_expires_at = datetime('now', '+1 hour'), pending_email = '' WHERE id = ?")
      .run(hash, fb.id);
    const res = await request(buildApp(auth.router)).get(`/api/auth/verify-email?token=${token}`);
    expect(res.headers.location).toMatch(/\?verify_error=invalid$/);
    expect(db.prepare('SELECT email_verify_hash FROM users WHERE id = ?').get(fb.id).email_verify_hash).toBe('');
  });
});

describe('POST /login — after the password is right', () => {
  const PASSWORD = 'harvest-oak-1963';

  beforeEach(async () => {
    const digest = await hashPassword(PASSWORD);
    db.prepare(`INSERT INTO users (provider, provider_id, email, name, role, password_hash, email_verified_at)
                VALUES ('local', 'pat@example.com', 'pat@example.com', 'Pat', 'approved', ?, datetime('now'))`).run(digest);
  });

  test('a session that will not regenerate is a server error, and nobody is signed in', async () => {
    const app = buildApp(auth.router, null, { session: { regenerate: cb => cb(new Error('store down')) } });
    const res = await request(app).post('/api/auth/login').send({ email: 'pat@example.com', password: PASSWORD });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('store down');
    expect(app.loggedInUser).toBeUndefined();
  });

  test('a sign-in passport cannot complete is a server error', async () => {
    const app = buildApp(auth.router, null, {
      session: { regenerate: cb => cb(null) },
      logIn: (_u, cb) => cb(new Error('serialize failed')),
    });
    const res = await request(app).post('/api/auth/login').send({ email: 'pat@example.com', password: PASSWORD });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('serialize failed');
  });
});

describe('GET /me while viewing as somebody', () => {
  test('an impersonation with no start time says so as null', async () => {
    const mel = addUser({ name: 'Mel', email: 'mel@example.com' });
    const res = await request(buildApp(auth.router, mel, { impersonator: ADMIN })).get('/api/auth/me');
    expect(res.body.impersonatedBy).toEqual({ id: ADMIN.id, name: 'Ada', since: null });
  });
});

// ─── Admin: approving and roles ──────────────────────────────────────────────

describe('approving an account — refusals', () => {
  let waiting;
  beforeEach(() => { waiting = addUser({ name: 'Wes', email: 'wes@example.com', role: 'pending' }); });
  const approve = (id, body, opts) => {
    const r = request(buildApp(auth.router, ADMIN, opts)).patch(`/api/auth/users/${id}/approve`);
    return body === undefined ? r : r.send(body);
  };

  test('a directory id that is not a number, or names nobody', async () => {
    expect((await approve(waiting.id, { directory_id: 'abc' })).body).toEqual({ success: false, error: 'directory_id must be a number' });
    const missing = await approve(waiting.id, { directory_id: 999999 });
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('Directory entry not found');
  });

  test('"pending", or no role at all that the site knows, is not an approval', async () => {
    for (const role of ['pending', 'bishop']) {
      const res = await approve(waiting.id, { role, directory_id: addPerson(`P ${role}`) });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Role must be one of: approved, admin');
    }
  });

  test('nobody there, oneself, and the owner cannot be approved', async () => {
    expect((await approve(999999, {})).status).toBe(404);
    const self = await approve(ADMIN.id, {});
    expect(self.body.error).toBe('You cannot approve your own account');

    process.env.ADMIN_EMAIL = 'owner@example.com';
    const owner = addUser({ name: 'Owen', email: 'Owner@example.com', role: 'pending' });
    expect((await approve(owner.id, {})).body.error).toBe('The owner account is always an admin');
  });

  test('a request with no body at all still asks who they are', async () => {
    const res = await approve(waiting.id, undefined, { json: false });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('directory_required');
  });

  test('approving somebody already in sends them no second welcome', async () => {
    const accountMail = require('../mail/accounts');
    const welcome = jest.spyOn(accountMail, 'approved');
    const mel = addUser({ name: 'Mel', email: 'mel@example.com', role: 'approved' });
    const res = await approve(mel.id, { directory_id: addPerson('Mel Ory') });
    expect(res.status).toBe(200);
    expect(welcome).not.toHaveBeenCalled();
    // Whereas letting a waiting account in does.
    expect((await approve(waiting.id, { directory_id: addPerson('Wes Tern') })).status).toBe(200);
    expect(welcome).toHaveBeenCalledTimes(1);
  });

  test('a role change to the role they already have changes and logs nothing', async () => {
    const mel = addUser({ name: 'Mel', email: 'mel@example.com', role: 'approved' });
    const res = await request(buildApp(auth.router, ADMIN)).patch(`/api/auth/users/${mel.id}/role`).send({ role: 'approved' });
    expect(res.status).toBe(200);
    expect(lastLog()).toBeUndefined();
  });
});

describe('impersonation, areas, directory and removal — refusals', () => {
  test('impersonating needs a numeric user id', async () => {
    const res = await request(buildApp(auth.router, ADMIN, { session: {} })).post('/api/auth/impersonate').send({ userId: 'mel' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('userId must be a number');
  });

  test('areas: nobody there is a 404, and the areas must be a list', async () => {
    const app = buildApp(auth.router, ADMIN);
    expect((await request(app).patch('/api/auth/users/999999/areas').send({ areas: [] })).status).toBe(404);
    const mel = addUser({ name: 'Mel', email: 'mel@example.com' });
    const res = await request(app).patch(`/api/auth/users/${mel.id}/areas`).send({ areas: 'songs' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('areas must be an array of area ids');
  });

  test('areas swapped in one go are told as both, and several taken away are "them"', async () => {
    const notices = require('../mail/notices');
    const sent = jest.spyOn(notices, 'areas').mockImplementation(() => {});
    const app = buildApp(auth.router, ADMIN);
    const mel = addUser({ name: 'Mel', email: 'mel@example.com' });

    await request(app).patch(`/api/auth/users/${mel.id}/areas`).send({ areas: ['songs', 'announcements'] });
    await request(app).patch(`/api/auth/users/${mel.id}/areas`).send({ areas: ['visitors'] });
    const swap = sent.mock.calls.at(-1)[1];
    expect(swap.subject).toMatch(/^You now look after /);
    expect(swap.lines.at(-1)).toMatch(/^\nAda has taken .* off your account, so you no longer need to look after them\.$/);

    await request(app).patch(`/api/auth/users/${mel.id}/areas`).send({ areas: [] });
    const dropped = sent.mock.calls.at(-1)[1];
    expect(dropped.subject).toMatch(/^You no longer look after /);
    expect(dropped.lines).toEqual([expect.stringMatching(/^Ada has taken .* so you no longer need to look after it\.$/)]);
  });

  test('linking to the directory, or removing, somebody not there is a 404', async () => {
    const app = buildApp(auth.router, ADMIN);
    expect((await request(app).patch('/api/auth/users/999999/directory').send({ directory_id: 1 })).status).toBe(404);
    const gone = await request(app).delete('/api/auth/users/999999');
    expect(gone.status).toBe(404);
    expect(gone.body.error).toBe('User not found');
  });
});

describe('join requests from a provider the site has no label for', () => {
  test('approving, declining and removing name the provider as it is stored', async () => {
    const app = buildApp(auth.router, ADMIN);
    const mel = addUser({ name: 'Mel', email: 'mel@example.com' });

    const a = addIdentity(mel.id, 'myspace', 'ms-1', 'mel@myspace.example');
    expect((await request(app).patch(`/api/auth/link-requests/${a}/approve`)).status).toBe(200);
    expect(lastLog()).toBe("Joined a myspace sign-in (mel@myspace.example) to Mel's account");

    const b = addIdentity(mel.id, 'myspace', 'ms-2', 'mel2@myspace.example');
    expect((await request(app).patch(`/api/auth/link-requests/${b}/decline`)).status).toBe(200);
    expect(lastLog()).toBe("Declined joining a myspace sign-in (mel2@myspace.example) to Mel's account");

    expect((await request(app).delete(`/api/auth/link-requests/${b}`)).status).toBe(200);
    expect(lastLog()).toBe("Removed the myspace sign-in (mel2@myspace.example) from Mel's account");
  });
});
