// ─── Member Map ───────────────────────────────────────────────────────────────
//
// The directory's Member Map tab: every household with a street address, as a
// pin on a Google map. It shows nobody anything the directory does not already
// show them (the same approved members read the same addresses on the family
// cards). Members cannot take their own home off (Blair, Dec 19, 2026); only
// whoever looks after the directory can leave a household off (`map_hidden`),
// for a safety case, say.
//
// Two Google keys, because Google restricts each in a different way:
//
//   GOOGLE_MAPS_API_KEY        the browser key, restricted to this site's
//                              address and the Maps JavaScript API. It is
//                              written into the map page, as every browser
//                              key is.
//   GOOGLE_MAPS_GEOCODING_KEY  the server key, restricted to the Geocoding API,
//                              that turns addresses into positions. Falls back
//                              to the browser key when unset, which only works
//                              if that key is not restricted to a website.
//   GOOGLE_MAPS_MAP_ID         optional: a Map ID from Google Cloud, for the
//                              newer pins. Without one the classic pins are used.
//
// With no browser key the tab lists each household with a link that opens it
// in Google Maps, which needs no key at all.
const db = require('../db');
const { householdKey } = require('./people');

// Google's terms let a found position be kept for up to 30 days.
const KEEP_DAYS = 30;
// Addresses looked up per request, so the first visit after a big import
// answers quickly and the page asks again for the rest.
const LOOKUPS_PER_REQUEST = 25;
const GEOCODE_URL = 'https://maps.googleapis.com/maps/api/geocode/json';

// The church's own buildings, shown on the map with pins of their own (never
// hidden by the search). `current` marks where the church meets now.
const CHURCH_BUILDINGS = [
  { key: 'church:harvest', name: 'Harvest building', note: 'Where we meet now', address: '8941 Wall Triana Hwy, Harvest, AL 35749', current: true },
  { key: 'church:sanderson', name: 'New building', note: '15883 Sanderson Road', address: '15883 Sanderson Road, Harvest, AL 35749', current: false },
];

function config(env = process.env) {
  const browserKey = (env.GOOGLE_MAPS_API_KEY || '').trim();
  const geocodingKey = (env.GOOGLE_MAPS_GEOCODING_KEY || '').trim() || browserKey;
  return {
    browserKey,
    geocodingKey,
    mapId: (env.GOOGLE_MAPS_MAP_ID || '').trim(),
    configured: !!browserKey && !!geocodingKey,
  };
}

// The one line Google is asked to find, and the cache is keyed on.
function queryOf(person) {
  const street = (person.address || '').trim();
  if (!street) return '';
  const place = [(person.city || '').trim(), [(person.state || '').trim(), (person.zip || '').trim()].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ');
  return [street, place].filter(Boolean).join(', ');
}

function lastName(name) {
  const parts = String(name || '').trim().split(/\s+/);
  return parts[parts.length - 1];
}

// Everybody with a street address, grouped the way the directory groups
// families, with the households the church office has left off counted but
// not returned.
function households() {
  const people = db.prepare(
    "SELECT id, name, address, city, state, zip, map_hidden FROM directory WHERE trim(address) <> '' ORDER BY name ASC"
  ).all();
  const byKey = new Map();
  for (const person of people) {
    const key = householdKey(person);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(person);
  }
  const shown = [];
  let hidden = 0;
  for (const [key, members] of byKey) {
    if (members.some(m => m.map_hidden)) { hidden++; continue; }
    // The surname most of them share, as the family cards title themselves.
    const counts = {};
    for (const m of members) counts[lastName(m.name)] = (counts[lastName(m.name)] || 0) + 1;
    const familyName = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    shown.push({ key, familyName, members: members.map(m => m.name), address: queryOf(members[0]) });
  }
  shown.sort((a, b) => a.familyName.localeCompare(b.familyName));
  return { shown, hidden };
}

function cached(query) {
  return db.prepare('SELECT * FROM geocodes WHERE query = ?').get(query);
}

// Asks Google where one address is. Resolves to { status, lat, lng }, where
// status is 'ok', 'not-found', or 'error' (a key, quota or network problem,
// which is not kept, so the next visit tries again).
async function geocode(query, key, fetchImpl = globalThis.fetch) {
  const url = `${GEOCODE_URL}?address=${encodeURIComponent(query)}&key=${encodeURIComponent(key)}`;
  try {
    const res = await fetchImpl(url);
    const body = await res.json();
    if (body.status === 'OK' && body.results?.[0]?.geometry?.location) {
      const { lat, lng } = body.results[0].geometry.location;
      return { status: 'ok', lat, lng };
    }
    if (body.status === 'ZERO_RESULTS') return { status: 'not-found' };
    return { status: 'error', message: body.error_message || body.status || `HTTP ${res.status}` };
  } catch (err) {
    return { status: 'error', message: err.message };
  }
}

function remember(query, result) {
  db.prepare(`
    INSERT INTO geocodes (query, status, lat, lng, geocoded_at) VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(query) DO UPDATE SET status = excluded.status, lat = excluded.lat, lng = excluded.lng, geocoded_at = excluded.geocoded_at
  `).run(query, result.status, result.lat ?? null, result.lng ?? null);
}

// Old positions are dropped, not served, once Google's 30 days are up.
function forgetStale(now) {
  const cutoff = new Date(now - KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  db.prepare('DELETE FROM geocodes WHERE geocoded_at < ?').run(cutoff);
}

// The map's data. Looks up to `limit` addresses that have no position kept
// (none at all when the map is not set up or `locate` is false), then says
// where every shown household is, which could not be found, and how many are
// still to look up.
async function mapData({ locate = true, limit = LOOKUPS_PER_REQUEST, env = process.env, fetchImpl, now = Date.now(), buildings = CHURCH_BUILDINGS } = {}) {
  const settings = config(env);
  forgetStale(now);
  const { shown, hidden } = households();

  let problem = '';
  if (settings.configured && locate) {
    // The church's buildings first, so they are on the map from the first visit.
    const missing = [...new Set([...buildings.map(b => b.address), ...shown.map(h => h.address)])].filter(q => !cached(q));
    for (const query of missing.slice(0, limit)) {
      const result = await geocode(query, settings.geocodingKey, fetchImpl);
      if (result.status === 'error') { problem = result.message; break; }
      remember(query, result);
    }
  }

  const pins = [];
  const notFound = [];
  let pending = 0;
  for (const household of shown) {
    const row = cached(household.address);
    if (row?.status === 'ok') pins.push({ ...household, lat: row.lat, lng: row.lng });
    else if (row?.status === 'not-found') notFound.push(household);
    else pending++;
  }

  // A building Google has not placed yet is simply left off until it has.
  const places = [];
  for (const building of buildings) {
    const row = cached(building.address);
    if (row?.status === 'ok') places.push({ ...building, lat: row.lat, lng: row.lng });
  }

  return {
    configured: settings.configured,
    mapId: settings.mapId,
    places,
    households: shown,
    pins,
    notFound,
    pending: settings.configured ? pending : 0,
    hidden,
    problem,
  };
}

// Leaves a household off the map, or puts it back: set on everybody at the
// address, so whichever of them is looked at says the same.
function setHidden(household, hidden) {
  const update = db.prepare('UPDATE directory SET map_hidden = ?, edited_fields = ? WHERE id = ?');
  db.transaction(() => {
    for (const person of household) {
      let edited = [];
      try { edited = JSON.parse(person.edited_fields || '[]'); } catch { /* start afresh */ }
      if (!Array.isArray(edited)) edited = [];
      // Marked edited so the website sync never deletes the entry that holds
      // the family's choice.
      if (!edited.includes('map_hidden')) edited.push('map_hidden');
      update.run(hidden ? 1 : 0, JSON.stringify(edited), person.id);
    }
  })();
}

module.exports = {
  KEEP_DAYS,
  LOOKUPS_PER_REQUEST,
  CHURCH_BUILDINGS,
  config,
  queryOf,
  households,
  geocode,
  remember,
  mapData,
  setHidden,
};
