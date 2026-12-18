// More of the Emails page: the "other" tab, messages that fit no catalogue
// entry, a message with no body, and what "send now" says when it fails.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const mailer  = require('../mail/mailer');
const router  = require('../routes/emails');

function buildApp(user, r = router) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/emails', r);
  return app;
}

const ADMIN = { id: 1, name: 'Ada', role: 'admin' };
const ORIGINAL_ENV = { ...process.env };

function queue(context, { subject = 'Hello', status = 'pending', body = 'Body' } = {}) {
  return db.prepare('INSERT INTO mail_outbox (to_email, subject, body, context, status) VALUES (?, ?, ?, ?, ?)')
    .run('ray@example.com', subject, body, context, status).lastInsertRowid;
}

beforeEach(() => {
  db.prepare('DELETE FROM mail_outbox').run();
  db.prepare('DELETE FROM action_log').run();
  db.prepare('DELETE FROM users').run();
  db.prepare("INSERT INTO users (id, provider, provider_id, email, name, role) VALUES (1, 'google', 'ada', 'ada@example.com', 'Ada', 'admin')").run();
  process.env = { ...ORIGINAL_ENV };
  delete process.env.SMTP_HOST;
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => { process.env = ORIGINAL_ENV; });

describe('the catalogue', () => {
  test('says nothing is redirected when mail goes to its real recipients', async () => {
    process.env.MAIL_REDIRECT_TO = '';
    const res = await request(buildApp(ADMIN)).get('/api/emails/catalog');
    expect(res.body.redirect).toBeNull();
  });

  test('an entry with no stats yet reports zeros and no last date', async () => {
    const res = await request(buildApp(ADMIN)).get('/api/emails/catalog');
    const first = res.body.categories[0].emails[0];
    expect(first).toMatchObject({ sent30: 0, pending: 0, failed: 0, last: null });
    expect(res.body.uncategorised).toBe(0);
  });

  test('a tab with no emails in it matches nothing rather than everything', async () => {
    let isolated;
    jest.isolateModules(() => {
      const real = jest.requireActual('../mail/catalog');
      jest.doMock('../mail/catalog', () => ({
        ...real,
        CATEGORIES: [...real.CATEGORIES, { id: 'empty', label: 'Empty' }],
      }));
      jest.doMock('../db', () => db);
      isolated = require('../routes/emails');
    });
    queue('account:verify', { subject: 'Confirm' });
    const app = buildApp(ADMIN, isolated);
    const catalog = await request(app).get('/api/emails/catalog');
    expect(catalog.body.categories.find(c => c.id === 'empty').emails).toEqual([]);
    const res = await request(app).get('/api/emails/history?category=empty');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 0, messages: [] });
  });
});

describe('history', () => {
  test('the "other" tab holds only what fits no catalogue entry, labelled Other', async () => {
    queue('account:verify', { subject: 'Confirm' });
    queue('something:brand-new', { subject: 'Mystery' });
    const res = await request(buildApp(ADMIN)).get('/api/emails/history?category=other');
    expect(res.body.messages).toHaveLength(1);
    expect(res.body.messages[0]).toMatchObject({ subject: 'Mystery', emailId: null, emailName: 'Other', category: 'other' });
  });

  test('a blank search is ignored and a bad page number means page 1', async () => {
    queue('account:verify', { subject: 'One' });
    const res = await request(buildApp(ADMIN)).get('/api/emails/history?q=%20%20&page=zero');
    expect(res.body).toMatchObject({ total: 1, page: 1 });
  });

  test('opening an uncategorised message with no body', async () => {
    const id = db.prepare('INSERT INTO mail_outbox (to_email, subject, body, context, status) VALUES (?, ?, ?, ?, ?)')
      .run('ray@example.com', 'Bare', '', '', 'pending').lastInsertRowid;
    const res = await request(buildApp(ADMIN)).get(`/api/emails/history/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.message).toMatchObject({ subject: 'Bare', body: '', emailId: null, emailName: 'Other', category: 'other' });
    expect(res.body.message).not.toHaveProperty('context');
  });
});

describe('sending now', () => {
  test('a result without counts is logged as 0 sent, 0 failed', async () => {
    jest.spyOn(mailer, 'drainOutbox').mockResolvedValue({ skipped: 3 });
    const res = await request(buildApp(ADMIN)).post('/api/emails/send-now');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, skipped: 3 });
    expect(mailer.drainOutbox).toHaveBeenCalledWith({ limit: 50 });
    expect(db.prepare("SELECT summary FROM action_log WHERE entity = 'outbox'").get().summary)
      .toBe('Sent the waiting email queue (0 sent, 0 failed)');
  });

  test('a mail server failure is a 500 carrying its message, and nothing is logged', async () => {
    jest.spyOn(mailer, 'drainOutbox').mockRejectedValue(new Error('SMTP down'));
    const res = await request(buildApp(ADMIN)).post('/api/emails/send-now');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, error: 'SMTP down' });
    expect(db.prepare("SELECT COUNT(*) AS n FROM action_log WHERE entity = 'outbox'").get().n).toBe(0);
  });
});
