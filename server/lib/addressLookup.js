// ─── Address lookup ───────────────────────────────────────────────────────────
//
// Suggestions while somebody types a street address, and the full address of
// the one they pick, for Move household (lib/householdMove.js). Everything
// goes through the server, so no Google key reaches the page and the portal's
// strict Content Security Policy stays as it is.
//
// Two ways to suggest, tried in this order:
//
//   Places Autocomplete   Google's type-ahead for addresses, the better of the
//   (Places API (New))    two. Needs the Places API (New) turned on for the
//                         server key, or a key of its own in
//                         GOOGLE_MAPS_PLACES_KEY.
//   Geocoding             the Geocoding API the Member Map already uses
//                         (GOOGLE_MAPS_GEOCODING_KEY). Not made for typing,
//                         but finds a whole address well, so lookup works
//                         with only the keys the map needed.
//
// When Places answers that the key may not use it, it is left alone for an
// hour and Geocoding suggests instead, so a missing permission costs one
// refused call an hour rather than one per keystroke.
//
// The address of a picked suggestion always comes from Geocoding, by its
// place id, so the same key confirms an address whichever way it was found.
const memberMap = require('./memberMap');

const AUTOCOMPLETE_URL = 'https://places.googleapis.com/v1/places:autocomplete';
const GEOCODE_URL = 'https://maps.googleapis.com/maps/api/geocode/json';
const MAX_SUGGESTIONS = 5;
const MIN_QUERY = 4;
const MAX_QUERY = 200;
const PLACES_RETRY_MS = 60 * 60 * 1000;

// Suggestions favour homes near the church (the Harvest building), within
// about 50 km, without ruling out anywhere else in the country.
const NEAR = { latitude: 34.856, longitude: -86.751 };
const NEAR_RADIUS_M = 50000;
// The same area as a box, for Geocoding's own way of saying "prefer here".
const NEAR_BOUNDS = '34.40,-87.30|35.30,-86.20';

let placesOffUntil = 0;

function config(env = process.env) {
  const { geocodingKey } = memberMap.config(env);
  const placesKey = (env.GOOGLE_MAPS_PLACES_KEY || '').trim() || geocodingKey;
  return { geocodingKey, placesKey, configured: !!geocodingKey };
}

// For the tests: forget that Places refused.
function reset() { placesOffUntil = 0; }

function cleanQuery(q) {
  return String(q ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);
}

// ─── Suggestions ──────────────────────────────────────────────────────────────

// Resolves to { status: 'ok', suggestions } or { status: 'denied' } (the key
// may not use Places) or { status: 'error', message }.
async function placesSuggest(query, key, fetchImpl) {
  try {
    const res = await fetchImpl(AUTOCOMPLETE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
      body: JSON.stringify({
        input: query,
        includedRegionCodes: ['us'],
        includedPrimaryTypes: ['street_address', 'premise', 'subpremise'],
        locationBias: { circle: { center: NEAR, radius: NEAR_RADIUS_M } },
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      const suggestions = (body.suggestions || [])
        .map(s => s.placePrediction)
        .filter(p => p?.placeId)
        .slice(0, MAX_SUGGESTIONS)
        .map(p => ({
          placeId: p.placeId,
          main: p.structuredFormat?.mainText?.text || p.text?.text || '',
          secondary: p.structuredFormat?.secondaryText?.text || '',
        }));
      return { status: 'ok', suggestions };
    }
    const reason = body.error?.status || '';
    if (res.status === 403 || reason === 'PERMISSION_DENIED') return { status: 'denied' };
    return { status: 'error', message: body.error?.message || reason || `HTTP ${res.status}` };
  } catch (err) {
    return { status: 'error', message: err.message };
  }
}

async function geocodeSuggest(query, key, fetchImpl) {
  const url = `${GEOCODE_URL}?address=${encodeURIComponent(query)}&components=country:US`
    + `&bounds=${encodeURIComponent(NEAR_BOUNDS)}&key=${encodeURIComponent(key)}`;
  try {
    const res = await fetchImpl(url);
    const body = await res.json();
    if (body.status === 'ZERO_RESULTS') return { status: 'ok', suggestions: [] };
    if (body.status !== 'OK') return { status: 'error', message: body.error_message || body.status || `HTTP ${res.status}` };
    const suggestions = (body.results || [])
      .filter(r => r.place_id)
      .slice(0, MAX_SUGGESTIONS)
      .map(r => {
        const [main, ...rest] = String(r.formatted_address || '').split(', ');
        return { placeId: r.place_id, main, secondary: rest.join(', ') };
      });
    return { status: 'ok', suggestions };
  } catch (err) {
    return { status: 'error', message: err.message };
  }
}

// What to offer for what has been typed so far. `source` says which way the
// suggestions came ('places' or 'geocoding'), or 'off' when no key is set.
async function suggest(q, { env = process.env, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  const settings = config(env);
  const query = cleanQuery(q);
  if (!settings.configured) return { source: 'off', suggestions: [] };
  if (query.length < MIN_QUERY) return { source: now < placesOffUntil ? 'geocoding' : 'places', suggestions: [] };

  if (now >= placesOffUntil) {
    const result = await placesSuggest(query, settings.placesKey, fetchImpl);
    if (result.status === 'ok') return { source: 'places', suggestions: result.suggestions };
    if (result.status === 'denied') placesOffUntil = now + PLACES_RETRY_MS;
    // Any other trouble with Places falls through to Geocoding for this one.
  }
  const result = await geocodeSuggest(query, settings.geocodingKey, fetchImpl);
  if (result.status === 'ok') return { source: 'geocoding', suggestions: result.suggestions };
  return { source: 'geocoding', suggestions: [], problem: result.message };
}

// ─── The address of a place ───────────────────────────────────────────────────

function part(components, type, short = false) {
  const found = (components || []).find(c => (c.types || []).includes(type));
  return found ? (short ? found.short_name : found.long_name) || '' : '';
}

// Google's pieces as the directory's four fields. `complete` is false when
// there is no house number (a street, a town or a zip code was picked), which
// is not an address anybody can be found at.
function fieldsOf(result) {
  const c = result.address_components || [];
  const number = part(c, 'street_number');
  const route = part(c, 'route', true);
  const unit = part(c, 'subpremise');
  const street = [[number, route].filter(Boolean).join(' '), unit ? `#${unit}` : ''].filter(Boolean).join(' ');
  const city = part(c, 'locality') || part(c, 'postal_town') || part(c, 'sublocality')
    || part(c, 'neighborhood') || part(c, 'administrative_area_level_3');
  return {
    address: street,
    city,
    state: part(c, 'administrative_area_level_1', true),
    zip: part(c, 'postal_code'),
    complete: !!number && !!route,
  };
}

// Resolves to { status: 'ok', place } with the directory's fields, where it
// is and Google's one-line form of it; or { status: 'not-found' } or
// { status: 'error', message }.
async function place(placeId, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const settings = config(env);
  const id = String(placeId ?? '').trim();
  if (!settings.configured) return { status: 'error', message: 'Address lookup is not set up' };
  if (!/^[A-Za-z0-9_-]{10,300}$/.test(id)) return { status: 'not-found' };
  const url = `${GEOCODE_URL}?place_id=${encodeURIComponent(id)}&key=${encodeURIComponent(settings.geocodingKey)}`;
  try {
    const res = await fetchImpl(url);
    const body = await res.json();
    const result = body.status === 'OK' ? body.results?.[0] : null;
    if (result) {
      const location = result.geometry?.location || {};
      return {
        status: 'ok',
        place: {
          ...fieldsOf(result),
          placeId: id,
          formatted: result.formatted_address || '',
          lat: typeof location.lat === 'number' ? location.lat : null,
          lng: typeof location.lng === 'number' ? location.lng : null,
        },
      };
    }
    if (body.status === 'ZERO_RESULTS' || body.status === 'NOT_FOUND' || body.status === 'INVALID_REQUEST') return { status: 'not-found' };
    return { status: 'error', message: body.error_message || body.status || `HTTP ${res.status}` };
  } catch (err) {
    return { status: 'error', message: err.message };
  }
}

module.exports = {
  MIN_QUERY,
  MAX_SUGGESTIONS,
  PLACES_RETRY_MS,
  config,
  reset,
  suggest,
  place,
  fieldsOf,
};
