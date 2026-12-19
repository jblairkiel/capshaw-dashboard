// Move household: suggesting addresses (Places first, Geocoding when the key
// may not use Places), reading a picked place into the directory's fields,
// moving everybody or only some, the address kept as confirmed or as typed by
// hand, moving in with another household, the map's position, and who may.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const addressLookup = require('../lib/addressLookup');
const householdMove = require('../lib/householdMove');
const router  = require('../routes/householdAddress');

const ENV = { GOOGLE_MAPS_API_KEY: 'browser-key', GOOGLE_MAPS_GEOCODING_KEY: 'server-key' };
const KEYS = ['GOOGLE_MAPS_API_KEY', 'GOOGLE_MAPS_GEOCODING_KEY', 'GOOGLE_MAPS_PLACES_KEY'];
const PLACE_ID = 'ChIJ_new_home_place_id_123';

const respond = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

const component = (long, short, ...types) => ({ long_name: long, short_name: short, types });
const NEW_HOME = {
  place_id: PLACE_ID,
  formatted_address: '200 Pine Rd, Toney, AL 35773, USA',
  geometry: { location: { lat: 34.9, lng: -86.7 } },
  address_components: [
    component('200', '200', 'street_number'),
    component('Pine Road', 'Pine Rd', 'route'),
    component('Toney', 'Toney', 'locality', 'political'),
    component('Madison County', 'Madison County', 'administrative_area_level_2'),
    component('Alabama', 'AL', 'administrative_area_level_1', 'political'),
    component('35773', '35773', 'postal_code'),
  ],
};

function addPerson(fields) {
  const cols = Object.keys(fields);
  const { lastInsertRowid } = db.prepare(
    `INSERT INTO directory (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
  ).run(...cols.map(c => fields[c]));
  return db.prepare('SELECT * FROM directory WHERE id = ?').get(lastInsertRowid);
}
const reload = p => db.prepare('SELECT * FROM directory WHERE id = ?').get(p.id);

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/household-address', router);
  return app;
}

// Answers Google's calls: Places by `places`, Geocoding by `geocode`.
function stubGoogle({ places, geocode } = {}) {
  return jest.spyOn(globalThis, 'fetch').mockImplementation((url, opts) => {
    if (String(url).startsWith('https://places.googleapis.com/')) return places(url, opts);
    return geocode(url, opts);
  });
}

let RAY, JO, KID, ANN, NOBODY;
let MEMBER, OTHER, KEEPER, PENDING, HOMELESS;
const saved = {};

beforeAll(() => { for (const k of KEYS) saved[k] = process.env[k]; });
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

beforeEach(() => {
  for (const t of ['person_work', 'address_checks', 'geocodes', 'action_log', 'users', 'directory']) db.prepare(`DELETE FROM ${t}`).run();
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, ENV);
  addressLookup.reset();
  RAY    = addPerson({ name: 'Ray Harris', address: '1 Oak St', city: 'Harvest', state: 'AL', zip: '35749', edited_fields: '["phone"]' });
  JO     = addPerson({ name: 'Jo Harris',  address: '1 Oak St', city: 'Harvest', state: 'AL', zip: '35749' });
  KID    = addPerson({ name: 'Sam Harris', address: '1 oak st', city: 'Harvest', state: 'AL', zip: '35749' });
  ANN    = addPerson({ name: 'Ann Lee',    address: '5 Elm St', city: 'Madison', state: 'AL', zip: '35758' });
  NOBODY = addPerson({ name: 'No Address' });
  const addUser = db.prepare("INSERT INTO users (id, provider, provider_id, email, name, role) VALUES (?, 'local', ?, ?, ?, ?)");
  [[1, 'approved'], [2, 'approved'], [3, 'approved'], [4, 'pending'], [5, 'approved']]
    .forEach(([id, role]) => addUser.run(id, String(id), `u${id}@example.org`, `User ${id}`, role));
  MEMBER   = { id: 1, name: 'Ray Harris', role: 'approved', directory_id: RAY.id, areas: [] };
  OTHER    = { id: 2, name: 'Ann Lee', role: 'approved', directory_id: ANN.id, areas: [] };
  KEEPER   = { id: 3, name: 'Office', role: 'approved', directory_id: null, areas: ['directory'] };
  PENDING  = { id: 4, name: 'Jo Harris', role: 'pending', directory_id: JO.id, areas: [] };
  HOMELESS = { id: 5, name: 'No Address', role: 'approved', directory_id: NOBODY.id, areas: [] };
});

afterEach(() => { jest.restoreAllMocks(); });

// ─── Lookup ───────────────────────────────────────────────────────────────────

describe('addressLookup.suggest', () => {
  const placesAnswer = respond({ suggestions: [
    { placePrediction: { placeId: PLACE_ID, text: { text: '200 Pine Rd, Toney, AL, USA' },
      structuredFormat: { mainText: { text: '200 Pine Rd' }, secondaryText: { text: 'Toney, AL, USA' } } } },
    { queryPrediction: { text: { text: 'pine' } } },
  ] });

  test('no key: nothing is asked of Google', async () => {
    const fetchImpl = jest.fn();
    expect(await addressLookup.suggest('200 Pine', { env: {}, fetchImpl })).toEqual({ source: 'off', suggestions: [] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('too little typed: nothing is asked yet', async () => {
    const fetchImpl = jest.fn();
    expect((await addressLookup.suggest(' 20 ', { env: ENV, fetchImpl })).suggestions).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('Places answers first, near the church, with the server key', async () => {
    const fetchImpl = jest.fn(() => placesAnswer);
    const result = await addressLookup.suggest('200  Pine', { env: ENV, fetchImpl });
    expect(result).toEqual({ source: 'places', suggestions: [{ placeId: PLACE_ID, main: '200 Pine Rd', secondary: 'Toney, AL, USA' }] });
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://places.googleapis.com/v1/places:autocomplete');
    expect(opts.headers['X-Goog-Api-Key']).toBe('server-key');
    const body = JSON.parse(opts.body);
    expect(body).toMatchObject({ input: '200 Pine', includedRegionCodes: ['us'] });
    expect(body.locationBias.circle.radius).toBe(50000);
  });

  test('a key of its own for Places is used when set', async () => {
    const fetchImpl = jest.fn(() => placesAnswer);
    await addressLookup.suggest('200 Pine', { env: { ...ENV, GOOGLE_MAPS_PLACES_KEY: 'places-key' }, fetchImpl });
    expect(fetchImpl.mock.calls[0][1].headers['X-Goog-Api-Key']).toBe('places-key');
  });

  test('Places refused: Geocoding suggests, and Places is left alone for an hour', async () => {
    const fetchImpl = jest.fn(url => (String(url).startsWith('https://places')
      ? respond({ error: { status: 'PERMISSION_DENIED', message: 'not enabled' } }, 403)
      : respond({ status: 'OK', results: [NEW_HOME] })));
    const now = 1_000_000;
    const first = await addressLookup.suggest('200 Pine Rd', { env: ENV, fetchImpl, now });
    expect(first).toEqual({ source: 'geocoding', suggestions: [{ placeId: PLACE_ID, main: '200 Pine Rd', secondary: 'Toney, AL 35773, USA' }] });
    expect(fetchImpl.mock.calls[1][0]).toContain('https://maps.googleapis.com/maps/api/geocode/json?address=200%20Pine%20Rd&components=country:US');
    expect(fetchImpl.mock.calls[1][0]).toContain('key=server-key');

    fetchImpl.mockClear();
    await addressLookup.suggest('200 Pine Rd', { env: ENV, fetchImpl, now: now + 60_000 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toContain('/geocode/json');

    fetchImpl.mockClear();
    await addressLookup.suggest('200 Pine Rd', { env: ENV, fetchImpl, now: now + addressLookup.PLACES_RETRY_MS + 1 });
    expect(fetchImpl.mock.calls[0][0]).toContain('places.googleapis.com');
  });

  test('another Places error falls through to Geocoding this once; Geocoding trouble is reported', async () => {
    const fetchImpl = jest.fn(url => (String(url).startsWith('https://places')
      ? Promise.reject(new Error('offline'))
      : respond({ status: 'REQUEST_DENIED', error_message: 'Bad key' })));
    expect(await addressLookup.suggest('200 Pine Rd', { env: ENV, fetchImpl })).toEqual({ source: 'geocoding', suggestions: [], problem: 'Bad key' });
    fetchImpl.mockClear();
    await addressLookup.suggest('200 Pine Rd', { env: ENV, fetchImpl });
    expect(fetchImpl.mock.calls[0][0]).toContain('places.googleapis.com');
  });

  test('nothing found is an empty list', async () => {
    const fetchImpl = jest.fn(url => (String(url).startsWith('https://places')
      ? respond({}, 403) : respond({ status: 'ZERO_RESULTS', results: [] })));
    expect((await addressLookup.suggest('zzzz nowhere', { env: ENV, fetchImpl })).suggestions).toEqual([]);
  });
});

describe('addressLookup.place', () => {
  test('reads Google’s pieces into street, city, state and zip', async () => {
    const fetchImpl = jest.fn(() => respond({ status: 'OK', results: [NEW_HOME] }));
    const result = await addressLookup.place(PLACE_ID, { env: ENV, fetchImpl });
    expect(result).toEqual({ status: 'ok', place: {
      address: '200 Pine Rd', city: 'Toney', state: 'AL', zip: '35773', complete: true,
      placeId: PLACE_ID, formatted: '200 Pine Rd, Toney, AL 35773, USA', lat: 34.9, lng: -86.7,
    } });
    expect(fetchImpl.mock.calls[0][0]).toBe(`https://maps.googleapis.com/maps/api/geocode/json?place_id=${PLACE_ID}&key=server-key`);
  });

  test('a unit number is kept; a street with no house number is not complete', () => {
    const withUnit = { address_components: [...NEW_HOME.address_components, component('4', '4', 'subpremise')] };
    expect(addressLookup.fieldsOf(withUnit).address).toBe('200 Pine Rd #4');
    const street = { address_components: NEW_HOME.address_components.filter(c => !c.types.includes('street_number')) };
    expect(addressLookup.fieldsOf(street)).toMatchObject({ address: 'Pine Rd', complete: false });
  });

  test('a made-up id is never sent; not found and errors say so', async () => {
    const fetchImpl = jest.fn()
      .mockReturnValueOnce(respond({ status: 'NOT_FOUND' }))
      .mockReturnValueOnce(respond({ status: 'OVER_QUERY_LIMIT' }));
    expect(await addressLookup.place('../../x', { env: ENV, fetchImpl })).toEqual({ status: 'not-found' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await addressLookup.place(PLACE_ID, { env: ENV, fetchImpl })).toEqual({ status: 'not-found' });
    expect(await addressLookup.place(PLACE_ID, { env: ENV, fetchImpl })).toEqual({ status: 'error', message: 'OVER_QUERY_LIMIT' });
    expect(await addressLookup.place(PLACE_ID, { env: {}, fetchImpl })).toMatchObject({ status: 'error' });
  });
});

// ─── Routes ───────────────────────────────────────────────────────────────────

describe('GET /lookup', () => {
  test('approved members get suggestions; pending accounts do not', async () => {
    stubGoogle({ places: () => respond({ suggestions: [{ placePrediction: { placeId: PLACE_ID, text: { text: '200 Pine Rd' } } }] }) });
    const res = await request(buildApp(OTHER)).get('/api/household-address/lookup').query({ q: '200 Pine' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, source: 'places', suggestions: [{ placeId: PLACE_ID, main: '200 Pine Rd' }] });
    expect((await request(buildApp(PENDING)).get('/api/household-address/lookup').query({ q: '200 Pine' })).status).toBe(403);
  });

  test('a picked place, a missing one, and the lookup not answering', async () => {
    const geocode = jest.fn()
      .mockReturnValueOnce(respond({ status: 'OK', results: [NEW_HOME] }))
      .mockReturnValueOnce(respond({ status: 'ZERO_RESULTS' }))
      .mockReturnValueOnce(respond({ status: 'UNKNOWN_ERROR' }));
    stubGoogle({ geocode });
    const app = buildApp(MEMBER);
    const found = await request(app).get(`/api/household-address/lookup/place/${PLACE_ID}`);
    expect(found.body.place).toMatchObject({ address: '200 Pine Rd', city: 'Toney', complete: true });
    expect((await request(app).get(`/api/household-address/lookup/place/${PLACE_ID}`)).status).toBe(404);
    expect((await request(app).get(`/api/household-address/lookup/place/${PLACE_ID}`)).status).toBe(502);
  });
});

describe('GET /:personId', () => {
  test('the household, its address, and whether lookup is set up', async () => {
    const res = await request(buildApp(MEMBER)).get(`/api/household-address/${JO.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true, personId: JO.id, lookup: true, check: null,
      current: { address: '1 Oak St', city: 'Harvest', state: 'AL', zip: '35749' },
    });
    expect(res.body.members.map(m => m.name)).toEqual(['Jo Harris', 'Ray Harris', 'Sam Harris']);
  });

  test('lookup reads as off with no key', async () => {
    for (const k of KEYS) delete process.env[k];
    expect((await request(buildApp(MEMBER)).get(`/api/household-address/${RAY.id}`)).body.lookup).toBe(false);
  });

  test('another household is refused; the directory keeper may see any', async () => {
    expect((await request(buildApp(OTHER)).get(`/api/household-address/${RAY.id}`)).status).toBe(403);
    expect((await request(buildApp(HOMELESS)).get(`/api/household-address/${RAY.id}`)).status).toBe(403);
    expect((await request(buildApp(KEEPER)).get(`/api/household-address/${RAY.id}`)).status).toBe(200);
    expect((await request(buildApp(KEEPER)).get('/api/household-address/9999')).status).toBe(404);
    expect((await request(buildApp(PENDING)).get(`/api/household-address/${RAY.id}`)).status).toBe(403);
  });
});

describe('POST /:personId/move', () => {
  const move = (user, person, body) => request(buildApp(user)).post(`/api/household-address/${person.id}/move`).send(body);
  const TYPED = { address: '200 Pine Rd', city: 'Toney', state: 'al', zip: '35773' };

  test('a picked address moves everybody, is kept as confirmed, and puts the pin there at once', async () => {
    stubGoogle({ geocode: () => respond({ status: 'OK', results: [NEW_HOME] }) });
    const res = await move(MEMBER, RAY, { ...TYPED, placeId: PLACE_ID });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, source: 'lookup', joined: [] });
    expect(res.body.moved.sort()).toEqual([RAY.id, JO.id, KID.id].sort());
    for (const p of [RAY, JO, KID]) {
      expect(reload(p)).toMatchObject({ address: '200 Pine Rd', city: 'Toney', state: 'AL', zip: '35773' });
      expect(JSON.parse(reload(p).edited_fields)).toEqual(expect.arrayContaining(['address', 'city', 'state', 'zip']));
    }
    expect(JSON.parse(reload(RAY).edited_fields)).toContain('phone');
    expect(reload(ANN).address).toBe('5 Elm St');
    expect(res.body.household.check).toMatchObject({ source: 'lookup', checkedBy: 'Ray Harris' });
    expect(db.prepare('SELECT place_id FROM address_checks WHERE directory_id = ?').get(JO.id).place_id).toBe(PLACE_ID);

    const pin = db.prepare('SELECT * FROM geocodes WHERE query = ?').get('200 Pine Rd, Toney, AL 35773');
    expect(pin).toMatchObject({ status: 'ok', lat: 34.9, lng: -86.7 });

    const log = db.prepare('SELECT * FROM action_log').all();
    expect(log).toHaveLength(1);
    expect(log[0].summary).toMatch(/^Moved .*Ray Harris.* to 200 Pine Rd, Toney, AL 35773 \(confirmed by address lookup\)$/);
    expect(log[0].area).toBe('my-household');
  });

  test('an address typed by hand is saved exactly as typed and remembered as typed', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const res = await move(MEMBER, RAY, { address: ' 12  Back Forty Ln ', city: 'Toney', state: 'AL', zip: '' });
    expect(res.status).toBe(200);
    expect(res.body.source).toBe('manual');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(reload(JO)).toMatchObject({ address: '12 Back Forty Ln', city: 'Toney', zip: '' });
    expect(householdMove.checkOf(reload(JO))).toMatchObject({ source: 'manual' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM geocodes').get().n).toBe(0);
    expect(db.prepare('SELECT summary FROM action_log').get().summary).toMatch(/\(typed in by hand\)$/);
  });

  test('a pick that was then changed counts as typed by hand', async () => {
    stubGoogle({ geocode: () => respond({ status: 'OK', results: [NEW_HOME] }) });
    const res = await move(MEMBER, RAY, { ...TYPED, address: '200 Pine Rd #4', placeId: PLACE_ID });
    expect(res.body.source).toBe('manual');
    expect(db.prepare('SELECT COUNT(*) AS n FROM geocodes').get().n).toBe(0);
  });

  test('the lookup not answering still saves, as typed', async () => {
    stubGoogle({ geocode: () => Promise.reject(new Error('offline')) });
    const res = await move(MEMBER, RAY, { ...TYPED, placeId: PLACE_ID });
    expect(res.status).toBe(200);
    expect(res.body.source).toBe('manual');
  });

  test('only the ones who are going: the rest stay at the old address', async () => {
    const res = await move(MEMBER, RAY, { ...TYPED, memberIds: [RAY.id, JO.id] });
    expect(res.status).toBe(200);
    expect(reload(KID).address).toBe('1 oak st');
    expect(res.body.household.members.map(m => m.name)).toEqual(['Jo Harris', 'Ray Harris']);
  });

  test('who is going must be somebody in the household', async () => {
    expect((await move(MEMBER, RAY, { ...TYPED, memberIds: [] })).body.error).toBe('Choose who is moving');
    expect((await move(MEMBER, RAY, { ...TYPED, memberIds: [RAY.id, ANN.id] })).status).toBe(400);
    expect(reload(ANN).address).toBe('5 Elm St');
    expect(reload(RAY).address).toBe('1 Oak St');
  });

  test('moving in where somebody already lives is asked about first', async () => {
    const asked = await move(MEMBER, RAY, { address: '5 elm st', city: 'Madison', state: 'AL', zip: '35758' });
    expect(asked.status).toBe(409);
    expect(asked.body).toMatchObject({ code: 'joins_household', names: ['Ann Lee'] });
    expect(reload(RAY).address).toBe('1 Oak St');

    const done = await move(MEMBER, RAY, { address: '5 elm st', city: 'Madison', state: 'AL', zip: '35758', confirmJoin: true });
    expect(done.status).toBe(200);
    expect(done.body.joined).toEqual(['Ann Lee']);
    expect(done.body.household.members.map(m => m.name)).toEqual(['Ann Lee', 'Jo Harris', 'Ray Harris', 'Sam Harris']);
  });

  test('nothing to save: no street, the same address, or not text', async () => {
    expect((await move(MEMBER, RAY, { address: '  ', city: 'Toney' })).body.error).toBe('Type the street address');
    expect((await move(MEMBER, RAY, { address: '1 OAK ST', city: 'harvest', state: 'AL', zip: '35749' })).body.error).toBe('That is already the address on file');
    expect((await move(MEMBER, RAY, { address: ['x'] })).status).toBe(400);
    expect((await move(MEMBER, RAY, { address: 'x'.repeat(201) })).status).toBe(400);
  });

  test('only the household and the directory keeper may move it', async () => {
    expect((await move(OTHER, RAY, TYPED)).status).toBe(403);
    expect((await move(HOMELESS, RAY, TYPED)).status).toBe(403);
    expect((await move(PENDING, RAY, TYPED)).status).toBe(403);
    expect(reload(RAY).address).toBe('1 Oak St');
    const res = await move(KEEPER, ANN, TYPED);
    expect(res.status).toBe(200);
    expect(db.prepare('SELECT area FROM action_log').get().area).toBe('directory');
  });

  test('a child in the household may not move it', async () => {
    db.prepare("INSERT INTO person_work (directory_id, student_level) VALUES (?, 'k12')").run(KID.id);
    const CHILD = { id: 1, name: 'Sam Harris', role: 'approved', directory_id: KID.id, areas: [] };
    const res = await move(CHILD, RAY, TYPED);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Only a parent in the household can move it');
    expect((await request(buildApp(CHILD)).get(`/api/household-address/${RAY.id}`)).status).toBe(403);
    expect(reload(RAY).address).toBe('1 Oak St');
  });

  test('editing the address another way leaves it unchecked again', async () => {
    await move(MEMBER, RAY, TYPED);
    expect(householdMove.checkOf(reload(RAY))).toMatchObject({ source: 'manual' });
    db.prepare("UPDATE directory SET address = '201 Pine Rd' WHERE id = ?").run(RAY.id);
    expect(householdMove.checkOf(reload(RAY))).toBeNull();
    expect(householdMove.checkOf(reload(NOBODY))).toBeNull();
  });
});
