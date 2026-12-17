// ─── /api/member-map — the directory's Member Map tab ─────────────────────────
//
//   GET /                      the households, where each is, and what is left
//                              to look up (looks up a few more each call)
//   GET /frame                 the map itself, a page of its own shown in a
//                              frame on the tab
//   PUT /household/:personId   { hidden } — leave a household off the map, or
//                              put it back. The household's own members, and
//                              whoever looks after the directory.
//
// Approved members only, the same as the directory whose addresses it shows.
// See lib/memberMap.js.
//
// Why a frame: Google's map script needs a looser Content Security Policy
// than the portal keeps (it evaluates code and loads from several Google
// hosts). Giving that policy to one small page, rather than to the whole
// portal, keeps every other page as strict as it was.
const express = require('express');
const crypto  = require('crypto');
const router  = express.Router();
const db      = require('../db');
const { requireApproved, holdsArea } = require('../middleware/auth');
const actionLog = require('../lib/actionLog');
const memberMap = require('../lib/memberMap');
const { sameHousehold } = require('../lib/people');

const getPerson = id => db.prepare('SELECT * FROM directory WHERE id = ?').get(id);

function householdOf(person) {
  return db.prepare('SELECT * FROM directory ORDER BY name ASC').all().filter(other => sameHousehold(person, other));
}

// The viewer's own household on the map: whether it is shown, and whether they
// can change that (only with a street address to put on it).
function mine(user) {
  const self = user.directory_id ? getPerson(user.directory_id) : null;
  if (!self || !(self.address || '').trim()) return null;
  const household = householdOf(self);
  return { personId: self.id, hidden: household.some(p => p.map_hidden) };
}

router.get('/', requireApproved, async (req, res) => {
  const data = await memberMap.mapData({ locate: req.query.locate !== '0' });
  res.json({ success: true, ...data, mine: mine(req.user), canKeep: holdsArea(req.user, 'directory') });
});

// ─── The map page ─────────────────────────────────────────────────────────────

const escapeHtml = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// JSON inside a <script> element: nothing in it can close the element.
const scriptJson = value => JSON.stringify(value).replace(/</g, '\\u003c');

// Google's recommended strict policy for the Maps JavaScript API, with the
// page's own script allowed by nonce.
function framePolicy(nonce) {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'strict-dynamic' https: 'unsafe-eval' blob:`,
    "img-src 'self' https://*.googleapis.com https://*.gstatic.com *.google.com *.googleusercontent.com data:",
    'frame-src *.google.com',
    "connect-src 'self' https://*.googleapis.com *.google.com https://*.gstatic.com data: blob:",
    'font-src https://fonts.gstatic.com',
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'worker-src blob:',
    "frame-ancestors 'self'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

// Runs in the frame once Google's script has loaded. Everything a member typed
// (names, addresses) goes into the page as text, never as markup.
const FRAME_SCRIPT = `
window.initMemberMap = function () {
  var data = JSON.parse(document.getElementById('map-data').textContent);
  var el = document.getElementById('map');
  var map = new google.maps.Map(el, {
    center: { lat: 34.78, lng: -86.66 },
    zoom: 11,
    mapId: data.mapId || undefined,
    streetViewControl: false,
    mapTypeControl: false,
  });
  var info = new google.maps.InfoWindow();
  var bounds = new google.maps.LatLngBounds();
  data.pins.forEach(function (pin) {
    var position = { lat: pin.lat, lng: pin.lng };
    var marker = data.mapId && google.maps.marker && google.maps.marker.AdvancedMarkerElement
      ? new google.maps.marker.AdvancedMarkerElement({ map: map, position: position, title: pin.familyName })
      : new google.maps.Marker({ map: map, position: position, title: pin.familyName });
    bounds.extend(position);
    marker.addListener('click', function () {
      var box = document.createElement('div');
      box.className = 'card';
      var title = document.createElement('strong');
      title.textContent = pin.familyName + ' family';
      var who = document.createElement('div');
      who.textContent = pin.members.join(', ');
      var where = document.createElement('div');
      where.className = 'muted';
      where.textContent = pin.address;
      var go = document.createElement('a');
      go.href = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(pin.address);
      go.target = '_blank';
      go.rel = 'noopener noreferrer';
      go.textContent = 'Directions';
      [title, who, where, go].forEach(function (n) { box.appendChild(n); });
      info.setContent(box);
      info.open({ map: map, anchor: marker });
    });
  });
  if (data.pins.length === 1) { map.setCenter(bounds.getCenter()); map.setZoom(15); }
  else if (data.pins.length > 1) map.fitBounds(bounds, 32);
};
`;

router.get('/frame', requireApproved, async (req, res) => {
  const data = await memberMap.mapData({ locate: false });
  const settings = memberMap.config();
  res.type('html');
  if (!data.configured) {
    return res.send('<!doctype html><meta charset="utf-8"><p>The Member Map is not set up yet.</p>');
  }
  const nonce = crypto.randomBytes(16).toString('base64');
  const libraries = data.mapId ? '&libraries=marker' : '';
  const src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(settings.browserKey)}`
    + `&callback=initMemberMap&loading=async${libraries}`;
  res.set('Content-Security-Policy', framePolicy(nonce));
  res.set('Cache-Control', 'no-store');
  res.send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<title>Member Map</title>
<style>
  html, body, #map { height: 100%; margin: 0; }
  body { font-family: system-ui, sans-serif; }
  .card { font-size: 13px; line-height: 1.4; max-width: 240px; }
  .card div { margin-top: 2px; }
  .card a { display: inline-block; margin-top: 6px; color: #1e3a5f; }
  .muted { color: #555; }
</style>
</head>
<body>
<div id="map" role="region" aria-label="Map of member households"></div>
<script type="application/json" id="map-data">${scriptJson({ mapId: data.mapId, pins: data.pins })}</script>
<script nonce="${nonce}">${FRAME_SCRIPT}</script>
<script nonce="${nonce}" async src="${escapeHtml(src)}"></script>
</body>
</html>`);
});

// ─── Leaving a household off ──────────────────────────────────────────────────

router.put('/household/:personId', requireApproved, (req, res) => {
  const person = getPerson(req.params.personId);
  if (!person) return res.status(404).json({ success: false, error: 'Person not found' });
  const keeper = holdsArea(req.user, 'directory');
  const self = req.user.directory_id ? getPerson(req.user.directory_id) : null;
  if (!keeper && !sameHousehold(self, person)) {
    return res.status(403).json({ success: false, error: 'You can only change this for your own household' });
  }
  if (typeof req.body?.hidden !== 'boolean') {
    return res.status(400).json({ success: false, error: 'Say whether to hide the household (true or false)' });
  }
  const household = householdOf(person);
  memberMap.setHidden(household, req.body.hidden);
  actionLog.record(req.user, {
    area:     keeper ? 'directory' : 'my-household',
    action:   'update',
    entity:   'member map',
    entityId: person.id,
    summary:  `${req.body.hidden ? 'Left' : 'Put'} ${household.map(m => m.name).join(', ')} ${req.body.hidden ? 'off' : 'back on'} the Member Map`,
    details:  { household: household.map(m => m.id), hidden: req.body.hidden },
  });
  res.json({ success: true, hidden: req.body.hidden });
});

module.exports = router;
