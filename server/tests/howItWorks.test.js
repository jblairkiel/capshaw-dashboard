// The documentation: that the admin sections only ever reach an admin, that
// the parts that fill themselves in (areas, emails, workflow charts) do, that
// every hand-drawn chart label fits, and that the PDF has a table of contents
// whose lines really are links to their sections.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const request = require('supertest');
const express = require('express');
const docs = require('../lib/howItWorks');
const { AREAS } = require('../lib/areas');
const { EMAILS } = require('../mail/catalog');
const router = require('../routes/howItWorks');

const ADMIN  = { id: 1, role: 'admin' };
const MEMBER = { id: 2, role: 'approved', areas: [] };
const KEEPER = { id: 3, role: 'approved', areas: ['records', 'worship-order'] };

function app(user) {
  const a = express();
  a.use((req, _res, next) => { req.user = user; next(); });
  a.use('/api/how-it-works', router);
  return a;
}

const text = sections => JSON.stringify(sections);
const binary = res => res.buffer(true).parse((r, cb) => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });

describe('who reads what', () => {
  test('a member gets the sections for everyone, and none for admins', async () => {
    const res = await request(app(MEMBER)).get('/api/how-it-works');
    expect(res.body.admin).toBe(false);
    expect(res.body.sections.every(s => s.audience === 'everyone')).toBe(true);
    expect(text(res.body.sections)).not.toMatch(/View as|MAIL_REDIRECT_TO|Church Records/);
  });

  test('holding areas does not make somebody an admin here', async () => {
    const res = await request(app(KEEPER)).get('/api/how-it-works');
    expect(res.body.sections.some(s => s.audience === 'admins')).toBe(false);
  });

  test('an admin gets everything, the admin sections under the menus they belong to', async () => {
    const res = await request(app(ADMIN)).get('/api/how-it-works');
    const audiences = res.body.sections.map(s => s.audience);
    expect(audiences).toContain('admins');
    expect(res.body.sections.map(s => s.id)).toEqual(expect.arrayContaining(['admin-record-keeping', 'admin-accounts']));
    const menuOf = id => res.body.sections.find(s => s.id === id).menu;
    expect(menuOf('admin-worship')).toBe('worship');
    expect(menuOf('admin-record-keeping')).toBe('office');
    expect(menuOf('admin-accounts')).toBe('admin');
    expect(res.body.menus.map(m => m.label)).toEqual(['The basics', 'Worship', 'Our Church Family', 'Grow', 'My Church', 'Church Office', 'Admin']);
  });

  test('every section has a unique id and something in it', () => {
    const ids = docs.SECTIONS.map(s => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of docs.SECTIONS) expect([s.id, s.blocks.length > 0]).toEqual([s.id, true]);
  });
});

// The page is an outline: the basics, then each menu across the top of the
// portal in the header's order, with each menu's sections in the order of its
// pages.
describe('the outline', () => {
  const fs = require('fs');
  const path = require('path');
  const appJsx = fs.readFileSync(path.join(__dirname, '../../client/src/App.jsx'), 'utf8');

  test('starts with the basics, then follows the menus in order', () => {
    const sections = docs.sectionsFor(ADMIN);
    const order = docs.MENUS.map(m => m.id);
    const at = sections.map(s => order.indexOf(s.menu));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(sections[0].id).toBe('getting-started');
    expect(sections.filter(s => s.menu === 'basics').map(s => s.id))
      .toEqual(['getting-started', 'who-can-do-what', 'emails', 'report-a-problem']);
  });

  test('within a menu, sections follow its pages in order', () => {
    const sections = docs.sectionsFor(ADMIN);
    for (const menu of docs.MENUS) {
      const pages = sections.filter(s => s.menu === menu.id)
        .map(s => (menu.pages.includes(s.page) ? menu.pages.indexOf(s.page) : menu.pages.length));
      expect([menu.id, pages]).toEqual([menu.id, [...pages].sort((a, b) => a - b)]);
    }
    expect(sections.filter(s => s.menu === 'worship').map(s => s.id)).toEqual([
      'upcoming-service', 'song-requests', 'admin-worship', 'serving-schedule', 'worship-participation', 'communion-prep', 'livestreams',
    ]);
    expect(sections.filter(s => s.menu === 'resources').map(s => s.id)).toEqual([
      'bible-class', 'bible-quiz', 'bible-jeopardy', 'memory-verses', 'member-match', 'giving-attendance',
    ]);
  });

  test('every section names a menu, and a page in that menu if it names one', () => {
    for (const s of docs.SECTIONS) {
      const menu = docs.MENUS.find(m => m.id === s.menu);
      expect([s.id, Boolean(menu)]).toEqual([s.id, true]);
      if (s.page) expect([s.id, menu.pages]).toEqual([s.id, expect.arrayContaining([s.page])]);
    }
  });

  test('the menus and their pages are the ones in the header, in the same order', () => {
    for (const menu of docs.MENUS.filter(m => m.id !== 'basics')) {
      expect(appJsx).toContain(`label: '${menu.label}'`);
      const at = menu.pages.map(id => appJsx.search(new RegExp(`\\{ id: '${id}',\\s+label:`)));
      expect([menu.id, at.every(i => i > -1)]).toEqual([menu.id, true]);
      expect([menu.id, at]).toEqual([menu.id, [...at].sort((a, b) => a - b)]);
    }
  });

  test('a section with no known menu goes with the basics rather than being lost', () => {
    const before = docs.SECTIONS.length;
    docs.SECTIONS.push({ id: 'stray', title: 'Stray', audience: 'everyone', blocks: [{ p: 'x' }] });
    try {
      const sections = docs.sectionsFor(MEMBER);
      expect(sections.find(s => s.id === 'stray').menu).toBe('basics');
      expect(sections.findIndex(s => s.id === 'stray')).toBeLessThan(sections.findIndex(s => s.menu === 'worship'));
    } finally {
      docs.SECTIONS.length = before;
    }
  });

  test('a reader is sent only the menus they have sections under', async () => {
    const res = await request(app(MEMBER)).get('/api/how-it-works');
    expect(res.body.menus.map(m => m.id)).toEqual([...new Set(res.body.sections.map(s => s.menu))]);
    expect(res.body.menus.map(m => m.id)).not.toContain('admin');
  });
});

describe('what fills itself in', () => {
  const all = () => docs.sectionsFor(ADMIN);
  const blocksOf = id => all().find(s => s.id === id).blocks;

  test('every area, as the Members & Access page names it', () => {
    const table = blocksOf('who-can-do-what').find(b => b.table).table;
    expect(table.rows.map(r => r[0])).toEqual(AREAS.map(a => a.label));
  });

  test('every email the site sends', () => {
    const table = blocksOf('emails').find(b => b.table).table;
    expect(table.rows.map(r => r[0])).toEqual(EMAILS.map(e => e.name));
    expect(table.rows.map(r => r[0])).toContain('You are leading singing');
  });

  test('the live workflow flowcharts', () => {
    const followUp = blocksOf('guests').find(b => b.workflow);
    expect(followUp.chart.nodes.length).toBeGreaterThan(2);
    expect(blocksOf('serving-schedule').find(b => b.workflow).chart.title).toBe('Replacement on the Serving Schedule');
  });
});

// The page's charts wrap a label onto two lines of about 22 characters and
// silently drop the rest, so a hand-drawn label has to fit.
describe('the hand-drawn chart labels fit', () => {
  const wrap = (label, max = 22) => {
    const lines = [];
    let line = '';
    for (const word of label.split(/\s+/)) {
      if ((line + ' ' + word).trim().length > max && line) { lines.push(line); line = word; }
      else line = (line + ' ' + word).trim();
    }
    if (line) lines.push(line);
    return lines;
  };
  for (const section of docs.SECTIONS) {
    for (const block of section.blocks.filter(b => b.chart)) {
      for (const node of block.chart.nodes) {
        test(`${section.id} → "${node.label}"`, () => expect(wrap(node.label).length).toBeLessThanOrEqual(2));
      }
    }
  }
});

describe('the PDF', () => {
  test('downloads, named for who it is for', async () => {
    const res = await binary(request(app(MEMBER)).get('/api/how-it-works/pdf'));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toContain('capshaw-how-it-works.pdf');
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');

    const admin = await binary(request(app(ADMIN)).get('/api/how-it-works/pdf'));
    expect(admin.headers['content-disposition']).toContain('capshaw-how-it-works-admin.pdf');
    expect(admin.body.length).toBeGreaterThan(res.body.length);
  });

  test('has a named destination, a contents link and a bookmark for every section', async () => {
    const { renderHowItWorks, destination } = require('../lib/howItWorksPdf');
    const sections = docs.sectionsFor(MEMBER);
    const pdf = (await renderHowItWorks({ sections, menus: docs.menusFor(sections) })).toString('latin1');
    for (const s of sections) {
      const name = destination(s.id);
      // Declared once as a destination, and pointed at from the contents.
      expect(pdf.split(`(${name})`).length - 1).toBeGreaterThanOrEqual(2);
    }
    expect((pdf.match(/\/Subtype \/Link/g) || []).length).toBeGreaterThanOrEqual(sections.length);
    expect((pdf.match(/\/Title \(/g) || []).length).toBeGreaterThanOrEqual(sections.length);
    expect(pdf).not.toContain('(section-admin-');
  });

  test('is laid out in the outline, a part for each menu', async () => {
    const { renderHowItWorks } = require('../lib/howItWorksPdf');
    const sections = docs.sectionsFor(ADMIN);
    const pdf = (await renderHowItWorks({ sections, menus: docs.menusFor(sections), admin: true })).toString('latin1');
    // A bookmark for each part, in the outline's order.
    const marks = [...pdf.matchAll(/\/Title \(([^)]*)\)/g)].map(m => m[1]);
    const parts = docs.menusFor(sections).map(m => m.label);
    expect(marks.filter(t => parts.includes(t))).toEqual(parts);
  });

  test('prints every section even with no menus to sort them under', async () => {
    const { renderHowItWorks, destination } = require('../lib/howItWorksPdf');
    const sections = docs.sectionsFor(MEMBER).slice(0, 3);
    const pdf = (await renderHowItWorks({ sections, menus: [{ id: 'nowhere', label: 'Nowhere' }] })).toString('latin1');
    for (const s of sections) expect(pdf).toContain(`(${destination(s.id)})`);
  });
});
