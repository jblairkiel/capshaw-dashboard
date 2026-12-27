// Phone notifications (server/lib/push.js, routes/push.js): which bell
// notifications become pushes, members' choices and quiet hours, test mode,
// the devices list (only ever your own), and sending — including forgetting a
// device its push service says is gone.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');

const push          = require('../lib/push');
const notifications = require('../lib/notifications');
const pushRoutes    = require('../routes/push');

const APPLE = 'https://web.push.apple.com/QGdhIGFnYWlu';
const GOOGLE = 'https://fcm.googleapis.com/fcm/send/abc123';
const KEYS = { p256dh: 'BPublicKeyFromTheBrowser', auth: 'authsecret' };
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15';

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/push', pushRoutes);
  return app;
}

let accounts = 0;
function addAccount(name, { role = 'approved' } = {}) {
  accounts += 1;
  const id = db.prepare(`
    INSERT INTO users (provider, provider_id, email, name, role) VALUES ('local', ?, ?, ?, ?)
  `).run(`acct-${accounts}`, `${name}@example.com`, name, role).lastInsertRowid;
  return { id, name, role };
}

const outbox = () => db.prepare('SELECT * FROM push_outbox ORDER BY id').all();
const devices = () => db.prepare('SELECT * FROM push_subscriptions ORDER BY id').all();

// 10:00 AM church time (CST, UTC-6) on a weekday in December.
const MORNING = new Date('2026-12-15T16:00:00Z');
// 10:30 PM church time.
const NIGHT = new Date('2026-12-16T04:30:00Z');

const ENV = { ...process.env };
function switchOn({ testMode = 'off' } = {}) {
  process.env.VAPID_PUBLIC_KEY = 'BPortalPublicKey';
  process.env.VAPID_PRIVATE_KEY = 'portal-private-key';
  process.env.VAPID_SUBJECT = 'mailto:office@example.com';
  process.env.PUSH_TEST_MODE = testMode;
}

let ADA, BEN, ADMIN;
beforeEach(() => {
  process.env = { ...ENV };
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  delete process.env.VAPID_SUBJECT;
  delete process.env.PUSH_TEST_MODE;
  for (const t of ['push_outbox', 'push_subscriptions', 'notifications', 'users']) db.prepare(`DELETE FROM ${t}`).run();
  ADA = addAccount('Ada');
  BEN = addAccount('Ben');
  ADMIN = addAccount('Root', { role: 'admin' });
});
afterAll(() => { process.env = ENV; });

describe('groups', () => {
  test('every bell kind is in exactly one group', () => {
    const grouped = push.GROUPS.flatMap(g => g.kinds);
    expect([...grouped].sort()).toEqual([...notifications.KIND_IDS].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
  });

  test('serving, meetings and worship planning are on by default; the rest are off', () => {
    const { groups } = push.readPrefs('{}');
    expect(groups).toEqual({ serving: true, meetings: true, worship: true, replies: false, classes: false, upkeep: false });
  });
});

describe('preferences', () => {
  test('saved choices are read back, and the defaults fill the rest', () => {
    push.savePrefs(ADA.id, { groups: { replies: true, serving: false }, quiet: { from: 22 } });
    expect(push.prefsFor(ADA.id)).toEqual({
      groups: { serving: false, meetings: true, worship: true, replies: true, classes: false, upkeep: false },
      quiet: { on: true, from: 22, to: 7 },
    });
  });

  test('unknown groups and bad values are refused, and nothing is saved', () => {
    expect(() => push.savePrefs(ADA.id, { groups: { gossip: true } })).toThrow(/unknown group/);
    expect(() => push.savePrefs(ADA.id, { groups: { serving: 'yes' } })).toThrow(/true or false/);
    expect(() => push.savePrefs(ADA.id, { quiet: { from: 25 } })).toThrow(/hour/);
    expect(() => push.savePrefs(ADA.id, { quiet: { on: 1 } })).toThrow(/true or false/);
    expect(push.prefsFor(ADA.id)).toEqual(push.readPrefs('{}'));
  });

  test('a broken saved value falls back to the defaults', () => {
    db.prepare("UPDATE users SET push_prefs = 'not json' WHERE id = ?").run(ADA.id);
    expect(push.prefsFor(ADA.id)).toEqual(push.readPrefs('{}'));
  });
});

describe('quiet hours', () => {
  test('9 PM to 7 AM runs past midnight', () => {
    const q = { on: true, from: 21, to: 7 };
    expect(push.inQuiet(22, q)).toBe(true);
    expect(push.inQuiet(3, q)).toBe(true);
    expect(push.inQuiet(7, q)).toBe(false);
    expect(push.inQuiet(12, q)).toBe(false);
    expect(push.inQuiet(22, { ...q, on: false })).toBe(false);
  });

  test('a push queued at night waits until 7 AM church time', () => {
    const at = push.sendAfter(push.readPrefs('{}'), NIGHT);
    expect(at.toISOString()).toBe('2026-12-16T13:00:00.000Z');
    expect(push.sendAfter(push.readPrefs('{}'), MORNING)).toEqual(MORNING);
  });
});

describe('devices', () => {
  test('a device is added with a short label, and listed only for its owner', () => {
    push.addDevice(ADA.id, { endpoint: APPLE, keys: KEYS }, IPHONE_UA);
    expect(push.devicesFor(ADA.id)).toEqual([expect.objectContaining({ label: 'iPhone', endpoint: APPLE })]);
    expect(push.devicesFor(BEN.id)).toEqual([]);
  });

  test('only push services\' own https addresses are taken', () => {
    expect(push.validEndpoint(APPLE)).toBe(true);
    expect(push.validEndpoint(GOOGLE)).toBe(true);
    expect(push.validEndpoint('https://example.com/push')).toBe(false);
    expect(push.validEndpoint('http://web.push.apple.com/x')).toBe(false);
    expect(push.validEndpoint('https://web.push.apple.com.evil.example/x')).toBe(false);
    expect(() => push.addDevice(ADA.id, { endpoint: 'https://example.com/x', keys: KEYS })).toThrow(/push address/);
    expect(() => push.addDevice(ADA.id, { endpoint: APPLE, keys: {} })).toThrow(/keys/);
  });

  test('a shared device moves to whoever turned it on last', () => {
    push.addDevice(ADA.id, { endpoint: APPLE, keys: KEYS });
    push.addDevice(BEN.id, { endpoint: APPLE, keys: KEYS });
    expect(devices()).toHaveLength(1);
    expect(devices()[0].user_id).toBe(BEN.id);
  });

  test('nobody can remove somebody else\'s device', () => {
    const id = push.addDevice(ADA.id, { endpoint: APPLE, keys: KEYS });
    expect(push.removeDevice(BEN.id, { id })).toBe(0);
    expect(push.removeDevice(ADA.id, { id })).toBe(1);
    expect(devices()).toEqual([]);
  });
});

describe('queuing from the bell', () => {
  beforeEach(() => switchOn());

  test('a bell notification is queued for members with a device and that group on', () => {
    push.addDevice(ADA.id, { endpoint: APPLE, keys: KEYS });
    notifications.notify({ users: [ADA.id, BEN.id], kind: 'group-event-cancelled', title: 'Supper is off', subjectType: 'group-event' });
    expect(outbox()).toEqual([expect.objectContaining({ user_id: ADA.id, title: 'Supper is off', page: 'groups' })]);
  });

  test('a group the member turned off, or one that is off by default, is not queued', () => {
    push.addDevice(ADA.id, { endpoint: APPLE, keys: KEYS });
    push.savePrefs(ADA.id, { groups: { meetings: false } });
    notifications.notify({ users: [ADA.id], kind: 'group-event-cancelled', title: 'Supper is off' });
    notifications.notify({ users: [ADA.id], kind: 'group-event-comment', title: 'A reply' });
    expect(outbox()).toEqual([]);
  });

  test('in test mode only admins are queued', () => {
    switchOn({ testMode: 'on' });
    push.addDevice(ADA.id, { endpoint: APPLE, keys: KEYS });
    push.addDevice(ADMIN.id, { endpoint: GOOGLE, keys: KEYS });
    notifications.notify({ users: [ADA.id, ADMIN.id], kind: 'serving-changed', title: 'You were moved' });
    expect(outbox().map(r => r.user_id)).toEqual([ADMIN.id]);
  });

  test('test mode is on unless it is set to off', () => {
    delete process.env.PUSH_TEST_MODE;
    expect(push.config().testMode).toBe(true);
    process.env.PUSH_TEST_MODE = 'off';
    expect(push.config().testMode).toBe(false);
  });

  test('queuing trouble never stops the bell entry being written', () => {
    push.addDevice(ADA.id, { endpoint: APPLE, keys: KEYS });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    db.exec('ALTER TABLE push_outbox RENAME TO push_outbox_gone');
    try {
      expect(notifications.notify({ users: [ADA.id], kind: 'serving-changed', title: 'You were moved' })).toBe(1);
    } finally {
      db.exec('ALTER TABLE push_outbox_gone RENAME TO push_outbox');
    }
  });
});

describe('sending', () => {
  beforeEach(() => switchOn());
  // These tests queue through notifications.notify, which stamps "now" from
  // the wall clock, and a run during church quiet hours (CI in the evening)
  // held every push until morning. Pin the clock to a weekday morning; only
  // Date is faked, so promises and timers behave as usual.
  beforeEach(() => {
    jest.useFakeTimers({
      now: MORNING,
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout',
        'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });
  });
  afterEach(() => jest.useRealTimers());

  test('a due push goes to every device of its member, with the title and page only', async () => {
    push.addDevice(ADA.id, { endpoint: APPLE, keys: KEYS });
    push.addDevice(ADA.id, { endpoint: GOOGLE, keys: KEYS });
    notifications.notify({ users: [ADA.id], kind: 'serving-changed', title: 'You were moved', body: 'Private detail', page: 'service-roster' });
    const send = jest.fn().mockResolvedValue({});
    const result = await push.drain({ send, now: new Date(Date.now() + 60_000) });
    expect(result).toEqual({ sent: 1, failed: 0 });
    expect(send).toHaveBeenCalledTimes(2);
    const body = JSON.parse(send.mock.calls[0][1]);
    expect(body).toEqual({ title: 'You were moved', url: '/service-roster', unread: 1 });
    expect(send.mock.calls[0][1]).not.toMatch(/Private detail/);
    expect(outbox()[0].sent_at).not.toBeNull();
    // Nothing is sent twice.
    await push.drain({ send, now: new Date(Date.now() + 120_000) });
    expect(send).toHaveBeenCalledTimes(2);
  });

  test('a push held for quiet hours waits until it is due', async () => {
    push.addDevice(ADA.id, { endpoint: APPLE, keys: KEYS });
    const queued = push.queueForNotification({ userIds: [ADA.id], kind: 'serving-changed', title: 'Moved', now: NIGHT });
    expect(queued).toBe(1);
    const send = jest.fn().mockResolvedValue({});
    await push.drain({ send, now: NIGHT });
    expect(send).not.toHaveBeenCalled();
    await push.drain({ send, now: new Date('2026-12-16T13:01:00Z') });
    expect(send).toHaveBeenCalledTimes(1);
  });

  test('a device its push service says is gone is forgotten', async () => {
    push.addDevice(ADA.id, { endpoint: APPLE, keys: KEYS });
    notifications.notify({ users: [ADA.id], kind: 'serving-changed', title: 'Moved' });
    const send = jest.fn().mockRejectedValue(Object.assign(new Error('Gone'), { statusCode: 410 }));
    await push.drain({ send, now: new Date(Date.now() + 60_000) });
    expect(devices()).toEqual([]);
  });

  test('a failed send is tried again, up to three times', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    push.addDevice(ADA.id, { endpoint: APPLE, keys: KEYS });
    notifications.notify({ users: [ADA.id], kind: 'serving-changed', title: 'Moved' });
    const send = jest.fn().mockRejectedValue(Object.assign(new Error('Busy'), { statusCode: 503 }));
    const later = new Date(Date.now() + 60_000);
    for (let i = 0; i < 5; i += 1) await push.drain({ send, now: later });
    expect(send).toHaveBeenCalledTimes(3);
    expect(devices()[0].failures).toBe(3);
  });

  test('nothing is sent without the portal\'s keys', async () => {
    delete process.env.VAPID_PRIVATE_KEY;
    expect(push.enabled()).toBe(false);
    expect(await push.drain()).toEqual({ sent: 0, failed: 0 });
  });
});

describe('routes', () => {
  test('GET says whether push is on, with the groups, choices and devices', async () => {
    const res = await request(buildApp(ADA)).get('/api/push');
    expect(res.body).toMatchObject({ success: true, enabled: false, publicKey: '', devices: [] });
    expect(res.body.groups.map(g => g.id)).toEqual(push.GROUP_IDS);
    expect(res.body.prefs.quiet).toEqual({ on: true, from: 21, to: 7 });
  });

  test('a device cannot be added until push is switched on for the portal', async () => {
    const res = await request(buildApp(ADA)).post('/api/push/devices').send({ subscription: { endpoint: APPLE, keys: KEYS } });
    expect(res.status).toBe(400);
    expect(devices()).toEqual([]);
  });

  test('adding, choosing and removing a device', async () => {
    switchOn();
    const app = buildApp(ADA);
    let res = await request(app).post('/api/push/devices').set('User-Agent', IPHONE_UA)
      .send({ subscription: { endpoint: APPLE, keys: KEYS } });
    expect(res.body.enabled).toBe(true);
    expect(res.body.publicKey).toBe('BPortalPublicKey');
    expect(res.body.devices).toEqual([expect.objectContaining({ label: 'iPhone' })]);

    res = await request(app).patch('/api/push/prefs').send({ groups: { replies: true }, quiet: { on: false } });
    expect(res.body.prefs.groups.replies).toBe(true);
    expect(res.body.prefs.quiet.on).toBe(false);

    res = await request(app).patch('/api/push/prefs').send({ groups: { nope: true } });
    expect(res.status).toBe(400);

    // Someone else cannot remove it; the owner can, by id or by push address.
    const id = devices()[0].id;
    await request(buildApp(BEN)).delete(`/api/push/devices/${id}`);
    expect(devices()).toHaveLength(1);
    res = await request(app).delete('/api/push/devices/0').send({ endpoint: APPLE });
    expect(res.body.devices).toEqual([]);
  });

  test('a test push needs a device first', async () => {
    switchOn();
    const res = await request(buildApp(ADA)).post('/api/push/test');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Turn on phone notifications/);
  });

  test('signed out is refused', async () => {
    const res = await request(buildApp(null)).get('/api/push');
    expect(res.status).toBe(401);
  });
});
