// ─── Work & School ───────────────────────────────────────────────────────────
//
// Each directory person's occupation and schooling (table person_work, one row
// per person, no row when nothing is filled in), the one-line summary the
// directory card shows, and the Find by work lookup.
//
// The rules Blair settled on Dec 7, 2026:
//   - Retired and Stay at home are two ticks, and only one may be on.
//     Ticking one makes the occupation a prior occupation, shown as
//     "(Retired) Electrical Engineer".
//   - There is no switch to hide work details: approved members see them, as
//     they see the rest of the directory.
//   - A K-12 child shows a grade; the school name stays hidden from other
//     households unless a parent turns on "Show the school name".
//   - One optional second occupation; employer and school are optional.
//
// The occupation and major lists come from lib/workReference.js. A title that
// is not on them is kept as typed, with no code.
//
// Each occupation sits in a category (lib/workCategories.js): its code's field
// unless one was picked for it by hand, by the person or by whoever looks after
// the directory (occupation_category, second_category).

const db  = require('../db');
const ref = require('./workReference');
const categories = require('./workCategories');
const { sameHousehold } = require('./people');

const STUDENT_LEVELS = ['k12', 'college', 'graduate', 'trade'];
const STUDENT_LABELS = {
  k12:      'Student',
  college:  'Student',
  graduate: 'Graduate student',
  trade:    'Trade school student',
};
const LEVEL_NAMES = {
  k12:      'K-12',
  college:  'College',
  graduate: 'Graduate school',
  trade:    'Trade school',
};
const GRADES = ['PK', 'K', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
const MAX_TEXT = 120;

const EMPTY = Object.freeze({
  occupation_title: '', occupation_code: '', occupation_category: '', employer: '',
  second_title: '', second_code: '', second_category: '',
  retired: false, stay_at_home: false,
  student_level: '', grade: '', major_title: '', major_code: '',
  school: '', show_school: false,
});

function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
}

function gradeLabel(grade) {
  if (grade === 'PK') return 'Pre-K';
  if (grade === 'K')  return 'Kindergarten';
  const n = Number(grade);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? `${ordinal(n)} grade` : '';
}

// ─── Reading and writing ─────────────────────────────────────────────────────

function fromRow(row) {
  if (!row) return { ...EMPTY };
  return {
    occupation_title: row.occupation_title,
    occupation_code:  row.occupation_code,
    occupation_category: row.occupation_category || '',
    employer:         row.employer,
    second_title:     row.second_title,
    second_code:      row.second_code,
    second_category:  row.second_category || '',
    retired:          !!row.retired,
    stay_at_home:     !!row.stay_at_home,
    student_level:    row.student_level,
    grade:            row.grade,
    major_title:      row.major_title,
    major_code:       row.major_code,
    school:           row.school,
    show_school:      !!row.show_school,
  };
}

function get(directoryId) {
  return fromRow(db.prepare('SELECT * FROM person_work WHERE directory_id = ?').get(directoryId));
}

function isEmpty(work) {
  return !work.occupation_title && !work.second_title && !work.employer
    && !work.retired && !work.stay_at_home && !work.student_level;
}

const text = value => String(value ?? '').replace(/\s+/g, ' ').trim();

// Checks and tidies what a form sent. Returns { work } or { error }.
// A code is kept only when it is on the reference list; the title shown is
// whatever the person picked or typed.
function normalize(body) {
  const b = body && typeof body === 'object' ? body : {};
  const work = { ...EMPTY };

  for (const key of ['occupation_title', 'employer', 'second_title', 'major_title', 'school']) {
    work[key] = text(b[key]);
    if (work[key].length > MAX_TEXT) {
      return { error: `Keep each answer under ${MAX_TEXT} characters` };
    }
  }

  work.retired      = b.retired === true;
  work.stay_at_home = b.stay_at_home === true;
  if (work.retired && work.stay_at_home) {
    return { error: 'Pick Retired or Stay at home, not both' };
  }

  for (const [titleKey, codeKey] of [['occupation_title', 'occupation_code'], ['second_title', 'second_code']]) {
    const code = text(b[codeKey]);
    if (!code || !work[titleKey]) continue;
    if (!ref.isOccupationCode(code) || !ref.occupation(db, code)) {
      return { error: 'That occupation is not on the list. Pick a suggestion, or save it as typed.' };
    }
    work[codeKey] = code;
  }

  // A category picked by hand. Picking the field the code already gives is
  // the same as leaving it to the code, so a later change of job moves it too.
  const known = categories.index();
  for (const [titleKey, codeKey, catKey] of [
    ['occupation_title', 'occupation_code', 'occupation_category'],
    ['second_title', 'second_code', 'second_category'],
  ]) {
    const cat = text(b[catKey]);
    if (!cat || !work[titleKey]) continue;
    if (!known.has(cat)) return { error: 'That category is not there any more. Pick another.' };
    work[catKey] = cat === ref.fieldIdOf(work[codeKey]) ? '' : cat;
  }

  // A second occupation with no first moves up.
  if (!work.occupation_title && work.second_title) {
    work.occupation_title    = work.second_title;
    work.occupation_code     = work.second_code;
    work.occupation_category = work.second_category;
    work.second_title    = '';
    work.second_code     = '';
    work.second_category = '';
  }

  const level = text(b.student_level);
  if (level && !STUDENT_LEVELS.includes(level)) {
    return { error: 'Student level must be K-12, College, Graduate school or Trade school' };
  }
  work.student_level = level;

  if (level === 'k12') {
    const grade = text(b.grade).toUpperCase();
    if (grade && !GRADES.includes(grade)) return { error: 'Pick a grade from Pre-K to 12' };
    work.grade = grade;
    work.major_title = '';
    work.show_school = b.show_school === true;
  } else if (level) {
    const code = text(b.major_code);
    if (code && work.major_title) {
      if (!ref.isProgramCode(code) || !ref.program(db, code)) {
        return { error: 'That major is not on the list. Pick a suggestion, or save it as typed.' };
      }
      work.major_code = code;
    }
  } else {
    work.major_title = '';
    work.school = '';
  }

  return { work };
}

function save(directoryId, work, userId) {
  if (isEmpty(work)) {
    db.prepare('DELETE FROM person_work WHERE directory_id = ?').run(directoryId);
    return { ...EMPTY };
  }
  db.prepare(`
    INSERT INTO person_work (
      directory_id, occupation_title, occupation_code, occupation_category, employer,
      second_title, second_code, second_category,
      retired, stay_at_home, student_level, grade, major_title, major_code, school, show_school,
      updated_at, updated_by
    ) VALUES (
      @directory_id, @occupation_title, @occupation_code, @occupation_category, @employer,
      @second_title, @second_code, @second_category,
      @retired, @stay_at_home, @student_level, @grade, @major_title, @major_code, @school, @show_school,
      datetime('now'), @updated_by
    )
    ON CONFLICT(directory_id) DO UPDATE SET
      occupation_title = excluded.occupation_title, occupation_code = excluded.occupation_code,
      occupation_category = excluded.occupation_category,
      employer = excluded.employer, second_title = excluded.second_title, second_code = excluded.second_code,
      second_category = excluded.second_category,
      retired = excluded.retired, stay_at_home = excluded.stay_at_home,
      student_level = excluded.student_level, grade = excluded.grade,
      major_title = excluded.major_title, major_code = excluded.major_code,
      school = excluded.school, show_school = excluded.show_school,
      updated_at = excluded.updated_at, updated_by = excluded.updated_by
  `).run({
    ...work,
    directory_id: directoryId,
    retired:      work.retired ? 1 : 0,
    stay_at_home: work.stay_at_home ? 1 : 0,
    show_school:  work.show_school ? 1 : 0,
    updated_by:   userId ?? null,
  });
  return get(directoryId);
}

// ─── What others see ─────────────────────────────────────────────────────────

// A K-12 child's school is shown to their own household, to whoever looks
// after the directory, and to everybody else only when a parent turned it on.
function schoolVisible(work, { ownHousehold = false, keeper = false } = {}) {
  if (!work.school) return false;
  if (work.student_level !== 'k12') return true;
  return work.show_school || ownHousehold || keeper;
}

// The work as a given viewer may see it.
function visibleTo(work, access) {
  return schoolVisible(work, access) ? work : { ...work, school: '' };
}

// The one line under a name on a directory card. Blank details add nothing.
//   Registered Nurse · Huntsville Hospital
//   (Retired) Electrical Engineer
//   (Stay at home)
//   Student · 8th grade
//   Student · Nursing major · UAH · Certified Nursing Assistant
//   Pharmacist · also Cattle Farmer
// The client builds the same line for the form's preview (client/src/lib/work.js).
function displayLine(work) {
  if (!work) return '';
  const parts = [];

  if (work.student_level) {
    parts.push(STUDENT_LABELS[work.student_level] || 'Student');
    if (work.student_level === 'k12') {
      if (work.grade) parts.push(gradeLabel(work.grade));
    } else if (work.major_title) {
      parts.push(work.student_level === 'college' ? `${work.major_title} major` : work.major_title);
    }
    if (work.school) parts.push(work.school);
  }

  const status = work.retired ? '(Retired)' : work.stay_at_home ? '(Stay at home)' : '';
  const job = [status, work.occupation_title].filter(Boolean).join(' ');
  if (job) parts.push(work.employer && work.occupation_title ? `${job} · ${work.employer}` : job);
  if (work.second_title) parts.push(job ? `also ${work.second_title}` : work.second_title);

  return parts.join(' · ');
}

// ─── Everyone's, for the directory and the lookup ────────────────────────────

const PERSON_COLUMNS = `
  d.id, d.name, d.address, d.city, d.state, d.zip, d.phone, d.cell, d.email, d.photo, d.own_photo
`;

function everyone() {
  return db.prepare(`
    SELECT ${PERSON_COLUMNS}, w.*
      FROM person_work w JOIN directory d ON d.id = w.directory_id
     ORDER BY d.name COLLATE NOCASE
  `).all().map(row => ({ person: row, work: fromRow(row) }));
}

function accessFor(viewer, self, person) {
  return { ownHousehold: !!self && sameHousehold(self, person), keeper: !!viewer?.keeper };
}

function selfOf(viewer) {
  return viewer?.directory_id
    ? db.prepare('SELECT id, address, zip FROM directory WHERE id = ?').get(viewer.directory_id)
    : null;
}

// Card lines for every person who filled something in, as the viewer may see
// them, plus the field of their occupation so a tap can open the lookup there.
function directoryLines(viewer) {
  const self = selfOf(viewer);
  const idx = categories.index();
  const out = {};
  for (const { person, work } of everyone()) {
    const shown = visibleTo(work, accessFor(viewer, self, person));
    const field = work.occupation_title ? categories.effective(work.occupation_code, work.occupation_category, idx) : '';
    out[person.id] = {
      line:  displayLine(shown),
      code:  work.occupation_code,
      field,
      field_name: idx.get(field) || '',
      title: work.occupation_title,
      student: work.student_level,
    };
  }
  const total = db.prepare('SELECT COUNT(*) AS n FROM directory').get().n;
  return { lines: out, filled: Object.keys(out).length, total };
}

function statusOf(work) {
  if (work.retired) return 'retired';
  if (work.stay_at_home) return 'home';
  if (work.occupation_title) return 'working';
  return '';
}

// Counts for the browse list: people per field (by either occupation), and
// students per level.
// The 23 fields are always listed; a category a member added only once
// somebody is in it.
function fieldCounts() {
  const list = categories.all();
  const idx = new Map(list.map(c => [c.id, c.name]));
  const fields = new Map(list.map(c => [c.id, new Set()]));
  const students = { k12: 0, college: 0, graduate: 0, trade: 0 };
  let other = 0;
  for (const { person, work } of everyone()) {
    const cats = categoriesOf(work, idx);
    for (const id of cats) fields.get(id).add(person.id);
    if (work.student_level) students[work.student_level] += 1;
    if (!cats.length && work.occupation_title) other += 1;
  }
  return {
    fields: list
      .map(c => ({ id: c.id, name: c.name, custom: c.custom, count: fields.get(c.id).size }))
      .filter(c => !c.custom || c.count),
    students,
    unmatched: other,
  };
}

// ─── Find by work ────────────────────────────────────────────────────────────

const normalizeWords = s => ref.tokens(s);

function textMatches(value, words) {
  if (!value || !words.length) return false;
  const own = normalizeWords(value);
  return words.every(w => own.some(t => t.startsWith(w)));
}

function codesOf(work) {
  return [work.occupation_code, work.second_code].filter(Boolean);
}

// The categories a person's occupations are in (none, one or two).
function categoriesOf(work, idx) {
  const out = [];
  if (work.occupation_title) out.push(categories.effective(work.occupation_code, work.occupation_category, idx));
  if (work.second_title)     out.push(categories.effective(work.second_code, work.second_category, idx));
  return out.filter(Boolean);
}

function resultOf(person, work, viewer, self, why, idx) {
  const shown = visibleTo(work, accessFor(viewer, self, person));
  const face = person.own_photo || person.photo || '';
  return {
    id:     person.id,
    name:   person.name,
    line:   displayLine(shown),
    phone:  person.phone || '',
    cell:   person.cell || '',
    email:  person.email || '',
    status: statusOf(work),
    student_level: work.student_level,
    grade:  work.student_level === 'k12' ? work.grade : '',
    field:  work.occupation_title ? categories.effective(work.occupation_code, work.occupation_category, idx) : '',
    occupation: work.occupation_code ? (ref.occupation(db, work.occupation_code)?.title || '') : '',
    why,
    has_photo:        !!face,
    has_own_photo:    !!person.own_photo,
    has_family_photo: !!person.photo,
    photo_version:    face.slice(0, 12),
  };
}

function passesStatus(work, status) {
  switch (status) {
    case 'working':  return statusOf(work) === 'working';
    case 'retired':  return work.retired;
    case 'home':     return work.stay_at_home;
    case 'student':  return !!work.student_level;
    default:         return true;
  }
}

// Finds people by an occupation code, by words, by field or among students.
// Returns bands, nearest first:
//   same   — the same job (same detailed occupation), or a title, employer,
//            major or school matching the words
//   group  — the same occupation group (same broad or minor SOC group)
//   related — O*NET's related occupations
// A field or student list is one band.
function find(viewer, { code = '', q = '', field = '', students = '', status = '', includeRetired = true } = {}) {
  const self = selfOf(viewer);
  const idx = categories.index();
  const people = everyone().filter(({ work }) =>
    passesStatus(work, status) && (includeRetired || !work.retired || status === 'retired'));
  const pick = (list, why) => list.map(({ person, work }) => resultOf(person, work, viewer, self, why, idx));

  if (field) {
    const name = idx.get(field);
    if (!name) return { error: 'Unknown field' };
    const list = people.filter(({ work }) => categoriesOf(work, idx).includes(field));
    return { title: name, bands: [{ id: 'field', label: name, people: pick(list, name) }] };
  }

  if (students) {
    const level = students === 'all' ? '' : students;
    if (level && !STUDENT_LEVELS.includes(level)) return { error: 'Unknown student level' };
    const list = people.filter(({ work }) => work.student_level && (!level || work.student_level === level));
    list.sort((a, b) => GRADES.indexOf(a.work.grade) - GRADES.indexOf(b.work.grade)
      || (a.work.major_title || '').localeCompare(b.work.major_title || ''));
    const label = level ? `${LEVEL_NAMES[level]} students` : 'Students';
    return { title: label, bands: [{ id: 'students', label, people: pick(list, label) }] };
  }

  const words = normalizeWords(q);
  let targets = [];
  let title = '';
  if (code) {
    const occ = ref.occupation(db, code);
    if (!occ) return { error: 'Unknown occupation' };
    targets = [code];
    title = occ.title;
  } else if (words.length) {
    targets = ref.codesMatching(db, q, 6);
    title = q.trim();
  } else {
    return { title: '', bands: [] };
  }

  const majorCodes = words.length
    ? new Set(ref.search(db, q, { kind: 'major', limit: 20 }).map(m => m.code))
    : new Set();
  const detailed = new Set(targets.map(c => c.slice(0, 7)));
  const groups   = new Set(targets.flatMap(c => [c.slice(0, 6), c.slice(0, 4)]));
  // Related jobs of the first match only, so a loose search doesn't fan out
  // across the whole list.
  const related  = new Set((targets[0] ? ref.related(db, targets[0]) : []).map(c => c.slice(0, 7)));

  const bands = { same: [], group: [], related: [] };
  for (const entry of people) {
    const { person, work } = entry;
    const codes = codesOf(work);
    const shown = visibleTo(work, accessFor(viewer, self, person));
    const byText = words.length && (
      textMatches(work.occupation_title, words) || textMatches(work.second_title, words)
      || textMatches(work.employer, words) || textMatches(work.major_title, words)
      || textMatches(shown.school, words));
    if (byText || codes.some(c => detailed.has(c.slice(0, 7))) || majorCodes.has(work.major_code)) {
      bands.same.push(entry);
    } else if (codes.some(c => groups.has(c.slice(0, 6)) || groups.has(c.slice(0, 4)))) {
      bands.group.push(entry);
    } else if (codes.some(c => related.has(c.slice(0, 7)))) {
      bands.related.push(entry);
    }
  }

  return {
    title,
    bands: [
      { id: 'same',    label: 'Same work',       people: pick(bands.same, 'same') },
      { id: 'group',   label: 'Same line of work', people: pick(bands.group, 'group') },
      { id: 'related', label: 'Related fields',  people: pick(bands.related, 'related') },
    ],
  };
}

// ─── Export ──────────────────────────────────────────────────────────────────
//
// The members by field, as rows for a spreadsheet (routes/work.js writes the
// file). With nothing picked it is everybody: one row per person per field,
// in the order of the browse list, then the students. With a search, a field
// or a student list picked, it is exactly what Find by work shows for it,
// band by band. The status chips and the retired tick narrow it the same way.

const STATUS_NAMES = { working: 'Working', retired: 'Retired', home: 'Stay at home' };
const NO_FIELD = 'No field given';

const EXPORT_COLUMNS = [
  ['Name', 26], ['Status', 13], ['Occupation', 30], ['Employer', 26], ['Second occupation', 26],
  ['Student', 18], ['Grade or major', 22], ['School', 26],
  ['Phone', 15], ['Cell', 15], ['Email', 30], ['Address', 40],
];

function exportCells(person, work, viewer, self) {
  const shown = visibleTo(work, accessFor(viewer, self, person));
  const place = [person.city, [person.state, person.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [
    person.name,
    STATUS_NAMES[statusOf(work)] || '',
    work.occupation_title,
    work.employer,
    work.second_title,
    work.student_level ? LEVEL_NAMES[work.student_level] : '',
    work.student_level === 'k12' ? gradeLabel(work.grade) : (work.student_level ? work.major_title : ''),
    shown.school,
    person.phone || '',
    person.cell || '',
    person.email || '',
    [person.address, place].filter(Boolean).join(', '),
  ];
}

// Sheet names in Excel: at most 31 characters, none of : \ / ? * [ ]
const sheetName = name => String(name).replace(/[:\\/?*[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Members';

// Returns { title, count, sheets } for lib/xlsxWriter.js, or { error }.
function exportSheets(viewer, { code = '', q = '', field = '', students = '', status = '', includeRetired = true } = {}) {
  const self = selfOf(viewer);
  const all = everyone();
  const byId = new Map(all.map(entry => [entry.person.id, entry]));
  const header = (first) => [first, ...EXPORT_COLUMNS.map(([name]) => name)].map(v => ({ v, style: 'header' }));
  const widths = (first) => [first, ...EXPORT_COLUMNS.map(([, w]) => w)];
  const rowFor = (label, { person, work }) => [label, ...exportCells(person, work, viewer, self)];

  if (code || q.trim() || field || students) {
    const result = find(viewer, { code, q, field, students, status, includeRetired });
    if (result.error) return { error: result.error };
    const rows = [];
    const ids = new Set();
    for (const band of result.bands) {
      for (const p of band.people) {
        const entry = byId.get(p.id);
        if (!entry) continue;
        rows.push(rowFor(band.label, entry));
        ids.add(p.id);
      }
    }
    const title = result.title || 'Members';
    return {
      title,
      count: ids.size,
      sheets: [{ name: sheetName(title), freeze: true, columns: widths(24), rows: [header('Match'), ...rows] }],
    };
  }

  const people = all.filter(({ work }) =>
    passesStatus(work, status) && (includeRetired || !work.retired || status === 'retired'));
  const list = categories.all();
  const idx = new Map(list.map(c => [c.id, c.name]));
  const byField = [];
  const unplaced = [];
  for (const f of list) {
    for (const entry of people) {
      if (categoriesOf(entry.work, idx).includes(f.id)) byField.push(rowFor(f.name, entry));
    }
  }
  for (const entry of people) {
    const placed = categoriesOf(entry.work, idx).length > 0;
    const hasWork = entry.work.occupation_title || entry.work.second_title || entry.work.retired || entry.work.stay_at_home;
    if (!placed && hasWork) unplaced.push(rowFor(NO_FIELD, entry));
  }
  const studentRows = people
    .filter(({ work }) => work.student_level)
    .sort((a, b) => STUDENT_LEVELS.indexOf(a.work.student_level) - STUDENT_LEVELS.indexOf(b.work.student_level)
      || GRADES.indexOf(a.work.grade) - GRADES.indexOf(b.work.grade)
      || a.person.name.localeCompare(b.person.name))
    .map(entry => rowFor(LEVEL_NAMES[entry.work.student_level], entry));

  return {
    title: 'Members by field',
    count: people.length,
    sheets: [
      { name: 'By field', freeze: true, columns: widths(28), rows: [header('Field'), ...byField, ...unplaced] },
      { name: 'Students', freeze: true, columns: widths(18), rows: [header('Level'), ...studentRows] },
    ],
  };
}

// ─── Keeper tools ────────────────────────────────────────────────────────────

// Titles people typed that matched nothing on the list, with how many use each.
function typedTitles() {
  const counts = new Map();
  for (const { work } of everyone()) {
    for (const [title, code] of [[work.occupation_title, work.occupation_code], [work.second_title, work.second_code]]) {
      if (!title || code) continue;
      const key = title.toLowerCase();
      const entry = counts.get(key) || { title, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
}

// Matches every use of a typed title to an occupation, and remembers the title
// as a local term so the picker offers it next time.
function matchTyped(title, code, userId) {
  const occ = ref.occupation(db, code);
  if (!occ) return { error: 'Pick an occupation from the list' };
  const clean = text(title);
  if (!clean) return { error: 'Which typed title?' };
  const changed = db.transaction(() => {
    const a = db.prepare(`UPDATE person_work SET occupation_code = ?, updated_at = datetime('now'), updated_by = ?
                          WHERE occupation_title = ? COLLATE NOCASE AND occupation_code = ''`).run(code, userId ?? null, clean).changes;
    const b = db.prepare(`UPDATE person_work SET second_code = ?, updated_at = datetime('now'), updated_by = ?
                          WHERE second_title = ? COLLATE NOCASE AND second_code = ''`).run(code, userId ?? null, clean).changes;
    addTerm(clean, code, userId);
    return a + b;
  })();
  return { changed, occupation: occ.title };
}

function terms() {
  return db.prepare('SELECT id, term, code FROM work_local_terms ORDER BY term COLLATE NOCASE').all()
    .map(t => ({ ...t, occupation: ref.occupation(db, t.code)?.title || '' }));
}

function addTerm(term, code, userId) {
  const clean = text(term);
  if (!clean || clean.length > MAX_TEXT) return { error: 'Type the word or phrase people use' };
  if (!ref.occupation(db, code)) return { error: 'Pick an occupation from the list' };
  db.prepare(`INSERT OR IGNORE INTO work_local_terms (term, code, added_by) VALUES (?, ?, ?)`)
    .run(clean, code, userId ?? null);
  return { term: clean, code };
}

function removeTerm(id) {
  return db.prepare('DELETE FROM work_local_terms WHERE id = ?').run(id).changes > 0;
}

module.exports = {
  STUDENT_LEVELS,
  LEVEL_NAMES,
  GRADES,
  EMPTY,
  gradeLabel,
  get,
  normalize,
  save,
  isEmpty,
  schoolVisible,
  visibleTo,
  displayLine,
  directoryLines,
  fieldCounts,
  find,
  exportSheets,
  typedTitles,
  matchTyped,
  terms,
  addTerm,
  removeTerm,
};
