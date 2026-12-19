// The directory's Member Map: grouping households, leaving off those the church
// office has left off, looking addresses up with Google (stubbed here) and
// keeping what it found for no longer than Google allows, the frame page and
// its policy, that only the church office may hide a household, and that
// households which hid themselves are put back.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const memberMap = require('../lib/memberMap');
const router  = require('../routes/memberMap');
const { initSchema } = require('../schema');

const ENV = { GOOGLE_MAPS_API_KEY: 'browser-key', GOOGLE_MAPS_GEOCODING_KEY: 'server-key' };
const ok = (lat, lng) => ({ status: 'OK', results: [{ geometry: { location: { lat, lng } } }] });
const answer = body => Promise.resolve({ status: 200, json: () => Promise.resolve(body) });

function addPerson(fields) {
  const cols = Object.keys(fields);
  const { lastInsertRowid } = db.prepare(
    `INSERT INTO directory (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
  ).run(...cols.map(c => fields[c]));
  return db.prepare('SELECT * FROM directory WHERE id = ?').get(lastInsertRowid);
}

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/member-map', router);
  return app;
}

let RAY, JO, ANN, NOBODY;
let MEMBER, OTHER, KEEPER, PENDING, HOMELESS;
const saved = {};

beforeAll(() => {
  for (const k of ['GOOGLE_MAPS_API_KEY', 'GOOGLE_MAPS_GEOCODING_KEY', 'GOOGLE_MAPS_MAP_ID']) saved[k] = process.env[k];
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

beforeEach(() => {
  for (const t of ['geocodes', 'action_log', 'users', 'directory']) db.prepare(`DELETE FROM ${t}`).run();
  for (const k of Object.keys(saved)) delete process.env[k];
  RAY    = addPerson({ name: 'Ray Harris', address: '1 Oak St', city: 'Harvest', state: 'AL', zip: '35749' });
  JO     = addPerson({ name: 'Jo Harris',  address: '1 Oak St', city: 'Harvest', state: 'AL', zip: '35749' });
  ANN    = addPerson({ name: 'Ann Lee',    address: '5 Elm St', zip: '35750' });
  NOBODY = addPerson({ name: 'No Address' });
  const addUser = db.prepare("INSERT INTO users (id, provider, provider_id, email, name, role) VALUES (?, 'local', ?, ?, ?, ?)");
  [[1, 'approved'], [2, 'approved'], [3, 'approved'], [4, 'pending'], [5, 'approved']]
    .forEach(([id, role]) => addUser.run(id, String(id), `u${id}@example.org`, `User ${id}`, role));
  MEMBER   = { id: 1, role: 'approved', directory_id: RAY.id, areas: [] };
  OTHER    = { id: 2, role: 'approved', directory_id: ANN.id, areas: [] };
  KEEPER   = { id: 3, role: 'approved', directory_id: null, areas: ['directory'] };
  PENDING  = { id: 4, role: 'pending',  directory_id: JO.id, areas: [] };
  HOMELESS = { id: 5, role: 'approved', directory_id: NOBODY.id, areas: [] };
});

afterEach(() => { jest.restoreAllMocks(); });

describe('config', () => {
  test('needs a browser key; the geocoding key falls back to it', () => {
    expect(memberMap.config({})).toMatchObject({ configured: false, browserKey: '', mapId: '' });
    expect(memberMap.config({ GOOGLE_MAPS_API_KEY: ' k ' })).toMatchObject({ configured: true, browserKey: 'k', geocodingKey: 'k' });
    expect(memberMap.config({ ...ENV, GOOGLE_MAPS_MAP_ID: 'abc' })).toMatchObject({ geocodingKey: 'server-key', mapId: 'abc' });
    expect(memberMap.config({ GOOGLE_MAPS_GEOCODING_KEY: 'only-server' }).configured).toBe(false);
  });
});

describe('households', () => {
  test('one per address, named for the shared surname, people with no address left out', () => {
    const { shown, hidden } = memberMap.households();
    expect(hidden).toBe(0);
    expect(shown.map(h => h.familyName)).toEqual(['Harris', 'Lee']);
    expect(shown[0]).toMatchObject({ members: ['Jo Harris', 'Ray Harris'], address: '1 Oak St, Harvest, AL 35749' });
    expect(shown[1].address).toBe('5 Elm St, 35750');
  });

  test('a household with anybody hiding it is counted, not shown', () => {
    db.prepare('UPDATE directory SET map_hidden = 1 WHERE id = ?').run(JO.id);
    const { shown, hidden } = memberMap.households();
    expect(hidden).toBe(1);
    expect(shown.map(h => h.familyName)).toEqual(['Lee']);
  });

  test('queryOf builds the line Google is asked for', () => {
    expect(memberMap.queryOf({ address: '' })).toBe('');
    expect(memberMap.queryOf({ address: '2 Main', state: 'AL' })).toBe('2 Main, AL');
    expect(memberMap.queryOf({ address: '2 Main', city: 'Toney' })).toBe('2 Main, Toney');
  });
});

describe('geocode', () => {
  test('a found address, one Google cannot find, and a refusal', async () => {
    const fetchImpl = jest.fn()
      .mockReturnValueOnce(answer(ok(34.9, -86.6)))
      .mockReturnValueOnce(answer({ status: 'ZERO_RESULTS', results: [] }))
      .mockReturnValueOnce(answer({ status: 'REQUEST_DENIED', error_message: 'Bad key' }))
      .mockReturnValueOnce(answer({ status: 'OVER_QUERY_LIMIT' }))
      .mockReturnValueOnce(Promise.resolve({ status: 500, json: () => Promise.resolve({}) }))
      .mockReturnValueOnce(Promise.reject(new Error('offline')));
    expect(await memberMap.geocode('1 Oak St', 'k', fetchImpl)).toEqual({ status: 'ok', lat: 34.9, lng: -86.6 });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://maps.googleapis.com/maps/api/geocode/json?address=1%20Oak%20St&key=k');
    expect(await memberMap.geocode('x', 'k', fetchImpl)).toEqual({ status: 'not-found' });
    expect(await memberMap.geocode('x', 'k', fetchImpl)).toEqual({ status: 'error', message: 'Bad key' });
    expect(await memberMap.geocode('x', 'k', fetchImpl)).toEqual({ status: 'error', message: 'OVER_QUERY_LIMIT' });
    expect(await memberMap.geocode('x', 'k', fetchImpl)).toEqual({ status: 'error', message: 'HTTP 500' });
    expect(await memberMap.geocode('x', 'k', fetchImpl)).toEqual({ status: 'error', message: 'offline' });
  });

  test('uses the global fetch when none is given', async () => {
    const spy = jest.spyOn(globalThis, 'fetch').mockReturnValue(answer(ok(1, 2)));
    expect(await memberMap.geocode('a', 'k')).toMatchObject({ status: 'ok' });
    expect(spy).toHaveBeenCalled();
  });
});

describe('mapData', () => {
  test('without a key nothing is looked up, and every household is listed', async () => {
    const fetchImpl = jest.fn();
    const data = await memberMap.mapData({ env: {}, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(data).toMatchObject({ configured: false, pending: 0, pins: [], hidden: 0, problem: '' });
    expect(data.households).toHaveLength(2);
  });

  test('looks addresses up, keeps them, and does not ask again', async () => {
    const fetchImpl = jest.fn()
      .mockReturnValueOnce(answer(ok(34.9, -86.6)))
      .mockReturnValueOnce(answer({ status: 'ZERO_RESULTS' }));
    const data = await memberMap.mapData({ env: ENV, buildings: [], fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][0]).toContain('key=server-key');
    expect(data.pins).toEqual([expect.objectContaining({ familyName: 'Harris', lat: 34.9, lng: -86.6 })]);
    expect(data.notFound).toEqual([expect.objectContaining({ familyName: 'Lee' })]);
    expect(data.pending).toBe(0);

    const again = await memberMap.mapData({ env: ENV, buildings: [], fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(again.pins).toHaveLength(1);
  });

  test('a few at a time: the rest are left pending', async () => {
    const fetchImpl = jest.fn(() => answer(ok(1, 1)));
    const data = await memberMap.mapData({ env: ENV, buildings: [], fetchImpl, limit: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(data.pending).toBe(1);
    const locateOff = await memberMap.mapData({ env: ENV, buildings: [], fetchImpl, locate: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(locateOff.pending).toBe(1);
  });

  test('a refusal stops the lookups, is reported, and is not kept', async () => {
    const fetchImpl = jest.fn(() => answer({ status: 'REQUEST_DENIED', error_message: 'Referer restricted' }));
    const data = await memberMap.mapData({ env: ENV, buildings: [], fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(data.problem).toBe('Referer restricted');
    expect(data.pending).toBe(2);
    expect(db.prepare('SELECT COUNT(*) AS n FROM geocodes').get().n).toBe(0);
  });

  test('the church buildings are looked up first and shown once placed', async () => {
    const buildings = [
      { key: 'church:a', name: 'A', note: 'Now', address: '1 Church Rd', current: true },
      { key: 'church:b', name: 'B', note: 'Later', address: '2 Church Rd', current: false },
    ];
    const fetchImpl = jest.fn()
      .mockReturnValueOnce(answer(ok(34.7, -86.7)))
      .mockReturnValueOnce(answer({ status: 'ZERO_RESULTS' }))
      .mockReturnValue(answer(ok(1, 1)));
    const data = await memberMap.mapData({ env: ENV, buildings, fetchImpl });
    expect(fetchImpl.mock.calls[0][0]).toContain('1%20Church%20Rd');
    expect(fetchImpl.mock.calls[1][0]).toContain('2%20Church%20Rd');
    expect(data.places).toEqual([{ ...buildings[0], lat: 34.7, lng: -86.7 }]);
    // Not counted as homes, found or not.
    expect(data.notFound).toEqual([]);
    expect(data.pins).toHaveLength(2);
  });

  test('the church buildings are the Harvest building and the new one on Sanderson Road', () => {
    expect(memberMap.CHURCH_BUILDINGS.map(b => [b.key, b.current])).toEqual([['church:harvest', true], ['church:sanderson', false]]);
    expect(memberMap.CHURCH_BUILDINGS[1].address).toContain('15883 Sanderson Road');
  });

  test('positions older than 30 days are dropped and looked up again', async () => {
    db.prepare("INSERT INTO geocodes (query, status, lat, lng, geocoded_at) VALUES (?, 'ok', 1, 1, datetime('now', '-31 days'))")
      .run('1 Oak St, Harvest, AL 35749');
    db.prepare("INSERT INTO geocodes (query, status, lat, lng, geocoded_at) VALUES (?, 'ok', 2, 2, datetime('now', '-29 days'))")
      .run('5 Elm St, 35750');
    const fetchImpl = jest.fn(() => answer(ok(9, 9)));
    const data = await memberMap.mapData({ env: ENV, buildings: [], fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(data.pins.find(p => p.familyName === 'Harris')).toMatchObject({ lat: 9 });
    expect(data.pins.find(p => p.familyName === 'Lee')).toMatchObject({ lat: 2 });
  });
});

describe('setHidden', () => {
  test('marks everybody, keeps edited fields, and copes with bad bookkeeping', () => {
    db.prepare("UPDATE directory SET edited_fields = 'not json' WHERE id = ?").run(RAY.id);
    db.prepare("UPDATE directory SET edited_fields = '{}' WHERE id = ?").run(JO.id);
    const household = db.prepare('SELECT * FROM directory WHERE id IN (?, ?)').all(RAY.id, JO.id);
    memberMap.setHidden(household, true);
    memberMap.setHidden(db.prepare('SELECT * FROM directory WHERE id IN (?, ?)').all(RAY.id, JO.id), true);
    const rows = db.prepare('SELECT map_hidden, edited_fields FROM directory WHERE id IN (?, ?)').all(RAY.id, JO.id);
    for (const r of rows) {
      expect(r.map_hidden).toBe(1);
      expect(JSON.parse(r.edited_fields)).toEqual(['map_hidden']);
    }
    memberMap.setHidden(household, false);
    expect(db.prepare('SELECT map_hidden FROM directory WHERE id = ?').get(RAY.id).map_hidden).toBe(0);
  });
});

describe('GET /api/member-map', () => {
  test('approved members get the map, with no switch for their own household', async () => {
    const res = await request(buildApp(MEMBER)).get('/api/member-map');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, configured: false, canKeep: false });
    expect(res.body).not.toHaveProperty('mine');
  });

  test('looks up with ?locate, and not with locate=0', async () => {
    Object.assign(process.env, ENV);
    const spy = jest.spyOn(globalThis, 'fetch').mockImplementation(() => answer(ok(1, 1)));
    await request(buildApp(MEMBER)).get('/api/member-map?locate=0');
    expect(spy).not.toHaveBeenCalled();
    const res = await request(buildApp(KEEPER)).get('/api/member-map');
    // The two church buildings, then the two households.
    expect(spy).toHaveBeenCalledTimes(4);
    expect(res.body).toMatchObject({ configured: true, canKeep: true });
    expect(res.body.pins).toHaveLength(2);
    expect(res.body.places.map(p => p.key)).toEqual(['church:harvest', 'church:sanderson']);
  });

  test('pending accounts are turned away', async () => {
    expect((await request(buildApp(PENDING)).get('/api/member-map')).status).toBe(403);
    expect((await request(buildApp(PENDING)).get('/api/member-map/frame')).status).toBe(403);
  });
});

describe('GET /api/member-map/frame', () => {
  test('says the map is not set up when there is no key', async () => {
    const res = await request(buildApp(MEMBER)).get('/api/member-map/frame');
    expect(res.status).toBe(200);
    expect(res.text).toContain('not set up');
    expect(res.text).not.toContain('maps.googleapis.com/maps/api/js');
  });

  test('loads Google with its own policy and the pins as data', async () => {
    Object.assign(process.env, ENV);
    db.prepare("INSERT INTO geocodes (query, status, lat, lng) VALUES (?, 'ok', 34.9, -86.6)").run('1 Oak St, Harvest, AL 35749');
    db.prepare("UPDATE directory SET name = '</script><b>x' WHERE id = ?").run(JO.id);
    const res = await request(buildApp(MEMBER)).get('/api/member-map/frame');
    const policy = res.headers['content-security-policy'];
    const nonce = /'nonce-([^']+)'/.exec(policy)[1];
    expect(policy).toContain("frame-ancestors 'self'");
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text).toContain(`<script nonce="${nonce}" async src="https://maps.googleapis.com/maps/api/js?key=browser-key&amp;callback=initMemberMap&amp;loading=async">`);
    expect(res.text).not.toContain('libraries=marker');
    expect(res.text).not.toContain('</script><b>');
    expect(res.text).toContain('\\u003c/script>\\u003cb>x');
    expect(res.text).not.toContain('server-key');
  });

  test('asks for the newer pins when there is a Map ID', async () => {
    Object.assign(process.env, ENV, { GOOGLE_MAPS_MAP_ID: 'map-1' });
    const res = await request(buildApp(MEMBER)).get('/api/member-map/frame');
    expect(res.text).toContain('libraries=marker');
    expect(res.text).toContain('"mapId":"map-1"');
  });
});

describe('PUT /api/member-map/household/:personId', () => {
  const put = (user, id, body) => request(buildApp(user)).put(`/api/member-map/household/${id}`).send(body);

  test('a member cannot hide their own household, or put it back', async () => {
    for (const hidden of [true, false]) {
      const res = await put(MEMBER, JO.id, { hidden });
      expect(res.status).toBe(403);
      expect(res.body.error).toBe('Only the church office can leave a household off the map');
    }
    expect((await put(HOMELESS, NOBODY.id, { hidden: true })).status).toBe(403);
    expect(db.prepare('SELECT COUNT(*) AS n FROM directory WHERE map_hidden = 1').get().n).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM action_log').get().n).toBe(0);
  });

  test('the directory keeper may change any household', async () => {
    const res = await put(KEEPER, ANN.id, { hidden: true });
    expect(res.status).toBe(200);
    expect(db.prepare("SELECT area, summary FROM action_log WHERE summary LIKE '%Ann%'").get())
      .toEqual({ area: 'directory', summary: 'Left Ann Lee off the Member Map' });
    await put(KEEPER, ANN.id, { hidden: false });
    expect(db.prepare("SELECT summary FROM action_log ORDER BY id DESC").get().summary).toBe('Put Ann Lee back on the Member Map');
  });

  test('anybody else, a missing person, or a bad body are refused', async () => {
    expect((await put(OTHER, RAY.id, { hidden: true })).status).toBe(403);
    expect((await put(KEEPER, 99999, { hidden: true })).status).toBe(404);
    expect((await put(KEEPER, RAY.id, { hidden: 'yes' })).status).toBe(400);
    expect((await put(KEEPER, RAY.id)).status).toBe(400);
    expect(db.prepare('SELECT COUNT(*) AS n FROM directory WHERE map_hidden = 1').get().n).toBe(0);
  });
});

describe('households that hid themselves before members no longer could', () => {
  const log = db2 => db2.prepare("SELECT user_name, area, summary, details FROM action_log ORDER BY id").all();
  const hiddenIds = () => db.prepare('SELECT id FROM directory WHERE map_hidden = 1 ORDER BY id').all().map(r => r.id);
  function change(area, ids, hidden) {
    db.prepare("INSERT INTO action_log (user_name, area, action, entity, entity_id, summary, details) VALUES ('x', ?, 'update', 'member map', ?, '', ?)")
      .run(area, String(ids[0]), JSON.stringify({ household: ids, hidden }));
    db.prepare(`UPDATE directory SET map_hidden = ? WHERE id IN (${ids.map(() => '?').join(',')})`).run(hidden ? 1 : 0, ...ids);
  }

  test('a member\'s own "leave us off" is put back; the church office\'s stays', () => {
    change('my-household', [RAY.id, JO.id], true);
    change('directory', [ANN.id], true);
    initSchema(db);
    expect(hiddenIds()).toEqual([ANN.id]);
    const last = log(db).pop();
    expect(last).toMatchObject({ user_name: 'the site', area: 'directory' });
    expect(last.summary).toBe('Put Ray Harris, Jo Harris back on the Member Map: members can no longer leave their own home off');
    expect(JSON.parse(last.details)).toEqual({ household: [RAY.id, JO.id], hidden: false });
  });

  test('goes by the latest change: one the office made after the member\'s stands', () => {
    change('my-household', [RAY.id, JO.id], true);
    change('directory', [RAY.id, JO.id], true);
    change('my-household', [ANN.id], true);
    change('my-household', [ANN.id], false);
    initSchema(db);
    expect(hiddenIds()).toEqual([RAY.id, JO.id]);
    expect(log(db).filter(e => e.user_name === 'the site')).toHaveLength(0);
  });

  test('runs once: the next start finds nothing to do', () => {
    change('my-household', [ANN.id], true);
    initSchema(db);
    initSchema(db);
    expect(hiddenIds()).toEqual([]);
    expect(log(db).filter(e => e.user_name === 'the site')).toHaveLength(1);
    // The office can still leave the household off afterwards, and it stays off.
    change('directory', [ANN.id], true);
    initSchema(db);
    expect(hiddenIds()).toEqual([ANN.id]);
  });

  test('a hidden household with no history, or unreadable history, is left alone', () => {
    db.prepare('UPDATE directory SET map_hidden = 1 WHERE id = ?').run(ANN.id);
    db.prepare("INSERT INTO action_log (area, entity, details) VALUES ('my-household', 'member map', 'not json')").run();
    initSchema(db);
    expect(hiddenIds()).toEqual([ANN.id]);
  });
});

// ─── The map page's own script ────────────────────────────────────────────────
// Run against a stand-in for Google's map and for the frame's window, so the
// talk between the map and the grid beside it is checked without a browser.

describe('the map page script', () => {
  const vm = require('vm');
  const ORIGIN = 'https://members.capshaw.org';
  const PINS = [
    { key: 'a', familyName: 'Harris', members: ['Ray Harris'], address: '1 Oak St', lat: 1, lng: 2 },
    { key: 'b', familyName: 'Lee',    members: ['Ann Lee'],    address: '5 Elm St', lat: 3, lng: 4 },
  ];

  const PLACES = [
    { key: 'church:harvest', name: 'Harvest building', note: 'Where we meet now', address: '1 Church Rd', current: true, lat: 5, lng: 6 },
    { key: 'church:sanderson', name: 'New building', note: '15883 Sanderson Road', address: '2 Church Rd', current: false, lat: 7, lng: 8 },
  ];

  function runFrame({ pins = PINS, places, mapId = '', advanced = false, pinElement = false, framed = true } = {}) {
    const posted = [];
    const log = [];
    const markers = [];
    let onMessage;
    const parent = { postMessage: (message, origin) => posted.push({ message, origin }) };
    class LatLngBounds { constructor() { this.points = []; } extend(p) { this.points.push(p); } }
    class GMap {
      constructor(el, opts) { this.zoom = opts.zoom; this.opts = opts; }
      setCenter(p) { log.push(['center', p]); }
      setZoom(z) { this.zoom = z; log.push(['zoom', z]); }
      getZoom() { return this.zoom; }
      fitBounds(b) { log.push(['fit', b.points.length]); }
      panTo(p) { log.push(['pan', p]); }
    }
    class Marker {
      constructor(o) { Object.assign(this, o); this.onClick = null; markers.push(this); }
      addListener(_event, fn) { this.onClick = fn; }
      setMap(m) { this.map = m; }
    }
    class Advanced {
      constructor(o) { Object.assign(this, o); markers.push(this); }
      addListener(_event, fn) { this.onClick = fn; }
    }
    class Point { constructor(x, y) { this.x = x; this.y = y; } }
    class PinElement { constructor(o) { this.options = o; this.element = { pin: o }; } }
    class InfoWindow {
      setContent(c) { this.content = c; }
      open(o) { log.push(['open', o.anchor.title]); }
      close() { log.push(['close']); }
    }
    const node = () => ({ children: [], appendChild(c) { this.children.push(c); } });
    const window = {
      location: { origin: ORIGIN },
      addEventListener: (type, fn) => { if (type === 'message') onMessage = fn; },
    };
    window.parent = framed ? parent : window;
    const document = {
      getElementById: id => (id === 'map-data' ? { textContent: JSON.stringify({ mapId, pins, places }) } : {}),
      createElement: node,
    };
    const markerLibrary = advanced ? { AdvancedMarkerElement: Advanced, ...(pinElement ? { PinElement } : {}) } : undefined;
    const google = { maps: { Map: GMap, Marker, Point, InfoWindow, LatLngBounds, marker: markerLibrary } };
    vm.runInContext(router.FRAME_SCRIPT, vm.createContext({ window, document, google, encodeURIComponent, JSON, Array }));
    window.initMemberMap();
    const send = (data, { origin = ORIGIN, source = parent } = {}) => onMessage({ data, origin, source });
    return { posted, log, markers, send };
  }

  test('the church buildings get pins of their own, framed with the homes', () => {
    const f = runFrame({ places: PLACES });
    expect(f.log).toEqual([['fit', 4]]);
    const [harvest, sanderson] = f.markers;
    expect(harvest).toMatchObject({ title: 'Harvest building', zIndex: 1000 });
    expect(harvest.icon).toMatchObject({ fillColor: '#1e3a5f', anchor: { x: 12, y: 24 } });
    expect(sanderson.icon.fillColor).toBe('#b7791f');
    expect(f.markers[2].icon).toBeUndefined();
    const posted = f.posted.length;
    sanderson.onClick();
    expect(f.log.at(-1)).toEqual(['open', 'New building']);
    expect(f.posted.length).toBe(posted);                     // not a household
  });

  test('the tab can open a church building, and the search never hides one', () => {
    const f = runFrame({ places: PLACES });
    f.send({ type: 'member-map:focus', key: 'church:harvest' });
    expect(f.log.slice(-3)).toEqual([['pan', { lat: 5, lng: 6 }], ['zoom', 15], ['open', 'Harvest building']]);
    f.send({ type: 'member-map:filter', keys: ['b'] });
    expect(f.markers.map(m => !!m.map)).toEqual([true, true, false, true]);
    expect(f.log.slice(-2)).toEqual([['center', { lat: 3, lng: 4 }], ['zoom', 15]]);
    f.send({ type: 'member-map:focus', key: 'church:sanderson' });
    expect(f.log.at(-1)).toEqual(['open', 'New building']);
    f.send({ type: 'member-map:filter', keys: null });
    expect(f.log.at(-1)).toEqual(['fit', 4]);
    f.send({ type: 'member-map:focus', key: '__proto__' });
    expect(f.log.at(-1)).toEqual(['fit', 4]);
  });

  test('with a Map ID the church pins are coloured pins, or plain ones on older Google', () => {
    const f = runFrame({ places: PLACES, mapId: 'map-1', advanced: true, pinElement: true });
    expect(f.markers[0].content.pin).toMatchObject({ background: '#1e3a5f', glyphColor: '#ffffff' });
    expect(f.markers[1].content.pin.background).toBe('#b7791f');
    const g = runFrame({ places: PLACES, mapId: 'map-1', advanced: true });
    expect(g.markers[0].content).toBeUndefined();
    expect(g.markers[0]).toMatchObject({ title: 'Harvest building' });
  });

  test('says it is ready, fits every pin, and tells the tab which pin was clicked', () => {
    const f = runFrame();
    expect(f.posted).toEqual([{ message: { type: 'member-map:ready' }, origin: ORIGIN }]);
    expect(f.log).toEqual([['fit', 2]]);
    f.markers[1].onClick();
    expect(f.log.at(-1)).toEqual(['open', 'Lee']);
    expect(f.posted.at(-1).message).toEqual({ type: 'member-map:selected', key: 'b' });
  });

  test('opens a household the tab asks for, closer in only when it has to', () => {
    const f = runFrame();
    f.send({ type: 'member-map:focus', key: 'a' });
    expect(f.log.slice(-3)).toEqual([['pan', { lat: 1, lng: 2 }], ['zoom', 15], ['open', 'Harris']]);
    f.send({ type: 'member-map:focus', key: 'b' });
    expect(f.log.slice(-2)).toEqual([['pan', { lat: 3, lng: 4 }], ['open', 'Lee']]);
  });

  test('shows only the pins the tab is searching for, and all of them again after', () => {
    const f = runFrame();
    f.send({ type: 'member-map:filter', keys: ['a'] });
    expect(f.markers.map(m => !!m.map)).toEqual([true, false]);
    expect(f.log.slice(-3)).toEqual([['close'], ['center', { lat: 1, lng: 2 }], ['zoom', 15]]);
    const before = f.log.length;
    f.send({ type: 'member-map:focus', key: 'b' });          // hidden: left alone
    expect(f.log.length).toBe(before);
    f.send({ type: 'member-map:filter', keys: [] });
    expect(f.markers.map(m => !!m.map)).toEqual([false, false]);
    expect(f.log.at(-1)).toEqual(['close']);
    f.send({ type: 'member-map:filter', keys: null });
    expect(f.markers.map(m => !!m.map)).toEqual([true, true]);
    expect(f.log.at(-1)).toEqual(['fit', 2]);
  });

  test('the newer pins are hidden through their map too', () => {
    const f = runFrame({ mapId: 'map-1', advanced: true });
    f.send({ type: 'member-map:filter', keys: ['b'] });
    expect(f.markers.map(m => !!m.map)).toEqual([false, true]);
  });

  test('ignores other sites, other windows, and anything it does not know', () => {
    const f = runFrame();
    const before = f.log.length;
    f.send({ type: 'member-map:focus', key: 'a' }, { origin: 'https://elsewhere.example' });
    f.send({ type: 'member-map:focus', key: 'a' }, { source: {} });
    f.send(null);
    f.send({ type: 'member-map:focus', key: 'nobody' });
    f.send({ type: 'something-else' });
    expect(f.log.length).toBe(before);
  });

  test('opened on its own, it tells nobody', () => {
    const f = runFrame({ framed: false, pins: [] });
    expect(f.posted).toEqual([]);
    expect(f.log).toEqual([]);
  });
});
