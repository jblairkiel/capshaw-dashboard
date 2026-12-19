const express = require('express');
const router  = express.Router();

const push = require('../lib/push');
const { requireAuth } = require('../middleware/auth');

// ─── Phone notifications ──────────────────────────────────────────────────────
//
// Settings → Notifications → Phone notifications. Everything here is about the
// account asking and nobody else: the user id comes from the session, and a
// device is only ever removed WHERE it belongs to that account.

router.use(requireAuth);

function fail(res, err) {
  res.status(err.status || 500).json({ success: false, error: err.status ? err.message : 'Something went wrong' });
}

function mine(userId) {
  return {
    success:   true,
    enabled:   push.enabled(),
    publicKey: push.config().publicKey,
    groups:    push.GROUPS.map(({ id, label, help }) => ({ id, label, help })),
    prefs:     push.prefsFor(userId),
    devices:   push.devicesFor(userId),
  };
}

// ─── GET /api/push ────────────────────────────────────────────────────────────
// Whether push is switched on for the portal, the key a browser needs to turn
// it on, and this account's choices and devices.

router.get('/', (req, res) => res.json(mine(req.user.id)));

// ─── POST /api/push/devices ───────────────────────────────────────────────────
// The subscription a browser gave after the member allowed notifications.

router.post('/devices', (req, res) => {
  if (!push.enabled()) return res.status(400).json({ success: false, error: 'Phone notifications are not switched on for the portal yet' });
  try {
    push.addDevice(req.user.id, req.body?.subscription, req.get('user-agent'));
    res.json(mine(req.user.id));
  } catch (err) { fail(res, err); }
});

// ─── DELETE /api/push/devices/:id ─────────────────────────────────────────────
// Turn one device off. A browser turning itself off sends its own push address
// instead (body.endpoint), since it does not know its id.

router.delete('/devices/:id', (req, res) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : null;
  push.removeDevice(req.user.id, endpoint ? { endpoint } : { id: req.params.id });
  res.json(mine(req.user.id));
});

// ─── PATCH /api/push/prefs ────────────────────────────────────────────────────
// { groups: { serving: false }, quiet: { on, from, to } } — any part of it.

router.patch('/prefs', (req, res) => {
  try {
    push.savePrefs(req.user.id, req.body || {});
    res.json(mine(req.user.id));
  } catch (err) { fail(res, err); }
});

// ─── POST /api/push/test ──────────────────────────────────────────────────────

router.post('/test', async (req, res) => {
  try {
    const result = await push.sendTest(req.user.id);
    res.json({ success: true, ...result });
  } catch (err) { fail(res, err); }
});

module.exports = router;
