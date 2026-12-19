// ─── Move household ───────────────────────────────────────────────────────────
//
// Gives everybody in a household (or the ones who are going) a new address in
// one step, instead of typing it into each person's details. The address is
// either picked from Google's address lookup (lib/addressLookup.js), which
// confirms it, or typed in by hand when the lookup does not have it, which is
// saved exactly as typed and remembered as such (the `address_checks` table).
//
// A household is everyone at one street address (lib/people.js), so moving
// is what changes who is in it:
//   - anybody left out of the move stays at the old address, a household of
//     their own;
//   - moving to an address where somebody else already lives makes one
//     household of them, so that is asked about first (`joins`).
//
// The Member Map finds households by address, so a moved household's pin
// moves with it. A confirmed address comes with Google's position for it,
// which is kept for the map at once; a hand-typed one is looked up by the map
// on its next visit, like any other new address.
const db = require('../db');
const memberMap = require('./memberMap');
const addressLookup = require('./addressLookup');
const { householdKey, sameHousehold } = require('./people');

const ADDRESS_FIELDS = ['address', 'city', 'state', 'zip'];
const MAX_FIELD = 200;
const SOURCES = ['lookup', 'manual'];

const getPerson = id => db.prepare('SELECT * FROM directory WHERE id = ?').get(id);

function householdOf(person) {
  if (!person) return [];
  return db.prepare('SELECT * FROM directory ORDER BY name ASC').all().filter(other => sameHousehold(person, other));
}

const squash = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const same = (a, b) => squash(a).toLowerCase() === squash(b).toLowerCase();
const queryKey = fields => squash(memberMap.queryOf(fields)).toLowerCase();

// The four fields as they will be saved, or an error to show.
function readFields(body) {
  const fields = {};
  for (const key of ADDRESS_FIELDS) {
    const value = body?.[key];
    if (value !== undefined && value !== null && typeof value !== 'string') return { error: `${key} must be text` };
    fields[key] = squash(value);
    if (fields[key].length > MAX_FIELD) return { error: `${key} is too long` };
  }
  if (!fields.address) return { error: 'Type the street address' };
  // "al" and "Al" read as the same state as "AL".
  if (/^[a-z]{2}$/i.test(fields.state)) fields.state = fields.state.toUpperCase();
  return { fields };
}

// How the person's address on file was set, while it is still the address
// that was checked: { source: 'lookup' | 'manual', checkedAt, checkedBy },
// or null when nobody has set it through Move household (or it was changed
// some other way since).
function checkOf(person) {
  if (!person || !squash(person.address)) return null;
  const row = db.prepare('SELECT * FROM address_checks WHERE directory_id = ?').get(person.id);
  if (!row || row.query !== queryKey(person)) return null;
  return { source: row.source, checkedAt: row.checked_at, checkedBy: row.checked_by_name };
}

// The household as Move household shows it: who is in it, the address they
// share, and how that address was set.
function summary(person) {
  const household = householdOf(person);
  const first = household.find(p => p.id === person.id) || household[0];
  return {
    personId: person.id,
    members: household.map(p => ({ id: p.id, name: p.name })),
    current: Object.fromEntries(ADDRESS_FIELDS.map(k => [k, first?.[k] || ''])),
    check: checkOf(first),
  };
}

function markEdited(person) {
  let edited = [];
  try { edited = JSON.parse(person.edited_fields || '[]'); } catch { /* start afresh */ }
  if (!Array.isArray(edited)) edited = [];
  for (const key of ADDRESS_FIELDS) if (!edited.includes(key)) edited.push(key);
  return JSON.stringify(edited);
}

// Moves the household of `person`. Resolves to one of:
//   { status: 'ok', moved, household, source, joined }
//   { status: 'joins', names }   somebody else already lives there; send
//                                confirmJoin to move in with them
//   { status: 'invalid', error } nothing was changed
async function move({ actor, person, body = {}, env, fetchImpl }) {
  const { fields, error } = readFields(body);
  if (error) return { status: 'invalid', error };

  const household = householdOf(person);
  let movers = household;
  if (body.memberIds !== undefined) {
    if (!Array.isArray(body.memberIds) || !body.memberIds.length) return { status: 'invalid', error: 'Choose who is moving' };
    const ids = new Set(body.memberIds.map(Number));
    movers = household.filter(p => ids.has(p.id));
    if (movers.length !== ids.size) return { status: 'invalid', error: 'Only people in this household can be moved with it' };
  }

  if (movers.every(p => ADDRESS_FIELDS.every(k => same(p[k], fields[k])))) {
    return { status: 'invalid', error: 'That is already the address on file' };
  }

  // Confirmed only when the place picked still says what is being saved: a
  // pick that was then edited (a unit number added, say) is the member's own
  // address, saved as typed.
  let source = 'manual';
  let found = null;
  if (typeof body.placeId === 'string' && body.placeId.trim()) {
    const result = await addressLookup.place(body.placeId, { env, fetchImpl });
    if (result.status === 'ok' && result.place.complete && ADDRESS_FIELDS.every(k => same(result.place[k], fields[k]))) {
      source = 'lookup';
      found = result.place;
    }
  }

  const moverIds = new Set(movers.map(p => p.id));
  const newKey = householdKey({ ...fields, id: 0 });
  const others = db.prepare('SELECT * FROM directory ORDER BY name ASC').all()
    .filter(p => !moverIds.has(p.id) && householdKey(p) === newKey);
  if (others.length && body.confirmJoin !== true) {
    return { status: 'joins', names: others.map(p => p.name) };
  }

  const query = queryKey(fields);
  const update = db.prepare('UPDATE directory SET address = ?, city = ?, state = ?, zip = ?, edited_fields = ? WHERE id = ?');
  const check = db.prepare(`
    INSERT INTO address_checks (directory_id, query, source, place_id, checked_at, checked_by, checked_by_name)
    VALUES (?, ?, ?, ?, datetime('now'), ?, ?)
    ON CONFLICT(directory_id) DO UPDATE SET query = excluded.query, source = excluded.source, place_id = excluded.place_id,
      checked_at = excluded.checked_at, checked_by = excluded.checked_by, checked_by_name = excluded.checked_by_name
  `);
  db.transaction(() => {
    for (const p of movers) {
      // Marked edited so the next sync from capshawchurch.org does not put the
      // old address back.
      update.run(fields.address, fields.city, fields.state, fields.zip, markEdited(p), p.id);
      check.run(p.id, query, source, found?.placeId || '', actor?.id ?? null, actor?.name || '');
    }
  })();

  if (found && typeof found.lat === 'number' && typeof found.lng === 'number') {
    memberMap.remember(memberMap.queryOf(fields), { status: 'ok', lat: found.lat, lng: found.lng });
  }

  const moved = movers.map(p => getPerson(p.id));
  return {
    status: 'ok',
    source,
    moved,
    before: movers,
    fields,
    joined: others.map(p => p.name),
    household: summary(moved[0]),
  };
}

module.exports = { ADDRESS_FIELDS, SOURCES, readFields, checkOf, summary, householdOf, move };
