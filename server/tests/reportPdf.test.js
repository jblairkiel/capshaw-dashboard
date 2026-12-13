// The weekly reports as PDFs (server/lib/reportPdf.js). The pages are drawn
// from the numbers in lib/weeklyReport.js, read here from the hand-made
// congregation in helpers/reportFixture.js. pdfkit compresses what it draws,
// so rather than parse the file every string written to a page is caught on
// its way in (PDFDocument#text), and the pages are counted from the file.
jest.mock('../db', () => require('./helpers/memoryDb').createMemoryDb());

const PDFDocument = require('pdfkit');
const db = require('../db');
const wr = require('../lib/weeklyReport');
const { reportPdf, reportFilename, KINDS, weekLabel } = require('../lib/reportPdf');
const { seedReportData, clearReportData } = require('./helpers/reportFixture');

let drawn = [];
const originalText = PDFDocument.prototype.text;
const textSpy = jest.spyOn(PDFDocument.prototype, 'text').mockImplementation(function (str, ...rest) {
  drawn.push(String(str));
  return originalText.call(this, str, ...rest);
});
beforeEach(() => { drawn = []; });
afterAll(() => textSpy.mockRestore());

const pagesIn = pdf => (pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
const has = s => drawn.some(t => t.includes(s));
const draw = (kind, data) => {
  const pdf = reportPdf(kind, data);
  expect(Buffer.isBuffer(pdf)).toBe(true);
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.subarray(-6).toString()).toMatch(/%%EOF/);
  return pdf;
};

let seeded;
let empty;
beforeAll(() => {
  clearReportData(db);
  empty = wr.build({ date: '2026-11-11' });
  seedReportData(db);
  seeded = wr.build({ date: '2026-11-11' });
});

describe('names and labels', () => {
  test('a week inside one month, and one across two', () => {
    expect(weekLabel('2026-11-08', '2026-11-14')).toBe('November 8–14, 2026');
    expect(weekLabel('2026-11-29', '2026-12-05')).toBe('Nov 29 – Dec 5, 2026');
    expect(weekLabel('2026-12-27', '2027-01-02')).toBe('Dec 27 – Jan 2, 2027');
  });

  test('the file name is the report and the week, with nothing a file system dislikes', () => {
    expect(reportFilename('summary', { start: '2026-11-08', end: '2026-11-14' })).toBe('Weekly Summary - November 8-14, 2026.pdf');
    expect(reportFilename('analytical', { start: '2026-11-29', end: '2026-12-05' })).toBe('Weekly Analytical Report - Nov 29 - Dec 5, 2026.pdf');
  });

  test('two kinds of report, of two and four pages', () => {
    expect(Object.keys(KINDS)).toEqual(['summary', 'analytical']);
    expect(KINDS.summary.pages).toHaveLength(2);
    expect(KINDS.analytical.pages).toHaveLength(4);
  });

  test('an unknown kind is refused', () => {
    expect(() => reportPdf('monthly', seeded)).toThrow('No such report: monthly');
  });
});

describe('the summary', () => {
  test('two pages: the week, then the year so far, each with its footer', () => {
    const pdf = draw('summary', seeded);
    expect(pagesIn(pdf)).toBe(2);
    expect(drawn).toEqual(expect.arrayContaining([
      'Weekly Summary', 'This week', 'November 8–14, 2026', '2026 so far', 'January 1 – November 14, 2026',
    ]));
    expect(has('Weekly Summary · Page 1 of 2')).toBe(true);
    expect(has('Weekly Summary · Page 2 of 2')).toBe(true);
  });

  test('the headline service against its four-week average, giving, and guests', () => {
    draw('summary', seeded);
    expect(drawn).toEqual(expect.arrayContaining([
      'Sunday AM Worship attendance', '212', '6% above 4-week average',  // 212 against 200
      '$5,000', '19% above 4-wk avg',                                     // 5,000 against 4,200
      '1 first time · 2 returning',
    ]));
  });

  test('the portal tiles', () => {
    draw('summary', seeded);
    expect(drawn).toEqual(expect.arrayContaining([
      '4 members have an account', '100%', '2 of 2 members', 'by 2 members keeping records', 'of 4 members with an account',
      'Guests', 'Attendance', 'Some new page', 'Busiest: Sunday',
    ]));
  });

  test('the congregation cards and the songs sung', () => {
    draw('summary', seeded);
    expect(drawn).toEqual(expect.arrayContaining([
      '40%', 'of members marked were present', '2 of 3', 'jobs filled · 1 open', '12 people came',
      'reached this week · 1 still open', 'Amazing Grace · How Great Thou Art',
    ]));
  });

  test('the year page: averages against last year, giving, guests, and the rest', () => {
    draw('summary', seeded);
    expect(drawn).toEqual(expect.arrayContaining([
      'Average Sunday AM Worship', '198', '10% above last year',          // 198.4 against 180
      'Contributions so far', '$16.9K', 'last year by this date: $3,000',
      '33% came back again', 'Sunday AM Worship, every week this year', 'counted since Sep 1',
      '3 of 4 by 2 men', '2 of 3 follow-ups', '67%',
    ]));
    expect(has('Most-sung songs: Amazing Grace (2) · Be Still My Soul (1) · How Great Thou Art (1) · 3 different songs in all')).toBe(true);
  });

  test('with nothing recorded, every tile says so rather than drawing a zero as news', () => {
    const pdf = draw('summary', empty);
    expect(pagesIn(pdf)).toBe(2);
    expect(drawn).toEqual(expect.arrayContaining([
      'Attendance', 'no 4-week average to compare', 'no 4-wk avg to compare', 'No guests recorded',
      'counted once the portal has 30 days of visits', 'No pages counted yet.', 'Not taken this week',
      'No jobs on the schedule', 'None this week', 'No songs recorded yet this week.',
      'Average attendance', 'Not counted yet.',
    ]));
    expect(has('Busiest:')).toBe(false);
    expect(has('Most-sung songs')).toBe(false);
  });

  test('a week down on the weeks before, level giving, every job filled, and a long song list', () => {
    const data = structuredClone(seeded);
    data.week.attendance.headline = { ...data.week.attendance.headline, count: 150 };  // 150 against 200
    data.week.giving = { amount: 4200, avg4: 4200 };
    data.week.serving = { jobs: 2, filled: 2, open: [], people: 2 };
    data.week.songs = [{ iso: '2026-11-08', service: 'AM', leader: 'Ray', songs: Array.from({ length: 13 }, (_, i) => `Hymn ${i + 1}`) }];
    data.year.giving.total = 150000;
    data.year.giving.weeks = data.year.giving.weeks.map(w => ({ ...w, running: w.running * 10 }));
    draw('summary', data);
    expect(drawn).toEqual(expect.arrayContaining([
      '25% below 4-week average', 'level with 4-wk avg', 'jobs filled · none open', '$150K',
    ]));
    expect(has('Hymn 10 · and 3 more')).toBe(true);
    expect(has('Hymn 11')).toBe(false);
  });
});

describe('the analytical report', () => {
  test('four pages: the week, its portal, the year, and its portal', () => {
    const pdf = draw('analytical', seeded);
    expect(pagesIn(pdf)).toBe(4);
    expect(has('Weekly Analytical Report · Page 4 of 4')).toBe(true);
  });

  test('every service against the weeks before and last year, with signed changes', () => {
    draw('analytical', seeded);
    expect(drawn).toEqual(expect.arrayContaining(['Sunday AM Worship', '212', '200', '+6%', '190', '+12%', 'Youth Devo', '—']));
  });

  test('guests by name, the missing, open jobs, meetings and songs', () => {
    draw('analytical', seeded);
    expect(drawn).toEqual(expect.arrayContaining([
      'Guests (3)', 'Jo Reed', 'Nov 8 · Sunday AM Worship', 'First time', 'Returning', 'Toney, AL',
      'Lou Webb', '4 in a row', 'not this year', 'Pat Moss', 'Oct 18',
      'Serving: 2 of 3 jobs filled', 'Greeter',
      'Young Adults: Supper', 'Nov 8 · Sunday AM Worship · led by Ray', 'Nov 11 · Wednesday Bible Study',
      '2 started, 1 reached, 1 could not be reached, 1 still open.   Memory verses said in class: 1.',
    ]));
  });

  test('the week\'s portal page: each day, the pages, the keepers and who has been away', () => {
    draw('analytical', seeded);
    expect(drawn).toEqual(expect.arrayContaining([
      'Members who used the portal', 'Inactive 30+ days (2)', 'Cal', 'not since counting began', 'Ben', 'Sep 1',
      'Sun, Nov 8', 'Guest Tracker', 'Elsewhere', 'Ada', 'Busiest record keepers',
    ]));
  });

  test('the year: the heatmap scale, giving by month, guests by month, songs and groups', () => {
    draw('analytical', seeded);
    expect(drawn).toEqual(expect.arrayContaining([
      '30', '212 people', '$16,900 so far', 'Weekly average $4,225 · last year to this date $3,000',
      'Ladies Class', '3 different in 3 services', '4 meetings',
      'visits and pages counted since September 1, 2026', 'average 1',
    ]));
    expect(has('Serving: 3 of 4 jobs filled (75%) by 2 men.')).toBe(true);
  });

  test('with nothing recorded, each section says what is missing', () => {
    const pdf = draw('analytical', empty);
    expect(pagesIn(pdf)).toBe(4);
    expect(drawn).toEqual(expect.arrayContaining([
      'No roll call was taken this week.', 'No guests recorded this week.', 'Nobody has missed three in a row.',
      'Nothing on the serving schedule this week.', 'No group meetings this week.', 'No songs recorded yet.',
      'No pages counted yet.', 'Nothing changed.', 'Nobody made a change.',
      'Listed once the portal has counted 30 days of visits.', 'visits not counted yet', 'Not counted yet.',
    ]));
  });

  test('long lists are cut short with a count of the rest', () => {
    const data = structuredClone(seeded);
    data.week.guests.list = Array.from({ length: 9 }, (_, i) => ({
      name: `Guest ${i + 1}`, date: '2026-11-08', service: 'AM', invitedBy: '', place: '', firstTime: i % 2 === 0,
    }));
    data.week.serving = { jobs: 2, filled: 2, open: [], people: 2 };
    data.week.portal.inactive = [];
    draw('analytical', data);
    expect(drawn).toEqual(expect.arrayContaining(['Guest 6', 'and 3 more', 'Every job was filled.', 'Every member has used the portal in the last 30 days.']));
    expect(has('Guest 7')).toBe(false);
  });

  test('a long service name is shortened to fit its column', () => {
    const data = structuredClone(seeded);
    const long = 'The Annual Fall Gospel Meeting With Visiting Preachers From Three States';
    data.week.attendance.services.push({ service: long, count: 300, avg4: 400, lastYear: 300 });
    draw('analytical', data);
    expect(drawn.some(t => t.startsWith('The Annual Fall') && t.endsWith('…') && t.length < long.length)).toBe(true);
    expect(drawn).toEqual(expect.arrayContaining(['–25%', 'level']));
  });

  test('a long list of inactive members runs on to further pages', () => {
    const data = structuredClone(seeded);
    data.week.portal.inactive = Array.from({ length: 160 }, (_, i) => ({ name: `Member ${String(i + 1).padStart(3, '0')}`, lastVisit: i % 3 ? '2026-08-01' : null }));
    const pdf = draw('analytical', data);
    expect(pagesIn(pdf)).toBeGreaterThan(4);
    expect(has('Inactive 30+ days, continued')).toBe(true);
    for (const name of ['Member 001', 'Member 080', 'Member 081', 'Member 160']) expect(drawn).toContain(name);
    // Every page carries the right total in its footer.
    const total = pagesIn(pdf);
    expect(has(`Weekly Analytical Report · Page ${total} of ${total}`)).toBe(true);
  });

  test('a busy week\'s portal page starts the keepers on a page of their own when they do not fit', () => {
    const data = structuredClone(seeded);
    data.week.portal.pages = Array.from({ length: 30 }, (_, i) => ({ page: `p${i}`, label: `Page ${i}`, views: 30 - i, people: 1 }));
    const pdf = draw('analytical', data);
    expect(pagesIn(pdf)).toBeGreaterThan(4);
    expect(drawn.filter(t => t === 'Weekly Analytical Report').length).toBeGreaterThan(4);
  });
});
