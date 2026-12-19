// ─── Phone notifications ──────────────────────────────────────────────────────
//
// A copy of a bell notification, sent to the phones (and computers) a member
// has turned it on for, through the browser's own push service: Apple's,
// Google's or Mozilla's. It is standard web push, so there is no app, no
// store and no paid service: the portal signs each push with its own key pair
// (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) and the push service delivers it.
//
// Three things decide whether a push goes out:
//
//   · the member turned it on for a device (Settings → Notifications), which
//     is the only way a device ends up in push_subscriptions;
//   · the notification's kind is in a group the member wants on their phone
//     (GROUPS below, with each member's choices in users.push_prefs);
//   · test mode is off, or the member is an admin. Like email, push starts in
//     test mode: until PUSH_TEST_MODE=off, only admins' phones get pushes.
//
// A push is only ever a copy. The bell entry is written first and does not
// wait on any of this, so a push service being slow or down loses nothing.
// Pushes wait in push_outbox and are sent by a sweep, which also holds them
// through a member's quiet hours.
//
// Only the title goes to the phone. Lock screens are seen by others, so the
// details stay in the portal, behind the tap.

const db = require('../db');

let webpush = null;
try { webpush = require('web-push'); } catch { webpush = null; }

const ZONE = 'America/Chicago';

// ─── What a member can choose ─────────────────────────────────────────────────

// Every bell kind is in exactly one group (checked by a test). `on` is the
// default once somebody turns push on for a device.
const GROUPS = [
  {
    id: 'serving', label: 'Your serving and turns', on: true,
    help: 'Replacements, changes to the Serving Schedule, rotation turns, communion preparation.',
    kinds: [
      'serving-replacement-asked', 'serving-replacement-done', 'serving-service-removed', 'serving-changed',
      'rotation-next-up', 'rotation-turn-given', 'rotation-turn-reminder', 'rotation-changed',
      'communion-prep-changed',
    ],
  },
  {
    id: 'meetings', label: 'Meetings and groups you are in', on: true,
    help: 'A meeting posted, changed or called off, being added to or taken off a group, a sign-up you are on.',
    kinds: [
      'group-event-published', 'group-event-updated', 'group-event-cancelled',
      'group-membership', 'group-changed', 'signup-changed',
    ],
  },
  {
    id: 'worship', label: 'Worship planning', on: true,
    help: 'Services submitted and confirmed, and songs you asked for.',
    kinds: ['worship-plan-submitted', 'worship-plan-confirmed', 'song-request-planned'],
  },
  {
    id: 'replies', label: 'Replies and answers', on: false,
    help: 'Replies on meetings and church events, answers to your invitations, sign-ups to bring something.',
    kinds: ['group-event-rsvp', 'group-event-signup', 'group-event-comment', 'announcement-comment'],
  },
  {
    id: 'classes', label: 'Classes', on: false,
    help: 'Memory verse scores and classes, Bible Quiz questions.',
    kinds: ['memory-score', 'memory-class', 'bible-quiz-flagged', 'bible-quiz-flag-answered'],
  },
  {
    id: 'upkeep', label: 'Site upkeep', on: false,
    help: 'Bug reports, and changes to what you look after on the portal.',
    kinds: ['bug-report-new', 'bug-report-status', 'areas-changed'],
  },
];

const GROUP_IDS = GROUPS.map(g => g.id);

function groupOf(kind) {
  return GROUPS.find(g => g.kinds.includes(kind))?.id || null;
}

// Quiet hours are whole hours, church time. Pushes in them wait until the end.
const DEFAULT_QUIET = { on: true, from: 21, to: 7 };

function readPrefs(raw) {
  let saved = {};
  try { saved = JSON.parse(raw || '{}') || {}; } catch { saved = {}; }
  const groups = Object.fromEntries(GROUPS.map(g => [
    g.id,
    typeof saved.groups?.[g.id] === 'boolean' ? saved.groups[g.id] : g.on,
  ]));
  const hour = (v, fallback) => (Number.isInteger(v) && v >= 0 && v <= 23 ? v : fallback);
  const quiet = {
    on:   typeof saved.quiet?.on === 'boolean' ? saved.quiet.on : DEFAULT_QUIET.on,
    from: hour(saved.quiet?.from, DEFAULT_QUIET.from),
    to:   hour(saved.quiet?.to, DEFAULT_QUIET.to),
  };
  return { groups, quiet };
}

function prefsFor(userId) {
  const row = db.prepare('SELECT push_prefs FROM users WHERE id = ?').get(userId);
  return readPrefs(row?.push_prefs);
}

// Only known keys of the right type are kept; anything else is a 400.
function savePrefs(userId, change = {}) {
  const current = prefsFor(userId);
  const next = { groups: { ...current.groups }, quiet: { ...current.quiet } };

  if (change.groups !== undefined) {
    if (typeof change.groups !== 'object' || change.groups === null) throw badRequest('groups must be an object');
    for (const [id, on] of Object.entries(change.groups)) {
      if (!GROUP_IDS.includes(id)) throw badRequest(`unknown group ${id}`);
      if (typeof on !== 'boolean') throw badRequest(`${id} must be true or false`);
      next.groups[id] = on;
    }
  }
  if (change.quiet !== undefined) {
    if (typeof change.quiet !== 'object' || change.quiet === null) throw badRequest('quiet must be an object');
    const { on, from, to } = change.quiet;
    if (on !== undefined) {
      if (typeof on !== 'boolean') throw badRequest('quiet.on must be true or false');
      next.quiet.on = on;
    }
    for (const [key, v] of [['from', from], ['to', to]]) {
      if (v === undefined) continue;
      if (!Number.isInteger(v) || v < 0 || v > 23) throw badRequest(`quiet.${key} must be an hour from 0 to 23`);
      next.quiet[key] = v;
    }
  }

  db.prepare('UPDATE users SET push_prefs = ? WHERE id = ?').run(JSON.stringify(next), userId);
  return next;
}

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

// ─── Is it switched on for the portal ─────────────────────────────────────────

function config() {
  return {
    publicKey:  process.env.VAPID_PUBLIC_KEY || '',
    privateKey: process.env.VAPID_PRIVATE_KEY || '',
    subject:    process.env.VAPID_SUBJECT || '',
    // Like MAIL_REDIRECT_TO: on unless somebody says otherwise.
    testMode:   String(process.env.PUSH_TEST_MODE ?? 'on').toLowerCase() !== 'off',
  };
}

function enabled() {
  const c = config();
  return !!(webpush && c.publicKey && c.privateKey && c.subject);
}

let configuredWith = '';
function ready() {
  if (!enabled()) return false;
  const c = config();
  const key = `${c.subject}|${c.publicKey}|${c.privateKey}`;
  if (configuredWith !== key) {
    webpush.setVapidDetails(c.subject, c.publicKey, c.privateKey);
    configuredWith = key;
  }
  return true;
}

// ─── Devices ──────────────────────────────────────────────────────────────────

// A short name for the device list, from the browser's own description. Only
// the kind of device is kept, never the full string.
function deviceLabel(userAgent = '') {
  const ua = String(userAgent);
  if (/iPad/.test(ua)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return 'Android phone';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows computer';
  if (/Linux|CrOS/.test(ua)) return 'Computer';
  return 'Device';
}

// Push addresses come from the browser. They are always https, and always on
// a push service's own host; anything else is refused so the server is never
// asked to post somewhere a request chose.
const PUSH_HOSTS = [
  /\.push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/,
];

function validEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && PUSH_HOSTS.some(re => re.test(url.hostname));
  } catch {
    return false;
  }
}

function addDevice(userId, subscription = {}, userAgent = '') {
  const endpoint = subscription?.endpoint;
  const p256dh   = subscription?.keys?.p256dh;
  const auth     = subscription?.keys?.auth;
  if (!validEndpoint(endpoint)) throw badRequest('That is not a push address this portal can use');
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || !p256dh || !auth) throw badRequest('The device did not send its keys');
  if (p256dh.length > 200 || auth.length > 100) throw badRequest('The device keys are too long');

  // One push address is one device. If it was somebody else's (a shared
  // family iPad, signed in as another person), it moves to whoever turned it
  // on now.
  db.prepare(`
    INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, label)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
      label = excluded.label, failures = 0, created_at = datetime('now')
  `).run(userId, endpoint, p256dh, auth, deviceLabel(userAgent));

  return db.prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?').get(endpoint).id;
}

function devicesFor(userId) {
  return db.prepare(`
    SELECT id, label, endpoint, created_at, last_sent_at FROM push_subscriptions
     WHERE user_id = ? ORDER BY id
  `).all(userId).map(d => ({
    id: d.id, label: d.label, endpoint: d.endpoint, addedAt: d.created_at, lastSentAt: d.last_sent_at,
  }));
}

// Only your own: the account is part of the WHERE.
function removeDevice(userId, { id, endpoint } = {}) {
  if (endpoint) return db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(userId, endpoint).changes;
  return db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND id = ?').run(userId, Number(id)).changes;
}

// ─── Queuing ──────────────────────────────────────────────────────────────────

function churchHour(now) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', hourCycle: 'h23' }).format(now));
}

// Whether an hour falls in quiet hours that may run past midnight.
function inQuiet(hour, { on, from, to }) {
  if (!on || from === to) return false;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

// When a push queued now may go: now, or the first moment past quiet hours.
function sendAfter(prefs, now = new Date()) {
  if (!inQuiet(churchHour(now), prefs.quiet)) return now;
  const t = new Date(now);
  t.setUTCMinutes(0, 0, 0);
  for (let i = 0; i < 24; i += 1) {
    t.setUTCHours(t.getUTCHours() + 1);
    if (!inQuiet(churchHour(t), prefs.quiet)) return t;
  }
  return now;
}

const sqlTime = d => d.toISOString().replace('T', ' ').slice(0, 19);

/**
 * Queue phone copies of a notification just written to the bell. Called from
 * notifications.notify(), after the bell entries are saved. Never throws.
 *
 * @returns {number} how many pushes were queued
 */
function queueForNotification({ userIds = [], kind, title, page = '', now = new Date() } = {}) {
  try {
    const group = groupOf(kind);
    if (!group || !title || !userIds.length) return 0;

    const { testMode } = config();
    const insert = db.prepare(`
      INSERT INTO push_outbox (user_id, kind, title, page, send_after)
      VALUES (?, ?, ?, ?, ?)
    `);
    let queued = 0;
    const queue = db.transaction(() => {
      for (const userId of userIds) {
        const user = db.prepare('SELECT role, push_prefs FROM users WHERE id = ?').get(userId);
        if (!user) continue;
        if (testMode && user.role !== 'admin') continue;
        const hasDevice = db.prepare('SELECT 1 FROM push_subscriptions WHERE user_id = ? LIMIT 1').get(userId);
        if (!hasDevice) continue;
        const prefs = readPrefs(user.push_prefs);
        if (!prefs.groups[group]) continue;
        insert.run(userId, kind, title, page, sqlTime(sendAfter(prefs, now)));
        queued += 1;
      }
    });
    queue();
    return queued;
  } catch (err) {
    console.error('[push] could not queue:', err.message);
    return 0;
  }
}

// ─── Sending ──────────────────────────────────────────────────────────────────

const MAX_ATTEMPTS = 3;
// A push nobody could send in two days is old news; it is dropped.
const STALE_HOURS = 48;

function payload({ title, page, unread }) {
  return JSON.stringify({
    title,
    url: page ? `/${page}` : '/',
    unread: Number.isInteger(unread) ? unread : undefined,
  });
}

function unreadFor(userId) {
  try {
    return db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(userId).n;
  } catch { return undefined; }
}

// One push to one device. A push service that says the device is gone (404 or
// 410) means the person turned it off or removed the icon: the device is
// forgotten so it is never tried again.
async function sendToDevice(device, body, send) {
  try {
    await send({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, body, { TTL: 24 * 60 * 60 });
    db.prepare("UPDATE push_subscriptions SET last_sent_at = datetime('now'), failures = 0 WHERE id = ?").run(device.id);
    return 'sent';
  } catch (err) {
    const status = err?.statusCode;
    if (status === 404 || status === 410) {
      db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(device.id);
      return 'gone';
    }
    db.prepare('UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?').run(device.id);
    console.error('[push] send failed:', status || err?.message);
    return 'failed';
  }
}

/**
 * Send whatever is due. Safe to run often: each row is claimed before it is
 * sent, so two sweeps never send one twice.
 *
 * @param {object} [opts]
 * @param {Function} [opts.send]  for tests: (subscription, body, options) => Promise
 */
async function drain({ now = new Date(), send } = {}) {
  if (!send && !ready()) return { sent: 0, failed: 0 };
  const doSend = send || ((sub, body, options) => webpush.sendNotification(sub, body, options));

  db.prepare(`DELETE FROM push_outbox WHERE sent_at IS NULL AND created_at < datetime(?, '-${STALE_HOURS} hours')`).run(sqlTime(now));

  const due = db.prepare(`
    SELECT id, user_id, title, page, attempts FROM push_outbox
     WHERE sent_at IS NULL AND send_after <= ? AND attempts < ?
     ORDER BY id LIMIT 200
  `).all(sqlTime(now), MAX_ATTEMPTS);

  let sent = 0;
  let failed = 0;
  for (const row of due) {
    const claimed = db.prepare('UPDATE push_outbox SET attempts = attempts + 1 WHERE id = ? AND attempts = ? AND sent_at IS NULL')
      .run(row.id, row.attempts).changes;
    if (!claimed) continue;

    const devices = db.prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?').all(row.user_id);
    if (!devices.length) {
      db.prepare("UPDATE push_outbox SET sent_at = datetime('now') WHERE id = ?").run(row.id);
      continue;
    }

    const body = payload({ title: row.title, page: row.page, unread: unreadFor(row.user_id) });
    const results = [];
    for (const device of devices) results.push(await sendToDevice(device, body, doSend));

    if (results.includes('sent') || results.every(r => r === 'gone')) {
      db.prepare("UPDATE push_outbox SET sent_at = datetime('now') WHERE id = ?").run(row.id);
      sent += 1;
    } else {
      failed += 1;
    }
  }
  return { sent, failed };
}

/**
 * A test push to every device of one account, right away, past quiet hours
 * and test mode: the member asked for it themselves.
 */
async function sendTest(userId, { send } = {}) {
  if (!send && !enabled()) throw badRequest('Phone notifications are not switched on for the portal yet');
  const devices = db.prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?').all(userId);
  if (!devices.length) throw badRequest('Turn on phone notifications for this device first');
  if (!send) ready();
  const doSend = send || ((sub, body, options) => webpush.sendNotification(sub, body, options));
  const body = payload({ title: 'Phone notifications are working', page: 'profile' });
  const results = [];
  for (const device of devices) results.push(await sendToDevice(device, body, doSend));
  return { sent: results.filter(r => r === 'sent').length, total: devices.length };
}

module.exports = {
  GROUPS, GROUP_IDS, DEFAULT_QUIET, groupOf,
  config, enabled, readPrefs, prefsFor, savePrefs,
  deviceLabel, validEndpoint, addDevice, devicesFor, removeDevice,
  inQuiet, sendAfter, queueForNotification, drain, sendTest,
};
