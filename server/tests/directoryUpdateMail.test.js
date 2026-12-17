// Member Directory → Data validation → Email members to update
// (mail/directoryUpdate.js and its routes): who it reaches, what it says, that
// test mode still redirects it, and the record of when it last went out.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const db      = require('../db');
const mailer  = require('../mail/mailer');
const update  = require('../mail/directoryUpdate');
const catalog = require('../mail/catalog');
const router  = require('../routes/directoryGrid');

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/directory-grid', router);
  return app;
}

function addPerson(fields) {
  const cols = Object.keys(fields);
  const { lastInsertRowid: id } = db.prepare(
    `INSERT INTO directory (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
  ).run(...cols.map(c => fields[c]));
  return db.prepare('SELECT * FROM directory WHERE id=?').get(id);
}

const outbox = () => db.prepare('SELECT * FROM mail_outbox ORDER BY id').all();

const KEEPER = { id: 1, name: 'Office', role: 'approved', areas: ['directory'] };
const MEMBER = { id: 3, name: 'Member', role: 'approved', areas: [] };

const ORIGINAL_ENV = { ...process.env };
let RAY, JO, SAM, LEE;

beforeEach(() => {
  for (const t of ['mail_outbox', 'action_log', 'directory_update_mails', 'directory_report_waivers',
    'person_dates', 'person_work', 'worship_preferences', 'users', 'directory']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  process.env = { ...ORIGINAL_ENV };
  delete process.env.SMTP_HOST;
  delete process.env.MAIL_REDIRECT_TO;
  mailer.resetTransport();
  jest.spyOn(console, 'log').mockImplementation(() => {});

  // Ray and Jo share an address; Sam has his own; Lee has none.
  RAY = addPerson({ name: 'Ray Harris', email: 'harris@example.com', address: '12 Oak St', gender: 'male', membership: 'member', own_photo: 'r.jpg' });
  JO  = addPerson({ name: 'Jo Harris', email: 'Harris@Example.com', address: '12 Oak St', gender: 'female', own_photo: 'j.jpg' });
  SAM = addPerson({ name: 'Sam Grant', email: 'sam@example.com', phone: '555-0199', gender: 'male' });
  LEE = addPerson({ name: 'Lee Park', phone: '555-0100', gender: 'female' });
  db.prepare('INSERT INTO person_dates (directory_id, birth_month, birth_day) VALUES (?, 3, 14)').run(RAY.id);
  db.prepare("INSERT INTO person_work (directory_id, retired) VALUES (?, 1)").run(RAY.id);
  db.prepare("INSERT INTO users (id, provider, provider_id, name, role) VALUES (1, 'local', '1', 'Office', 'approved')").run();
});

afterEach(() => jest.restoreAllMocks());
afterAll(() => { process.env = ORIGINAL_ENV; });

describe('who it reaches', () => {
  test('everyone with an email, one message per address, and who has none', () => {
    const who = update.audience();
    expect(who.recipients.map(r => r.email)).toEqual(['harris@example.com', 'sam@example.com']);
    expect(who.recipients[0].people.map(p => p.name)).toEqual(['Jo Harris', 'Ray Harris']);
    expect(who.people).toBe(3);
    expect(who.noEmail).toEqual(['Lee Park']);
  });

  test('one report narrows it to the people that report lists', () => {
    const who = update.audience({ report: 'no-birthdate' });
    expect(who.recipients.map(r => r.email)).toEqual(['harris@example.com', 'sam@example.com']);
    expect(who.recipients[0].people.map(p => p.name)).toEqual(['Jo Harris']);
    expect(who.noEmail).toEqual(['Lee Park']);
  });

  test('an unknown report is refused', () => {
    expect(update.audience({ report: 'nope' }).error).toMatch(/no such report/);
    expect(update.preview({ report: 'nope' }).error).toMatch(/no such report/);
  });
});

describe('what it says', () => {
  test('one person: what is missing, in plain words, and the profile link', () => {
    const { subject, body } = update.compose.updateRequest({ people: [{ name: 'Sam Grant', missing: ['no-birthdate', 'no-photo', 'no-work'] }] });
    expect(subject).toBe('Please check your details in the church directory');
    expect(body).toContain('  • your birthday, a photo and your work or school');
    expect(body).not.toContain('Sam Grant:');
    expect(body).toMatch(/My Household & Preferences: http.*page=profile/);
  });

  test('a household names each person; a note and the sender are included', () => {
    const { body } = update.compose.updateRequest({
      people: [{ name: 'Jo Harris', missing: ['no-birthdate', 'no-phone'] }, { name: 'Ray Harris', missing: [] }],
      note: 'New directory in the spring.', from: 'Office',
    });
    expect(body.startsWith('New directory in the spring.\n\n')).toBe(true);
    expect(body).toContain('  • Jo Harris: your birthday and a phone number');
    expect(body).not.toContain('Ray Harris:');
    expect(body).toContain('Thank you,\nOffice');
  });

  test('a missing gender is never asked about, and nothing missing means no list', () => {
    const { body } = update.compose.updateRequest({ people: [{ name: 'Lee Park', missing: ['no-gender'] }] });
    expect(body).not.toMatch(/gender/i);
    expect(body).not.toContain('does not have yet');
  });
});

describe('sending', () => {
  test('queues one message per address, redirected in test mode, and records the send', () => {
    const result = update.sendUpdateRequest({ note: '  Thank you!  ' }, KEEPER);
    expect(result.queued).toBe(2);
    const mail = outbox();
    expect(mail).toHaveLength(2);
    expect(mail.every(m => m.context === `directory-update:${result.send.id}`)).toBe(true);
    // Test mode is the default: the real address is kept, the mail goes to the test address.
    expect(mail.map(m => m.intended_for)).toEqual(['harris@example.com', 'sam@example.com']);
    expect(mail[0].to_name).toBe('Jo Harris and Ray Harris');
    expect(mail[0].body).toContain('[TEST MODE]');
    expect(mail[0].body).toContain('Thank you!\n');
    expect(result.send).toMatchObject({ by: 'Office', addresses: 2, people: 3, noEmail: 1, testMode: true, report: null, note: 'Thank you!' });
    expect(update.lastSend().id).toBe(result.send.id);
    const log = db.prepare('SELECT summary FROM action_log').all().map(r => r.summary);
    expect(log).toEqual(['Emailed everyone in the directory to check their details (2 addresses), in test mode']);
  });

  test('with test mode off it goes to the real addresses', () => {
    process.env.MAIL_REDIRECT_TO = '';
    const result = update.sendUpdateRequest({ report: 'no-phone' }, KEEPER);
    expect(outbox().map(m => m.to_email)).toEqual(['harris@example.com']);
    expect(result.send).toMatchObject({ testMode: false, report: { id: 'no-phone', label: 'No phone' } });
    expect(db.prepare('SELECT summary FROM action_log').get().summary)
      .toBe('Emailed the people on No phone to check their details (1 address)');
  });

  test('refuses a long note, an unknown report, and a list with no addresses', () => {
    expect(update.sendUpdateRequest({ note: 'x'.repeat(1001) }, KEEPER).error).toMatch(/under 1000/);
    expect(update.sendUpdateRequest({ report: 'nope' }, KEEPER).error).toMatch(/no such report/);
    expect(update.sendUpdateRequest({ report: 'no-email' }, KEEPER).error).toMatch(/Nobody/);
    expect(outbox()).toHaveLength(0);
    expect(update.lastSend()).toBeNull();
  });

  test('a send with no user still records it', () => {
    const result = update.sendUpdateRequest({}, null);
    expect(result.send.by).toBe('');
  });

  test('a mail server that will not answer does not stop the send', async () => {
    jest.spyOn(mailer, 'drainOutbox').mockRejectedValue(new Error('down'));
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(update.sendUpdateRequest({}, KEEPER).queued).toBe(2);
    await new Promise(r => setImmediate(r));
    expect(err).toHaveBeenCalledWith('[mail] drain failed:', 'down');
  });
});

describe('the preview', () => {
  test('counts, test mode, the last send and a sample email', () => {
    expect(update.preview()).toMatchObject({ addresses: 2, people: 3, noEmail: 1, noEmailNames: ['Lee Park'], testMode: true, last: null });
    update.sendUpdateRequest({}, KEEPER);
    const p = update.preview();
    expect(p.last).toMatchObject({ by: 'Office', addresses: 2 });
    expect(p.sample.body).toContain('Jo Harris: your birthday');
  });

  test('with nobody to email, the sample is made up', () => {
    db.prepare('UPDATE directory SET email = NULL').run();
    const p = update.preview();
    expect(p.addresses).toBe(0);
    expect(p.sample.body).toContain('your birthday');
  });

  test('a send on a report that was since taken away keeps its id as the label', () => {
    db.prepare("INSERT INTO directory_update_mails (report, addresses) VALUES ('old-report', 3)").run();
    expect(update.lastSend().report).toEqual({ id: 'old-report', label: 'old-report' });
  });
});

describe('the routes', () => {
  test('only the directory role may preview or send', async () => {
    const app = buildApp(MEMBER);
    expect((await request(app).get('/api/directory-grid/update-email')).status).toBe(403);
    expect((await request(app).post('/api/directory-grid/update-email').send({})).status).toBe(403);
    expect(outbox()).toHaveLength(0);
  });

  test('preview, send, and the grid then shows when it last went out', async () => {
    const app = buildApp(KEEPER);
    const before = await request(app).get('/api/directory-grid');
    expect(before.body.lastUpdateEmail).toBeNull();

    const preview = await request(app).get('/api/directory-grid/update-email?report=no-birthdate');
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ success: true, addresses: 2 });

    const sent = await request(app).post('/api/directory-grid/update-email').send({ report: 'no-birthdate', note: 'Hi' });
    expect(sent.status).toBe(200);
    expect(sent.body.send).toMatchObject({ report: { id: 'no-birthdate' }, addresses: 2 });

    const after = await request(app).get('/api/directory-grid');
    expect(after.body.lastUpdateEmail.id).toBe(sent.body.send.id);
  });

  test('refusals come back as 400', async () => {
    const app = buildApp(KEEPER);
    expect((await request(app).get('/api/directory-grid/update-email?report=nope')).status).toBe(400);
    const res = await request(app).post('/api/directory-grid/update-email').send({ report: 'no-email' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Nobody/);
    expect((await request(app).post('/api/directory-grid/update-email')).status).toBe(400);
  });
});

test('the Emails page knows this email', () => {
  update.sendUpdateRequest({}, KEEPER);
  const context = outbox()[0].context;
  expect(catalog.emailFor(context).id).toBe('directory-update');
});
