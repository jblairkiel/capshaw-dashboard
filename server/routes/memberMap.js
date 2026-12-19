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
const householdRights = require('../lib/householdRights');

const getPerson = id => db.prepare('SELECT * FROM directory WHERE id = ?').get(id);

function householdOf(person) {
  return db.prepare('SELECT * FROM directory ORDER BY name ASC').all().filter(other => sameHousehold(person, other));
}

// The viewer's own household on the map: whether it is shown, and whether they
// can change that (only with a street address to put on it, and only a parent
// at that address: lib/householdRights.js).
function mine(user) {
  const self = user.directory_id ? getPerson(user.directory_id) : null;
  if (!self || !(self.address || '').trim()) return null;
  const household = householdOf(self);
  return {
    personId:  self.id,
    hidden:    household.some(p => p.map_hidden),
    canChange: householdRights.canEditHousehold(user, self),
  };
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
//
// The tab beside the map talks to it by message, only between pages of this
// site (the origin and the window are both checked):
// The church's buildings (data.places) get pins of their own, always shown.
//
//   from the tab   { type: 'member-map:focus', key }    open that household
//                                                       or church building
//                  { type: 'member-map:filter', keys }  show only these pins
//                                                       (null shows them all)
//   to the tab     { type: 'member-map:ready' }         ready for the above
//                  { type: 'member-map:selected', key } a pin was clicked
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
  var entries = {};
  var homes = [];
  var everything = [];
  var advanced = !!(data.mapId && google.maps.marker && google.maps.marker.AdvancedMarkerElement);

  function tell(message) {
    if (window.parent !== window) window.parent.postMessage(message, window.location.origin);
  }
  // Classic pins are shown and hidden with setMap, the newer ones by their map.
  function place(marker, onto) {
    if (typeof marker.setMap === 'function') marker.setMap(onto);
    else marker.map = onto;
  }
  function frame(list) {
    if (!list.length) return;
    var bounds = new google.maps.LatLngBounds();
    list.forEach(function (entry) { bounds.extend(entry.position); });
    if (list.length === 1) { map.setCenter(list[0].position); map.setZoom(15); }
    else map.fitBounds(bounds, 32);
  }
  function line(text, className) {
    var n = document.createElement('div');
    if (className) n.className = className;
    n.textContent = text;
    return n;
  }
  function open(entry) {
    var box = document.createElement('div');
    box.className = 'card';
    var title = document.createElement('strong');
    title.textContent = entry.title;
    var go = document.createElement('a');
    go.href = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(entry.address);
    go.target = '_blank';
    go.rel = 'noopener noreferrer';
    go.textContent = 'Directions';
    [title].concat(entry.lines, [line(entry.address, 'muted'), go]).forEach(function (n) { box.appendChild(n); });
    info.setContent(box);
    info.open({ map: map, anchor: entry.marker });
  }
  function add(key, entry) {
    entries[key] = entry;
    everything.push(entry);
    return entry;
  }

  // The church's buildings: a pin of their own colour with a cross, above the
  // homes, and never hidden by the search.
  (data.places || []).forEach(function (building) {
    var position = { lat: building.lat, lng: building.lng };
    var colour = building.current ? '#1e3a5f' : '#b7791f';
    var marker;
    if (advanced) {
      var options = { map: map, position: position, title: building.name, zIndex: 1000 };
      if (google.maps.marker.PinElement) {
        var pin = new google.maps.marker.PinElement({ background: colour, borderColor: '#ffffff', glyphColor: '#ffffff', scale: 1.3 });
        options.content = pin.element;
      }
      marker = new google.maps.marker.AdvancedMarkerElement(options);
    } else {
      marker = new google.maps.Marker({
        map: map, position: position, title: building.name, zIndex: 1000,
        icon: {
          path: 'M12 0C7 0 3 4 3 9c0 6.5 9 15 9 15s9-8.5 9-15c0-5-4-9-9-9zM11 4h2v3h3v2h-3v6h-2V9H8V7h3z',
          fillColor: colour, fillOpacity: 1, strokeColor: '#ffffff', strokeWeight: 1.5,
          scale: 1.6, anchor: new google.maps.Point(12, 24),
        },
      });
    }
    var entry = add(building.key, {
      title: building.name, lines: [line(building.note)], address: building.address,
      marker: marker, position: position, shown: true,
    });
    marker.addListener('click', function () { open(entry); });
  });

  data.pins.forEach(function (pin) {
    var position = { lat: pin.lat, lng: pin.lng };
    var marker = advanced
      ? new google.maps.marker.AdvancedMarkerElement({ map: map, position: position, title: pin.familyName })
      : new google.maps.Marker({ map: map, position: position, title: pin.familyName });
    var entry = add(pin.key, {
      key: pin.key, title: pin.familyName + ' family', lines: [line(pin.members.join(', '))], address: pin.address,
      marker: marker, position: position, shown: true,
    });
    homes.push(entry);
    marker.addListener('click', function () {
      open(entry);
      tell({ type: 'member-map:selected', key: pin.key });
    });
  });
  frame(everything);

  window.addEventListener('message', function (event) {
    if (event.origin !== window.location.origin || event.source !== window.parent) return;
    var message = event.data || {};
    if (message.type === 'member-map:focus') {
      var entry = Object.prototype.hasOwnProperty.call(entries, message.key) ? entries[message.key] : null;
      if (!entry || !entry.shown) return;
      map.panTo(entry.position);
      if (map.getZoom() < 15) map.setZoom(15);
      open(entry);
    } else if (message.type === 'member-map:filter') {
      var keep = Array.isArray(message.keys) ? message.keys : null;
      info.close();
      var shown = [];
      homes.forEach(function (entry) {
        entry.shown = !keep || keep.indexOf(entry.key) !== -1;
        place(entry.marker, entry.shown ? map : null);
        if (entry.shown) shown.push(entry);
      });
      frame(keep ? shown : everything);
    }
  });
  tell({ type: 'member-map:ready' });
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
<div id="map" role="region" aria-label="Map of member households and the church buildings"></div>
<script type="application/json" id="map-data">${scriptJson({ mapId: data.mapId, pins: data.pins, places: data.places })}</script>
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
  if (!householdRights.canEditHousehold(req.user, person)) {
    return res.status(403).json({ success: false, error: 'Only a parent in the household can change this' });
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
// For the tests, which run the map's own script against a stand-in for Google.
module.exports.FRAME_SCRIPT = FRAME_SCRIPT;
