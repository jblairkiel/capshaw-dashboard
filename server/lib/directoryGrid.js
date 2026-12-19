// ─── Directory data grid ─────────────────────────────────────────────────────
//
// What Blair asked for on Dec 16, 2026: whoever looks after the member
// directory can edit many people at once from a grid of everybody's details,
// and tabs list the people missing something (no birthdate, gender not named,
// no phone, no email, no photo, no address, no work or school, and men with
// no worship preferences) so the gaps can be filled in place.
//
// The defaults from the plan Blair approved:
//   - Baptized membership and the worship roster override stay read-only here;
//     they are the Serving Schedule keeper's (routes/serving.js).
//   - Children in school (K-12) are left off No phone and No email: they
//     usually share a parent's.
//   - "Men with no worship preferences" means the men on the worship roster
//     (lib/people.js isWorshipParticipant), not every man.
//   - No photo means no photo at all; people showing only the family photo
//     are a second filter on the same tab.
//   - A keeper can mark somebody "not applicable" on one report, with a
//     reason, and take the mark off again.
//
// Every value is checked with the rules the profile screens use
// (lib/personWork.js, lib/personDates.js, lib/people.js), a save lands whole
// or not at all, and a cell somebody else changed after the grid was loaded is
// reported as a conflict instead of being overwritten.

const db = require('../db');
const { photoOf, isWorshipParticipant, GENDERS, isGender } = require('./people');
const personWork  = require('./personWork');
const personDates = require('./personDates');
const spouses = require('./spouses');
const actionLog   = require('./actionLog');

const MAX_CHANGES = 500;
const MAX_TEXT = 200;
const MAX_REASON = 200;

// ─── Columns ─────────────────────────────────────────────────────────────────
// kind: text | select | tick | date | count | readonly
// source: where an edit goes (directory, work, dates), or none for read-only.

const STUDENT_LEVEL_OPTIONS = [
  ['', 'Not a student'], ['k12', 'K-12'], ['college', 'College'],
  ['graduate', 'Graduate school'], ['trade', 'Trade school'],
];

const COLUMNS = [
  { key: 'name',     label: 'Name',      kind: 'text', source: 'directory' },
  { key: 'gender',   label: 'Gender',    kind: 'select', source: 'directory',
    options: [['', 'Not said'], ['male', 'Male'], ['female', 'Female']] },
  { key: 'phone',    label: 'Phone',     kind: 'text', source: 'directory' },
  { key: 'cell',     label: 'Cell',      kind: 'text', source: 'directory' },
  { key: 'email',    label: 'Email',     kind: 'text', source: 'directory' },
  { key: 'address',  label: 'Address',   kind: 'text', source: 'directory' },
  { key: 'city',     label: 'City',      kind: 'text', source: 'directory' },
  { key: 'state',    label: 'State',     kind: 'text', source: 'directory' },
  { key: 'zip',      label: 'ZIP',       kind: 'text', source: 'directory' },
  { key: 'birthday',    label: 'Birthday',    kind: 'date', source: 'dates' },
  { key: 'anniversary', label: 'Anniversary', kind: 'date', source: 'dates' },
  { key: 'occupation',  label: 'Occupation',  kind: 'text', source: 'work' },
  { key: 'employer',    label: 'Employer',    kind: 'text', source: 'work' },
  { key: 'retired',     label: 'Retired',     kind: 'tick', source: 'work' },
  { key: 'stay_at_home', label: 'Stay at home', kind: 'tick', source: 'work' },
  { key: 'student_level', label: 'Student', kind: 'select', source: 'work', options: STUDENT_LEVEL_OPTIONS },
  { key: 'grade',       label: 'Grade',       kind: 'select', source: 'work',
    options: [['', ''], ...personWork.GRADES.map(g => [g, g])] },
  { key: 'school',      label: 'School',      kind: 'text', source: 'work' },
  { key: 'photo',       label: 'Photo',       kind: 'readonly',
    options: [['own', 'Own photo'], ['family', 'Family photo'], ['none', 'None']] },
  { key: 'worship',     label: 'Worship preferences', kind: 'count' },
  { key: 'membership',  label: 'Baptized member', kind: 'readonly',
    options: [['member', 'Yes'], ['not-member', 'No'], ['', 'Not recorded']] },
  { key: 'roster',      label: 'On worship roster', kind: 'readonly',
    options: [['yes', 'Yes'], ['no', 'No']] },
  { key: 'has_account', label: 'Has a sign-in', kind: 'readonly',
    options: [['yes', 'Yes'], ['no', 'No']] },
  // A household the church office has left off the Member Map
  // (lib/memberMap.js). Shown so the keeper knows; it is set for a whole
  // household at once from the map's own route, so not editable here.
  { key: 'map_hidden',  label: 'Left off the map', kind: 'readonly',
    options: [['yes', 'Yes'], ['no', 'No']] },
  { key: 'notes',       label: 'Notes',       kind: 'text', source: 'directory' },
];

const COLUMN = Object.fromEntries(COLUMNS.map(c => [c.key, c]));
const isEditable = key => !!COLUMN[key]?.source;

// ─── Reports ─────────────────────────────────────────────────────────────────
// test(row) says who is listed. A variant is a second filter on the same tab.
// focus is the columns that tab shows first.

const REPORTS = [
  {
    id: 'no-birthdate', label: 'No birthdate', focus: ['birthday'],
    rule: 'No birthday on their profile.',
    test: r => !r.birthday,
    variant: { id: 'no-birth-year', label: 'Also show birthdays with no year', test: r => !!r.birthday && !r.birth_year },
  },
  {
    id: 'no-gender', label: 'Gender not named', focus: ['gender'],
    rule: 'Gender is blank: nobody has said.',
    test: r => !r.gender,
  },
  {
    id: 'no-phone', label: 'No phone', focus: ['phone', 'cell'],
    rule: 'Both Phone and Cell are blank. Children in school (K-12) are left off.',
    test: r => !r.phone && !r.cell && r.student_level !== 'k12',
  },
  {
    id: 'no-email', label: 'No email', focus: ['email'],
    rule: 'Email is blank. Children in school (K-12) are left off.',
    test: r => !r.email && r.student_level !== 'k12',
  },
  {
    id: 'no-photo', label: 'No photo', focus: ['photo'],
    rule: 'No photo of their own and no family photo.',
    test: r => r.photo === 'none',
    variant: { id: 'family-photo-only', label: 'Also show people with only the family photo', test: r => r.photo === 'family' },
  },
  {
    id: 'no-address', label: 'No address', focus: ['address', 'city', 'state', 'zip'],
    rule: 'Street address is blank, or the city, state or ZIP is missing (shown as incomplete).',
    test: r => !r.address || !r.city || !r.state || !r.zip,
  },
  {
    id: 'no-work', label: 'No work or school', focus: ['occupation', 'retired', 'stay_at_home', 'student_level', 'grade'],
    rule: 'No occupation, not retired, not stay at home, and no student level.',
    test: r => !r.occupation && !r.retired && !r.stay_at_home && !r.student_level,
  },
  {
    id: 'men-no-worship', label: 'Men with no worship preferences', focus: ['worship', 'roster'],
    rule: 'Men on the worship roster who have given no preference for any role.',
    test: r => r.gender === 'male' && r.roster === 'yes' && r.worship === 0,
  },
];

const REPORT = Object.fromEntries(REPORTS.map(r => [r.id, r]));

// ─── Dates in a cell ─────────────────────────────────────────────────────────
// A date cell reads "3/14/1962", or "3/14" when the year is not known.

function dateText(month, day, year) {
  if (!month || !day) return '';
  return year ? `${month}/${day}/${year}` : `${month}/${day}`;
}

// { month, day, year } with nulls for blank, or { error }.
function parseDate(value, label) {
  const s = String(value ?? '').trim();
  if (!s) return { month: null, day: null, year: null };
  const m = s.match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{4}))?$/);
  if (!m) return { error: `Write the ${label} as month/day/year, like 3/14/1962, or month/day` };
  return { month: Number(m[1]), day: Number(m[2]), year: m[3] ? Number(m[3]) : null };
}

// ─── Reading ─────────────────────────────────────────────────────────────────

const yesNo = b => (b ? 'yes' : 'no');

// One person as the grid shows them. Values are plain: strings, booleans for
// ticks, a number for the count of worship preferences.
function rowOf(person, work, dates, worshipCount, hasAccount) {
  const face = photoOf(person);
  return {
    id:       person.id,
    name:     person.name || '',
    gender:   String(person.gender || '').toLowerCase(),
    phone:    person.phone || '',
    cell:     person.cell || '',
    email:    person.email || '',
    address:  person.address || '',
    city:     person.city || '',
    state:    person.state || '',
    zip:      person.zip || '',
    notes:    person.notes || '',
    birthday:    dateText(dates.birth_month, dates.birth_day, dates.birth_year),
    birth_year:  dates.birth_year || null,
    anniversary: dateText(dates.anniversary_month, dates.anniversary_day, dates.anniversary_year),
    occupation:  work.occupation_title,
    employer:    work.employer,
    retired:     !!work.retired,
    stay_at_home: !!work.stay_at_home,
    student_level: work.student_level,
    grade:       work.grade,
    school:      work.school,
    photo:       !face ? 'none' : (person.own_photo || '').trim() ? 'own' : 'family',
    worship:     worshipCount,
    membership:  String(person.membership || '').toLowerCase(),
    roster:      yesNo(isWorshipParticipant(person)),
    has_account: yesNo(hasAccount),
    map_hidden:  yesNo(person.map_hidden),
  };
}

function waiversByPerson() {
  const out = new Map();
  for (const w of db.prepare('SELECT * FROM directory_report_waivers').all()) {
    if (!out.has(w.directory_id)) out.set(w.directory_id, {});
    out.get(w.directory_id)[w.report] = { reason: w.reason, by: w.created_by_name, at: w.created_at };
  }
  return out;
}

// Which reports a row is on (gaps), which second filters it meets (variants),
// and which reports it was marked not applicable on (waived).
function withReports(row, waived = {}) {
  const gaps = [];
  const variants = [];
  for (const report of REPORTS) {
    if (waived[report.id]) continue;
    if (report.test(row)) gaps.push(report.id);
    else if (report.variant && report.variant.test(row)) variants.push(report.variant.id);
  }
  return { ...row, gaps, variants, waived };
}

function loadRows({ ids = null } = {}) {
  const people = ids
    ? db.prepare(`SELECT * FROM directory WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids)
    : db.prepare('SELECT * FROM directory ORDER BY name COLLATE NOCASE ASC, id ASC').all();

  const counts = new Map(db.prepare(
    'SELECT directory_id, COUNT(*) AS n FROM worship_preferences GROUP BY directory_id'
  ).all().map(r => [r.directory_id, r.n]));
  const accounts = new Set(db.prepare(
    'SELECT DISTINCT directory_id FROM users WHERE directory_id IS NOT NULL'
  ).all().map(r => r.directory_id));
  const works = new Map(db.prepare('SELECT * FROM person_work').all().map(r => [r.directory_id, r]));
  const dates = new Map(db.prepare('SELECT * FROM person_dates').all().map(r => [r.directory_id, r]));
  const waivers = waiversByPerson();

  return people.map(p => withReports(
    rowOf(
      p,
      works.has(p.id) ? personWork.get(p.id) : { ...personWork.EMPTY },
      dates.has(p.id) ? personDates.get(p.id) : { ...personDates.EMPTY },
      counts.get(p.id) || 0,
      accounts.has(p.id),
    ),
    waivers.get(p.id) || {},
  ));
}

function reportCounts(rows) {
  return REPORTS.map(r => ({
    id: r.id,
    count:   rows.filter(row => row.gaps.includes(r.id)).length,
    waived:  rows.filter(row => row.waived[r.id]).length,
    variant: r.variant ? rows.filter(row => row.variants.includes(r.variant.id)).length : 0,
  }));
}

// The reports as the page lists them, without the test functions.
function reportMeta() {
  return REPORTS.map(({ id, label, rule, focus, variant }) => ({
    id, label, rule, focus,
    variant: variant ? { id: variant.id, label: variant.label } : null,
  }));
}

function columnMeta() {
  return COLUMNS.map(({ key, label, kind, source, options }) => ({
    key, label, kind, editable: !!source, ...(options ? { options } : {}),
  }));
}

function grid() {
  const rows = loadRows();
  return { columns: columnMeta(), reports: reportMeta(), counts: reportCounts(rows), rows, total: rows.length };
}

// ─── Checking a change ───────────────────────────────────────────────────────

const text = v => String(v ?? '').replace(/\s+/g, ' ').trim();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The value a cell will hold, tidied, or { error }.
function cleanValue(field, value) {
  const col = COLUMN[field];
  if (col.kind === 'tick') {
    if (value === true || value === 'true' || value === 1 || value === '1' || value === 'yes') return { value: true };
    if (value === false || value === 'false' || value === 0 || value === '0' || value === 'no' || value === '' || value == null) return { value: false };
    return { error: `${col.label} should be yes or no` };
  }
  const v = text(value);
  if (v.length > MAX_TEXT) return { error: `Keep ${col.label} under ${MAX_TEXT} characters` };
  switch (field) {
    case 'name':
      return v ? { value: v } : { error: 'Name cannot be empty' };
    case 'gender': {
      const g = v.toLowerCase();
      return isGender(g) ? { value: g } : { error: `Gender must be one of: ${GENDERS.filter(Boolean).join(', ')}, or blank` };
    }
    case 'email':
      return !v || EMAIL.test(v) ? { value: v } : { error: `"${v}" is not an email address` };
    case 'phone':
    case 'cell':
      return !v || v.replace(/\D/g, '').length >= 7 ? { value: v } : { error: `"${v}" is not a phone number` };
    case 'state':
      return !v || /^[A-Za-z]{2}$/.test(v) ? { value: v.toUpperCase() } : { error: 'State should be two letters, like AL' };
    case 'zip':
      return !v || /^\d{5}(-\d{4})?$/.test(v) ? { value: v } : { error: 'ZIP should be five digits' };
    case 'student_level':
    case 'grade': {
      const options = col.options.map(([k]) => k);
      const up = field === 'grade' ? v.toUpperCase() : v.toLowerCase();
      return options.includes(up) ? { value: up } : { error: `Pick a ${col.label.toLowerCase()} from the list` };
    }
    default:
      return { value: v };
  }
}

const same = (a, b) => String(a ?? '') === String(b ?? '');

// ─── Saving ──────────────────────────────────────────────────────────────────

function parseSaved(json) {
  try {
    const out = JSON.parse(json || '[]');
    return Array.isArray(out) ? out : [];
  } catch {
    return [];
  }
}

function getPerson(id) {
  return db.prepare('SELECT * FROM directory WHERE id = ?').get(id);
}

// The whole work section with this person's grid edits laid over it. A new
// occupation title drops the old code and category: they described the old job.
function mergedWork(current, edits) {
  const work = { ...current };
  if ('occupation' in edits && !same(edits.occupation, current.occupation_title)) {
    work.occupation_title = edits.occupation;
    work.occupation_code = '';
    work.occupation_category = '';
  }
  for (const key of ['employer', 'retired', 'stay_at_home', 'student_level', 'grade', 'school']) {
    if (key in edits) work[key] = edits[key];
  }
  return work;
}

function mergedDates(current, edits) {
  const out = { ...current };
  for (const [field, key] of [['birthday', 'birth'], ['anniversary', 'anniversary']]) {
    if (!(field in edits)) continue;
    const d = parseDate(edits[field], field);
    if (d.error) return { error: d.error, field };
    out[`${key}_month`] = d.month;
    out[`${key}_day`]   = d.day;
    out[`${key}_year`]  = d.year;
  }
  return { dates: out };
}

/**
 * Check a list of changes against what is stored now.
 *
 * changes: [{ id, field, from, to }] — from is what the grid showed.
 * Answers { plan, conflicts, errors }: plan is the edits by person that can
 * be made; a conflict is a cell whose stored value is no longer `from`; an
 * error is a value that cannot be saved (then nothing should be).
 */
function check(changes) {
  const errors = [];
  const conflicts = [];
  if (!Array.isArray(changes) || !changes.length) return { errors: [{ error: 'There are no changes to save' }], conflicts, plan: [] };
  if (changes.length > MAX_CHANGES) {
    return { errors: [{ error: `Save at most ${MAX_CHANGES} changes at a time` }], conflicts, plan: [] };
  }

  const ids = [...new Set(changes.map(c => Number(c?.id)).filter(Number.isInteger))];
  const rows = new Map(ids.length ? loadRows({ ids }).map(r => [r.id, r]) : []);
  const byPerson = new Map();

  for (const c of changes) {
    const id = Number(c?.id);
    const field = c?.field;
    if (!isEditable(field)) { errors.push({ id, field, error: `${COLUMN[field]?.label || 'That column'} cannot be changed here` }); continue; }
    const row = rows.get(id);
    if (!row) { errors.push({ id, field, error: 'That person is no longer in the directory' }); continue; }
    if (!same(row[field], c.from)) {
      conflicts.push({ id, field, name: row.name, from: c.from, now: row[field], to: c.to });
      continue;
    }
    const cleaned = cleanValue(field, c.to);
    if (cleaned.error) { errors.push({ id, field, name: row.name, error: cleaned.error }); continue; }
    if (same(cleaned.value, row[field])) continue;
    if (!byPerson.has(id)) byPerson.set(id, { row, edits: {}, cells: [] });
    const entry = byPerson.get(id);
    entry.edits[field] = cleaned.value;
    entry.cells.push({ id, name: row.name, field, from: row[field], to: cleaned.value });
  }

  // Each person's work and dates are checked as a whole, the way the profile
  // checks them, so a grid edit can never store what the profile would refuse.
  const plan = [];
  for (const [id, entry] of byPerson) {
    const { edits } = entry;
    const step = { id, row: entry.row, cells: entry.cells, directory: {}, work: null, dates: null };
    for (const [field, value] of Object.entries(edits)) {
      if (COLUMN[field].source === 'directory') step.directory[field] = value;
    }
    if (Object.keys(edits).some(f => COLUMN[f].source === 'work')) {
      const merged = mergedWork(personWork.get(id), edits);
      const { work, error } = personWork.normalize(merged);
      if (error) { errors.push({ id, name: entry.row.name, field: 'occupation', error }); continue; }
      // The profile drops a grade that is not a K-12 child's and a school
      // that is not a student's. Say so rather than appear to save it.
      if (edits.grade && work.student_level !== 'k12') {
        errors.push({ id, name: entry.row.name, field: 'grade', error: 'A grade is only for K-12 students. Set Student to K-12 first.' });
        continue;
      }
      if (edits.school && !work.student_level) {
        errors.push({ id, name: entry.row.name, field: 'school', error: 'A school is only for students. Set Student first.' });
        continue;
      }
      step.work = work;
    }
    if (Object.keys(edits).some(f => COLUMN[f].source === 'dates')) {
      const merged = mergedDates(personDates.get(id), edits);
      if (merged.error) { errors.push({ id, name: entry.row.name, field: merged.field, error: merged.error }); continue; }
      const { dates, error } = personDates.normalize(merged.dates);
      if (error) {
        errors.push({ id, name: entry.row.name, field: /anniversary/i.test(error) ? 'anniversary' : 'birthday', error });
        continue;
      }
      step.dates = dates;
      step.anniversaryEdited = 'anniversary' in edits;
    }
    plan.push(step);
  }

  // A married couple keeps one anniversary (lib/spouses.js), so one save
  // cannot give the two of them different ones.
  const byId = new Map(plan.map(step => [step.id, step]));
  for (const step of plan) {
    if (!step.anniversaryEdited) continue;
    const other = byId.get(spouses.spouseOf(step.id));
    if (!other || !other.anniversaryEdited || other.id < step.id) continue;
    const same = ['anniversary_month', 'anniversary_day', 'anniversary_year']
      .every(f => step.dates[f] === other.dates[f]);
    if (!same) {
      errors.push({ id: other.id, name: other.row.name, field: 'anniversary',
        error: `${other.row.name} and ${step.row.name} are married and share one anniversary. Give them the same one.` });
    }
  }

  return { plan, conflicts, errors };
}

function anniversaryNow(id) {
  const { anniversary_month, anniversary_day, anniversary_year } = personDates.get(id);
  return { anniversary_month, anniversary_day, anniversary_year };
}

function applyPlan(plan, user) {
  for (const step of plan) {
    const fields = Object.keys(step.directory);
    if (fields.length) {
      const person = getPerson(step.id);
      // Fields set by hand are left alone by the refresh from capshawchurch.org.
      const edited = new Set(parseSaved(person.edited_fields));
      fields.forEach(f => edited.add(f));
      db.prepare(
        `UPDATE directory SET ${fields.map(f => `${f} = ?`).join(', ')}, edited_fields = ? WHERE id = ?`
      ).run(...fields.map(f => step.directory[f]), JSON.stringify([...edited]), step.id);
    }
    if (step.work) personWork.save(step.id, step.work, user?.id);
    if (step.dates) {
      // The anniversary was not edited here: keep what is stored now, which a
      // spouse's save a moment ago in this same plan may have changed.
      const dates = step.anniversaryEdited ? step.dates : { ...step.dates, ...anniversaryNow(step.id) };
      personDates.save(step.id, dates, user?.id);
    }
  }
}

const FIELD_LABEL = f => (COLUMN[f]?.label || f).toLowerCase();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// "gender and phone for 12 people", for the history. Values stay out: the
// history is read by more people than the office, and dates carry years.
function describeCells(cells) {
  const people = new Set(cells.map(c => c.id)).size;
  const fields = [...new Set(cells.map(c => FIELD_LABEL(c.field)))];
  const list = fields.length > 3 ? `${fields.slice(0, 3).join(', ')} and ${fields.length - 3} more` : fields.join(', ');
  return `${list} for ${plural(people, 'person', 'people')}`;
}

/**
 * Save changes from the grid. Answers { saved, conflicts, errors, saveId,
 * rows } — rows are the people it touched, as the grid now shows them. When
 * any value is refused nothing is saved, so the grid can show what to fix.
 */
function saveChanges(changes, user, { undoOf = null } = {}) {
  const { plan, conflicts, errors } = check(changes);
  if (errors.length) return { saved: 0, conflicts, errors, saveId: null, rows: [] };

  const cells = plan.flatMap(s => s.cells);
  if (!cells.length) return { saved: 0, conflicts, errors, saveId: null, rows: refreshed(conflicts.map(c => c.id)) };

  let saveId = null;
  db.transaction(() => {
    applyPlan(plan, user);
    saveId = db.prepare(`
      INSERT INTO directory_grid_saves (user_id, user_name, changes, undo_of) VALUES (?, ?, ?, ?)
    `).run(user?.id ?? null, user?.name || '', JSON.stringify(cells), undoOf).lastInsertRowid;
    if (undoOf) db.prepare('UPDATE directory_grid_saves SET undone_by_save = ? WHERE id = ?').run(saveId, undoOf);
  })();

  actionLog.record(user, {
    area: 'directory', action: 'update', entity: 'directory grid', entityId: saveId,
    summary: `${undoOf ? 'Undid a directory grid save' : 'Updated'}: ${describeCells(cells)}`,
    details: {
      save: saveId, undo_of: undoOf,
      people: [...new Set(cells.map(c => c.name))],
      fields: [...new Set(cells.map(c => c.field))],
    },
  });

  // A spouse's anniversary changes with their partner's, so their row is sent
  // back too.
  const partners = plan.filter(step => step.anniversaryEdited).map(step => spouses.spouseOf(step.id)).filter(Boolean);
  const touched = [...new Set([...cells.map(c => c.id), ...conflicts.map(c => c.id), ...partners])];
  return { saved: cells.length, conflicts, errors, saveId, rows: refreshed(touched) };
}

function refreshed(ids) {
  const unique = [...new Set(ids)].filter(Number.isInteger);
  return unique.length ? loadRows({ ids: unique }) : [];
}

function getSave(id) {
  const row = db.prepare('SELECT * FROM directory_grid_saves WHERE id = ?').get(id);
  return row ? { ...row, changes: parseSaved(row.changes) } : null;
}

/**
 * Put back what one save changed. A cell somebody has changed again since is
 * left as it is and listed, so an undo never throws away later work.
 */
function undoSave(id, user) {
  const save = getSave(id);
  if (!save) return { error: 'That save is not on record', status: 404 };
  if (save.undone_by_save) return { error: 'That save has already been undone', status: 400 };
  const back = save.changes.map(c => ({ id: c.id, field: c.field, from: c.to, to: c.from }));
  const result = saveChanges(back, user, { undoOf: save.id });
  if (result.errors.length) return { error: result.errors[0].error, status: 400 };
  // Every cell was changed again since: nothing was put back.
  return result.saveId ? result : { ...result, nothingToUndo: true };
}

// The newest saves, for the "Undo" offer and a short list on the page.
function recentSaves(limit = 10) {
  return db.prepare('SELECT * FROM directory_grid_saves ORDER BY id DESC LIMIT ?').all(limit).map(r => {
    const cells = parseSaved(r.changes);
    return {
      id: r.id, by: r.user_name, at: r.created_at, undone: !!r.undone_by_save, undo_of: r.undo_of,
      count: cells.length, summary: cells.length ? describeCells(cells) : 'nothing',
    };
  });
}

// ─── Not applicable ──────────────────────────────────────────────────────────

function setWaiver(directoryId, reportId, reason, user) {
  if (!REPORT[reportId]) return { error: 'There is no such report', status: 400 };
  const person = getPerson(directoryId);
  if (!person) return { error: 'Person not found', status: 404 };
  const why = text(reason);
  if (!why) return { error: 'Say briefly why it does not apply', status: 400 };
  if (why.length > MAX_REASON) return { error: `Keep the reason under ${MAX_REASON} characters`, status: 400 };
  db.prepare(`
    INSERT INTO directory_report_waivers (directory_id, report, reason, created_by, created_by_name)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(directory_id, report) DO UPDATE SET
      reason = excluded.reason, created_by = excluded.created_by,
      created_by_name = excluded.created_by_name, created_at = datetime('now')
  `).run(person.id, reportId, why, user?.id ?? null, user?.name || '');
  actionLog.record(user, {
    area: 'directory', action: 'update', entity: 'directory report', entityId: person.id,
    summary: `Marked ${person.name} not applicable on ${REPORT[reportId].label}: ${why}`,
  });
  return { row: loadRows({ ids: [person.id] })[0] };
}

function clearWaiver(directoryId, reportId, user) {
  if (!REPORT[reportId]) return { error: 'There is no such report', status: 400 };
  const person = getPerson(directoryId);
  if (!person) return { error: 'Person not found', status: 404 };
  const { changes } = db.prepare('DELETE FROM directory_report_waivers WHERE directory_id = ? AND report = ?').run(person.id, reportId);
  if (changes) {
    actionLog.record(user, {
      area: 'directory', action: 'update', entity: 'directory report', entityId: person.id,
      summary: `Put ${person.name} back on ${REPORT[reportId].label}`,
    });
  }
  return { row: loadRows({ ids: [person.id] })[0] };
}

// ─── Exports ─────────────────────────────────────────────────────────────────

const EXPORT_BASE = ['name', 'phone', 'cell', 'email', 'address', 'city', 'state', 'zip'];

function cellOut(row, key) {
  const col = COLUMN[key];
  const v = row[key];
  if (col.kind === 'tick') return v ? 'Yes' : '';
  if (col.options) return (col.options.find(([k]) => k === v) || [v, v])[1];
  return v;
}

/**
 * A report, or everybody ('all'), as one sheet for lib/xlsxWriter.js.
 * withVariant adds the tab's second filter, as the page does.
 */
function exportSheet(reportId, { withVariant = false } = {}) {
  const report = reportId === 'all' ? null : REPORT[reportId];
  if (reportId !== 'all' && !report) return { error: 'There is no such report' };
  const rows = loadRows().filter(r => !report
    || r.gaps.includes(report.id)
    || (withVariant && report.variant && r.variants.includes(report.variant.id)));
  const keys = report
    ? [...new Set([...EXPORT_BASE, ...report.focus])]
    : COLUMNS.map(c => c.key);
  const title = report ? report.label : 'Everyone';
  return {
    title,
    count: rows.length,
    sheet: {
      name: title.slice(0, 31),
      columns: keys.map(k => (k === 'name' || k === 'email' || k === 'address' ? 28 : 16)),
      freeze: true,
      rows: [keys.map(k => COLUMN[k].label), ...rows.map(r => keys.map(k => cellOut(r, k)))],
    },
  };
}

module.exports = {
  MAX_CHANGES,
  COLUMNS,
  REPORTS,
  dateText,
  parseDate,
  cleanValue,
  rowOf,
  withReports,
  loadRows,
  reportCounts,
  grid,
  check,
  saveChanges,
  undoSave,
  recentSaves,
  getSave,
  setWaiver,
  clearWaiver,
  exportSheet,
};
