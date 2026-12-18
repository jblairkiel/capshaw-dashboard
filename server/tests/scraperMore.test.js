// More of /api/members: the half-failures of a refresh that the main suite does
// not reach — a tracker that will not widen or whose later pages fail, a pager
// that never ends, sections whose fetch or parser throws, a save that fails —
// and the debug report for parsers that return odd shapes.
jest.mock('../db', () => {
  globalThis.__scraperMoreDb ||= require('./helpers/memoryDb').createMemoryDb();
  return globalThis.__scraperMoreDb;
});
jest.mock('../lib/capshawClient', () => {
  globalThis.__scraperMoreClient ||= {
    fetchPage:      jest.fn(),
    resetSession:   jest.fn(),
    parseCookies:   jest.requireActual('../lib/capshawClient').parseCookies,
    cookieStr:      jest.requireActual('../lib/capshawClient').cookieStr,
    mergeCookieStr: jest.requireActual('../lib/capshawClient').mergeCookieStr,
  };
  return globalThis.__scraperMoreClient;
});
jest.mock('../lib/directoryPhotos', () => {
  globalThis.__scraperMoreDirectory ||= { scrapeDirectory: jest.fn() };
  return globalThis.__scraperMoreDirectory;
});

const fs      = require('fs');
const request = require('supertest');
const express = require('express');
const db      = require('../db');

const { fetchPage }       = require('../lib/capshawClient');
const { scrapeDirectory } = require('../lib/directoryPhotos');

let scraper;

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/members', scraper.router);
  return app;
}

const ADMIN  = { id: 1, role: 'admin' };
const MEMBER = { id: 2, role: 'approved' };

const TABLES = ['attendance', 'sermons', 'job_assignments', 'visitor_visits', 'visitors',
                'anniversaries', 'deacon_duties', 'deacons', 'bulletins', 'directory', 'scraped_meta'];

const table = rows => `<table>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
const page  = (body, over = {}) => ({ status: 200, url: 'https://capshawchurch.org/members', body, ...over });

const ATTENDANCE_HTML = table([['01/05/25', 'AM', '142']]);
const DEACONS_HTML = 'Our Deacons <strong>Tom Nelson</strong><ul><li>Grounds upkeep</li><li>Benevolence fund</li></ul>';

const guest = name => `<span>${name}</span><h4>Visit History</h4>${table([['09/13/26', 'Sun AM']])}`;
const filter = `<form method="get" action="/members/visitor-tracker"><select name="range">
  <option value="90" selected>Last 90 Days</option><option value="all">All Time</option></select></form>`;

function serveSite(over = {}, fallback) {
  const site = {
    '/members/job-assignments':                   page(''),
    '/members/attendance':                        page(ATTENDANCE_HTML, { url: 'https://capshawchurch.org/members/attendance' }),
    '/members/sermons':                           page(''),
    '/members/visitor-tracker':                   page(''),
    '/members/anniversaries-members-non-members': page(''),
    '/members/deacons':                           page(''),
    '/members':                                   page(''),
    ...over,
  };
  fetchPage.mockImplementation(async p => {
    let out = site[p];
    if (out === undefined && fallback) out = fallback(p);
    if (out === undefined) throw new Error(`unexpected page fetch: ${p}`);
    if (out instanceof Error) throw out;
    return out;
  });
}

let logSpy, warnSpy, errorSpy;

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
  scraper = require('../routes/scraper');

  for (const t of TABLES) db.prepare(`DELETE FROM "${t}"`).run();
  try { fs.unlinkSync(process.env.CAPSHAW_DATA_FILE); } catch { /* not there */ }

  scrapeDirectory.mockResolvedValue({
    people:   [{ name: 'Ray Harris', email: 'ray@example.com', familyId: '1' }],
    families: [{ familyId: '1' }],
    warnings: [],
    summary:  { families: 1, people: 1, photos: 0, photosReused: 0, noPhoto: 1, photoErrors: 0 },
  });

  logSpy   = jest.spyOn(console, 'log').mockImplementation(() => {});
  warnSpy  = jest.spyOn(console, 'warn').mockImplementation(() => {});
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  logSpy.mockRestore(); warnSpy.mockRestore(); errorSpy.mockRestore();
  jest.dontMock('../lib/parsers');
});

// ─── The refresh ─────────────────────────────────────────────────────────────

describe('POST /api/members/update — sections that half-fail', () => {
  test('deacons are saved with their duties in order', async () => {
    serveSite({ '/members/deacons': page(DEACONS_HTML) });
    const res = await request(buildApp(ADMIN)).post('/api/members/update');
    expect(res.status).toBe(200);
    const { body: { data } } = await request(buildApp(MEMBER)).get('/api/members/data');
    expect(data.deacons).toEqual([{ name: 'Tom Nelson', duties: ['Grounds upkeep', 'Benevolence fund'] }]);
  });

  test('anniversaries and deacons that will not load keep what was there and say why', async () => {
    serveSite({
      '/members/anniversaries-members-non-members': new Error('timed out'),
      '/members/deacons': new Error('reset'),
    });
    const { body } = await request(buildApp(ADMIN)).post('/api/members/update');
    expect(body.success).toBe(true);
    expect(body.warnings).toEqual(expect.arrayContaining([
      'anniversaries: fetch error — timed out',
      'deacons: fetch error — reset',
    ]));
  });

  test('a visitor tracker that will not load is a fetch warning, not a failure', async () => {
    serveSite({ '/members/visitor-tracker': new Error('ECONNRESET') });
    const { body } = await request(buildApp(ADMIN)).post('/api/members/update');
    expect(body.success).toBe(true);
    expect(body.warnings).toContain('visitors: fetch error — ECONNRESET');
  });

  test('a widened tracker that comes back empty is ignored; the page as it came is read', async () => {
    serveSite({
      '/members/visitor-tracker': page(filter + guest('Only Recent')),
      '/members/visitor-tracker?range=all': page('', { status: 500 }),
    });
    const { body } = await request(buildApp(ADMIN)).post('/api/members/update');
    expect(body.warnings).toEqual([]);
    const names = db.prepare('SELECT name FROM visitors').all().map(r => r.name);
    expect(names).toEqual(['Only Recent']);
  });

  test('a widened tracker that throws is a warning, and the page as it came is read', async () => {
    serveSite({
      '/members/visitor-tracker': page(filter + guest('Only Recent')),
      '/members/visitor-tracker?range=all': new Error('socket hang up'),
    });
    const { body } = await request(buildApp(ADMIN)).post('/api/members/update');
    expect(body.warnings).toContain('visitors: could not widen the date filter — socket hang up');
    expect(db.prepare('SELECT name FROM visitors').all().map(r => r.name)).toEqual(['Only Recent']);
  });

  test('a later page that throws is a warning; the guests already read are kept', async () => {
    serveSite({
      '/members/visitor-tracker': page(`${guest('Dana Whitfield')}<a href="?page=2">2</a>`),
      '/members/visitor-tracker?page=2': new Error('boom'),
    });
    const { body } = await request(buildApp(ADMIN)).post('/api/members/update');
    expect(body.warnings).toContain(
      'visitors: /members/visitor-tracker?page=2 could not be loaded — boom; some guests may be missing');
    expect(db.prepare('SELECT name FROM visitors').all().map(r => r.name)).toEqual(['Dana Whitfield']);
  });

  test('a pager that never ends stops after 40 pages and says so', async () => {
    const at = n => `${guest(`Guest ${String.fromCharCode(64 + (n % 26) + 1)}${String.fromCharCode(64 + Math.floor(n / 26) + 1)}x`)}` +
      `<a href="?page=${n + 1}">${n + 1}</a><a href="?page=${n + 2}">${n + 2}</a>`;
    serveSite({ '/members/visitor-tracker': page(at(1)) }, p => {
      const m = p.match(/\?page=(\d+)$/);
      return m ? page(at(Number(m[1]))) : undefined;
    });
    const { body } = await request(buildApp(ADMIN)).post('/api/members/update');
    expect(body.warnings).toContain('visitors: stopped after 40 pages of the tracker — there may be more');
    const trackerFetches = fetchPage.mock.calls.filter(([p]) => p.startsWith('/members/visitor-tracker?page='));
    expect(trackerFetches).toHaveLength(40);
  });

  test('a section whose parser throws keeps the old data and reports the parse error', async () => {
    jest.resetModules();
    jest.doMock('../lib/parsers', () => ({
      ...jest.requireActual('../lib/parsers'),
      parseDeacons: () => { throw new Error('unexpected markup'); },
    }));
    scraper = require('../routes/scraper');
    serveSite({ '/members/deacons': page(DEACONS_HTML) });

    const { body } = await request(buildApp(ADMIN)).post('/api/members/update');
    expect(body.success).toBe(true);
    expect(body.warnings).toContain('deacons: parse error — unexpected markup');
  });

  test('job assignments without a month heading are saved with an empty month', async () => {
    serveSite({ '/members/job-assignments': page(table([['April 6'], ['AM', 'Usher', 'Bob']])) });
    await request(buildApp(ADMIN)).post('/api/members/update');
    expect(db.prepare('SELECT month, date, job, name FROM job_assignments').all())
      .toEqual([{ month: '', date: 'April 6', job: 'Usher', name: 'Bob' }]);
  });

  test('a save that fails is a 500 with the database error, and is logged', async () => {
    serveSite();
    db.exec('ALTER TABLE bulletins RENAME TO bulletins_hidden');
    try {
      const res = await request(buildApp(ADMIN)).post('/api/members/update');
      expect(res.status).toBe(500);
      expect(res.body.error).toMatch(/no such table: bulletins/);
      expect(errorSpy).toHaveBeenCalledWith('[scraper] SQLite save failed:', expect.stringMatching(/bulletins/));
    } finally {
      db.exec('ALTER TABLE bulletins_hidden RENAME TO bulletins');
    }
    // Nothing was half-written: the transaction rolled back.
    expect(db.prepare('SELECT COUNT(*) AS n FROM attendance').get().n).toBe(0);
  });

  test('runUpdate refuses to start a second refresh while one is running', async () => {
    let release;
    serveSite();
    const realImpl = fetchPage.getMockImplementation();
    fetchPage.mockImplementation(async p => {
      if (p === '/members/attendance') await new Promise(r => { release = r; });
      return realImpl(p);
    });

    const first = scraper.runUpdate();
    await expect(scraper.runUpdate()).rejects.toThrow('Update already in progress');
    const status = await request(buildApp(MEMBER)).get('/api/members/status');
    expect(status.body.updateInProgress).toBe(true);

    while (!release) await new Promise(r => setImmediate(r));
    release();
    await expect(first).resolves.toMatchObject({ warnings: [] });
  });
});

// ─── Anniversaries kept across a refresh ─────────────────────────────────────

describe('anniversaries kept across a refresh', () => {
  test('a stored row with no month, day or names does not trip the matching', async () => {
    db.prepare('INSERT INTO anniversaries (month, date, names, month_num, day, year, hide_year) VALUES (?,?,?,?,?,?,?)')
      .run('', '', '', 0, 0, 1990, 0);
    db.prepare('INSERT INTO anniversaries (month, date, names, month_num, day, year, hide_year) VALUES (?,?,?,?,?,?,?)')
      .run('March', '3/15', 'Pat & Lee Lane', 3, 15, 1962, 1);
    serveSite({
      '/members/anniversaries-members-non-members': page(table([['March'], ['3/15', 'Pat &amp; Lee Lane']])),
    });
    await request(buildApp(ADMIN)).post('/api/members/update');
    expect(db.prepare('SELECT names, year, hide_year FROM anniversaries').all())
      .toEqual([{ names: 'Pat & Lee Lane', year: 1962, hide_year: 1 }]);
  });
});

// ─── Reading back ────────────────────────────────────────────────────────────

describe('GET /api/members/data — reading back', () => {
  test('a meta row with no warnings stored reads as no warnings', async () => {
    db.prepare("INSERT INTO scraped_meta (id, last_updated, last_warnings) VALUES (1, 'then', '')").run();
    const { body: { data } } = await request(buildApp(MEMBER)).get('/api/members/data');
    expect(data.warnings).toEqual([]);
    expect(data.lastUpdated).toBe('then');
  });

  test('a database it cannot read falls back to the JSON copy', async () => {
    db.prepare("INSERT INTO scraped_meta (id, last_updated, last_warnings) VALUES (1, 'then', 'not json')").run();
    fs.writeFileSync(process.env.CAPSHAW_DATA_FILE, JSON.stringify({ lastUpdated: 'from json' }));
    const { body: { data } } = await request(buildApp(MEMBER)).get('/api/members/data');
    expect(data).toEqual({ lastUpdated: 'from json' });
  });

  test('an empty JSON copy reads as nothing at all', async () => {
    fs.writeFileSync(process.env.CAPSHAW_DATA_FILE, '{}');
    const { body } = await request(buildApp(MEMBER)).get('/api/members/data');
    expect(body.data).toBeNull();
  });
});

// ─── The debug report ────────────────────────────────────────────────────────

describe('GET /api/members/debug/:section — odd parser results', () => {
  function withParsers(over) {
    jest.resetModules();
    jest.doMock('../lib/parsers', () => ({ ...jest.requireActual('../lib/parsers'), ...over }));
    scraper = require('../routes/scraper');
  }

  test('a parser that throws is reported as a parse error, with no parsed block', async () => {
    withParsers({ parseSermons: () => { throw new Error('bad row'); } });
    fetchPage.mockResolvedValue(page(table([['x']])));
    const { body } = await request(buildApp(ADMIN)).get('/api/members/debug/sermons');
    expect(body.success).toBe(true);
    expect(body.report.parseError).toBe('bad row');
    expect(body.report).not.toHaveProperty('parsed');
  });

  test('an object with no assignments counts as none; a photo is shown as a placeholder', async () => {
    withParsers({
      parseJobAssignments: () => ({ month: 'May 2026' }),
      parseAttendance: () => [{ name: 'A', photo: { base64: 'AAAA' } }, null],
    });
    fetchPage.mockResolvedValue(page(''));
    const ja = await request(buildApp(ADMIN)).get('/api/members/debug/jobAssignments');
    expect(ja.body.report.parsed).toEqual({ shape: 'object', count: 0, month: 'May 2026', sample: [] });

    const att = await request(buildApp(ADMIN)).get('/api/members/debug/attendance');
    expect(att.body.report.parsed).toEqual({ shape: 'array', count: 2, sample: [{ name: 'A', photo: '(photo)' }, null] });
  });

  test('every entry is described from the end of the table before it', async () => {
    fetchPage.mockResolvedValue(page(`<p>first</p>${table([['a']])}<p>second entry</p>${table([['b']])}`));
    const { body } = await request(buildApp(ADMIN)).get('/api/members/debug/attendance');
    expect(body.report.eachEntryStartsWith).toEqual([
      { table: 0, html: '<p>first</p>' },
      { table: 1, html: '<p>second entry</p>' },
    ]);
    expect(body.report.controls).toEqual({ widestSpan: null, pager: [] });
  });

  test('a page with no body is reported as zero bytes', async () => {
    fetchPage.mockResolvedValue({ status: 200, url: 'u' });
    const { body } = await request(buildApp(ADMIN)).get('/api/members/debug/deacons');
    expect(body.report).toMatchObject({ bytes: 0, looksLikeLogin: false, pageNotFound: false, tables: [] });
  });
});
