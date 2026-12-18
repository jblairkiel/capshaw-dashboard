// The newsletter is two halves — one queried from the tables that own it, one
// typed each week — so these cover the seam: that carry-forward offers last
// week's words without saving them, that composing merges both, that the two
// exports really are openable files, and that neither is handed to somebody
// who does not look after the newsletter.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const JSZip   = require('jszip');
const mammoth = require('mammoth');

const db            = require('../db');
const issues        = require('../lib/bulletinIssue');
const bulletinRoute = require('../routes/bulletin');

const ADMIN    = { id: 1, role: 'admin' };
const MEMBER   = { id: 2, role: 'approved', areas: [] };
const EDITOR   = { id: 3, role: 'approved', areas: ['bulletin'] };
const PENDING  = { id: 4, role: 'pending',  areas: ['bulletin'] };

function buildApp(user = null) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/bulletin', bulletinRoute);
  return app;
}

const SUNDAY = '2026-05-03';

beforeEach(() => {
  for (const t of ['bulletin_issues', 'announcements', 'anniversaries', 'attendance', 'contributions', 'elders', 'deacons', 'action_log', 'users']) {
    db.prepare(`DELETE FROM "${t}"`).run();
  }
  // action_log.user_id is a foreign key into users, so an entry is only written
  // for an account that exists. The fixtures have to be real rows to assert on
  // the history at all.
  const user = db.prepare('INSERT INTO users (id, provider, provider_id, name, role) VALUES (?,?,?,?,?)');
  for (const u of [ADMIN, MEMBER, EDITOR, PENDING]) user.run(u.id, 'local', `p${u.id}`, `User ${u.id}`, u.role);
});

describe('the typed half, week to week', () => {
  test('a week nobody has written is blank, and looking at it writes nothing', () => {
    const draft = issues.draftFor(SUNDAY);
    expect(draft.saved).toBe(false);
    expect(draft.carriedFrom).toBeNull();
    expect(draft.issue.ongoing).toBe('');
    expect(db.prepare('SELECT COUNT(*) AS n FROM bulletin_issues').get().n).toBe(0);
  });

  test('a fresh week inherits the previous one, except the collection', () => {
    issues.save('2026-04-26', {
      ongoing:  'Dorian Coldwell\nRosamund Rendle',
      shut_ins: 'Sabine Bairstow',
      offering: '$7,125',
      building: '$87,450 (35%)',
      group_notes: { 'group-1': { leader: 'Hollis Rook', note: '' } },
    });

    const draft = issues.draftFor(SUNDAY);
    expect(draft.saved).toBe(false);
    expect(draft.carriedFrom).toBe('2026-04-26');
    expect(draft.issue.ongoing).toBe('Dorian Coldwell\nRosamund Rendle');
    expect(draft.issue.group_notes['group-1'].leader).toBe('Hollis Rook');
    // The building total is cumulative and carries; last week's collection is
    // last week's fact and does not.
    expect(draft.issue.building).toBe('$87,450 (35%)');
    expect(draft.issue.offering).toBe('');
  });

  test('saving twice edits the one week rather than making a second', () => {
    issues.save(SUNDAY, { ongoing: 'first' });
    issues.save(SUNDAY, { ongoing: 'second' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM bulletin_issues').get().n).toBe(1);
    expect(issues.find(SUNDAY).ongoing).toBe('second');
  });

  test('a line per entry, and blank lines are not entries', () => {
    expect(issues.lines('  Dorian Coldwell \n\n Rosamund Rendle \n')).toEqual(['Dorian Coldwell', 'Rosamund Rendle']);
    expect(issues.lines('')).toEqual([]);
  });

  test('group notes that are not readable JSON lose the leaders, not the newsletter', () => {
    issues.save(SUNDAY, { ongoing: 'kept' });
    db.prepare('UPDATE bulletin_issues SET group_notes = ? WHERE sunday = ?').run('{not json', SUNDAY);
    expect(issues.find(SUNDAY).group_notes).toEqual({});
    expect(issues.find(SUNDAY).ongoing).toBe('kept');
  });
});

describe('composing the two halves', () => {
  test('last week’s offering comes from the Contributions page when a total is on file', () => {
    issues.save(SUNDAY, { offering: '$7,125' });
    // The newsletter for May 3 reports the week of April 26 — a correction
    // entered on the Tuesday is part of that week's total.
    db.prepare('INSERT INTO contributions (date, amount) VALUES (?, ?)').run('2026-04-26', 6200);
    db.prepare('INSERT INTO contributions (date, amount) VALUES (?, ?)').run('2026-04-28', 10.5);
    db.prepare('INSERT INTO contributions (date, amount) VALUES (?, ?)').run('2026-05-03', 9999);

    const b = issues.compose(SUNDAY);
    expect(b.lastWeek).toMatchObject({ offering: '$6,210.50', offeringTyped: '$7,125', offeringFromContributions: '$6,210.50' });
  });

  test('a whole-dollar total prints without cents', () => {
    db.prepare('INSERT INTO contributions (date, amount) VALUES (?, ?)').run('2026-04-26', 6577);
    expect(issues.compose(SUNDAY).lastWeek.offering).toBe('$6,577');
  });

  test('the queried sections and the typed ones arrive together', () => {
    db.prepare('INSERT INTO announcements (title,event_date,active) VALUES (?,?,1)').run('Potluck', '2026-05-10');
    db.prepare('INSERT INTO attendance (date,service,count) VALUES (?,?,?)').run('04/26/26', 'Sunday AM Worship', 250);
    db.prepare('INSERT INTO elders (id,name) VALUES (1,?)').run('Bertram Brightwell');
    issues.save(SUNDAY, {
      quote: 'Let us not become weary in doing good', quote_ref: 'Gal. 6:9',
      ongoing: 'Dorian Coldwell', offering: '$7,125',
      group_notes: { 'group-1': { leader: 'Hollis Rook', note: 'Meeting May 17' } },
    });

    process.env.BULLETIN_WEBSITE_ADMINS = 'Sample Admin <admin@example.com>';
    process.env.BULLETIN_EVANGELIST = 'Sample Evangelist | (256) 555-0165';
    const b = issues.compose(SUNDAY);
    delete process.env.BULLETIN_WEBSITE_ADMINS;
    delete process.env.BULLETIN_EVANGELIST;
    expect(b.sundayLabel).toBe('May 3, 2026');
    expect(b.masthead).toBe('Capshaw Church of Christ Newsletter');
    expect(b.quoteRef).toBe('Gal. 6:9');
    expect(b.reminders).toContain('Potluck May 10');
    expect(b.prayer.ongoing).toEqual(['Dorian Coldwell']);
    expect(b.prayer.evangelistLines).toEqual([]);
    expect(b.lastWeek).toMatchObject({ sunday: 250, offering: '$7,125', offeringTyped: '$7,125', offeringFromContributions: null });
    // The leadership reads as a running paragraph with the names in bold.
    expect(b.leadership.elders).toEqual([{ text: 'Bertram Brightwell', bold: true }]);
    expect(b.groups[0]).toMatchObject({ name: 'Group 1', leader: 'Hollis Rook', note: 'Meeting May 17' });
    expect(b.serviceTimes).toMatch(/Sunday AM Worship/);
    expect(b.dutyRoster.sunday.dates).toEqual(['2026-05-03', '2026-05-10']);
    expect(b.contacts.groups.map(c => c.label)).toEqual(['Announcements', 'Elder correspondence']);
    expect(b.contacts.admins).toEqual([{ name: 'Sample Admin', email: 'admin@example.com' }]);
    expect(b.leadership.evangelist).toEqual({ name: 'Sample Evangelist', phone: '(256) 555-0165' });
  });

  test('a name and what follows it are separate runs, so one can be bold', () => {
    issues.save(SUNDAY, { evangelists: 'Silas Moreno – Oaxaca, Mexico\nWade Ellery – Ocala, Florida' });
    const { prayer } = issues.compose(SUNDAY);
    expect(prayer.evangelists).toEqual([
      { text: 'Silas Moreno', bold: true },
      { text: ' – Oaxaca, Mexico', bold: false },
      { text: '; ', bold: false },
      { text: 'Wade Ellery', bold: true },
      { text: ' – High Springs, Florida', bold: false },
    ]);
  });

  test('saving the list back unchanged leaves it unchanged (#94)', () => {
    const typed = 'Silas Moreno – Oaxaca, Mexico\nWade Ellery – Ocala, Florida';
    issues.save(SUNDAY, { evangelists: typed });
    // What the form does: load the week, then save what it shows.
    const shown = issues.compose(SUNDAY).prayer.evangelistLines.join('\n');
    issues.save(SUNDAY, { evangelists: shown });
    expect(issues.find(SUNDAY).evangelists).toBe(typed);
  });

  describe('a deacon\'s primary responsibility', () => {
    // The newsletter has room for one of them. The Elders & Deacons page takes
    // responsibilities one to a line, but plenty are written as a single line
    // with several packed into it.
    test('the first line is the primary one', () => {
      expect(issues.primaryDuty(['Upper Ed', 'Bulletin', 'Workroom'])).toBe('Upper Ed');
    });

    test('a line packing several together yields the first', () => {
      expect(issues.primaryDuty(['Treasurer & Finance / New Building'])).toBe('Treasurer & Finance');
      expect(issues.primaryDuty(['Contributions / Small Groups / VBS'])).toBe('Contributions');
      expect(issues.primaryDuty(["Children's Bible Drill/ Special Services"])).toBe("Children's Bible Drill");
    });

    test('a slash inside a word is not a separator', () => {
      // 'Audio/Video & Sound Booth' must not come out as 'Audio'.
      expect(issues.primaryDuty(['Audio/Video & Sound Booth'])).toBe('Audio/Video & Sound Booth');
    });

    test('a deacon with nothing recorded gets nothing printed', () => {
      expect(issues.primaryDuty([])).toBe('');
      expect(issues.primaryDuty(undefined)).toBe('');
    });

    test('the newsletter prints only the primary one', () => {
      db.prepare('INSERT INTO deacons (id,name) VALUES (1,?)').run('Gideon Rook');
      const ins = db.prepare('INSERT INTO deacon_duties (deacon_id,duty,position) VALUES (1,?,?)');
      ins.run('Upper Ed', 0);
      ins.run('Workroom', 1);

      const text = issues.compose(SUNDAY).leadership.deacons.map(s => s.text).join('');
      expect(text).toBe('Gideon Rook (Upper Ed)');
      expect(text).not.toContain('Workroom');
    });
  });

  describe('clipping a deacon\'s responsibilities', () => {
    // Sixteen deacons at full length is a wall of running text, so the longest
    // are cut. What matters is that the cut never exceeds the limit and never
    // reads as a typo.
    test('anything within the limit is left exactly as it is', () => {
      expect(issues.clip('Website & Graphics', 30)).toBe('Website & Graphics');
      expect(issues.clip('Communion & Baptistry / Boards', 30)).toBe('Communion & Baptistry / Boards');
      expect(issues.clip('', 30)).toBe('');
    });

    test('a longer one is cut at a word boundary, ellipsis included in the limit', () => {
      const clipped = issues.clip('Treasurer & Finance / New Building', 30);
      expect(clipped).toBe('Treasurer & Finance / New\u2026');
      expect(clipped.length).toBeLessThanOrEqual(30);
    });

    test('a trailing separator is not left hanging before the ellipsis', () => {
      expect(issues.clip('Facilities & Grounds / Security', 30)).toBe('Facilities & Grounds\u2026');
      expect(issues.clip('Contributions / Small Groups / VBS', 30)).toBe('Contributions / Small Groups\u2026');
    });

    test('a first word longer than the limit is cut anyway rather than vanishing', () => {
      const clipped = issues.clip('Supercalifragilisticexpialidociousness', 12);
      expect(clipped.length).toBe(12);
      expect(clipped.endsWith('\u2026')).toBe(true);
    });

    test('the newsletter prints the clipped form', () => {
      // A primary responsibility that is one long phrase, so the clip is what
      // shortens it rather than the split on its own.
      db.prepare('INSERT INTO deacons (id,name) VALUES (1,?)').run('Dudley Chilcott');
      db.prepare('INSERT INTO deacon_duties (deacon_id,duty,position) VALUES (1,?,0)')
        .run('Attendance, Insurance and Legal Matters');

      const text = issues.compose(SUNDAY).leadership.deacons.map(s => s.text).join('');
      expect(text).toBe('Dudley Chilcott (Attendance, Insurance and\u2026)');
    });
  });

  test('a deacon\'s responsibilities are bracketed after the name', () => {
    db.prepare('INSERT INTO deacons (id,name) VALUES (1,?)').run('Milo Babbage');
    db.prepare('INSERT INTO deacon_duties (deacon_id,duty,position) VALUES (1,?,0)').run('Treasurer & Finance');
    expect(issues.compose(SUNDAY).leadership.deacons).toEqual([
      { text: 'Milo Babbage', bold: true },
      { text: ' (Treasurer & Finance)', bold: false },
    ]);
  });

  test('any day of the week composes that week', async () => {
    const res = await request(buildApp(MEMBER)).get('/api/bulletin/2026-05-06');
    expect(res.status).toBe(200);
    expect(res.body.bulletin.sunday).toBe(SUNDAY);
  });

  test('a date that is not one is refused', async () => {
    const res = await request(buildApp(MEMBER)).get('/api/bulletin/not-a-date');
    expect(res.status).toBe(400);
  });
});

describe('who may do what', () => {
  test('anybody signed in may read a week', async () => {
    const res = await request(buildApp(MEMBER)).get(`/api/bulletin/${SUNDAY}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  test('a member without the area may not write one', async () => {
    const res = await request(buildApp(MEMBER)).put(`/api/bulletin/${SUNDAY}`).send({ ongoing: 'nope' });
    expect(res.status).toBe(403);
    expect(db.prepare('SELECT COUNT(*) AS n FROM bulletin_issues').get().n).toBe(0);
  });

  test('a pending account holds nothing, whatever areas it was granted', async () => {
    const res = await request(buildApp(PENDING)).put(`/api/bulletin/${SUNDAY}`).send({ ongoing: 'nope' });
    expect(res.status).toBe(403);
  });

  test('signed out is refused rather than served', async () => {
    const res = await request(buildApp(null)).put(`/api/bulletin/${SUNDAY}`).send({ ongoing: 'nope' });
    expect(res.status).toBe(401);
  });

  test('whoever looks after the newsletter may write it', async () => {
    const res = await request(buildApp(EDITOR)).put(`/api/bulletin/${SUNDAY}`).send({ ongoing: 'Dorian Coldwell' });
    expect(res.status).toBe(200);
    expect(res.body.bulletin.prayer.ongoing).toEqual(['Dorian Coldwell']);
    expect(issues.find(SUNDAY).ongoing).toBe('Dorian Coldwell');
  });

  test('writing a week is recorded in the history', async () => {
    await request(buildApp(EDITOR)).put(`/api/bulletin/${SUNDAY}`).send({ ongoing: 'Dorian Coldwell' });
    const log = db.prepare("SELECT * FROM action_log WHERE area = 'bulletin' ORDER BY id DESC").all();
    expect(log[0].summary).toBe('Wrote the newsletter for May 3, 2026');
  });

  test('a member without the area may not export', async () => {
    const res = await request(buildApp(MEMBER)).get(`/api/bulletin/${SUNDAY}/export.pdf`);
    expect(res.status).toBe(403);
  });
});

describe('the exports', () => {
  beforeEach(() => {
    db.prepare('INSERT INTO attendance (date,service,count) VALUES (?,?,?)').run('04/26/26', 'Sunday AM Worship', 250);
    db.prepare('INSERT INTO elders (id,name) VALUES (1,?)').run('Bertram Brightwell');
    issues.save(SUNDAY, {
      quote: 'Let us not become weary in doing good', quote_ref: 'Gal. 6:9',
      ongoing: 'Dorian Coldwell & Rosamund Rendle',
      shut_ins: 'Sabine Bairstow',
      offering: '$7,125',
    });
  });

  test('the .docx is a Word file Word can open, carrying the week\'s content', async () => {
    const res = await request(buildApp(ADMIN))
      .get(`/api/bulletin/${SUNDAY}/export.docx`)
      .buffer().parse((r, cb) => {
        const chunks = [];
        r.on('data', c => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('capshaw-newsletter-2026-05-03.docx');

    // Opened the way routes/documents.js opens an uploaded one — if mammoth
    // reads it, Word will too.
    const zip = await JSZip.loadAsync(res.body);
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining([
      '[Content_Types].xml', 'word/document.xml', 'word/styles.xml',
      'word/numbering.xml', 'word/media/masthead.jpg',
    ]));
    // A picture is only shown if something points at it.
    const rels = await zip.file('word/_rels/document.xml.rels').async('string');
    expect(rels).toContain('media/masthead.jpg');

    // Word renders a vertically merged cell differently from every other
    // reader: it loses the cell's sides and bottom, and pushes what follows a
    // page late, which is how this newsletter grew a blank second page. Every
    // table here is a single row instead, and nothing may quietly put the
    // merge back.
    const document = await zip.file('word/document.xml').async('string');
    expect(document).not.toContain('<w:vMerge');

    const { value: html, messages } = await mammoth.convertToHtml({ buffer: res.body });
    expect(messages).toEqual([]);
    expect(html).toContain('Capshaw Church of Christ Newsletter');
    expect(html).toContain('May 3, 2026');
    expect(html).toContain('Gal. 6:9');
    expect(html).toContain('Sunday attendance: 250');
    expect(html).toContain('Bertram Brightwell');
    expect(html).toContain('Duty Roster');
    expect(html).toContain('FIND US:');
    // An ampersand in a name is the thing that makes invalid XML if unescaped.
    expect(html).toContain('Dorian Coldwell &amp; Rosamund Rendle');
  });

  test('the .pdf is a PDF', async () => {
    const res = await request(buildApp(ADMIN))
      .get(`/api/bulletin/${SUNDAY}/export.pdf`)
      .buffer().parse((r, cb) => {
        const chunks = [];
        r.on('data', c => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toContain('capshaw-newsletter-2026-05-03.pdf');
    expect(res.body.slice(0, 5).toString()).toBe('%PDF-');
    expect(res.body.length).toBeGreaterThan(1000);
  });

  test('an empty week still exports rather than failing', async () => {
    db.prepare('DELETE FROM bulletin_issues').run();
    db.prepare('DELETE FROM attendance').run();
    db.prepare('DELETE FROM elders').run();

    const res = await request(buildApp(ADMIN))
      .get('/api/bulletin/2030-01-06/export.docx')
      .buffer().parse((r, cb) => {
        const chunks = [];
        r.on('data', c => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    const { messages } = await mammoth.convertToHtml({ buffer: res.body });
    expect(messages).toEqual([]);
  });

  test('exporting is recorded in the history', async () => {
    await request(buildApp(ADMIN)).get(`/api/bulletin/${SUNDAY}/export.pdf`);
    const log = db.prepare("SELECT * FROM action_log WHERE area = 'bulletin' AND action = 'other' ORDER BY id DESC").all();
    expect(log[0].summary).toBe('Exported the newsletter for May 3, 2026 as PDF');
    expect(JSON.parse(log[0].details).format).toBe('PDF');
  });
});

describe('the weeks already written', () => {
  test('are listed newest first', async () => {
    issues.save('2026-04-26', { ongoing: 'a' });
    issues.save('2026-05-03', { ongoing: 'b' });

    const res = await request(buildApp(MEMBER)).get('/api/bulletin/issues');
    expect(res.status).toBe(200);
    expect(res.body.issues.map(i => i.sunday)).toEqual(['2026-05-03', '2026-04-26']);
  });
});

describe('emailing the newsletter', () => {
  const fs    = require('fs');
  const paths = require('../lib/paths');
  const mailer = require('../mail/mailer');

  function listWith(key, ...emails) {
    const group = db.prepare('SELECT id FROM mail_groups WHERE key = ?').get(key);
    db.prepare('DELETE FROM mail_group_members WHERE group_id = ?').run(group.id);
    for (const email of emails) db.prepare('INSERT INTO mail_group_members (group_id, email) VALUES (?, ?)').run(group.id, email);
  }

  beforeEach(() => {
    db.prepare('DELETE FROM mail_outbox').run();
    db.prepare('DELETE FROM mail_group_members').run();
    issues.save(SUNDAY, { ongoing: 'Dorian Coldwell' });
  });

  test('lists every mailing list and how many on it can be reached', async () => {
    listWith('announcements', 'one@example.invalid', 'two@example.invalid');
    const res = await request(buildApp(EDITOR)).get('/api/bulletin/mail-lists');
    expect(res.status).toBe(200);
    expect(res.body.lists.find(l => l.key === 'announcements')).toMatchObject({ name: 'Announcements', reachable: 2, missing: 0 });
  });

  test('queues one copy per address, each with the PDF attached', async () => {
    listWith('announcements', 'one@example.invalid', 'two@example.invalid');
    const res = await request(buildApp(EDITOR)).post(`/api/bulletin/${SUNDAY}/email`).send({ list: 'announcements' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ queued: 2, list: { key: 'announcements', name: 'Announcements' } });
    expect(res.body.sent).toEqual([expect.objectContaining({ list: 'announcements', count: 2 })]);

    const rows = db.prepare('SELECT * FROM mail_outbox ORDER BY id').all();
    // intended_for is who it was really for when a test redirect is on.
    expect(rows.map(r => r.intended_for || r.to_email)).toEqual(['one@example.invalid', 'two@example.invalid']);
    expect(rows[0].context).toBe(`bulletin:${SUNDAY}:announcements`);
    expect(rows[0].subject).toContain('May 3, 2026');

    // Both copies point at the one file, and it is the PDF.
    const [attached] = mailer.attachmentsOf(rows[0]);
    expect(mailer.attachmentsOf(rows[1])).toEqual([attached]);
    expect(attached).toMatchObject({ filename: 'capshaw-newsletter-2026-05-03.pdf', contentType: 'application/pdf' });
    const file = mailer.attachmentPath(attached.file);
    expect(file.startsWith(paths.mailAttachments)).toBe(true);
    expect(fs.readFileSync(file).subarray(0, 5).toString()).toBe('%PDF-');
  });

  test('says which weeks have already gone out, and to which list', async () => {
    listWith('announcements', 'one@example.invalid');
    await request(buildApp(EDITOR)).post(`/api/bulletin/${SUNDAY}/email`).send({ list: 'announcements' });

    const res = await request(buildApp(EDITOR)).get(`/api/bulletin/${SUNDAY}/emails`);
    expect(res.body.sent).toEqual([expect.objectContaining({ list: 'announcements', count: 1 })]);
    const other = await request(buildApp(EDITOR)).get('/api/bulletin/2026-05-10/emails');
    expect(other.body.sent).toEqual([]);
  });

  test('refuses a list nobody on can be reached, or no list at all', async () => {
    let res = await request(buildApp(EDITOR)).post(`/api/bulletin/${SUNDAY}/email`).send({ list: 'announcements' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Nobody on the Announcements list/);

    res = await request(buildApp(EDITOR)).post(`/api/bulletin/${SUNDAY}/email`).send({ list: 'no-such-list' });
    expect(res.status).toBe(400);
    res = await request(buildApp(EDITOR)).post(`/api/bulletin/${SUNDAY}/email`).send({});
    expect(res.status).toBe(400);
    expect(db.prepare('SELECT COUNT(*) AS n FROM mail_outbox').get().n).toBe(0);
  });

  test('is for whoever looks after the newsletter, and is recorded', async () => {
    listWith('announcements', 'one@example.invalid');
    const denied = await request(buildApp(MEMBER)).post(`/api/bulletin/${SUNDAY}/email`).send({ list: 'announcements' });
    expect(denied.status).toBe(403);
    expect((await request(buildApp(MEMBER)).get('/api/bulletin/mail-lists')).status).toBe(403);

    await request(buildApp(EDITOR)).post(`/api/bulletin/${SUNDAY}/email`).send({ list: 'announcements' });
    const [log] = db.prepare("SELECT * FROM action_log WHERE area = 'bulletin' ORDER BY id DESC").all();
    expect(log.summary).toBe('Emailed the newsletter for May 3, 2026 to the Announcements list (1)');
  });
});
