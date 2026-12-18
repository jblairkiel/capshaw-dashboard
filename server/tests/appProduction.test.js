// server/app.js in production: the built client is served for the privacy
// policy, the terms, and every page address the React app owns, while /api
// keeps answering as the API. The client build is not part of a test run, so
// res.sendFile is caught and asked which file it would have sent.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const path = require('path');
const request = require('supertest');

const ORIGINAL_ENV = { ...process.env };
const clientDist = path.resolve(__dirname, '../../client/dist');

let sent;
let app;
beforeEach(() => {
  sent = [];
  process.env = { ...ORIGINAL_ENV, NODE_ENV: 'production', SESSION_SECRET: 'a-real-secret', TRUST_PROXY: '' };
  jest.isolateModules(() => {
    // The app's own copy of Express, so the catch is on the response it uses.
    const express = require('express');
    jest.spyOn(express.response, 'sendFile').mockImplementation(function (file) {
      sent.push(file);
      this.type('html').send(`<!-- ${path.basename(file)} -->`);
    });
    const { createApp } = require('../app');
    app = createApp();
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env = { ...ORIGINAL_ENV };
});

test('the privacy policy and the terms are served from the client build at their short addresses', async () => {
  const privacy = await request(app).get('/privacy');
  expect(privacy.status).toBe(200);
  expect(privacy.text).toBe('<!-- privacy.html -->');
  const terms = await request(app).get('/terms');
  expect(terms.text).toBe('<!-- terms.html -->');
  expect(sent).toEqual([path.join(clientDist, 'privacy.html'), path.join(clientDist, 'terms.html')]);
});

// "/" itself is left out: once the client has been built, express.static
// answers it with the real index.html before this catch-all is reached, so
// the result would depend on whether a build ran before the tests.
test('any other page address is handed to the React app', async () => {
  for (const url of ['/upcoming', '/groups/12', '/how-it-works?section=admin']) {
    const res = await request(app).get(url);
    expect(res.status).toBe(200);
    expect(res.text).toBe('<!-- index.html -->');
  }
  expect(new Set(sent)).toEqual(new Set([path.join(clientDist, 'index.html')]));
});

test('/api is still the API: the health check answers in JSON, and the rest asks for a sign-in', async () => {
  const health = await request(app).get('/api/health');
  expect(health.status).toBe(200);
  expect(health.body.status).toBe('ok');
  const gated = await request(app).get('/api/admin/overview');
  expect(gated.status).toBe(401);
  expect(sent).toEqual([]);
});

test('the page addresses are rate limited like the API, with the standard headers', async () => {
  const res = await request(app).get('/privacy');
  expect(res.headers['ratelimit-limit']).toBe('3000');
  expect(res.headers['ratelimit-policy']).toBe('3000;w=900');
});

test('only the production site is allowed as a cross-origin caller', async () => {
  const ok = await request(app).get('/api/health').set('Origin', 'https://capshaw.jblairkiel.com');
  expect(ok.headers['access-control-allow-origin']).toBe('https://capshaw.jblairkiel.com');
  expect(ok.headers['access-control-allow-credentials']).toBe('true');
  const dev = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
  expect(dev.headers['access-control-allow-origin']).toBeUndefined();
});

test('one proxy hop is trusted, so the visitor\'s own address is the one seen', () => {
  expect(app.get('trust proxy')).toBe(1);
});

// The built scripts and styles have content fingerprints in their names
// (client/vite.config.js), so they may be kept for a year; a missing one is a
// 404, never the portal's page, so a stale tab's page file fails cleanly.
describe('the built scripts and styles', () => {
  const fs = require('fs');
  const assetsDir = path.join(clientDist, 'assets');
  const name = `cache-test-${process.pid}.js`;
  const file = path.join(assetsDir, name);
  let madeDirs = [];

  beforeAll(() => {
    for (const dir of [clientDist, assetsDir]) {
      if (!fs.existsSync(dir)) { fs.mkdirSync(dir); madeDirs.push(dir); }
    }
    fs.writeFileSync(file, 'export default 1;\n');
  });

  afterAll(() => {
    fs.rmSync(file, { force: true });
    for (const dir of madeDirs.reverse()) fs.rmdirSync(dir);
  });

  test('are served with a year-long, unchanging cache', async () => {
    const res = await request(app).get(`/assets/${name}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/javascript/);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  test('a name that is not there is a 404, not the portal page', async () => {
    const res = await request(app).get('/assets/UpcomingServiceView-gone1234.js');
    expect(res.status).toBe(404);
    expect(res.text).not.toBe('<!-- index.html -->');
    expect(sent).toEqual([]);
  });

  test('are rate limited like every other static file', async () => {
    const res = await request(app).get(`/assets/${name}`);
    expect(res.headers['ratelimit-limit']).toBe('3000');
  });
});
