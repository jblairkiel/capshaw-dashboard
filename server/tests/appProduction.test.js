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
