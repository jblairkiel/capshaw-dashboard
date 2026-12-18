const { buildEventIcs, icsFileName, readTimes } = require('../lib/eventIcs');

const NOW = new Date('2026-12-18T12:00:00Z');
const row = extra => ({ id: 7, title: 'Christmas Potluck', body: '', event_date: '2026-12-21', event_time: '6:00 PM', location: 'Fellowship Hall', ...extra });

describe('readTimes', () => {
  test.each([
    ['6:00 PM',            { start: 1080, end: 1140 }],
    ['6pm',                { start: 1080, end: 1140 }],
    ['6:30 p.m.',          { start: 1110, end: 1170 }],
    ['9:30 AM',            { start: 570,  end: 630 }],
    ['12 PM',              { start: 720,  end: 780 }],
    ['12:15 am',           { start: 15,   end: 75 }],
    ['Noon',               { start: 720,  end: 780 }],
    ['18:00',              { start: 1080, end: 1140 }],
    ['10:30 AM - 12 PM',   { start: 630,  end: 720 }],
    ['6 to 8 PM',          { start: 1080, end: 1200 }],
    ['6:00 – 7:30 pm',     { start: 1080, end: 1170 }],
  ])('reads %s', (text, expected) => {
    expect(readTimes(text)).toEqual(expected);
  });

  test.each(['', 'after services', '6', '25:00', '13 PM', '8 PM - 6 PM', 'TBD', '6:75 PM'])('leaves %p as no clock time', text => {
    expect(readTimes(text)).toBeNull();
  });
});

describe('buildEventIcs', () => {
  test('a timed event is in the church time zone, an hour long', () => {
    const ics = buildEventIcs(row(), NOW);
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('BEGIN:VTIMEZONE\r\nTZID:America/Chicago');
    expect(ics).toContain('DTSTART;TZID=America/Chicago:20261221T180000\r\n');
    expect(ics).toContain('DTEND;TZID=America/Chicago:20261221T190000\r\n');
    expect(ics).toContain('SUMMARY:Christmas Potluck\r\n');
    expect(ics).toContain('LOCATION:Fellowship Hall\r\n');
    expect(ics).toContain('UID:announcement-7@members.capshaw.org\r\n');
    expect(ics).toContain('DTSTAMP:20261218T120000Z\r\n');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  test('an event with no clock time is all day, with the typed time in its notes', () => {
    const ics = buildEventIcs(row({ event_time: 'after services', body: 'Bring a dish' }), NOW);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261221\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20261222\r\n');
    expect(ics).not.toContain('VTIMEZONE');
    expect(ics).toContain('DESCRIPTION:Time: after services\\n\\nBring a dish\r\n');
  });

  test('an all-day event at the end of a month ends on the first of the next', () => {
    expect(buildEventIcs(row({ event_date: '2026-12-31', event_time: '' }), NOW)).toContain('DTEND;VALUE=DATE:20270101');
  });

  test('commas, semicolons and line breaks are escaped', () => {
    const ics = buildEventIcs(row({ title: 'Singing; potluck, games', body: 'Line one\nLine two' }), NOW);
    expect(ics).toContain('SUMMARY:Singing\\; potluck\\, games');
    expect(ics).toContain('DESCRIPTION:Line one\\nLine two');
  });

  test('long lines are folded at 75 bytes', () => {
    const ics = buildEventIcs(row({ body: 'é'.repeat(100) }), NOW);
    for (const line of ics.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(ics).toMatch(/\r\n é/);
  });

  test('no date, or a date that is not one, gives nothing', () => {
    expect(buildEventIcs(row({ event_date: '' }), NOW)).toBeNull();
    expect(buildEventIcs(row({ event_date: '2026-02-30' }), NOW)).toBeNull();
    expect(buildEventIcs(null, NOW)).toBeNull();
  });
});

describe('icsFileName', () => {
  test('makes a short safe name from the title', () => {
    expect(icsFileName({ title: 'Christmas Potluck!' })).toBe('christmas-potluck.ics');
    expect(icsFileName({ title: '¡¡¡' })).toBe('event.ics');
  });
});
