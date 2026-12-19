// ─── Married couples ─────────────────────────────────────────────────────────
//
// Who is married to whom (table spouses, two rows per couple). What Blair
// asked for on Dec 18, 2026: attributes like the anniversary are linked
// between married people, so the couple has one value rather than two copies
// that can disagree.
//
// The one attribute a couple shares is their wedding anniversary (month, day
// and year). lib/personDates.js writes it to both spouses whenever either one
// saves, so everything that reads person_dates sees the same day for both.
// Everything else stays each person's own: a birthday, a cell number, work and
// school. The address, home phone and family photo already belong to the
// household, since people at one address are one household (lib/people.js).
//
// A spouse is picked on the profile, beside the anniversary, from the other
// people in the same household. Either spouse, or whoever looks after the
// directory, can change or remove the link.

const db = require('../db');
const { sameHousehold } = require('./people');

function spouseOf(directoryId) {
  const row = db.prepare('SELECT spouse_id FROM spouses WHERE directory_id = ?').get(directoryId);
  return row ? row.spouse_id : null;
}

function unlink(directoryId) {
  db.prepare('DELETE FROM spouses WHERE directory_id = ? OR spouse_id = ?').run(directoryId, directoryId);
}

// Marry a and b, taking each of them off any earlier link first.
function link(a, b, userId = null) {
  db.transaction(() => {
    unlink(a);
    unlink(b);
    const add = db.prepare('INSERT INTO spouses (directory_id, spouse_id, linked_by) VALUES (?, ?, ?)');
    add.run(a, b, userId ?? null);
    add.run(b, a, userId ?? null);
  })();
}

const getPerson = id => db.prepare('SELECT * FROM directory WHERE id = ?').get(id);

/**
 * Whether `spouseId` may be linked to `person`: someone else in their
 * household. Answers { ok } or { error }.
 */
function checkSpouse(person, spouseId) {
  const other = getPerson(spouseId);
  if (!other) return { error: 'That person is not in the directory' };
  if (other.id === person.id) return { error: 'Pick someone other than this person as their spouse' };
  if (!sameHousehold(person, other)) return { error: 'A spouse has to be in the same household' };
  return { ok: true, other };
}

/**
 * For the profile: who this person is married to, and who they could be
 * linked to (everyone else in the household), each with the anniversary on
 * their profile so the page can say which one the couple will keep. Only
 * people who may edit this household see the profile, and they may already
 * see those dates.
 */
function forProfile(person) {
  const datesOf = id => {
    const r = db.prepare('SELECT anniversary_month, anniversary_day, anniversary_year FROM person_dates WHERE directory_id = ?').get(id);
    return {
      anniversary_month: r?.anniversary_month ?? null,
      anniversary_day:   r?.anniversary_day ?? null,
      anniversary_year:  r?.anniversary_year ?? null,
    };
  };
  const id = spouseOf(person.id);
  const spouse = id ? getPerson(id) : null;
  const options = db.prepare('SELECT id, name, address, zip FROM directory WHERE id <> ? ORDER BY name ASC').all(person.id)
    .filter(other => sameHousehold(person, other))
    .map(other => ({ id: other.id, name: other.name, spouse_id: spouseOf(other.id), dates: datesOf(other.id) }));
  // A spouse who has since moved away stays listed, so the link can be seen
  // and removed.
  if (spouse && !options.some(o => o.id === spouse.id)) {
    options.push({ id: spouse.id, name: spouse.name, spouse_id: person.id, dates: datesOf(spouse.id) });
  }
  return {
    spouse: spouse ? { id: spouse.id, name: spouse.name } : null,
    spouse_options: options,
  };
}

module.exports = { spouseOf, link, unlink, checkSpouse, forProfile };
