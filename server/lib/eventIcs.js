// One calendar event as an .ics file, so a member can tap "Add to my
// calendar" and have a church event land in the calendar app on their phone.
//
// Dates are stored as YYYY-MM-DD and times as whatever the office typed
// ("6:00 PM", "6pm", "10:30 AM - 12 PM", "18:00", "after services"). A time
// that reads as a clock time becomes a timed event in the church's time zone;
// anything else becomes an all-day event with the typed time in its notes.

const TIME_ZONE = 'America/Chicago';
const HOST = 'members.capshaw.org';

// US Central, with the daylight-saving rules in force since 2007. Calendar
// apps know the zone by name, but the file format asks for it to be spelled
// out, and some stricter apps refuse a file that doesn't.
const VTIMEZONE = [
  'BEGIN:VTIMEZONE',
  `TZID:${TIME_ZONE}`,
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:-0600',
  'TZOFFSETTO:-0500',
  'TZNAME:CDT',
  'DTSTART:19700308T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:-0500',
  'TZOFFSETTO:-0600',
  'TZNAME:CST',
  'DTSTART:19701101T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
];

// "6", "6:30", "6pm", "6:30 p.m.", "18:00" -> minutes after midnight, or null.
// A bare hour with no am/pm and no minutes ("6") is too vague to trust.
function readClock(text, fallbackMeridiem = '') {
  const m = String(text).trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|noon)?$/);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  let meridiem = (m[3] || '').replace(/\./g, '');
  if (meridiem === 'noon') meridiem = 'pm';
  if (!meridiem && !m[2] && !fallbackMeridiem) return null;
  if (!meridiem && hour <= 12 && fallbackMeridiem && hour !== 0) meridiem = fallbackMeridiem;
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'am' && hour === 12) hour = 0;
    if (meridiem === 'pm' && hour !== 12) hour += 12;
  } else if (hour > 23) {
    return null;
  }
  return hour * 60 + minute;
}

// The start, and the end when the office gave one ("10:30 AM - 12 PM",
// "6 to 8 PM"). Without an end, an hour is assumed.
function readTimes(eventTime) {
  const text = String(eventTime || '').trim();
  if (!text) return null;
  if (/^noon$/i.test(text)) return { start: 12 * 60, end: 13 * 60 };
  const parts = text.split(/\s*(?:-|–|—|\bto\b|\buntil\b)\s*/i);
  if (parts.length > 2) return null;
  const endMeridiem = parts[1] ? (parts[1].toLowerCase().match(/[ap]\.?m/) || [''])[0].replace('.', '') : '';
  const start = readClock(parts[0], endMeridiem);
  if (start === null) return null;
  if (!parts[1]) return { start, end: start + 60 };
  const end = readClock(parts[1]);
  if (end === null || end <= start) return null;
  return { start, end };
}

const pad = n => String(n).padStart(2, '0');

function localStamp(date, minutes) {
  return `${date.replace(/-/g, '')}T${pad(Math.floor(minutes / 60))}${pad(minutes % 60)}00`;
}

function nextDay(date) {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return `${next.getUTCFullYear()}${pad(next.getUTCMonth() + 1)}${pad(next.getUTCDate())}`;
}

function escapeText(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

// Lines longer than 75 bytes are folded onto continuation lines that start
// with a space, without splitting a character in two.
function fold(line) {
  const out = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch);
    const limit = out.length === 0 ? 75 : 74;
    if (bytes + size > limit) {
      out.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n ');
}

function isValidDate(value) {
  const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function buildEventIcs(row, now = new Date()) {
  if (!isValidDate(row?.event_date)) return null;
  const times = readTimes(row.event_time);
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

  const notes = [];
  if (!times && row.event_time) notes.push(`Time: ${row.event_time}`);
  if (row.body) notes.push(row.body);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Capshaw Church of Christ//Member Portal//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...(times ? VTIMEZONE : []),
    'BEGIN:VEVENT',
    `UID:announcement-${row.id}@${HOST}`,
    `DTSTAMP:${stamp}`,
    ...(times
      ? [`DTSTART;TZID=${TIME_ZONE}:${localStamp(row.event_date, times.start)}`,
         `DTEND;TZID=${TIME_ZONE}:${localStamp(row.event_date, times.end)}`]
      : [`DTSTART;VALUE=DATE:${row.event_date.replace(/-/g, '')}`,
         `DTEND;VALUE=DATE:${nextDay(row.event_date)}`]),
    `SUMMARY:${escapeText(row.title || 'Church event')}`,
    ...(row.location ? [`LOCATION:${escapeText(row.location)}`] : []),
    ...(notes.length ? [`DESCRIPTION:${escapeText(notes.join('\n\n'))}`] : []),
    `URL:https://${HOST}/calendar`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

// A short, safe file name from the event's title.
function icsFileName(row) {
  const slug = String(row?.title || 'event').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${slug || 'event'}.ics`;
}

module.exports = { buildEventIcs, icsFileName, readTimes };
