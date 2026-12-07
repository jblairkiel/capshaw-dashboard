// ─── Work & School reference lists ────────────────────────────────────────────
//
// The lists behind the occupation and major pickers and the Find by work
// lookup, read from server/assets/reference/work-reference.json.gz (built by
// tools/reference/build-work-reference.js) into a few read-only tables the
// first time they are needed, and again whenever that file changes:
//
//   work_occupations  every O*NET-SOC occupation (about 1,000), with its field
//   work_related      O*NET's ranked related occupations for each
//   study_families    the CIP 2020 program families ("Engineering")
//   study_programs    every six-digit CIP program, i.e. a college major
//   work_ref_search   one full-text index over occupation names, O*NET's
//                     everyday job titles (about 54,000) and program names
//
// O*NET data: U.S. Department of Labor, Employment and Training Administration,
// licensed CC BY 4.0; credited on How It Works. CIP: National Center for
// Education Statistics.
//
// A code's place in the Standard Occupational Classification is in the code
// itself: "29-1141.00" is in major group 29 (a field here), minor group 29-1,
// broad occupation 29-114 and detailed occupation 29-1141. The lookup uses
// that to find people in close fields without any other table.

const fs     = require('fs');
const path   = require('path');
const zlib   = require('zlib');
const crypto = require('crypto');

const DEFAULT_FILE = path.join(__dirname, '..', 'assets', 'reference', 'work-reference.json.gz');

// The 23 SOC major groups, in the plain words the directory shows.
const FIELDS = [
  { id: '11', name: 'Management' },
  { id: '13', name: 'Business & Finance' },
  { id: '15', name: 'Computers & Math' },
  { id: '17', name: 'Engineering & Architecture' },
  { id: '19', name: 'Science' },
  { id: '21', name: 'Ministry & Social Services' },
  { id: '23', name: 'Legal' },
  { id: '25', name: 'Education' },
  { id: '27', name: 'Arts, Media & Sports' },
  { id: '29', name: 'Healthcare' },
  { id: '31', name: 'Healthcare Support' },
  { id: '33', name: 'Public Safety' },
  { id: '35', name: 'Food Service' },
  { id: '37', name: 'Building & Grounds' },
  { id: '39', name: 'Personal Care & Service' },
  { id: '41', name: 'Sales' },
  { id: '43', name: 'Office & Administration' },
  { id: '45', name: 'Farming & Forestry' },
  { id: '47', name: 'Construction & Trades' },
  { id: '49', name: 'Repair & Maintenance' },
  { id: '51', name: 'Manufacturing' },
  { id: '53', name: 'Transportation' },
  { id: '55', name: 'Military' },
];
const FIELD_NAMES = new Map(FIELDS.map(f => [f.id, f.name]));

// A few words this congregation is likely to type that O*NET files under a
// longer name. Added to whatever the directory keeper adds (work_local_terms).
// A code that is not in the list is ignored, so a newer O*NET release that
// renames one cannot break the picker.
const BUILT_IN_TERMS = [
  ['RN', '29-1141.00'],
  ['LPN', '29-2061.00'],
  ['CNA', '31-1131.00'],
  ['Pulpit Minister', '21-2011.00'],
  ['Youth Minister', '21-2021.00'],
  ['Rocket Scientist', '17-2011.00'],
];

const OCCUPATION_CODE = /^\d{2}-\d{4}\.\d{2}$/;
const PROGRAM_CODE    = /^\d{2}\.\d{4}$/;

const isOccupationCode = code => OCCUPATION_CODE.test(String(code || ''));
const isProgramCode    = code => PROGRAM_CODE.test(String(code || ''));

function fieldIdOf(code) {
  return isOccupationCode(code) ? code.slice(0, 2) : '';
}
function fieldNameOf(code) {
  return FIELD_NAMES.get(fieldIdOf(code)) || '';
}

// The groups a code sits in, narrowest last.
function groupsOf(code) {
  if (!isOccupationCode(code)) return null;
  return {
    field:    code.slice(0, 2),
    minor:    code.slice(0, 4),
    broad:    code.slice(0, 6),
    detailed: code.slice(0, 7),
  };
}

// ─── Source data ─────────────────────────────────────────────────────────────

let source = null;       // { data, hash }
let ready = new WeakSet();

function readFile(file) {
  const bytes = fs.readFileSync(file);
  return {
    data: JSON.parse(zlib.gunzipSync(bytes).toString('utf8')),
    hash: crypto.createHash('sha256').update(bytes).digest('hex'),
  };
}

function current() {
  if (!source) source = readFile(process.env.WORK_REFERENCE_FILE || DEFAULT_FILE);
  return source;
}

// Tests hand in a small list instead of the real one.
function useData(data) {
  source = data
    ? { data, hash: crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex') }
    : null;
}

function available() {
  try { current(); return true; } catch { return false; }
}

// "Registered Nurse Educator (RN Educator)" with short title "RN Educator" is
// shown as "Registered Nurse Educator"; "CEO (Chief Executive Officer)" with
// short title "CEO" as "Chief Executive Officer". The short form stays
// searchable either way.
function displayTitle(title, short) {
  const m = /^(.*\S)\s*\(([^()]+)\)$/.exec(title);
  if (!short || !m) return title;
  return m[1] === short ? m[2] : m[1];
}

// ─── Tables ──────────────────────────────────────────────────────────────────

function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS work_ref_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS work_occupations (
      code TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS work_related (
      code TEXT NOT NULL, related TEXT NOT NULL, rank INTEGER NOT NULL,
      PRIMARY KEY (code, related)
    );
    CREATE TABLE IF NOT EXISTS study_families (code TEXT PRIMARY KEY, title TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS study_programs (
      code TEXT PRIMARY KEY, title TEXT NOT NULL, family TEXT NOT NULL
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS work_ref_search USING fts5(
      text, display UNINDEXED, code UNINDEXED, kind UNINDEXED,
      tokenize = 'unicode61 remove_diacritics 2'
    );
  `);
}

function load(db, { data, hash }) {
  db.transaction(() => {
    for (const table of ['work_occupations', 'work_related', 'study_families', 'study_programs', 'work_ref_search']) {
      db.exec(`DELETE FROM ${table}`);
    }
    const occ = db.prepare('INSERT INTO work_occupations (code, title, description) VALUES (?, ?, ?)');
    const idx = db.prepare('INSERT INTO work_ref_search (text, display, code, kind) VALUES (?, ?, ?, ?)');
    for (const [code, title, description = ''] of data.occupations || []) {
      occ.run(code, title, description);
      idx.run(title, title, code, 'occupation');
    }
    for (const [title, code, short] of data.titles || []) {
      idx.run(short ? `${title} ${short}` : title, displayTitle(title, short), code, 'occupation');
    }
    const rel = db.prepare('INSERT OR IGNORE INTO work_related (code, related, rank) VALUES (?, ?, ?)');
    for (const [code, list] of Object.entries(data.related || {})) {
      list.forEach((related, i) => rel.run(code, related, i + 1));
    }
    const fam = db.prepare('INSERT INTO study_families (code, title) VALUES (?, ?)');
    for (const [code, title] of data.studyFamilies || []) fam.run(code, title);
    const prog = db.prepare('INSERT INTO study_programs (code, title, family) VALUES (?, ?, ?)');
    for (const [code, title] of data.studyPrograms || []) {
      prog.run(code, title, code.slice(0, 2));
      idx.run(title, title, code, 'major');
    }
    db.prepare(`INSERT INTO work_ref_meta (key, value) VALUES ('hash', ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(hash);
    db.prepare(`INSERT INTO work_ref_meta (key, value) VALUES ('sources', ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(JSON.stringify(data.sources || {}));
  })();
}

// Makes sure the tables hold the current file. Cheap after the first call.
function ensure(db) {
  if (ready.has(db)) return;
  createTables(db);
  const src = current();
  const stored = db.prepare("SELECT value FROM work_ref_meta WHERE key = 'hash'").get()?.value;
  if (stored !== src.hash) load(db, src);
  ready.add(db);
}

// Forgets which databases are loaded, after useData() in tests.
function reset() {
  ready = new WeakSet();
}

// ─── Lookups ─────────────────────────────────────────────────────────────────

function occupation(db, code) {
  if (!isOccupationCode(code)) return null;
  ensure(db);
  const row = db.prepare('SELECT code, title, description FROM work_occupations WHERE code = ?').get(code);
  return row ? { ...row, field: fieldNameOf(code), fieldId: fieldIdOf(code) } : null;
}

function program(db, code) {
  if (!isProgramCode(code)) return null;
  ensure(db);
  const row = db.prepare(`
    SELECT p.code, p.title, p.family, f.title AS familyTitle
      FROM study_programs p LEFT JOIN study_families f ON f.code = p.family
     WHERE p.code = ?`).get(code);
  return row || null;
}

function related(db, code) {
  if (!isOccupationCode(code)) return [];
  ensure(db);
  return db.prepare('SELECT related FROM work_related WHERE code = ? ORDER BY rank').all(code).map(r => r.related);
}

function studyFamilies(db) {
  ensure(db);
  return db.prepare('SELECT code, title FROM study_families ORDER BY title').all();
}

function sources(db) {
  ensure(db);
  try { return JSON.parse(db.prepare("SELECT value FROM work_ref_meta WHERE key = 'sources'").get()?.value || '{}'); }
  catch { return {}; }
}

// The words of a search, safe to hand to FTS5: letters and digits only, each
// matched as a prefix, all of them required.
function tokens(q) {
  return (String(q || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).slice(0, 8);
}

function localTerms(db, words) {
  const rows = db.prepare('SELECT term, code FROM work_local_terms').all().map(r => [r.term, r.code]);
  return [...BUILT_IN_TERMS, ...rows].filter(([term]) => {
    const own = tokens(term);
    return words.every(w => own.some(t => t.startsWith(w)));
  });
}

// Suggestions for the pickers. kind 'occupation' returns
// { title, code, occupation, field } — the title as the person would say it,
// and the occupation it belongs to; kind 'major' returns { title, code, family }.
// Best first: an exact match, then titles that start with what was typed,
// then the rest by how well they match, shorter titles before longer.
function search(db, q, { kind = 'occupation', limit = 8 } = {}) {
  const words = tokens(q);
  if (!words.length) return [];
  ensure(db);
  const typed = words.join(' ');

  const rows = db.prepare(`
    SELECT display, code, bm25(work_ref_search) AS rank
      FROM work_ref_search
     WHERE work_ref_search MATCH ? AND kind = ?
     ORDER BY rank LIMIT 300
  `).all(words.map(w => `"${w}"*`).join(' '), kind);

  const candidates = rows.map(r => ({ title: r.display, code: r.code, rank: r.rank }));
  if (kind === 'occupation') {
    for (const [term, code] of localTerms(db, words)) candidates.push({ title: term, code, rank: -1000 });
  }

  const score = c => {
    const t = tokens(c.title).join(' ');
    if (t === typed) return 0;
    if (t.startsWith(typed)) return 1;
    if (tokens(c.title).some(w => w.startsWith(words[0]))) return 2;
    return 3;
  };
  candidates.sort((a, b) => score(a) - score(b) || a.rank - b.rank || a.title.length - b.title.length);

  const seen = new Set();
  const out = [];
  for (const c of candidates) {
    const key = `${c.title.toLowerCase()}|${c.code}`;
    if (seen.has(key)) continue;
    if (kind === 'occupation') {
      const occ = occupation(db, c.code);
      if (!occ) continue;
      seen.add(key);
      out.push({ title: c.title, code: c.code, occupation: occ.title, field: occ.field });
    } else {
      const prog = program(db, c.code);
      if (!prog) continue;
      seen.add(key);
      out.push({ title: c.title, code: c.code, family: prog.familyTitle || '' });
    }
    if (out.length >= limit) break;
  }
  return out;
}

// The occupation codes that best match some words, for a typed search in
// Find by work: every occupation one of the top suggestions points at.
function codesMatching(db, q, limit = 6) {
  const seen = new Set();
  for (const s of search(db, q, { limit: 40 })) {
    seen.add(s.code);
    if (seen.size >= limit) break;
  }
  return [...seen];
}

module.exports = {
  FIELDS,
  BUILT_IN_TERMS,
  isOccupationCode,
  isProgramCode,
  fieldIdOf,
  fieldNameOf,
  groupsOf,
  displayTitle,
  available,
  ensure,
  useData,
  reset,
  occupation,
  program,
  related,
  studyFamilies,
  sources,
  search,
  codesMatching,
  tokens,
};
