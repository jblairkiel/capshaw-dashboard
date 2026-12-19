// ─── Birthdays and anniversaries from profiles ───────────────────────────────
//
// Each directory person's birthday and wedding anniversary (table person_dates,
// one row per person, no row when neither is filled in), typed on their profile
// by someone in their household or by whoever looks after the directory.
//
// What Blair asked for on Dec 16, 2026: members can give a birthday and an
// anniversary, and the years are not public. Every member sees the month and
// day on Birthdays & Anniversaries; the years are for the church office
// (admins and directory keepers), who use them to organize groups. The profile
// says so beside the year boxes (YEAR_NOTE).
//
// The church website keeps its own list of birthdays and anniversaries, which
// the portal copies every few hours (table anniversaries). calendarRows() turns
// these profile dates into rows of the same shape, and withProfileDates() puts
// them on the page beside the site's list, dropping a site row that is plainly
// the same person on the same day.
//
// A married couple keeps one anniversary (lib/spouses.js): saving either
// spouse's dates writes the anniversary to both, and the page shows the couple
// on one row.

const db = require('../db');
const { householdKey } = require('./people');
const spouses = require('./spouses');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

const KINDS = [
  { key: 'birth',       label: 'birthday' },
  { key: 'anniversary', label: 'anniversary' },
];

// The words shown beside the year boxes, and on the page for whoever can see
// the years. Kept here so the server's tests pin the wording the client shows.
const YEAR_NOTE = 'Years are not shown to other members. They only see the month and day. '
  + 'The church office keeps the years to help organize classes and groups.';

const EMPTY = Object.freeze({
  birth_month: null, birth_day: null, birth_year: null,
  anniversary_month: null, anniversary_day: null, anniversary_year: null,
});

const FIELDS = Object.keys(EMPTY);

// ─── Checking what was typed ─────────────────────────────────────────────────

// February 29 is a real birthday, so it is allowed whenever the year is not
// known, and checked against the year when it is.
function daysIn(month, year) {
  return new Date(year ?? 2000, month, 0).getDate();
}

// '' or null is "not given"; anything else must be a whole number.
function wholeNumber(value) {
  if (value === undefined || value === null || value === '') return { value: null };
  const n = Number(value);
  if (!Number.isInteger(n)) return { error: true };
  return { value: n };
}

// The whole section from a request body: { dates } or { error }. Leaving a
// month, day and year all blank clears that date.
function normalize(body, now = new Date()) {
  const src = body && typeof body === 'object' ? body : {};
  const dates = { ...EMPTY };
  const thisYear = now.getFullYear();

  for (const { key, label } of KINDS) {
    const month = wholeNumber(src[`${key}_month`]);
    const day   = wholeNumber(src[`${key}_day`]);
    const year  = wholeNumber(src[`${key}_year`]);
    if (month.error || day.error || year.error) {
      return { error: `The ${label} should be given as numbers` };
    }
    if (month.value === null && day.value === null && year.value === null) continue;
    if (month.value === null || day.value === null) {
      return { error: `Pick both the month and the day of the ${label}` };
    }
    if (month.value < 1 || month.value > 12) {
      return { error: `The ${label} month should be from 1 to 12` };
    }
    if (year.value !== null && (year.value < 1900 || year.value > thisYear)) {
      return { error: `The ${label} year should be four digits, from 1900 to ${thisYear}` };
    }
    if (day.value < 1 || day.value > daysIn(month.value, year.value)) {
      return { error: `${MONTHS[month.value - 1]} ${day.value}${year.value ? `, ${year.value}` : ''} is not a date` };
    }
    dates[`${key}_month`] = month.value;
    dates[`${key}_day`]   = day.value;
    dates[`${key}_year`]  = year.value;
  }

  if (dates.birth_year && dates.anniversary_year && dates.anniversary_year < dates.birth_year) {
    return { error: 'The anniversary year is before the birth year' };
  }
  return { dates };
}

const isEmpty = dates => FIELDS.every(f => dates[f] === null || dates[f] === undefined);

// ─── Reading and writing ─────────────────────────────────────────────────────

function fromRow(row) {
  if (!row) return { ...EMPTY };
  return Object.fromEntries(FIELDS.map(f => [f, row[f] ?? null]));
}

function get(directoryId) {
  return fromRow(db.prepare('SELECT * FROM person_dates WHERE directory_id = ?').get(directoryId));
}

function write(directoryId, dates, userId) {
  if (isEmpty(dates)) {
    db.prepare('DELETE FROM person_dates WHERE directory_id = ?').run(directoryId);
    return;
  }
  db.prepare(`
    INSERT INTO person_dates (
      directory_id, birth_month, birth_day, birth_year,
      anniversary_month, anniversary_day, anniversary_year, updated_at, updated_by
    ) VALUES (
      @directory_id, @birth_month, @birth_day, @birth_year,
      @anniversary_month, @anniversary_day, @anniversary_year, datetime('now'), @updated_by
    )
    ON CONFLICT(directory_id) DO UPDATE SET
      birth_month = excluded.birth_month, birth_day = excluded.birth_day, birth_year = excluded.birth_year,
      anniversary_month = excluded.anniversary_month, anniversary_day = excluded.anniversary_day,
      anniversary_year = excluded.anniversary_year,
      updated_at = excluded.updated_at, updated_by = excluded.updated_by
  `).run({ ...dates, directory_id: directoryId, updated_by: userId ?? null });
}

const anniversaryOf = dates => ({
  anniversary_month: dates.anniversary_month ?? null,
  anniversary_day:   dates.anniversary_day ?? null,
  anniversary_year:  dates.anniversary_year ?? null,
});

// Saves a person's dates. When they are married, the anniversary is the
// couple's, so it is written to the spouse too and the spouse's birthday is
// left as it was. Answers the person's dates as stored.
function save(directoryId, dates, userId) {
  db.transaction(() => {
    write(directoryId, dates, userId);
    const spouseId = spouses.spouseOf(directoryId);
    if (spouseId) {
      const theirs = get(spouseId);
      const shared = anniversaryOf(dates);
      const changed = Object.keys(shared).some(f => theirs[f] !== shared[f]);
      if (changed) write(spouseId, { ...theirs, ...shared }, userId);
    }
  })();
  return get(directoryId);
}

// "birthday March 14 and anniversary June 2", for the action history. The
// years are left out: the history is read by more people than the office.
function describe(dates) {
  const parts = KINDS
    .filter(({ key }) => dates[`${key}_month`])
    .map(({ key, label }) => `${label} ${MONTHS[dates[`${key}_month`] - 1]} ${dates[`${key}_day`]}`);
  return parts.join(' and ');
}

// ─── The Birthdays & Anniversaries page ──────────────────────────────────────

const lastWord  = name => String(name || '').trim().split(/\s+/).pop() || '';
const firstPart = name => String(name || '').trim().split(/\s+/).slice(0, -1).join(' ');

// "Ray & Jo Harris" when the couple share a surname, "Ray Harris & Jo Smith"
// when they do not.
function coupleNames(names) {
  if (names.length < 2) return names[0] || '';
  const surname = lastWord(names[0]);
  const shared = names.every(n => lastWord(n).toLowerCase() === surname.toLowerCase() && firstPart(n));
  return shared ? `${names.map(firstPart).join(' & ')} ${surname}` : names.join(' & ');
}

function row({ kind, key, names, month, day, year, people }) {
  return {
    key,
    kind,
    month:    MONTHS[month - 1],
    date:     `${month}/${day}`,
    names,
    monthNum: month,
    day,
    year:     year ?? null,
    // A year from a profile is always kept to the church office.
    hideYear: true,
    fromProfile: true,
    people,
  };
}

// One row per birthday, and one per couple's anniversary. A linked couple
// (lib/spouses.js) is one couple wherever they live; otherwise people at the
// same address who gave the same anniversary day are, as before spouses could
// be linked.
function calendarRows() {
  const people = db.prepare(`
    SELECT d.id, d.name, d.address, d.zip, pd.*, s.spouse_id
      FROM person_dates pd JOIN directory d ON d.id = pd.directory_id
      LEFT JOIN spouses s ON s.directory_id = d.id
     ORDER BY d.id ASC
  `).all();

  const rows = [];
  for (const p of people) {
    if (p.birth_month) {
      rows.push(row({ kind: 'birthday', key: `b-${p.id}`, names: p.name, month: p.birth_month,
        day: p.birth_day, year: p.birth_year, people: [p.id] }));
    }
  }

  const couples = new Map();
  for (const p of people) {
    if (!p.anniversary_month) continue;
    const k = p.spouse_id
      ? `couple#${Math.min(p.id, p.spouse_id)}-${Math.max(p.id, p.spouse_id)}`
      : `${householdKey(p)}#${p.anniversary_month}-${p.anniversary_day}`;
    if (!couples.has(k)) couples.set(k, []);
    couples.get(k).push(p);
  }
  for (const group of couples.values()) {
    const first = group[0];
    rows.push(row({
      kind: 'anniversary',
      key:  `a-${group.map(p => p.id).join('-')}`,
      names: coupleNames(group.map(p => p.name)),
      month: first.anniversary_month,
      day:   first.anniversary_day,
      year:  group.map(p => p.anniversary_year).find(y => y) ?? null,
      people: group.map(p => p.id),
    }));
  }
  return rows.sort((a, b) => a.monthNum - b.monthNum || a.day - b.day || a.names.localeCompare(b.names));
}

// Same guess the bulletin and the page make about the site's list: a couple
// ("Ray & Jo Harris") or a count of years is an anniversary.
function siteKind(names) {
  const s = String(names || '');
  return /\s(?:&|and)\s/i.test(s) || /\b\d+\s*(?:yr|year)s?\b/i.test(s) ? 'anniversary' : 'birthday';
}

const words = s => new Set(String(s || '').toLowerCase().match(/[a-z']+/g) || []);

// Whether a row from the church website is the same birthday or anniversary
// as one from a profile: the same day, the same kind, and the site's names
// carry the surname and a first name of somebody on the profile row.
function sameEntry(site, profileRow, nameOf) {
  if (Number(site.monthNum) !== profileRow.monthNum || Number(site.day) !== profileRow.day) return false;
  if (siteKind(site.names) !== profileRow.kind) return false;
  const have = words(site.names);
  return profileRow.people.some(id => {
    const name = nameOf.get(id) || '';
    const surname = lastWord(name).toLowerCase();
    const first = (firstPart(name).split(/\s+/)[0] || '').toLowerCase();
    return !!surname && !!first && have.has(surname) && have.has(first);
  });
}

// The page's list with the profile dates added. A site row that is the same
// person on the same day gives way to the profile's, which carries the year
// for the office and keeps it from everybody else.
function withProfileDates(data) {
  if (!data) return data;
  const profile = calendarRows();
  if (!profile.length) return data;

  const ids = [...new Set(profile.flatMap(r => r.people))];
  const nameOf = new Map(ids.map(id => [id, db.prepare('SELECT name FROM directory WHERE id = ?').get(id)?.name || '']));

  const site = Array.isArray(data.anniversaries) ? data.anniversaries : [];
  const kept = site.filter(s => !profile.some(p => sameEntry(s, p, nameOf)));
  const merged = [...kept, ...profile.map(({ people, ...r }) => r)]
    .sort((a, b) => (a.monthNum - b.monthNum) || (a.day - b.day));
  return { ...data, anniversaries: merged };
}

module.exports = {
  MONTHS,
  YEAR_NOTE,
  EMPTY,
  normalize,
  isEmpty,
  get,
  save,
  describe,
  coupleNames,
  calendarRows,
  sameEntry,
  withProfileDates,
};
