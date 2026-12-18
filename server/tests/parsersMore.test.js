// More of the page parsers: the shapes and odd corners the main suite does not
// reach — job-assignment rows that are not quite right, guest cards with only
// some of their details, the tracker's controls written in other ways, and the
// directory exports with fields missing.
const {
  parseJobAssignments,
  parseAttendance,
  parseSermons,
  parseVisitors,
  parseVisitorTable,
  parseVisitorsInOrder,
  widestSpanQuery,
  pagerLinks,
  mergeVisitors,
  nameScore,
  parseAnniversaries,
  parseDeacons,
  parseDirectory,
  parseDirectoryFamilies,
  parseVCardPhoto,
  extractTablesPreservingCells,
} = require('../lib/parsers');

const table = rows => `<table>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;

// ─── Job assignments ─────────────────────────────────────────────────────────

describe('parseJobAssignments — rows that are not quite right', () => {
  test('a four-cell row whose first cell is neither blank nor a date is skipped', () => {
    const html = table([
      ['April 6'],
      ['Notes', 'AM', 'Usher', 'Bob'],
      ['AM', 'Usher', 'Ann'],
    ]);
    expect(parseJobAssignments(html).assignments).toEqual([
      { date: 'April 6', service: 'AM', job: 'Usher', name: 'Ann' },
    ]);
  });

  test('continuation rows with no date yet, or no job and no name, give nothing', () => {
    const html = table([
      ['', 'AM', 'Usher', 'Bob'],          // no date seen yet
      ['April 6', 'AM', '', ''],           // a date, but nobody and no job
      ['', 'PM', 'Reader', 'Cy'],
    ]);
    expect(parseJobAssignments(html).assignments).toEqual([
      { date: 'April 6', service: 'PM', job: 'Reader', name: 'Cy' },
    ]);
  });

  test('blank cells become empty strings rather than being dropped', () => {
    const html = table([
      ['April 6', '', 'Usher', 'Bob'],
      ['', 'AM', 'Usher', ''],
      ['', 'AM', '', 'Dee'],
    ]);
    expect(parseJobAssignments(html).assignments).toEqual([
      { date: 'April 6', service: '', job: 'Usher', name: 'Bob' },
      { date: 'April 6', service: 'AM', job: 'Usher', name: '' },
      { date: 'April 6', service: 'AM', job: '', name: 'Dee' },
    ]);
  });

  test('three-cell rows: no job and no name is skipped, blanks kept as empty strings', () => {
    const html = table([
      ['April 6'],
      ['AM', '', ''],
      ['', 'Usher', 'Bob'],
      ['AM', 'Usher', ''],
      ['AM', '', 'Ann'],
    ]);
    expect(parseJobAssignments(html).assignments).toEqual([
      { date: 'April 6', service: '', job: 'Usher', name: 'Bob' },
      { date: 'April 6', service: 'AM', job: 'Usher', name: '' },
      { date: 'April 6', service: 'AM', job: '', name: 'Ann' },
    ]);
  });

  test('a three-cell row before any date is not an assignment', () => {
    expect(parseJobAssignments(table([['AM', 'Usher', 'Bob']])).assignments).toEqual([]);
  });

  test('no month heading gives an empty month', () => {
    expect(parseJobAssignments('<p>nothing</p>')).toEqual({ month: '', assignments: [] });
  });

  test('extractTablesPreservingCells keeps blank cells but drops empty rows', () => {
    const html = table([['', 'a', ''], ['', '', '']]);
    expect(extractTablesPreservingCells(html)).toEqual([[['', 'a', '']]]);
  });
});

// ─── Attendance and sermons ──────────────────────────────────────────────────

describe('parseAttendance and parseSermons — rows that do not fit', () => {
  test('attendance: short rows and rows without a date are skipped, a bad count is 0', () => {
    const html = table([
      ['Date', 'Service', 'Count'],
      ['04/13/25', 'AM'],
      ['Total', 'AM', '200'],
      ['04/13/25', 'AM', 'n/a'],
    ]);
    expect(parseAttendance(html)).toEqual([{ date: '04/13/25', service: 'AM', count: 0 }]);
  });

  test('sermons: short rows and rows without a date are skipped, missing columns are blank', () => {
    const html = table([
      ['04/13/25', 'Title', 'Speaker'],
      ['Soon', 'Title', 'Speaker', 'Lesson'],
      ['04/13/25', 'Grace', 'Al Preacher', 'Sermon'],
    ]);
    expect(parseSermons(html)).toEqual([
      { date: '04/13/25', title: 'Grace', speaker: 'Al Preacher', type: 'Sermon', series: '', service: '' },
    ]);
  });
});

// ─── Visitors by heading ─────────────────────────────────────────────────────

describe('parseVisitors — headings', () => {
  test('a heading with no text is ignored, not taken as a guest', () => {
    const html = `<h3>Pat Lane</h3><h4><img src="x"></h4>${table([['04/13/25', 'AM']])}`;
    expect(parseVisitors(html)).toEqual([{ name: 'Pat Lane', visits: [{ date: '04/13/25', service: 'AM' }], comments: '' }]);
  });

  test('a visit row with only a date has an empty service', () => {
    const html = `<h3>Pat Lane</h3><h4>Visits</h4>${table([['04/13/25']])}`;
    expect(parseVisitors(html)[0].visits).toEqual([{ date: '04/13/25', service: '' }]);
  });

  test('a table with no dates outside a comments section holds nothing for the guest', () => {
    const html = `<h3>Pat Lane</h3><h4>History</h4>${table([['Nothing yet']])}<h4>Attendance</h4>${table([['04/13/25', 'PM']])}`;
    expect(parseVisitors(html)).toEqual([{ name: 'Pat Lane', visits: [{ date: '04/13/25', service: 'PM' }], comments: '' }]);
  });

  test('paragraphs outside a comments section, and empty ones inside it, are not comments', () => {
    const html = `<h3>Pat Lane</h3><p>Stray line</p><h4>Comments</h4><p> </p><p>Loved it</p>`;
    expect(parseVisitors(html)).toEqual([{ name: 'Pat Lane', visits: [], comments: 'Loved it' }]);
  });

  test("the site's menu heading opens a section of its own rather than a guest", () => {
    const html = `<h2>Menu</h2>${table([['04/13/25', 'AM']])}<h3>Pat Lane</h3>${table([['04/20/25', 'AM']])}`;
    expect(parseVisitors(html).map(g => g.name)).toEqual(['Pat Lane']);
  });
});

// ─── nameScore ───────────────────────────────────────────────────────────────

describe('nameScore', () => {
  test.each([
    ['', 0],
    [null, 0],
    ['x'.repeat(81), 0],
    ['Email-Protected', 0],
    ['protected_email', 0],
    ['Pat Lane 2', 0],
    ['pat@lane', 0],
    ['A B', 0],
    ['Pat Lane', 2],
    ['Ludwig van Beethoven', 2],
    ['pat lane', 1],
    ['Madonna', 1],
    ['A Very Long Name Indeed', 1],
  ])('%p scores %p', (text, score) => {
    expect(nameScore(text)).toBe(score);
  });

  test('a link drops a proper name to the middle rank', () => {
    expect(nameScore('Pat Lane', true)).toBe(1);
  });
});

// ─── Visitors read in page order ─────────────────────────────────────────────

describe('parseVisitorsInOrder — card details', () => {
  const card = (body, rows = [['04/13/25', 'AM']]) =>
    `<div>Pat Lane</div>${body}<h4>Visit History</h4>${table(rows)}`;

  test('an email address in a mailto link is read', () => {
    const [guest] = parseVisitorsInOrder(card('<a href="mailto:pat%40example.org?subject=hi">write</a>'));
    expect(guest.email).toBe('pat@example.org');
  });

  test('a map link whose query will not decode leaves the address out', () => {
    const [guest] = parseVisitorsInOrder(card('<a href="https://maps.google.com/?q=%E0%A4%A">map</a>'));
    expect(guest).not.toHaveProperty('address');
    expect(guest.name).toBe('Pat Lane');
  });

  test('a map link with an empty query leaves the address out', () => {
    const [guest] = parseVisitorsInOrder(card('<a href="https://maps.google.com/maps?q=%2C+%2C">map</a>'));
    expect(guest).not.toHaveProperty('address');
  });

  test('a street alone is the address, with no city or state', () => {
    const [guest] = parseVisitorsInOrder(card('<a href="https://maps.google.com/?q=12+Main+St">map</a>'));
    expect(guest).toMatchObject({ address: '12 Main St' });
    expect(guest).not.toHaveProperty('city');
    expect(guest).not.toHaveProperty('state');
  });

  test('street and state/zip with no city', () => {
    const [guest] = parseVisitorsInOrder(card('<a href="https://maps.google.com/?q=12+Main+St,+al+35773">map</a>'));
    expect(guest).toMatchObject({ address: '12 Main St', state: 'AL', zip: '35773' });
    expect(guest).not.toHaveProperty('city');
  });

  test('street and city with no state/zip', () => {
    const [guest] = parseVisitorsInOrder(card('<a href="https://maps.google.com/?q=12+Main+St,+Hazel+Green,+Alabama">map</a>'));
    expect(guest).toMatchObject({ address: '12 Main St', city: 'Hazel Green, Alabama' });
    expect(guest).not.toHaveProperty('state');
  });

  test('a visit row with only a date has an empty service', () => {
    const [guest] = parseVisitorsInOrder(card('', [['04/13/25']]));
    expect(guest.visits).toEqual([{ date: '04/13/25', service: '' }]);
  });

  test('a guest with only a written comment and no table is kept, with no details', () => {
    const html = '<div>Pat Lane</div><h4>Comments</h4><p>Came with family</p>';
    expect(parseVisitorsInOrder(html)).toEqual([{ name: 'Pat Lane', visits: [], comments: 'Came with family' }]);
  });

  test('a comment with nobody above it is held as a candidate name instead', () => {
    // The comments label comes first, so there is nobody to attach the text to;
    // the text is taken as the next guest's name.
    const html = '<h4>Comments</h4><p>Jo Guest</p><h4>Visits</h4>' + table([['04/13/25', 'AM']]);
    expect(parseVisitorsInOrder(html)).toEqual([
      { name: 'Jo Guest', visits: [{ date: '04/13/25', service: 'AM' }], comments: '' },
    ]);
  });

  test('a table with nobody named above it is skipped', () => {
    expect(parseVisitorsInOrder(table([['04/13/25', 'AM']]))).toEqual([]);
  });
});

// ─── The date-span dropdown ──────────────────────────────────────────────────

describe('widestSpanQuery — other ways a form is written', () => {
  const PATH = '/members/visitors';

  test('single-quoted and unquoted attributes are read', () => {
    const html = `<form action='/members/visitors'><select name=span>
      <option value='7' selected>Past week</option><option value=all>All</option></select></form>`;
    expect(widestSpanQuery(html, PATH)).toBe('/members/visitors?span=all');
  });

  test('action query parts with no value, or no key, are kept or dropped', () => {
    const html = `<form action="/members/visitors?flag&=x&a=1"><select name="span">
      <option value="7">1 week</option><option value="365">1 year</option></select></form>`;
    expect(widestSpanQuery(html, PATH)).toBe('/members/visitors?flag=&a=1&span=365');
  });

  test('inputs: untyped is text, unchecked boxes and buttons are left out, checked ones kept', () => {
    const html = `<form><input name="q" value="pat"><input type="checkbox" name="old">
      <input type="radio" name="kind" value="g" checked><input type="submit" name="go" value="Go">
      <input type="hidden" value="no name">
      <select name="span"><option value="30">Past month</option><option value="all">Show all</option></select></form>`;
    expect(widestSpanQuery(html, PATH)).toBe('/members/visitors?q=pat&kind=g&span=all');
  });

  test('a select with no name, or with no options, is passed over', () => {
    const html = `<form><select><option>All</option></select><select name="empty"></select></form>`;
    expect(widestSpanQuery(html, PATH)).toBe('');
  });

  test('a singular unit counts, and a blank option counts for least', () => {
    const html = `<form><select name="span"><option value=""></option><option value="d" selected>Today only day</option>
      <option value="m">This month</option></select></form>`;
    expect(widestSpanQuery(html, PATH)).toBe('/members/visitors?span=m');
  });

  test('an option label with no span in it counts for nothing', () => {
    const html = `<form><select name="span"><option value="a" selected>Alpha</option><option value="b">Beta</option></select></form>`;
    expect(widestSpanQuery(html, PATH)).toBe('');
  });

  test('an action on this site given as a full address is used as a path', () => {
    const html = `<form action="https://www.capshawchurch.org/members/visitors?x=1"><select name="span">
      <option value="7">1 week</option><option value="all">All</option></select></form>`;
    expect(widestSpanQuery(html, PATH)).toBe('/members/visitors?x=1&span=all');
  });

  test('an action on another site falls back to the page itself', () => {
    const html = `<form action="https://elsewhere.example/v"><select name="span">
      <option value="7">1 week</option><option value="all">All</option></select></form>`;
    expect(widestSpanQuery(html, '/members/visitors?page=2')).toBe('/members/visitors?span=all');
  });
});

// ─── The pager ───────────────────────────────────────────────────────────────

describe('pagerLinks — other ways a link is written', () => {
  const PATH = '/members/visitors';

  test('a full address on this site is followed, on another site it is not', () => {
    const html = `<a href="https://www.capshawchurch.org/members/visitors?page=2">2</a>
      <a href="https://other.example/members/visitors?page=3">3</a>`;
    expect(pagerLinks(html, PATH)).toEqual(['/members/visitors?page=2']);
  });

  test('an address that will not parse is not followed', () => {
    expect(pagerLinks('<a href="http://">2</a>', PATH)).toEqual([]);
  });

  test('query-only and relative links resolve against the page', () => {
    const html = `<a href="?page=2">2</a><a href="visitors?page=3">3</a>`;
    expect(pagerLinks(html, PATH)).toEqual(['/members/visitors?page=2', '/members/visitors?page=3']);
  });

  test('a same-path link with no page parameter counts only when marked rel=next', () => {
    const html = `<a href="/members/visitors?sort=name">Next</a><a rel="next" href="/members/visitors?sort=date">more</a>
      <a href="/members/visitors">Next</a>`;
    expect(pagerLinks(html, '/members/visitors?page=1')).toEqual(['/members/visitors?sort=date']);
  });

  test('the same target twice is listed once; aria labels count', () => {
    const html = `<a href="?page=2">2</a><a aria-label="Next page" href="?page=2"><i></i></a>`;
    expect(pagerLinks(html, PATH)).toEqual(['/members/visitors?page=2']);
  });

  test('javascript, mailto and fragment links are not pages', () => {
    const html = `<a href="#">2</a><a href="javascript:void(0)">3</a><a href="mailto:x@y">Next</a><a>4</a>`;
    expect(pagerLinks(html, PATH)).toEqual([]);
  });
});

// ─── Joining pages ───────────────────────────────────────────────────────────

describe('mergeVisitors — sparse entries', () => {
  test('a guest with no name is dropped; missing visit lists are treated as empty', () => {
    const merged = mergeVisitors([
      [{ name: '  ', visits: [{ date: '1/1/25', service: 'AM' }] }, { name: 'Pat Lane' }],
      [{ name: 'pat lane', phone: '555' }, { name: 'Pat Lane', visits: [{ date: '1/8/25', service: 'AM' }] }],
    ]);
    expect(merged).toEqual([
      { name: 'Pat Lane', visits: [{ date: '1/8/25', service: 'AM' }], phone: '555' },
    ]);
  });
});

// ─── One table of everybody ──────────────────────────────────────────────────

describe('parseVisitorTable', () => {
  test('a table of one row, or without name and date columns, is passed over', () => {
    const html = table([['Guest', 'Date']]) + table([['Who', 'When'], ['Pat', '1/1/25']]);
    expect(parseVisitorTable(html)).toEqual([]);
  });

  test('"Visitor" names the name column; no service column leaves the service blank', () => {
    const html = table([['Visitor', 'Date'], ['Pat Lane', '04/13/25'], ['Pat Lane', 'soon']]);
    expect(parseVisitorTable(html)).toEqual([
      { name: 'Pat Lane', visits: [{ date: '04/13/25', service: '' }], comments: '' },
    ]);
  });

  test('a row too short to reach the name or date column is handled', () => {
    const html = table([['Date', 'Guest', 'Service', 'Notes'], ['04/13/25'], ['04/20/25', 'Jo Guest']]);
    expect(parseVisitorTable(html)).toEqual([
      { name: 'Jo Guest', visits: [{ date: '04/20/25', service: '' }], comments: '' },
    ]);
  });

  test('comments from several rows are joined; a row with no date still adds its note', () => {
    const html = table([
      ['Name', 'Date', 'Service', 'Comment'],
      ['Pat Lane', '04/13/25', 'AM', 'First time'],
      ['Pat Lane', 'TBD', 'PM', 'Called'],
    ]);
    expect(parseVisitorTable(html)).toEqual([
      { name: 'Pat Lane', visits: [{ date: '04/13/25', service: 'AM' }], comments: 'First time\nCalled' },
    ]);
  });

  test('a table with the right columns but nobody in it gives way to the next table', () => {
    const html = table([['Date', 'Name'], ['04/13/25']]) + table([['Guest', 'Date'], ['Ann Lee', '04/13/25']]);
    expect(parseVisitorTable(html).map(g => g.name)).toEqual(['Ann Lee']);
  });
});

// ─── Anniversaries ───────────────────────────────────────────────────────────

describe('parseAnniversaries — years and stray rows', () => {
  const html = table([['nav']]) + table([
    ['3/1', 'Before any month'],
    ['March'],
    ['Heading', 'Names'],
    ['3/15/05', 'Recent Pair'],
    ['3/16/1850', 'Too Old'],
    ['3/17/962', 'Three Digits'],
    ['3/18/ab', 'No Year'],
  ]);

  test('the longest table is the one read, and rows before a month are skipped', () => {
    const rows = parseAnniversaries(html);
    expect(rows.map(r => r.names)).toEqual(['Recent Pair', 'Too Old', 'Three Digits', 'No Year']);
  });

  test('a two-digit year in this century, and years that cannot be right', () => {
    const [recent, old, three, none] = parseAnniversaries(html);
    expect(recent).toMatchObject({ year: 2005, date: '3/15' });
    expect(old).toMatchObject({ year: null, date: '3/16/1850' });
    expect(three).toMatchObject({ year: null, date: '3/17/962' });
    expect(none).toMatchObject({ year: null, date: '3/18/ab', monthNum: 3, day: 18 });
  });
});

// ─── Deacons ─────────────────────────────────────────────────────────────────

describe('parseDeacons — a name with no duties', () => {
  test('is left out', () => {
    const html = 'Our Deacons <strong>Al Deacon</strong><p>no list</p><strong>Bo Deacon</strong><ul><li>Building upkeep</li></ul>';
    expect(parseDeacons(html)).toEqual([{ name: 'Bo Deacon', duties: ['Building upkeep'] }]);
  });
});

// ─── vCard photos ────────────────────────────────────────────────────────────

describe('parseVCardPhoto', () => {
  test('no photo property, or an empty one, is no photo', () => {
    expect(parseVCardPhoto({ FN: ['x'] })).toBeNull();
    expect(parseVCardPhoto({ PHOTO: ['  '] })).toBeNull();
    expect(parseVCardPhoto({ PHOTO: [] })).toBeNull();
  });

  test('a data URI', () => {
    expect(parseVCardPhoto({ PHOTO: ['data:IMAGE/PNG;base64,AAAA'] }))
      .toEqual({ base64: 'AAAA', mime: 'image/png', url: null });
  });

  test('a URL, typed or not', () => {
    expect(parseVCardPhoto({ 'PHOTO;VALUE=URI': ['https://x.example/p.jpg'] }))
      .toEqual({ base64: null, mime: 'image/jpeg', url: 'https://x.example/p.jpg' });
    expect(parseVCardPhoto({ 'PHOTO;VALUE=URI;TYPE=image/gif': ['http://x.example/p'] }))
      .toEqual({ base64: null, mime: 'image/gif', url: 'http://x.example/p' });
  });

  test('inline base64 with the type spelled several ways', () => {
    expect(parseVCardPhoto({ 'PHOTO;ENCODING=b;TYPE=JPG': ['AA BB'] }))
      .toEqual({ base64: 'AABB', mime: 'image/jpeg', url: null });
    expect(parseVCardPhoto({ 'PHOTO;ENCODING=BASE64;TYPE=PNG': ['CC'] }))
      .toEqual({ base64: 'CC', mime: 'image/png', url: null });
    expect(parseVCardPhoto({ 'PHOTO;ENCODING=b': ['DD'] }))
      .toEqual({ base64: 'DD', mime: 'image/jpeg', url: null });
  });

  test('a value in no form it recognises is no photo', () => {
    expect(parseVCardPhoto({ 'PHOTO;TYPE=JPEG': ['not-a-url'] })).toBeNull();
  });
});

// ─── The vCard directory ─────────────────────────────────────────────────────

describe('parseDirectory — cards with parts missing', () => {
  test('a card without a name is skipped; lines without a colon are ignored', () => {
    const vcf = 'BEGIN:VCARD\nN:Lane;Pat\nEND:VCARD\nBEGIN:VCARD\nFN:Ann Lee\nnot a property\nEND:VCARD';
    expect(parseDirectory(vcf).map(m => m.name)).toEqual(['Ann Lee']);
  });

  test('a short address and empty phone and email values are blank, a repeated key keeps the first', () => {
    const vcf = [
      'BEGIN:VCARD',
      'FN:Ann Lee',
      'ADR;HOME:;;12 Main St',
      'TEL;HOME:',
      'TEL;CELL:',
      'EMAIL;INTERNET:',
      'EMAIL;INTERNET:second@example.org',
      'END:VCARD',
    ].join('\r\n');
    expect(parseDirectory(vcf)).toEqual([{
      name: 'Ann Lee', address: '12 Main St', city: '', state: '', zip: '',
      phone: '', cell: '', email: '', notes: '', photo: null,
    }]);
  });

  test('an empty address value is all blanks', () => {
    const [m] = parseDirectory('BEGIN:VCARD\nFN:Bo\nADR:\nEND:VCARD');
    expect(m).toMatchObject({ address: '', city: '', state: '', zip: '' });
  });

  test('folded lines are joined and a photo is read', () => {
    const vcf = 'BEGIN:VCARD\r\nFN:Cy\r\nPHOTO;ENCODING=b;TYPE=JPEG:AAAA\r\n BBBB\r\nEND:VCARD\r\n';
    expect(parseDirectory(vcf)[0].photo).toEqual({ base64: 'AAAABBBB', mime: 'image/jpeg', url: null });
  });
});

// ─── Directory family cards ──────────────────────────────────────────────────

describe('parseDirectoryFamilies — cards with parts missing', () => {
  test('a card with no picture is skipped; one with no title has an empty name and no version', () => {
    const html =
      '<a class="c-card" href="/members/directory/family/1"><h2 class="c-title">No Picture</h2></a>' +
      '<a class="c-card" href="/members/directory/family/2"><img src="/img/thumbs/fam2.jpg"></a>';
    expect(parseDirectoryFamilies(html)).toEqual([{
      familyId: '2', familyName: '', thumbUrl: '/img/thumbs/fam2.jpg',
      fullUrl: '/img/fam2.jpg', version: '', hasPhoto: true,
    }]);
  });
});
