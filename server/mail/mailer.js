// ─── Outgoing mail ────────────────────────────────────────────────────────────
// Messages are queued in mail_outbox and sent from there, so a slow or
// unreachable mail server never blocks the request that caused it, and there
// is always a record of what the site tried to send.
//
// While MAIL_REDIRECT_TO is set, every message is delivered to that one
// address instead of its real recipient, with the intended recipient kept on
// the row and written into the body. That is deliberately the default: it
// means a mistake in a workflow, a group, or a test cannot mail the
// congregation. Clearing MAIL_REDIRECT_TO is the single, explicit step that
// makes this site able to write to everybody for real.
//
// In between, an admin can let particular roles or people through to their
// own address while everyone else stays redirected (./delivery.js, set on
// Admin → Email Delivery). Nothing let through means everybody redirected.
//
// Mail about a person's own account — confirming their address, resetting
// their password — is sent with `realRecipient` and always reaches them: a
// confirmation link that lands in somebody else's inbox is no use to anyone,
// and only goes to the address that asked for it.

const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const db     = require('../db');
const paths  = require('../lib/paths');
const delivery = require('./delivery');

const MAX_ATTEMPTS = 3;

function config() {
  return {
    host:       process.env.SMTP_HOST || '',
    port:       Number(process.env.SMTP_PORT || 587),
    user:       process.env.SMTP_USER || '',
    pass:       process.env.SMTP_PASS || '',
    from:       process.env.MAIL_FROM || 'Capshaw Dashboard <noreply@example.invalid>',
    // Default on, not off: real delivery has to be opted into. The default
    // address is one no mail server will deliver to, so a server that has not
    // set MAIL_REDIRECT_TO sends nobody anything. Set it in the server's .env
    // to the inbox that should collect test mail; it stays out of the code
    // because this repository is public.
    redirectTo: process.env.MAIL_REDIRECT_TO ?? 'mail-redirect@example.invalid',
  };
}

function isConfigured() {
  const { host } = config();
  return !!host;
}

// Whether mail is being redirected at all. With everyone let through on
// Admin → Email Delivery it is not — short of anybody kept redirected by name,
// which that page shows.
function isRedirecting() {
  return !!config().redirectTo && !delivery.allOn();
}

// ─── Attachments ──────────────────────────────────────────────────────────────
//
// A file to send is written once, named by its content, and every queued copy
// of the message points at it — a newsletter to a hundred people is one PDF on
// disk, not a hundred. The row keeps the name the recipient sees separately
// from the stored name, which is only ever a hash.

const ATTACHMENT_NAME = /^[a-f0-9]{64}\.[a-z0-9]{1,5}$/;

function saveAttachment({ buffer, filename, contentType }) {
  const ext  = (path.extname(String(filename || '')).slice(1).toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin').slice(0, 5);
  const file = `${crypto.createHash('sha256').update(buffer).digest('hex')}.${ext}`;
  fs.mkdirSync(paths.mailAttachments, { recursive: true });
  const target = path.join(paths.mailAttachments, file);
  if (!fs.existsSync(target)) fs.writeFileSync(target, buffer);
  return { file, filename: path.basename(String(filename || file)), contentType: contentType || 'application/octet-stream' };
}

// Where a stored attachment is, or null for anything that is not a name this
// module wrote — the column is data, and never a way to reach another file.
function attachmentPath(file) {
  const name = path.basename(String(file || ''));
  return ATTACHMENT_NAME.test(name) ? path.join(paths.mailAttachments, name) : null;
}

function attachmentsOf(row) {
  try {
    const list = JSON.parse(row.attachments || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

// ─── Queueing ─────────────────────────────────────────────────────────────────

function validAddress(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email.trim());
}

// Queues one message per recipient. Returns the rows created, so a caller (or
// a test) can see exactly what was queued without touching a mail server.
function enqueue({ to, subject, body, html = '', context = '', attachments = [], realRecipient = false }) {
  const redirectTo = realRecipient ? '' : config().redirectTo;
  const recipients = (Array.isArray(to) ? to : [to]).filter(r => validAddress(r?.email));

  // One row per address, deduped: being in three groups should not mean
  // three copies of the same message.
  const seen = new Set();
  const rows = [];

  const insert = db.prepare(`
    INSERT INTO mail_outbox (to_email, to_name, intended_for, subject, body, html, context, attachments)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const attached = JSON.stringify(attachments.map(({ file, filename, contentType }) => ({ file, filename, contentType })));
  // Read once for the whole message, not once per recipient.
  const allowed = redirectTo ? delivery.rules() : null;

  for (const recipient of recipients) {
    const email = recipient.email.trim().toLowerCase();
    if (seen.has(email)) continue;
    seen.add(email);

    const redirect    = !!redirectTo && !delivery.decide(email, allowed).deliver;
    const deliverTo   = redirect ? redirectTo : email;
    const intendedFor = redirect ? email : '';
    const finalBody   = redirect ? redirectNotice(email, recipient.name) + body : body;
    const finalHtml   = html && redirect ? redirectNoticeHtml(email, recipient.name) + html : html;

    const { lastInsertRowid: id } = insert.run(
      deliverTo, recipient.name || '', intendedFor, subject, finalBody, finalHtml, context, attached
    );
    rows.push(db.prepare('SELECT * FROM mail_outbox WHERE id = ?').get(id));
  }

  return rows;
}

function redirectNotice(email, name) {
  return [
    '[TEST MODE] This message was not sent to its real recipient.',
    `It was addressed to: ${name ? `${name} <${email}>` : email}`,
    'An admin can let people through to their own address on Admin → Email Delivery.',
    '',
    '─────────────────────────────────────────',
    '',
  ].join('\n');
}

function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function redirectNoticeHtml(email, name) {
  const to = escapeHtml(name ? `${name} <${email}>` : email);
  return '<div style="border:1px solid #f59e0b;background:#fffbeb;color:#92400e;padding:8px 12px;margin-bottom:16px;font:13px sans-serif">' +
    `<strong>[TEST MODE]</strong> This message was not sent to its real recipient. It was addressed to: ${to}.<br>` +
    'An admin can let people through to their own address on Admin → Email Delivery.</div>';
}

// ─── Sending ──────────────────────────────────────────────────────────────────

let _transport = null;

function transport() {
  if (_transport) return _transport;
  const { host, port, user, pass } = config();
  if (!host) return null;

  // Required lazily so the app runs, and the outbox still fills, on an
  // install that has never configured mail.
  const nodemailer = require('nodemailer');
  _transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: user ? { user, pass } : undefined,
  });
  return _transport;
}

// For tests: forget any transport built from earlier environment variables.
function resetTransport() {
  _transport = null;
}

// Sends what is waiting. Safe to call often, and safe to call while another
// call is still sending: each row is claimed (status 'sending') before it is
// handed to the mail server, so a row only ever goes out once.
//
// Without the claim, every mailer.send() started its own drain, each drain
// read every row still 'pending', and a row stayed 'pending' until the mail
// server answered. A job that sent to four people in one loop therefore mailed
// the first person four times, the second three times, and so on.
//
// Calls that arrive while a drain is running wait for it, and it goes round
// once more before finishing, so anything queued in the meantime still goes
// out now rather than at the next sweep.
let running = null;
let again = false;

function drainOutbox(options = {}) {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    const total = { sent: 0, failed: 0, skipped: 0 };
    do {
      again = false;
      const r = await drainBatch(options);
      total.sent += r.sent; total.failed += r.failed; total.skipped += r.skipped;
      // Nothing configured: going round again would only skip the same rows.
      if (r.skipped) break;
    } while (again);
    return total;
  })().finally(() => { running = null; again = false; });
  return running;
}

// Marks a row as being sent, unless somebody else already has. True when this
// caller now owns it.
function claim(id) {
  return db.prepare("UPDATE mail_outbox SET status = 'sending' WHERE id = ? AND status = 'pending'").run(id).changes === 1;
}

async function drainBatch({ limit = 25 } = {}) {
  const pending = db.prepare(`
    SELECT * FROM mail_outbox
    WHERE status = 'pending' AND attempts < ?
    ORDER BY id ASC LIMIT ?
  `).all(MAX_ATTEMPTS, limit);

  if (!pending.length) return { sent: 0, failed: 0, skipped: 0 };

  const mail = transport();
  if (!mail) {
    // Nothing configured: leave the rows pending rather than marking them
    // sent, so nothing is silently lost and they go out once mail is set up.
    console.log(`[mail] ${pending.length} message(s) queued; SMTP_HOST is not set so none were sent`);
    return { sent: 0, failed: 0, skipped: pending.length };
  }

  const { from } = config();
  let sent = 0, failed = 0;

  for (const row of pending) {
    if (!claim(row.id)) continue;
    try {
      const attachments = attachmentsOf(row).map(a => {
        const file = attachmentPath(a.file);
        if (!file || !fs.existsSync(file)) throw new Error(`The attachment ${a.filename || ''} is missing`);
        return { filename: a.filename, contentType: a.contentType, path: file };
      });
      await mail.sendMail({
        from,
        to: row.to_email,
        subject: row.subject,
        text: row.body,
        html: row.html || undefined,
        attachments: attachments.length ? attachments : undefined,
        headers: row.intended_for ? { 'X-Intended-For': row.intended_for } : undefined,
      });
      db.prepare("UPDATE mail_outbox SET status = 'sent', sent_at = datetime('now'), attempts = attempts + 1 WHERE id = ?")
        .run(row.id);
      sent++;
    } catch (err) {
      const attempts = row.attempts + 1;
      db.prepare('UPDATE mail_outbox SET attempts = ?, error = ?, status = ? WHERE id = ?')
        .run(attempts, String(err.message).slice(0, 500), attempts >= MAX_ATTEMPTS ? 'failed' : 'pending', row.id);
      failed++;
      console.error(`[mail] send failed (attempt ${attempts}):`, err.message);
    }
  }

  return { sent, failed, skipped: 0 };
}

// Called once when the server starts. A row still 'sending' means the server
// stopped while the mail server had it, so it may or may not have gone out.
// It is marked failed, with that said on the Emails page, rather than tried
// again: a missed email can be resent by hand, a duplicate cannot be unsent.
function recoverInterrupted() {
  return db.prepare(`
    UPDATE mail_outbox SET status = 'failed', attempts = attempts + 1,
           error = 'The server stopped while this was being sent, so it may or may not have gone out. It was not tried again, so nobody gets it twice.'
     WHERE status = 'sending'
  `).run().changes;
}

// Queue and then try to send, without making the caller wait on the network.
function send(message) {
  const rows = enqueue(message);
  if (rows.length) drainOutbox().catch(err => console.error('[mail] drain failed:', err.message));
  return rows;
}

module.exports = {
  config, isConfigured, isRedirecting, validAddress, escapeHtml,
  enqueue, send, drainOutbox, recoverInterrupted, resetTransport, MAX_ATTEMPTS,
  saveAttachment, attachmentPath, attachmentsOf,
};
