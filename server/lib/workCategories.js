// ─── Work categories ─────────────────────────────────────────────────────────
//
// The list a job is filed under in Find by work and the members-by-field
// download. It starts as the 23 fields of lib/workReference.js (one for each
// SOC major group, ids "11" to "55"), and a job picked from the list goes into
// its field by itself. On top of those:
//
//   - A member can add a category of their own while filling in Work & School
//     ("Homeschool Co-op", "Ministry Support"). It is live at once; there is no
//     waiting for approval. Ids are "c" and a number ("c4").
//   - Each occupation (first and second) can be put in any category by hand:
//     by the person, on Work & School, or by whoever looks after the directory,
//     who can move anybody's. person_work.occupation_category and
//     second_category hold that choice; empty means "go by the job's code".
//   - Whoever looks after the directory can rename, merge or delete a category
//     a member added. The 23 fields are tied to the job list and stay as they
//     are.
//
// Two names that differ only in capitals, spacing, punctuation, "&" for "and"
// or a plural are the same category, so adding one again picks the one that
// is there. A name a letter or two away from one that is there ("Helthcare")
// is offered back as "Did you mean…?" before a second one is made.

const db  = require('../db');
const ref = require('./workReference');

const MAX_NAME   = 40;
const MAX_CUSTOM = 200;
const CUSTOM_ID  = /^c(\d+)$/;

const tidy = value => String(value ?? '').replace(/\s+/g, ' ').trim();

// What two names have to share to be the same category.
function keyOf(name) {
  return tidy(name).toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(w => (w.length > 2 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .join(' ');
}

function distance(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

// ─── The list ────────────────────────────────────────────────────────────────

function customs() {
  return db.prepare(`
    SELECT c.id, c.name, c.created_at, u.name AS created_by_name
      FROM work_categories c LEFT JOIN users u ON u.id = c.created_by
     ORDER BY c.name COLLATE NOCASE
  `).all().map(row => ({
    id: `c${row.id}`, name: row.name, custom: true,
    created_by: row.created_by_name || '', created_at: row.created_at,
  }));
}

// Every category: the 23 fields in their usual order, then members' own by name.
function all() {
  return [...ref.FIELDS.map(f => ({ id: f.id, name: f.name, custom: false })), ...customs()];
}

// id → name, for a pass over everybody without a query per person.
function index() {
  return new Map(all().map(c => [c.id, c.name]));
}

const isCustomId = id => CUSTOM_ID.test(String(id || ''));
const rowIdOf    = id => Number(String(id).slice(1));

// The category an occupation is in: the one picked for it if it still exists,
// otherwise its code's field, otherwise none ('').
function effective(code, chosen, idx = index()) {
  if (chosen && idx.has(chosen)) return chosen;
  const field = ref.fieldIdOf(code);
  return idx.has(field) ? field : '';
}

// ─── Adding and naming ───────────────────────────────────────────────────────

function checkName(name) {
  const clean = tidy(name);
  if (clean.length < 2) return { error: 'Give the category a name' };
  if (clean.length > MAX_NAME) return { error: `Keep the name under ${MAX_NAME} characters` };
  if (!/\p{L}/u.test(clean)) return { error: 'Use words for the name' };
  return { name: clean };
}

// The category with the same name, and any that are spelled nearly the same.
function lookalikes(name, exceptId = '') {
  const key = keyOf(name);
  let same = null;
  const near = [];
  for (const cat of all()) {
    if (cat.id === exceptId) continue;
    const other = keyOf(cat.name);
    if (other === key) { same = same || cat; continue; }
    const allowed = key.length >= 8 ? 2 : key.length >= 4 ? 1 : 0;
    if (allowed && distance(key, other) <= allowed) near.push(cat);
  }
  return { same, near };
}

// A member adding a category. Returns one of
//   { category, existing: true }  — one by that name is already there
//   { similar: category }         — nothing made; ask "Did you mean…?"
//   { category, created: true }
//   { error }
// With force, a near spelling is made anyway (never an exact one).
function create(name, userId, { force = false } = {}) {
  const checked = checkName(name);
  if (checked.error) return checked;
  const { same, near } = lookalikes(checked.name);
  if (same) return { category: same, existing: true };
  if (near.length && !force) return { similar: near[0] };
  const count = db.prepare('SELECT COUNT(*) AS n FROM work_categories').get().n;
  if (count >= MAX_CUSTOM) return { error: 'There are already a lot of categories. Pick one, or ask whoever looks after the directory.' };
  const { lastInsertRowid } = db.prepare('INSERT INTO work_categories (name, created_by) VALUES (?, ?)')
    .run(checked.name, userId ?? null);
  return { category: { id: `c${lastInsertRowid}`, name: checked.name, custom: true }, created: true };
}

function customRow(id) {
  if (!isCustomId(id)) return null;
  return db.prepare('SELECT id, name FROM work_categories WHERE id = ?').get(rowIdOf(id)) || null;
}

function rename(id, name) {
  const row = customRow(id);
  if (!row) return { error: isCustomId(id) ? 'That category is not there any more' : 'The 23 built-in fields keep their names' };
  const checked = checkName(name);
  if (checked.error) return checked;
  const { same } = lookalikes(checked.name, id);
  if (same) return { error: `There is already a category called "${same.name}". Merge into it instead.` };
  db.prepare('UPDATE work_categories SET name = ? WHERE id = ?').run(checked.name, row.id);
  return { from: row.name, name: checked.name };
}

function moveAll(from, to, userId) {
  let changed = 0;
  for (const column of ['occupation_category', 'second_category']) {
    changed += db.prepare(`UPDATE person_work SET ${column} = ?, updated_at = datetime('now'), updated_by = ?
                           WHERE ${column} = ?`).run(to, userId ?? null, from).changes;
  }
  return changed;
}

// Puts everybody in one member-added category into another, and removes it.
function merge(id, into, userId) {
  const row = customRow(id);
  if (!row) return { error: isCustomId(id) ? 'That category is not there any more' : 'Only a category a member added can be merged away' };
  const idx = index();
  if (!into || into === id || !idx.has(into)) return { error: 'Pick the category to merge it into' };
  const changed = db.transaction(() => {
    const n = moveAll(id, into, userId);
    db.prepare('DELETE FROM work_categories WHERE id = ?').run(row.id);
    return n;
  })();
  return { from: row.name, into: idx.get(into), changed };
}

// Removes a member-added category; the jobs in it go back to their code's field.
function remove(id, userId) {
  const row = customRow(id);
  if (!row) return { error: isCustomId(id) ? 'That category is not there any more' : 'The 23 built-in fields cannot be removed' };
  const changed = db.transaction(() => {
    const n = moveAll(id, '', userId);
    db.prepare('DELETE FROM work_categories WHERE id = ?').run(row.id);
    return n;
  })();
  return { name: row.name, changed };
}

// ─── Moving people's occupations ─────────────────────────────────────────────

const SLOTS = {
  first:  { title: 'occupation_title', code: 'occupation_code', category: 'occupation_category' },
  second: { title: 'second_title',     code: 'second_code',     category: 'second_category' },
};

// items: [{ directory_id, slot: 'first' | 'second' }]; category '' puts them
// back to going by the job's code. Occupations that are not there are skipped.
function assign(items, category, userId) {
  if (!Array.isArray(items) || !items.length) return { error: 'Tick the occupations to move' };
  if (items.length > 500) return { error: 'Move at most 500 at a time' };
  const idx = index();
  if (category && !idx.has(category)) return { error: 'Pick a category' };
  const moved = [];
  db.transaction(() => {
    for (const item of items) {
      const slot = SLOTS[item?.slot];
      const id = Number(item?.directory_id);
      if (!slot || !Number.isInteger(id)) continue;
      const row = db.prepare(`SELECT w.${slot.title} AS title, w.${slot.code} AS code, d.name
                                FROM person_work w JOIN directory d ON d.id = w.directory_id
                               WHERE w.directory_id = ?`).get(id);
      if (!row || !row.title) continue;
      // Picking the field the code already gives is the same as automatic.
      const value = category && category === ref.fieldIdOf(row.code) ? '' : category;
      db.prepare(`UPDATE person_work SET ${slot.category} = ?, updated_at = datetime('now'), updated_by = ? WHERE directory_id = ?`)
        .run(value, userId ?? null, id);
      moved.push({ name: row.name, title: row.title });
    }
  })();
  return { moved, category: category ? idx.get(category) : '' };
}

// For the keeper's Categories card: every category with the occupations in
// it, and those in none. Each occupation says whose it is and whether it was
// put there by hand.
function board() {
  const idx = index();
  const groups = new Map(all().map(c => [c.id, { ...c, occupations: [] }]));
  const none = [];
  const rows = db.prepare(`
    SELECT d.id AS directory_id, d.name, w.*
      FROM person_work w JOIN directory d ON d.id = w.directory_id
     ORDER BY d.name COLLATE NOCASE
  `).all();
  for (const row of rows) {
    for (const [slot, titleKey, codeKey, catKey] of [
      ['first',  'occupation_title', 'occupation_code', 'occupation_category'],
      ['second', 'second_title',     'second_code',     'second_category'],
    ]) {
      if (!row[titleKey]) continue;
      const category = effective(row[codeKey], row[catKey], idx);
      const entry = {
        directory_id: row.directory_id, name: row.name, slot,
        title: row[titleKey], by_hand: !!row[catKey] && idx.has(row[catKey]),
        automatic: ref.fieldIdOf(row[codeKey]),
        retired: !!row.retired, stay_at_home: !!row.stay_at_home,
      };
      if (category) groups.get(category).occupations.push(entry);
      else none.push(entry);
    }
  }
  return {
    categories: [...groups.values()].map(g => ({ ...g, count: g.occupations.length })),
    none,
  };
}

module.exports = {
  MAX_NAME,
  keyOf,
  all,
  index,
  isCustomId,
  effective,
  create,
  rename,
  merge,
  remove,
  assign,
  board,
};
