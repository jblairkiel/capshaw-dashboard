// The Capshaw_Members welcome page (routes/guestWifi.js) and the call that lets a
// guest's device on (lib/guestWifi.js). UniFi itself is never reached: fetch
// is replaced with a stand-in that answers like the Integration API.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');

const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_FETCH = globalThis.fetch;
const ORIGIN = 'http://localhost:5173';

beforeAll(() => {
  require('../app');
}, 60000);

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  globalThis.fetch = ORIGINAL_FETCH;
  jest.resetModules();
});

function buildApp(env = {}) {
  process.env = { ...ORIGINAL_ENV, NODE_ENV: 'test', ...env };
  jest.resetModules();
  const { createApp } = require('../app');
  return createApp();
}

const CONFIGURED = {
  UNIFI_API_BASE: 'https://console.example/proxy/network/integration/',
  UNIFI_API_KEY: 'test-key',
  UNIFI_SITE_ID: 'site-1',
};

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

// Answers the client lookup with one client, and the action with success.
function fakeUnifi({ clients = [{ id: 'client-9', macAddress: 'aa:bb:cc:dd:ee:ff' }], actionStatus = 200 } = {}) {
  const calls = [];
  const fetch = jest.fn(async (url, opts = {}) => {
    calls.push({ url, ...opts });
    if (url.includes('/clients?filter=')) return jsonResponse(200, { data: clients });
    if (url.endsWith('/actions')) return jsonResponse(actionStatus, {});
    if (url.endsWith('/v1/sites')) return jsonResponse(200, { data: [{ id: 'only-site' }] });
    return jsonResponse(404, {});
  });
  return { fetch, calls };
}

describe('the welcome page', () => {
  test('shows the Philippians 4:8 line and the network joined to anyone, signed in or not', async () => {
    const app = buildApp();
    const res = await request(app).get('/guest/s/default/?id=AA-BB-CC-DD-EE-FF&ap=11:22:33:44:55:66&ssid=Capshaw_Members');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/html/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text).toContain('Whatsoever things are pure, lovely and of good report');
    expect(res.text).toContain('Philippians 4:8');
    expect(res.text).toContain('Joined: <b>Capshaw_Members</b>');
    expect(res.text).toContain('name="ssid" value="Capshaw_Members"');
    expect(res.text).toContain('I agree to use this network kindly.');
    // The MAC rides along in the form, normalised.
    expect(res.text).toContain('name="id" value="aa:bb:cc:dd:ee:ff"');
  });

  test('drops an id that is not a device address rather than echoing it', async () => {
    const app = buildApp();
    const res = await request(app).get('/guest?id=%22%3E%3Cscript%3Ealert(1)%3C/script%3E');

    expect(res.status).toBe(200);
    expect(res.text).not.toContain('<script>');
    expect(res.text).toContain('name="id" value=""');
  });

  test('escapes the network name and falls back when it is not one', async () => {
    const app = buildApp();
    const escaped = await request(app).get('/guest?ssid=%3Cb%3Ehi%3C/b%3E');
    expect(escaped.text).toContain('Joined: <b>&lt;b&gt;hi&lt;/b&gt;</b>');
    const tooLong = await request(app).get(`/guest?ssid=${'x'.repeat(40)}`);
    expect(tooLong.text).toContain('Joined: <b>Capshaw_Members</b>');
  });
});

describe('connecting', () => {
  test('lets the device on through the Integration API and says so', async () => {
    const { fetch, calls } = fakeUnifi();
    globalThis.fetch = fetch;
    const app = buildApp(CONFIGURED);

    const res = await request(app)
      .post('/guest/connect')
      .set('Origin', ORIGIN)
      .type('form')
      .send({ id: 'AA:BB:CC:DD:EE:FF', agree: 'yes' });

    expect(res.status).toBe(200);
    expect(res.text).toContain('connected');
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe(
      "https://console.example/proxy/network/integration/v1/sites/site-1/clients?filter=" +
      encodeURIComponent("macAddress.eq('aa:bb:cc:dd:ee:ff')")
    );
    expect(calls[0].headers['X-API-KEY']).toBe('test-key');
    expect(calls[1].url).toBe('https://console.example/proxy/network/integration/v1/sites/site-1/clients/client-9/actions');
    expect(calls[1].method).toBe('POST');
    // 60 days by default, so a regular sees the page about every two months.
    expect(JSON.parse(calls[1].body)).toEqual({ action: 'AUTHORIZE_GUEST_ACCESS', timeLimitMinutes: 86400 });
  });

  test('UNIFI_GUEST_MINUTES overrides the time limit, and the site is found when there is only one', async () => {
    const { fetch, calls } = fakeUnifi();
    globalThis.fetch = fetch;
    const app = buildApp({ ...CONFIGURED, UNIFI_SITE_ID: '', UNIFI_GUEST_MINUTES: '480' });

    const res = await request(app)
      .post('/guest/connect')
      .set('Origin', ORIGIN)
      .type('form')
      .send({ id: 'aabbccddeeff', agree: 'yes' });

    expect(res.status).toBe(200);
    expect(calls[0].url).toBe('https://console.example/proxy/network/integration/v1/sites');
    expect(calls[1].url).toContain('/v1/sites/only-site/clients?filter=');
    expect(JSON.parse(calls[2].body)).toEqual({ action: 'AUTHORIZE_GUEST_ACCESS', timeLimitMinutes: 480 });
  });

  test('asks again if the box is not ticked, and calls nobody', async () => {
    const { fetch } = fakeUnifi();
    globalThis.fetch = fetch;
    const app = buildApp(CONFIGURED);

    const res = await request(app)
      .post('/guest/connect')
      .set('Origin', ORIGIN)
      .type('form')
      .send({ id: 'aa:bb:cc:dd:ee:ff' });

    expect(res.status).toBe(400);
    expect(res.text).toContain('Please tick the box');
    expect(fetch).not.toHaveBeenCalled();
  });

  test('says sign-in is not switched on when the console is not configured', async () => {
    const { fetch } = fakeUnifi();
    globalThis.fetch = fetch;
    const app = buildApp({ UNIFI_API_BASE: '', UNIFI_API_KEY: '' });

    const res = await request(app)
      .post('/guest/connect')
      .set('Origin', ORIGIN)
      .type('form')
      .send({ id: 'aa:bb:cc:dd:ee:ff', agree: 'yes' });

    expect(res.status).toBe(503);
    expect(res.text).toContain('not switched on yet');
    expect(fetch).not.toHaveBeenCalled();
  });

  test('shows a gentle error when UniFi refuses, and does not claim success', async () => {
    const { fetch } = fakeUnifi({ actionStatus: 500 });
    globalThis.fetch = fetch;
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const app = buildApp(CONFIGURED);

    const res = await request(app)
      .post('/guest/connect')
      .set('Origin', ORIGIN)
      .type('form')
      .send({ id: 'aa:bb:cc:dd:ee:ff', agree: 'yes' });

    expect(res.status).toBe(502);
    expect(res.text).toContain('Something went wrong');
    expect(res.text).not.toContain('connected.');
    console.warn.mockRestore();
  });

  test('reports a device the console cannot see', async () => {
    const { fetch } = fakeUnifi({ clients: [] });
    globalThis.fetch = fetch;
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const app = buildApp(CONFIGURED);

    const res = await request(app)
      .post('/guest/connect')
      .set('Origin', ORIGIN)
      .type('form')
      .send({ id: 'aa:bb:cc:dd:ee:ff', agree: 'yes' });

    expect(res.status).toBe(502);
    expect(fetch).toHaveBeenCalledTimes(1);
    console.warn.mockRestore();
  });

  test('refuses a post from another site', async () => {
    const { fetch } = fakeUnifi();
    globalThis.fetch = fetch;
    const app = buildApp(CONFIGURED);

    const res = await request(app)
      .post('/guest/connect')
      .set('Origin', 'https://evil.example')
      .type('form')
      .send({ id: 'aa:bb:cc:dd:ee:ff', agree: 'yes' });

    expect(res.status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('normaliseMac', () => {
  const { normaliseMac } = require('../lib/guestWifi');

  test.each([
    ['AA:BB:CC:DD:EE:FF', 'aa:bb:cc:dd:ee:ff'],
    ['aa-bb-cc-dd-ee-ff', 'aa:bb:cc:dd:ee:ff'],
    ['aabbccddeeff', 'aa:bb:cc:dd:ee:ff'],
  ])('%s → %s', (input, expected) => {
    expect(normaliseMac(input)).toBe(expected);
  });

  test.each([[''], ['not-a-mac'], ['aa:bb:cc:dd:ee'], [undefined], ["aa:bb:cc:dd:ee:ff')"]])('rejects %p', (input) => {
    expect(normaliseMac(input)).toBeNull();
  });
});
