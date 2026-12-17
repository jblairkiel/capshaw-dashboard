// The Member Directory's data grid (components/DirectoryGridView.jsx): the
// parts that are plain data, so they can be tested without a page.
//
// Edits are "staged": kept on the page, shown in yellow, and sent together
// when the keeper presses Save. staged is an object keyed "id:field" whose
// value is what the cell will hold.

export const keyOf = (id, field) => `${id}:${field}`;

const asText = v => (v === null || v === undefined ? '' : String(v));
export const same = (a, b) => asText(a) === asText(b);

// A tick cell takes true/false; anything typed or pasted is read as yes or no.
export function toTick(value) {
  if (typeof value === 'boolean') return value;
  return ['yes', 'y', 'true', '1', 'x', '✓'].includes(asText(value).trim().toLowerCase());
}

// What a cell shows now: the staged value when there is one.
export function valueOf(staged, row, field) {
  const key = keyOf(row.id, field);
  return Object.prototype.hasOwnProperty.call(staged, key) ? staged[key] : row[field];
}

// Lay edits [{ id, field, value }] over staged. An edit back to what is
// stored drops the staged cell. Only editable columns are taken.
export function stage(staged, rows, columns, edits) {
  const byId = new Map(rows.map(r => [r.id, r]));
  const editable = new Map(columns.filter(c => c.editable).map(c => [c.key, c]));
  const next = { ...staged };
  for (const { id, field, value } of edits) {
    const row = byId.get(id);
    const col = editable.get(field);
    if (!row || !col) continue;
    const v = col.kind === 'tick' ? toTick(value) : asText(value);
    if (same(v, row[field])) delete next[keyOf(id, field)];
    else next[keyOf(id, field)] = v;
  }
  return next;
}

// What Save sends: [{ id, field, from, to }], from being what the grid showed.
export function changesFrom(staged, rows) {
  const byId = new Map(rows.map(r => [r.id, r]));
  return Object.entries(staged).flatMap(([key, to]) => {
    const [id, field] = [Number(key.slice(0, key.indexOf(':'))), key.slice(key.indexOf(':') + 1)];
    const row = byId.get(id);
    return row ? [{ id, name: row.name, field, from: row[field], to }] : [];
  });
}

// Text copied from a spreadsheet: rows on lines, cells split by tabs.
export function parsePaste(text) {
  const lines = asText(text).replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines.map(line => line.split('\t'));
}

// A block pasted into the cell at (rowIndex, colIndex) of what is on screen.
// Cells that fall past the last row or column, or on a column that cannot be
// edited, are left out.
export function pasteEdits(text, rows, columns, rowIndex, colIndex) {
  const edits = [];
  parsePaste(text).forEach((cells, r) => {
    const row = rows[rowIndex + r];
    if (!row) return;
    cells.forEach((value, c) => {
      const col = columns[colIndex + c];
      if (col && col.editable) edits.push({ id: row.id, field: col.key, value });
    });
  });
  return edits;
}

// Copy the first selected person's value of field to the other selected
// people, in the order they are on screen.
export function fillDownEdits(staged, rows, selected, field) {
  const chosen = rows.filter(r => selected.has(r.id));
  if (chosen.length < 2) return [];
  const value = valueOf(staged, chosen[0], field);
  return chosen.slice(1).map(r => ({ id: r.id, field, value }));
}

// The rows a tab shows. report is null for All people.
export function visibleRows(rows, { report = null, withVariant = false, showMarked = false, search = '' } = {}) {
  const q = search.trim().toLowerCase();
  return rows.filter(r => {
    if (report) {
      const listed = r.gaps.includes(report.id)
        || (withVariant && report.variant && r.variants.includes(report.variant.id))
        || (showMarked && !!r.waived[report.id]);
      if (!listed) return false;
    }
    if (!q) return true;
    return [r.name, r.email, r.phone, r.cell, r.address, r.city]
      .some(v => asText(v).toLowerCase().includes(q));
  });
}

// How a cell reads when it is not being edited.
export function display(column, value) {
  if (column.kind === 'tick') return value ? 'Yes' : '';
  if (column.options) {
    const hit = column.options.find(([k]) => k === value);
    return hit ? hit[1] : asText(value);
  }
  return asText(value);
}

// The ids from the last clicked row to this one, for shift-click.
export function rangeIds(rows, fromId, toId) {
  const a = rows.findIndex(r => r.id === fromId);
  const b = rows.findIndex(r => r.id === toId);
  if (a < 0 || b < 0) return [toId];
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return rows.slice(lo, hi + 1).map(r => r.id);
}

// The columns All people shows until the keeper picks others.
export const DEFAULT_COLUMNS = ['gender', 'phone', 'cell', 'email', 'address', 'city', 'state', 'zip', 'birthday', 'occupation'];
const STORE = 'directoryGrid.columns';

export function loadColumns(storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage?.getItem(STORE) || 'null');
    return Array.isArray(saved) && saved.length ? saved : DEFAULT_COLUMNS;
  } catch {
    return DEFAULT_COLUMNS;
  }
}

export function saveColumns(keys, storage = globalThis.localStorage) {
  try { storage?.setItem(STORE, JSON.stringify(keys)); } catch { /* the choice just is not kept */ }
}

// When the last "please check your details" email went out, in words for the
// Data validation tab: "Last emailed Dec 16, 2026, 9:30 PM by Blair, to 84
// addresses". The server keeps the time in UTC, as SQLite's datetime('now').
export function lastEmailedText(last) {
  if (!last) return 'Members have not been emailed to update yet';
  const when = new Date(`${String(last.sentAt).replace(' ', 'T')}Z`);
  const at = Number.isNaN(when.getTime())
    ? String(last.sentAt)
    : when.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const n = last.addresses;
  return [
    `Last emailed ${at}`,
    last.by ? ` by ${last.by}` : '',
    `, to ${n} ${n === 1 ? 'address' : 'addresses'}`,
    last.report ? ` on ${last.report.label}` : '',
    last.testMode ? ' (test mode)' : '',
  ].join('');
}
