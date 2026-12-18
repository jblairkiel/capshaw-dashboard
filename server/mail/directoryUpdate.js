// The "please check your details" email, sent from Member Directory → Data
// validation by whoever looks after the directory. It goes to everybody in
// the directory with an email address (or only the people on one report), one
// message per address: a household that shares an address gets one email that
// names each of them. Each message says what the directory is missing for
// that person, in plain words, and links to their profile page.
//
// Every send is recorded in directory_update_mails, so the tab can say when
// the last one went out. Like everything else, the messages go through the
// outbox (./mailer.js), so test mode redirects them too.

const db        = require('../db');
const mailer    = require('./mailer');
const { link }  = require('./notify');
const grid      = require('../lib/directoryGrid');
const actionLog = require('../lib/actionLog');

const MAX_NOTE = 1000;

// What each report means to the person reading the email. Gender is left out
// on purpose: it is not something to ask a member about in a form letter.
const ASK = {
  'no-birthdate':   'your birthday',
  'no-phone':       'a phone number',
  'no-email':       'an email address',
  'no-photo':       'a photo',
  'no-address':     'a home address',
  'no-work':        'your work or school',
  'men-no-worship': 'which parts of worship you are willing to lead',
};

const REPORT = Object.fromEntries(grid.REPORTS.map(r => [r.id, r]));

const listOf = items => (items.length < 3
  ? items.join(' and ')
  : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

const compose = {};

// people: [{ name, missing: ['no-birthdate', …] }] — everybody this address
// stands for. note: optional words from the sender, put above the rest.
compose.updateRequest = ({ people = [], note = '', from = '' }) => {
  const lines = [];
  if (note) lines.push(note, '');
  lines.push(
    'We are bringing the church directory up to date, and we would be grateful if you would check your details:',
    'your address, phone, email, birthday, photo, and work or school.',
    '',
  );

  const gaps = people
    .map(p => ({ name: p.name, asks: (p.missing || []).map(id => ASK[id]).filter(Boolean) }))
    .filter(p => p.asks.length);
  if (gaps.length) {
    lines.push('What the directory does not have yet:');
    for (const p of gaps) lines.push(`  • ${people.length > 1 ? `${p.name}: ` : ''}${listOf(p.asks)}`);
    lines.push('');
  }

  lines.push(
    `You can see and change everything on My Household & Preferences: ${link('profile')}`,
    'If you have not made an account yet, you can make one at the same address.',
    '',
    ...(from ? [`Thank you,`, from, ''] : []),
    'Capshaw Church of Christ',
  );

  return {
    subject: 'Please check your details in the church directory',
    body: lines.join('\n'),
  };
};

function cleanNote(note) {
  return String(note ?? '').replace(/\r\n/g, '\n').trim();
}

// Who a send would reach, grouped by address. Without a report it is
// everybody in the directory; with one, only the people that report lists.
function audience({ report = '' } = {}) {
  if (report && !REPORT[report]) return { error: 'There is no such report' };
  const rows = grid.loadRows().filter(r => !report || r.gaps.includes(report));

  const byAddress = new Map();
  const noEmail = [];
  for (const row of rows) {
    const email = String(row.email || '').trim().toLowerCase();
    if (!mailer.validAddress(email)) { noEmail.push(row.name); continue; }
    if (!byAddress.has(email)) byAddress.set(email, []);
    byAddress.get(email).push({ name: row.name, missing: row.gaps });
  }

  const recipients = [...byAddress.entries()].map(([email, people]) => ({ email, people }));
  return { recipients, people: rows.length - noEmail.length, noEmail };
}

function sendOf(row) {
  if (!row) return null;
  return {
    id: row.id,
    sentAt: row.sent_at,
    by: row.sent_by_name,
    report: row.report ? { id: row.report, label: REPORT[row.report]?.label || row.report } : null,
    note: row.note,
    addresses: row.addresses,
    people: row.people,
    noEmail: row.no_email,
    testMode: !!row.test_mode,
  };
}

function lastSend() {
  return sendOf(db.prepare('SELECT * FROM directory_update_mails ORDER BY id DESC LIMIT 1').get());
}

// What the Send dialog shows before anything goes out.
function preview({ report = '' } = {}) {
  const who = audience({ report });
  if (who.error) return { error: who.error };
  const sample = who.recipients[0];
  return {
    addresses: who.recipients.length,
    people: who.people,
    noEmail: who.noEmail.length,
    noEmailNames: who.noEmail.slice(0, 20),
    testMode: mailer.isRedirecting(),
    last: lastSend(),
    sample: compose.updateRequest({ people: sample ? sample.people : [{ name: 'Sample Member', missing: ['no-birthdate'] }] }),
  };
}

function sendUpdateRequest({ report = '', note = '' } = {}, user) {
  const words = cleanNote(note);
  if (words.length > MAX_NOTE) return { error: `Keep the note under ${MAX_NOTE} characters` };
  const who = audience({ report });
  if (who.error) return { error: who.error };
  if (!who.recipients.length) return { error: 'Nobody in that list has an email address on file' };

  const testMode = mailer.isRedirecting();
  const { lastInsertRowid: id } = db.prepare(`
    INSERT INTO directory_update_mails (sent_by, sent_by_name, report, note, addresses, people, no_email, test_mode)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(user?.id ?? null, user?.name || '', report || '', words,
    who.recipients.length, who.people, who.noEmail.length, testMode ? 1 : 0);

  let queued = 0;
  for (const r of who.recipients) {
    const names = r.people.map(p => p.name).filter(Boolean);
    queued += mailer.enqueue({
      to: [{ email: r.email, name: listOf(names) }],
      ...compose.updateRequest({ people: r.people, note: words, from: user?.name || '' }),
      context: `directory-update:${id}`,
    }).length;
  }
  mailer.drainOutbox().catch(err => console.error('[mail] drain failed:', err.message));

  const scope = report ? `the people on ${REPORT[report].label}` : 'everyone in the directory';
  actionLog.record(user, {
    area: 'directory', action: 'create', entity: 'directory update email', entityId: id,
    summary: `Emailed ${scope} to check their details (${queued} ${queued === 1 ? 'address' : 'addresses'})${testMode ? ', in test mode' : ''}`,
  });

  return { send: lastSend(), queued };
}

module.exports = { ASK, MAX_NOTE, compose, audience, preview, lastSend, sendUpdateRequest };
