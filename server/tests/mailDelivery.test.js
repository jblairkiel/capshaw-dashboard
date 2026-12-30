// The part of the mailer that actually talks to an SMTP server: how the
// transport is built from the environment, and what draining the outbox does
// to each row it tries. nodemailer is mocked, so nothing leaves the process.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());
jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const db         = require('../db');
const nodemailer = require('nodemailer');
const mailer     = require('../mail/mailer');

const ORIGINAL_ENV = { ...process.env };

let sendMail;

function outbox() {
  return db.prepare('SELECT * FROM mail_outbox ORDER BY id').all();
}

function queue(overrides = {}) {
  return db.prepare(`
    INSERT INTO mail_outbox (to_email, to_name, intended_for, subject, body, context, status, attempts)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    overrides.to_email     ?? 'ray@example.com',
    overrides.to_name      ?? 'Ray Harris',
    overrides.intended_for ?? '',
    overrides.subject      ?? 'Sunday roster',
    overrides.body         ?? 'You are leading singing.',
    overrides.context      ?? 'workflow:1',
    overrides.status       ?? 'pending',
    overrides.attempts     ?? 0,
  ).lastInsertRowid;
}

beforeEach(() => {
  db.prepare('DELETE FROM mail_outbox').run();
  jest.clearAllMocks();
  mailer.resetTransport();

  process.env = { ...ORIGINAL_ENV, SMTP_HOST: 'smtp.example.com', SMTP_PORT: '587' };
  delete process.env.MAIL_REDIRECT_TO;

  sendMail = jest.fn().mockResolvedValue({ messageId: 'abc' });
  nodemailer.createTransport.mockReturnValue({ sendMail });
});

afterEach(() => { mailer.resetTransport(); });
afterAll(() => { process.env = ORIGINAL_ENV; });

// ─── Building the transport ───────────────────────────────────────────────────

describe('the SMTP transport', () => {
  test('is built from the configured host and port', async () => {
    process.env.SMTP_USER = 'postmaster@example.com';
    process.env.SMTP_PASS = 'hunter2';
    queue();

    await mailer.drainOutbox();
    expect(nodemailer.createTransport).toHaveBeenCalledWith({
      host: 'smtp.example.com', port: 587, secure: false,
      auth: { user: 'postmaster@example.com', pass: 'hunter2' },
    });
  });

  test('uses an implicit TLS connection on port 465', async () => {
    process.env.SMTP_PORT = '465';
    queue();

    await mailer.drainOutbox();
    expect(nodemailer.createTransport).toHaveBeenCalledWith(expect.objectContaining({ port: 465, secure: true }));
  });

  test('connects anonymously when no user is configured', async () => {
    queue();
    await mailer.drainOutbox();
    expect(nodemailer.createTransport).toHaveBeenCalledWith(expect.objectContaining({ auth: undefined }));
  });

  test('is built once and reused across drains', async () => {
    queue(); await mailer.drainOutbox();
    queue(); await mailer.drainOutbox();
    expect(nodemailer.createTransport).toHaveBeenCalledTimes(1);
  });

  test('resetTransport makes the next drain pick up a changed configuration', async () => {
    queue(); await mailer.drainOutbox();

    mailer.resetTransport();
    process.env.SMTP_HOST = 'smtp2.example.com';
    queue(); await mailer.drainOutbox();

    expect(nodemailer.createTransport).toHaveBeenCalledTimes(2);
    expect(nodemailer.createTransport).toHaveBeenLastCalledWith(
      expect.objectContaining({ host: 'smtp2.example.com' })
    );
  });
});

// ─── Draining ─────────────────────────────────────────────────────────────────

describe('drainOutbox', () => {
  test('an empty outbox does no work and builds no transport', async () => {
    expect(await mailer.drainOutbox()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  test('sends a pending message and marks it sent', async () => {
    const id = queue();

    expect(await mailer.drainOutbox()).toEqual({ sent: 1, failed: 0, skipped: 0 });
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'ray@example.com', subject: 'Sunday roster', text: 'You are leading singing.',
    }));

    const row = db.prepare('SELECT * FROM mail_outbox WHERE id = ?').get(id);
    expect(row).toMatchObject({ status: 'sent', attempts: 1 });
    expect(row.sent_at).toBeTruthy();
  });

  test('sends from the configured address', async () => {
    process.env.MAIL_FROM = 'Capshaw <office@example.org>';
    queue();
    await mailer.drainOutbox();
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ from: 'Capshaw <office@example.org>' }));
  });

  test('records who a redirected message was really for', async () => {
    queue({ to_email: 'tester@example.com', intended_for: 'ray@example.com' });
    await mailer.drainOutbox();
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'tester@example.com', headers: { 'X-Intended-For': 'ray@example.com' },
    }));
  });

  test('adds no header when a message goes to its real recipient', async () => {
    queue();
    await mailer.drainOutbox();
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ headers: undefined }));
  });

  test('leaves everything pending when no SMTP host is configured', async () => {
    delete process.env.SMTP_HOST;
    mailer.resetTransport();
    const id = queue();

    // Rows stay pending rather than being marked sent, so nothing is lost and
    // they go out once mail is configured.
    expect(await mailer.drainOutbox()).toEqual({ sent: 0, failed: 0, skipped: 1 });
    expect(db.prepare('SELECT status FROM mail_outbox WHERE id = ?').get(id).status).toBe('pending');
    expect(sendMail).not.toHaveBeenCalled();
  });

  test('sends several messages in the order they were queued', async () => {
    queue({ subject: 'First' });
    queue({ subject: 'Second' });

    expect(await mailer.drainOutbox()).toMatchObject({ sent: 2 });
    expect(sendMail.mock.calls.map(([m]) => m.subject)).toEqual(['First', 'Second']);
  });

  test('takes at most the requested number at a time', async () => {
    queue(); queue(); queue();
    expect(await mailer.drainOutbox({ limit: 2 })).toMatchObject({ sent: 2 });
    expect(outbox().filter(r => r.status === 'pending')).toHaveLength(1);
  });

  test('ignores messages that are already sent or given up on', async () => {
    queue({ status: 'sent' });
    queue({ status: 'failed' });

    expect(await mailer.drainOutbox()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(sendMail).not.toHaveBeenCalled();
  });

  test('a failure is recorded against the row and retried next time', async () => {
    const id = queue();
    sendMail.mockRejectedValue(new Error('mailbox unavailable'));

    expect(await mailer.drainOutbox()).toEqual({ sent: 0, failed: 1, skipped: 0 });
    expect(db.prepare('SELECT * FROM mail_outbox WHERE id = ?').get(id))
      .toMatchObject({ status: 'pending', attempts: 1, error: 'mailbox unavailable' });
  });

  test('a message is given up on after the attempt limit', async () => {
    const id = queue({ attempts: mailer.MAX_ATTEMPTS - 1 });
    sendMail.mockRejectedValue(new Error('mailbox unavailable'));

    await mailer.drainOutbox();
    expect(db.prepare('SELECT * FROM mail_outbox WHERE id = ?').get(id))
      .toMatchObject({ status: 'failed', attempts: mailer.MAX_ATTEMPTS });
  });

  test('a message that has already been given up on is not tried again', async () => {
    queue({ attempts: mailer.MAX_ATTEMPTS });
    expect(await mailer.drainOutbox()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(sendMail).not.toHaveBeenCalled();
  });

  test('a long error message is truncated rather than stored whole', async () => {
    const id = queue();
    sendMail.mockRejectedValue(new Error('x'.repeat(900)));

    await mailer.drainOutbox();
    expect(db.prepare('SELECT error FROM mail_outbox WHERE id = ?').get(id).error).toHaveLength(500);
  });

  test('one failure does not stop the messages behind it', async () => {
    queue({ subject: 'Fails' });
    queue({ subject: 'Succeeds' });
    sendMail
      .mockRejectedValueOnce(new Error('greylisted'))
      .mockResolvedValueOnce({ messageId: 'ok' });

    expect(await mailer.drainOutbox()).toEqual({ sent: 1, failed: 1, skipped: 0 });
    expect(outbox().map(r => r.status)).toEqual(['pending', 'sent']);
  });
});

// ─── send ─────────────────────────────────────────────────────────────────────

describe('send', () => {
  test('queues the message and delivers it without the caller waiting', async () => {
    const rows = mailer.send({
      to: { name: 'Ray Harris', email: 'ray@example.com' },
      subject: 'Sunday roster', body: 'You are leading singing.', context: 'workflow:1',
    });

    expect(rows).toHaveLength(1);
    // The row exists the moment send returns; delivery happens after
    expect(outbox()).toHaveLength(1);

    await new Promise(process.nextTick);
    expect(sendMail).toHaveBeenCalled();
    expect(db.prepare('SELECT status FROM mail_outbox').get().status).toBe('sent');
  });

  test('a message with no reachable recipient queues nothing and sends nothing', async () => {
    expect(mailer.send({ to: [{ name: 'Jo Harris', email: '' }], subject: 'Hi', body: '' })).toEqual([]);
    await new Promise(process.nextTick);
    expect(outbox()).toEqual([]);
    expect(sendMail).not.toHaveBeenCalled();
  });

  test('a delivery failure does not surface as a rejected promise to the caller', async () => {
    sendMail.mockRejectedValue(new Error('connection refused'));

    expect(() => mailer.send({
      to: { name: 'Ray Harris', email: 'ray@example.com' }, subject: 'Hi', body: '',
    })).not.toThrow();

    await new Promise(process.nextTick);
    await new Promise(process.nextTick);
    expect(db.prepare('SELECT status, attempts FROM mail_outbox').get())
      .toMatchObject({ status: 'pending', attempts: 1 });
  });
});

// ─── Attachments ──────────────────────────────────────────────────────────────

describe('attachments', () => {
  const fs = require('fs');
  const path = require('path');
  const pdf = Buffer.from('%PDF-1.4 sample newsletter');

  test('a file is stored once, by its content, however many messages carry it', () => {
    const a = mailer.saveAttachment({ buffer: pdf, filename: 'Newsletter 2026-09-27.pdf', contentType: 'application/pdf' });
    const b = mailer.saveAttachment({ buffer: pdf, filename: 'Newsletter 2026-09-27.pdf', contentType: 'application/pdf' });
    expect(a).toEqual(b);
    expect(a.file).toMatch(/^[a-f0-9]{64}\.pdf$/);
    expect(a.filename).toBe('Newsletter 2026-09-27.pdf');
    expect(fs.readFileSync(mailer.attachmentPath(a.file))).toEqual(pdf);
  });

  test('queued messages carry the attachment, and it goes out with each one', async () => {
    const attachment = mailer.saveAttachment({ buffer: pdf, filename: 'Newsletter.pdf', contentType: 'application/pdf' });
    mailer.enqueue({
      to: [{ email: 'ray@example.com' }, { email: 'jo@example.com' }],
      subject: 'This week', body: 'Attached.', context: 'bulletin:2026-09-27:announcements', attachments: [attachment],
    });
    expect(JSON.parse(outbox()[0].attachments)).toEqual([attachment]);

    await mailer.drainOutbox();
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(sendMail.mock.calls[0][0].attachments).toEqual([
      { filename: 'Newsletter.pdf', contentType: 'application/pdf', path: mailer.attachmentPath(attachment.file) },
    ]);
  });

  test('a message without attachments sends none', async () => {
    queue();
    await mailer.drainOutbox();
    expect(sendMail.mock.calls[0][0].attachments).toBeUndefined();
  });

  test('a missing file fails the message rather than sending it without', async () => {
    const attachment = mailer.saveAttachment({ buffer: Buffer.from('gone soon'), filename: 'x.pdf', contentType: 'application/pdf' });
    mailer.enqueue({ to: [{ email: 'ray@example.com' }], subject: 's', body: 'b', attachments: [attachment] });
    fs.unlinkSync(mailer.attachmentPath(attachment.file));

    await mailer.drainOutbox();
    expect(sendMail).not.toHaveBeenCalled();
    expect(outbox()[0].error).toMatch(/attachment x\.pdf is missing/);
  });

  test('the stored name can never point outside the attachments folder', () => {
    for (const bad of ['../../server/data/bible_questions.db', '/etc/passwd', 'notahash.pdf', '']) {
      expect(mailer.attachmentPath(bad)).toBeNull();
    }
    const good = 'a'.repeat(64) + '.pdf';
    expect(path.dirname(mailer.attachmentPath(`../../${good}`))).toBe(path.dirname(mailer.attachmentPath(good)));
  });
});

// ─── Each message once ────────────────────────────────────────────────────────
//
// A scheduled job sends to several people in one loop, one mailer.send() per
// person, and each send starts a drain. The mail server takes a moment to
// answer, so those drains overlap. Before rows were claimed, every overlapping
// drain picked up every row still pending: the first person got one copy per
// person on the list.

describe('each message goes out once', () => {
  // Real recipients, so who got what can be told apart.
  beforeEach(() => { process.env.MAIL_REDIRECT_TO = ''; });

  const slowServer = () => {
    sendMail.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ messageId: 'x' }), 5)));
  };
  const settle = () => new Promise(resolve => setTimeout(resolve, 100));

  test('a job sending to four people one at a time mails each of them once', async () => {
    slowServer();
    for (const email of ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com']) {
      mailer.send({ to: [{ email }], subject: 'Records to fill in', body: 'Body' });
    }
    await settle();
    await mailer.drainOutbox();

    expect(sendMail.mock.calls.map(([m]) => m.to).sort()).toEqual(['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com']);
    expect(outbox().every(r => r.status === 'sent' && r.attempts === 1)).toBe(true);
  });

  test('two reports queued back to back send each copy once', async () => {
    slowServer();
    const people = [{ email: 'hayden@example.com' }, { email: 'sam@example.com' }];
    mailer.send({ to: people, subject: 'Weekly Summary', body: 'Body' });
    mailer.send({ to: people, subject: 'Weekly Analytical Report', body: 'Body' });
    await settle();

    expect(sendMail).toHaveBeenCalledTimes(4);
    const sentTo = sendMail.mock.calls.map(([m]) => `${m.to} ${m.subject}`).sort();
    expect(new Set(sentTo).size).toBe(4);
  });

  test('a sweep while a send is under way does not send it again', async () => {
    slowServer();
    queue({ subject: 'One' });
    const first = mailer.drainOutbox();
    const sweep = mailer.drainOutbox();
    await Promise.all([first, sweep]);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  test('a message somebody else has already claimed is left alone', async () => {
    const id = queue();
    // As another process would have done, between our read and our claim.
    sendMail.mockImplementation(async () => ({ messageId: 'x' }));
    db.prepare("UPDATE mail_outbox SET status = 'sending' WHERE id = ?").run(id);
    expect(await mailer.drainOutbox()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(sendMail).not.toHaveBeenCalled();
  });

  test('a message queued while a drain is running still goes out in that drain', async () => {
    slowServer();
    queue({ subject: 'First' });
    const running = mailer.drainOutbox();
    queue({ subject: 'Second' });
    mailer.drainOutbox();
    expect(await running).toMatchObject({ sent: 2 });
    expect(sendMail.mock.calls.map(([m]) => m.subject)).toEqual(['First', 'Second']);
  });

  test('a failed send goes back to pending to be tried again', async () => {
    sendMail.mockRejectedValueOnce(new Error('connection refused'));
    const id = queue();
    await mailer.drainOutbox();
    expect(db.prepare('SELECT status, attempts FROM mail_outbox WHERE id = ?').get(id)).toEqual({ status: 'pending', attempts: 1 });
  });
});

describe('recoverInterrupted', () => {
  test('marks a message left mid-send as failed instead of sending it again', async () => {
    const id = queue({ status: 'sending' });
    const other = queue();
    expect(mailer.recoverInterrupted()).toBe(1);

    const row = db.prepare('SELECT * FROM mail_outbox WHERE id = ?').get(id);
    expect(row.status).toBe('failed');
    expect(row.error).toMatch(/may or may not have gone out/);
    expect(db.prepare('SELECT status FROM mail_outbox WHERE id = ?').get(other).status).toBe('pending');

    await mailer.drainOutbox();
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
});
