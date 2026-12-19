// ─── Linking couples from what is already on file ────────────────────────────
//
// Before the spouses table (lib/spouses.js) existed, each married person kept
// their own copy of the wedding anniversary, and Birthdays & Anniversaries
// guessed who was a couple: people at the same address who gave the same day.
// When the table first appears, linkCouplesOnFile() links the couples the
// portal can see:
//
//   - two people at one address who both gave an anniversary are a couple,
//     whether or not the days agree;
//   - in a household where more than two gave one, two people who gave the
//     same day are a couple, the way the page already showed them.
//
// When the two copies disagree, sharedAnniversary() picks the one saved most
// recently, since a later edit is more likely the correction. Either spouse
// can change it, or unlink, from their profile.
//
// Takes the database as an argument rather than requiring ../db, because
// schema.js runs this while the database module is still being built.

const { householdKey } = require('./people');

const ANNIVERSARY = ['anniversary_month', 'anniversary_day', 'anniversary_year'];

const hasAnniversary = row => !!(row && row.anniversary_month && row.anniversary_day);
const sameDay = (a, b) => a.anniversary_month === b.anniversary_month && a.anniversary_day === b.anniversary_day;

// The later of two saves. SQLite's datetime('now') strings sort as times; a
// missing one counts as oldest.
function newer(a, b) {
  const ta = String(a.updated_at || '');
  const tb = String(b.updated_at || '');
  if (ta !== tb) return ta > tb ? a : b;
  return (a.directory_id ?? a.id) <= (b.directory_id ?? b.id) ? a : b;
}

const pick = row => ({
  anniversary_month: row.anniversary_month ?? null,
  anniversary_day:   row.anniversary_day ?? null,
  anniversary_year:  row.anniversary_year ?? null,
});

/**
 * The one anniversary a couple keeps, from each spouse's person_dates row
 * (either may be missing): the only one given; the shared day, with a year
 * from whichever has one (the newer save's when both do); or, when the days
 * differ, the newer save's.
 */
function sharedAnniversary(a, b) {
  const aHas = hasAnniversary(a);
  const bHas = hasAnniversary(b);
  if (!aHas && !bHas) return { anniversary_month: null, anniversary_day: null, anniversary_year: null };
  if (!bHas) return pick(a);
  if (!aHas) return pick(b);
  const keep = newer(a, b);
  const other = keep === a ? b : a;
  const out = pick(keep);
  if (sameDay(a, b) && !out.anniversary_year) out.anniversary_year = other.anniversary_year ?? null;
  return out;
}

const differs = (row, shared) => ANNIVERSARY.some(f => (row[f] ?? null) !== shared[f]);

/**
 * Link the couples the directory already shows (see the note at the top) and
 * give each couple its one anniversary. Answers { linked, reconciled }: how
 * many couples were linked, and how many of those had two different
 * anniversaries on file.
 */
function linkCouplesOnFile(db) {
  const rows = db.prepare(`
    SELECT pd.*, d.address, d.zip
      FROM person_dates pd JOIN directory d ON d.id = pd.directory_id
     WHERE pd.anniversary_month IS NOT NULL AND pd.anniversary_day IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM spouses s WHERE s.directory_id = pd.directory_id)
     ORDER BY pd.directory_id ASC
  `).all();

  const households = new Map();
  for (const r of rows) {
    const key = householdKey({ id: r.directory_id, address: r.address, zip: r.zip });
    if (!households.has(key)) households.set(key, []);
    households.get(key).push(r);
  }

  const couples = [];
  for (const people of households.values()) {
    if (people.length === 2) { couples.push(people); continue; }
    const byDay = new Map();
    for (const p of people) {
      const k = `${p.anniversary_month}-${p.anniversary_day}`;
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(p);
    }
    for (const pair of byDay.values()) if (pair.length === 2) couples.push(pair);
  }

  const link = db.prepare('INSERT INTO spouses (directory_id, spouse_id) VALUES (?, ?)');
  const setAnniversary = db.prepare(`
    UPDATE person_dates
       SET anniversary_month = @anniversary_month, anniversary_day = @anniversary_day,
           anniversary_year = @anniversary_year
     WHERE directory_id = @directory_id
  `);

  let reconciled = 0;
  db.transaction(() => {
    for (const [a, b] of couples) {
      link.run(a.directory_id, b.directory_id);
      link.run(b.directory_id, a.directory_id);
      const shared = sharedAnniversary(a, b);
      if (!sameDay(a, b)) reconciled++;
      for (const p of [a, b]) {
        if (differs(p, shared)) setAnniversary.run({ ...shared, directory_id: p.directory_id });
      }
    }
  })();

  return { linked: couples.length, reconciled };
}

module.exports = { ANNIVERSARY, hasAnniversary, sharedAnniversary, linkCouplesOnFile };
