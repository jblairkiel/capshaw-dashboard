import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import DirectoryGridView from '../components/DirectoryGridView';
import DirectoryView from '../components/DirectoryView';
import {
  keyOf, same, toTick, valueOf, stage, changesFrom, parsePaste, pasteEdits, fillDownEdits,
  visibleRows, display, rangeIds, loadColumns, saveColumns, DEFAULT_COLUMNS, lastEmailedText,
} from '../lib/directoryGrid';

// Member Directory → Data validation: staging edits, mass edits, paste, review and
// save, undo, the report tabs and their "not applicable" marks.

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

const COLUMNS = [
  { key: 'name', label: 'Name', kind: 'text', editable: true },
  { key: 'gender', label: 'Gender', kind: 'select', editable: true, options: [['', 'Not said'], ['male', 'Male'], ['female', 'Female']] },
  { key: 'phone', label: 'Phone', kind: 'text', editable: true },
  { key: 'email', label: 'Email', kind: 'text', editable: true },
  { key: 'birthday', label: 'Birthday', kind: 'date', editable: true },
  { key: 'retired', label: 'Retired', kind: 'tick', editable: true },
  { key: 'photo', label: 'Photo', kind: 'readonly', editable: false, options: [['own', 'Own photo'], ['family', 'Family photo'], ['none', 'None']] },
  { key: 'worship', label: 'Worship preferences', kind: 'count', editable: false },
];

const REPORTS = [
  { id: 'no-phone', label: 'No phone', rule: 'Both Phone and Cell are blank.', focus: ['phone'], variant: null },
  { id: 'no-photo', label: 'No photo', rule: 'No photo at all.', focus: ['photo'],
    variant: { id: 'family-photo-only', label: 'Also show people with only the family photo' } },
];

const person = (id, name, extra = {}) => ({
  id, name, gender: '', phone: '', email: '', birthday: '', retired: false, photo: 'none', worship: 0,
  gaps: [], variants: [], waived: {}, ...extra,
});

const ROWS = [
  person(1, 'Jo Harris', { gender: 'female', phone: '555-0101', photo: 'family', variants: ['family-photo-only'] }),
  person(2, 'Kit Harris', { gaps: ['no-phone', 'no-photo'] }),
  person(3, 'Ray Harris', { gender: 'male', phone: '555-0100', email: 'ray@example.com', birthday: '3/14', retired: true, photo: 'own', worship: 2 }),
  person(4, 'Sam Grant', { gaps: ['no-phone'], waived: { 'no-photo': { reason: 'Prefers none', by: 'Office' } } }),
];

const GRID = {
  success: true, columns: COLUMNS, reports: REPORTS, rows: ROWS, total: 4,
  counts: [
    { id: 'no-phone', count: 2, waived: 0, variant: 0 },
    { id: 'no-photo', count: 1, waived: 1, variant: 1 },
  ],
  saves: [{ id: 7, by: 'Office', summary: 'phone for 1 person', undone: false, undo_of: null }],
};

function mockApi(routes = {}) {
  const fetchMock = vi.fn((url, opts = {}) => {
    const method = opts.method || 'GET';
    for (const [prefix, handler] of Object.entries(routes)) {
      const [m, path] = prefix.split(' ');
      if (m === method && url.startsWith(path)) return typeof handler === 'function' ? handler(url, opts) : respond(handler);
    }
    if (method === 'GET' && url === '/api/directory-grid') return respond(GRID);
    return respond({ success: false, error: `unexpected ${method} ${url}` });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const bodyOf = (fetchMock, method, path) => {
  const call = fetchMock.mock.calls.find(([u, o]) => (o?.method || 'GET') === method && u.startsWith(path));
  return call ? JSON.parse(call[1].body || 'null') : undefined;
};

async function openGrid(routes) {
  const fetchMock = mockApi(routes);
  render(<DirectoryGridView />);
  await screen.findByRole('tab', { name: /All people/ });
  return fetchMock;
}

// ─── The plain parts ─────────────────────────────────────────────────────────

describe('lib/directoryGrid', () => {
  test('keys, sameness and ticks', () => {
    expect(keyOf(3, 'phone')).toBe('3:phone');
    expect(same(null, '')).toBe(true);
    expect(same(1, '1')).toBe(true);
    expect(same('a', 'b')).toBe(false);
    expect(toTick(true)).toBe(true);
    expect(toTick(' Yes ')).toBe(true);
    expect(toTick('x')).toBe(true);
    expect(toTick('no')).toBe(false);
    expect(toTick(undefined)).toBe(false);
  });

  test('staging keeps real changes, drops edits back to what is stored, and ignores what cannot be edited', () => {
    let staged = stage({}, ROWS, COLUMNS, [
      { id: 2, field: 'phone', value: '555-0123' },
      { id: 3, field: 'retired', value: 'no' },
      { id: 3, field: 'photo', value: 'none' },
      { id: 99, field: 'phone', value: '1' },
      { id: 1, field: 'email', value: null },
    ]);
    expect(staged).toEqual({ '2:phone': '555-0123', '3:retired': false });
    staged = stage(staged, ROWS, COLUMNS, [{ id: 2, field: 'phone', value: '' }]);
    expect(staged).toEqual({ '3:retired': false });
    expect(valueOf(staged, ROWS[2], 'retired')).toBe(false);
    expect(valueOf(staged, ROWS[2], 'phone')).toBe('555-0100');
  });

  test('changes carry what the grid showed, and skip people no longer there', () => {
    expect(changesFrom({ '3:phone': '555-0199', '99:phone': 'x' }, ROWS))
      .toEqual([{ id: 3, name: 'Ray Harris', field: 'phone', from: '555-0100', to: '555-0199' }]);
  });

  test('pasted blocks split on lines and tabs', () => {
    expect(parsePaste('a\tb\r\nc\td\n')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(parsePaste('one')).toEqual([['one']]);
    expect(parsePaste(undefined)).toEqual([['']]);
    const cols = [COLUMNS[0], COLUMNS[2], COLUMNS[6], COLUMNS[3]];
    expect(pasteEdits('1\tx\n2\ty\n3\tz', ROWS.slice(0, 2), cols, 0, 1)).toEqual([
      { id: 1, field: 'phone', value: '1' },
      { id: 2, field: 'phone', value: '2' },
    ]);
    expect(pasteEdits('a\tb\tc\td', ROWS, cols, 0, 2)).toEqual([{ id: 1, field: 'email', value: 'b' }]);
  });

  test('fill down copies the first selected value, staged or stored', () => {
    expect(fillDownEdits({}, ROWS, new Set([3]), 'phone')).toEqual([]);
    expect(fillDownEdits({ '1:phone': '555-9' }, ROWS, new Set([1, 2, 4]), 'phone'))
      .toEqual([{ id: 2, field: 'phone', value: '555-9' }, { id: 4, field: 'phone', value: '555-9' }]);
  });

  test('which rows a tab shows', () => {
    const names = opts => visibleRows(ROWS, opts).map(r => r.name);
    expect(names()).toHaveLength(4);
    expect(names({ report: REPORTS[1] })).toEqual(['Kit Harris']);
    expect(names({ report: REPORTS[1], withVariant: true })).toEqual(['Jo Harris', 'Kit Harris']);
    expect(names({ report: REPORTS[1], showMarked: true })).toEqual(['Kit Harris', 'Sam Grant']);
    expect(names({ report: REPORTS[0], withVariant: true })).toEqual(['Kit Harris', 'Sam Grant']);
    expect(names({ search: 'RAY@' })).toEqual(['Ray Harris']);
    expect(names({ search: '0101' })).toEqual(['Jo Harris']);
  });

  test('how cells read', () => {
    expect(display(COLUMNS[5], true)).toBe('Yes');
    expect(display(COLUMNS[5], false)).toBe('');
    expect(display(COLUMNS[1], 'male')).toBe('Male');
    expect(display(COLUMNS[1], 'other')).toBe('other');
    expect(display(COLUMNS[7], 2)).toBe('2');
    expect(display(COLUMNS[2], null)).toBe('');
  });

  test('shift-click ranges run either way', () => {
    expect(rangeIds(ROWS, 1, 3)).toEqual([1, 2, 3]);
    expect(rangeIds(ROWS, 4, 2)).toEqual([2, 3, 4]);
    expect(rangeIds(ROWS, 99, 2)).toEqual([2]);
  });

  test('the chosen columns are remembered', () => {
    expect(loadColumns()).toEqual(DEFAULT_COLUMNS);
    saveColumns(['phone']);
    expect(loadColumns()).toEqual(['phone']);
    localStorage.setItem('directoryGrid.columns', '{bad');
    expect(loadColumns()).toEqual(DEFAULT_COLUMNS);
    localStorage.setItem('directoryGrid.columns', '[]');
    expect(loadColumns()).toEqual(DEFAULT_COLUMNS);
    expect(loadColumns(null)).toEqual(DEFAULT_COLUMNS);
    const broken = { setItem: () => { throw new Error('full'); } };
    expect(() => saveColumns(['x'], broken)).not.toThrow();
  });
});

// ─── The page ────────────────────────────────────────────────────────────────

describe('DirectoryGridView', () => {
  beforeEach(() => saveColumns(['gender', 'phone', 'email', 'birthday', 'retired', 'photo', 'worship']));

  test('shows everyone with a tab and a count for each report', async () => {
    await openGrid();
    expect(screen.getByRole('tab', { name: /All people 4/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /No phone 2/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Phone for Ray Harris')).toHaveValue('555-0100');
    expect(screen.getByLabelText('Retired for Ray Harris')).toBeChecked();
    expect(screen.getByText('Own photo')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('href', '/api/directory-grid/export/all');
  });

  test('says when the grid cannot be loaded', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond({ success: false, error: 'You do not look after the directory' })));
    render(<DirectoryGridView />);
    expect(await screen.findByText('You do not look after the directory')).toBeInTheDocument();
  });

  test('a failed request with no words still says something', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error(''))));
    render(<DirectoryGridView />);
    expect(await screen.findByText('The grid could not be loaded')).toBeInTheDocument();
  });

  test('on a phone it lists the report counts instead of the grid', async () => {
    vi.stubGlobal('matchMedia', q => ({ matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    mockApi();
    render(<DirectoryGridView />);
    expect(await screen.findByText(/needs a wider screen/)).toBeInTheDocument();
    expect(screen.getByText('No photo')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  test('edits are staged, reviewed and saved together', async () => {
    const fetchMock = await openGrid({ 'POST /api/directory-grid/changes': { success: true, saved: 3, conflicts: [], saves: [] } });
    fireEvent.change(screen.getByLabelText('Phone for Kit Harris'), { target: { value: '555-0123' } });
    fireEvent.change(screen.getByLabelText('Gender for Kit Harris'), { target: { value: 'female' } });
    fireEvent.click(screen.getByLabelText('Retired for Ray Harris'));
    expect(screen.getByLabelText('Phone for Kit Harris')).toHaveClass('bg-yellow-100');

    fireEvent.click(screen.getByRole('button', { name: 'Review and save (3)' }));
    const dialog = screen.getByRole('dialog', { name: 'Review changes' });
    expect(within(dialog).getByText('Female')).toBeInTheDocument();
    expect(within(dialog).getAllByText('(blank)').length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save 3 changes' }));

    expect(await screen.findByText('Saved 3 changes.')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/api/directory-grid/changes').changes).toEqual([
      { id: 2, field: 'phone', from: '', to: '555-0123' },
      { id: 2, field: 'gender', from: '', to: 'female' },
      { id: 3, field: 'retired', from: true, to: false },
    ]);
    expect(screen.queryByRole('button', { name: /Review and save/ })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([u, o]) => u === '/api/directory-grid' && !o?.method)).toHaveLength(2);
  });

  test('the review can be closed to keep editing', async () => {
    await openGrid();
    fireEvent.change(screen.getByLabelText('Birthday for Kit Harris'), { target: { value: '1/2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review and save (1)' }));
    expect(screen.getByRole('dialog', { name: 'Review changes' })).toHaveTextContent('1 change');
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('a refused value saves nothing and is outlined', async () => {
    await openGrid({ 'POST /api/directory-grid/changes': { success: false, error: 'x', errors: [{ id: 2, field: 'email', name: 'Kit Harris', error: '"kit" is not an email address' }] } });
    fireEvent.change(screen.getByLabelText('Email for Kit Harris'), { target: { value: 'kit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review and save (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 change' }));
    expect(await screen.findByText(/Nothing was saved. Fix the cells/)).toBeInTheDocument();
    expect(screen.getByText('Kit Harris: "kit" is not an email address')).toBeInTheDocument();
    expect(screen.getByLabelText('Email for Kit Harris')).toHaveClass('ring-red-500');

    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.getByLabelText('Email for Kit Harris')).toHaveValue('');
  });

  test('a refusal with only a message is shown too', async () => {
    await openGrid({ 'POST /api/directory-grid/changes': { success: false, error: 'There are no changes to save' } });
    fireEvent.change(screen.getByLabelText('Email for Kit Harris'), { target: { value: 'kit@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review and save (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 change' }));
    expect(await screen.findByText('There are no changes to save')).toBeInTheDocument();
  });

  test('a save that cannot reach the server says so', async () => {
    await openGrid({ 'POST /api/directory-grid/changes': () => Promise.reject(new Error('offline')) });
    fireEvent.change(screen.getByLabelText('Email for Kit Harris'), { target: { value: 'kit@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review and save (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 change' }));
    expect(await screen.findByText('Nothing was saved: offline')).toBeInTheDocument();
  });

  test('cells somebody else changed are listed after a save', async () => {
    await openGrid({ 'POST /api/directory-grid/changes': { success: true, saved: 1, saves: [], conflicts: [
      { id: 3, field: 'phone', name: 'Ray Harris', now: '555-0111' },
      { id: 3, field: 'mystery', name: 'Ray Harris', now: null },
    ] } });
    fireEvent.change(screen.getByLabelText('Phone for Ray Harris'), { target: { value: '555-0122' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review and save (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 change' }));
    expect(await screen.findByText(/Somebody changed these/)).toBeInTheDocument();
    expect(screen.getByText('Ray Harris, Phone: now “555-0111”')).toBeInTheDocument();
    expect(screen.getByText('Ray Harris, mystery: now “”')).toBeInTheDocument();
  });

  test('sets one column for everyone selected, and fills down', async () => {
    await openGrid();
    fireEvent.click(screen.getByLabelText('Select Jo Harris'));
    fireEvent.click(screen.getByLabelText('Select Ray Harris'), { shiftKey: true });
    expect(screen.getByText('3 people selected.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Column to set'), { target: { value: 'gender' } });
    fireEvent.change(screen.getByLabelText('Value to set'), { target: { value: 'male' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set for selected' }));
    expect(screen.getByLabelText('Gender for Jo Harris')).toHaveValue('male');
    expect(screen.getByLabelText('Gender for Kit Harris')).toHaveValue('male');
    expect(screen.getByRole('button', { name: 'Review and save (2)' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Column to set'), { target: { value: 'phone' } });
    fireEvent.click(screen.getByRole('button', { name: 'Fill down from the first' }));
    expect(screen.getByLabelText('Phone for Kit Harris')).toHaveValue('555-0101');
    expect(screen.getByLabelText('Phone for Ray Harris')).toHaveValue('555-0101');

    fireEvent.change(screen.getByLabelText('Value to set'), { target: { value: '256-555-0000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set for selected' }));
    expect(screen.getByLabelText('Phone for Jo Harris')).toHaveValue('256-555-0000');

    fireEvent.change(screen.getByLabelText('Column to set'), { target: { value: 'retired' } });
    fireEvent.change(screen.getByLabelText('Value to set'), { target: { value: 'yes' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set for selected' }));
    expect(screen.getByLabelText('Retired for Kit Harris')).toBeChecked();

    // Shift-clicking a selected person takes the range off again.
    fireEvent.click(screen.getByLabelText('Select Jo Harris'), { shiftKey: true });
    expect(screen.queryByText(/selected\./)).not.toBeInTheDocument();
  });

  test('selects and clears everyone shown', async () => {
    await openGrid();
    const all = screen.getByLabelText('Select everyone shown');
    fireEvent.click(all);
    expect(screen.getByText('4 people selected.')).toBeInTheDocument();
    fireEvent.click(all);
    expect(screen.queryByText(/selected\./)).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Select Sam Grant'));
    expect(screen.getByText('1 person selected.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Column to set'), { target: { value: 'email' } });
    expect(screen.getByRole('button', { name: 'Fill down from the first' })).toBeDisabled();
  });

  test('a block pasted from a spreadsheet fills the cells below and beside', async () => {
    await openGrid();
    const cell = screen.getByLabelText('Phone for Jo Harris');
    fireEvent.paste(cell, { clipboardData: { getData: () => '111-1111\tjo@example.com\n222-2222\tkit@example.com' } });
    expect(screen.getByLabelText('Phone for Kit Harris')).toHaveValue('222-2222');
    expect(screen.getByLabelText('Email for Jo Harris')).toHaveValue('jo@example.com');

    // A single value pastes the ordinary way.
    fireEvent.paste(screen.getByLabelText('Email for Sam Grant'), { clipboardData: { getData: () => 'sam@x.org' } });
    expect(screen.getByLabelText('Email for Sam Grant')).toHaveValue('');
  });

  test('warns before leaving with unsaved edits', async () => {
    await openGrid();
    const before = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(false);
    fireEvent.change(screen.getByLabelText('Email for Sam Grant'), { target: { value: 'sam@example.com' } });
    const after = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(true);
  });

  test('columns can be picked and are remembered', async () => {
    await openGrid();
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Email' }));
    expect(screen.queryByLabelText('Email for Ray Harris')).not.toBeInTheDocument();
    expect(loadColumns()).not.toContain('email');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Email' }));
    expect(loadColumns()).toContain('email');
  });

  test('search narrows the rows', async () => {
    await openGrid();
    fireEvent.change(screen.getByLabelText('Search the grid'), { target: { value: 'nobody-like-this' } });
    expect(screen.getByText('Nobody matches the search.')).toBeInTheDocument();
  });

  test('long lists come a hundred at a time', async () => {
    const many = Array.from({ length: 105 }, (_, i) => person(i + 1, `Person ${String(i + 1).padStart(3, '0')}`));
    mockApi({ 'GET /api/directory-grid': { ...GRID, rows: many, total: 105 } });
    render(<DirectoryGridView />);
    await screen.findByLabelText('Phone for Person 001');
    expect(screen.queryByLabelText('Phone for Person 101')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show more (5 left)' }));
    expect(screen.getByLabelText('Phone for Person 105')).toBeInTheDocument();
  });

  test('undoes the last save', async () => {
    const fetchMock = await openGrid({ 'POST /api/directory-grid/saves/7/undo': { success: true, saved: 1, conflicts: [] } });
    fireEvent.click(screen.getByRole('button', { name: 'Undo last save' }));
    expect(await screen.findByText('Put back 1 change.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u, o]) => u === '/api/directory-grid/saves/7/undo' && o.method === 'POST')).toBe(true);
  });

  test('an undo that finds everything changed again says so', async () => {
    await openGrid({ 'POST /api/directory-grid/saves/7/undo': { success: true, saved: 0, nothingToUndo: true,
      conflicts: [{ id: 3, field: 'phone', name: 'Ray Harris', now: '555-0133' }] } });
    fireEvent.click(screen.getByRole('button', { name: 'Undo last save' }));
    expect(await screen.findByText(/Nothing was put back/)).toBeInTheDocument();
    expect(screen.getByText('Ray Harris, Phone: now “555-0133”')).toBeInTheDocument();
  });

  test('a refused undo shows why', async () => {
    await openGrid({ 'POST /api/directory-grid/saves/7/undo': { success: false, error: 'That save has already been undone' } });
    fireEvent.click(screen.getByRole('button', { name: 'Undo last save' }));
    expect(await screen.findByText('That save has already been undone')).toBeInTheDocument();
  });

  test('no undo is offered when the last save was itself undone', async () => {
    mockApi({ 'GET /api/directory-grid': { ...GRID, saves: [{ id: 8, undone: false, undo_of: 7 }, { id: 7, undone: true }] } });
    render(<DirectoryGridView />);
    await screen.findByRole('tab', { name: /All people/ });
    expect(screen.queryByRole('button', { name: 'Undo last save' })).not.toBeInTheDocument();
  });
});

describe('DirectoryGridView — report tabs', () => {
  test('a report shows its rule, its people and only its columns', async () => {
    await openGrid();
    fireEvent.click(screen.getByRole('tab', { name: /No phone/ }));
    expect(screen.getByText('Both Phone and Cell are blank.')).toBeInTheDocument();
    expect(screen.getByLabelText('Phone for Kit Harris')).toBeInTheDocument();
    expect(screen.queryByLabelText('Phone for Ray Harris')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Email for Kit Harris')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Columns' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('href', '/api/directory-grid/export/no-phone');
  });

  test('the second filter and the marked people can be shown', async () => {
    await openGrid();
    fireEvent.click(screen.getByRole('tab', { name: /No photo/ }));
    expect(screen.queryByLabelText('Name for Jo Harris')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Also show people with only the family photo/));
    expect(screen.getByLabelText('Name for Jo Harris')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('href', '/api/directory-grid/export/no-photo?variant=1');

    fireEvent.click(screen.getByLabelText(/Show people marked not applicable \(1\)/));
    expect(screen.getByText('Prefers none')).toBeInTheDocument();
  });

  test('a report with nobody on it says so', async () => {
    mockApi({ 'GET /api/directory-grid': { ...GRID, rows: [ROWS[2]] } });
    render(<DirectoryGridView />);
    fireEvent.click(await screen.findByRole('tab', { name: /No phone/ }));
    expect(screen.getByText(/Nobody is missing this/)).toBeInTheDocument();
  });

  test('marks somebody not applicable with a reason', async () => {
    const fetchMock = await openGrid({ 'PUT /api/directory-grid/waivers': { success: true, row: {} } });
    fireEvent.click(screen.getByRole('tab', { name: /No phone/ }));
    fireEvent.click(within(screen.getByRole('table')).getAllByRole('button', { name: 'Not applicable' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(screen.getByRole('table')).getAllByRole('button', { name: 'Not applicable' })[0]);
    fireEvent.change(screen.getByLabelText('Why it does not apply to Kit Harris'), { target: { value: 'Shares a parent phone' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark' }));
    await waitFor(() => expect(bodyOf(fetchMock, 'PUT', '/api/directory-grid/waivers'))
      .toEqual({ id: 2, report: 'no-phone', reason: 'Shares a parent phone' }));
    await waitFor(() => expect(screen.queryByLabelText('Why it does not apply to Kit Harris')).not.toBeInTheDocument());
  });

  test('a refused mark shows why', async () => {
    await openGrid({ 'PUT /api/directory-grid/waivers': { success: false, error: 'Say briefly why it does not apply' } });
    fireEvent.click(screen.getByRole('tab', { name: /No phone/ }));
    fireEvent.click(within(screen.getByRole('table')).getAllByRole('button', { name: 'Not applicable' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Mark' }));
    expect(await screen.findByText('Say briefly why it does not apply')).toBeInTheDocument();
  });

  test('puts a marked person back, and says when that is refused', async () => {
    let ok = true;
    const fetchMock = await openGrid({ 'DELETE /api/directory-grid/waivers': () => respond(ok ? { success: true } : { success: false, error: 'Person not found' }) });
    fireEvent.click(screen.getByRole('tab', { name: /No photo/ }));
    fireEvent.click(screen.getByLabelText(/Show people marked not applicable/));
    fireEvent.click(screen.getByRole('button', { name: 'Put back' }));
    await waitFor(() => expect(bodyOf(fetchMock, 'DELETE', '/api/directory-grid/waivers')).toEqual({ id: 4, report: 'no-photo' }));
    ok = false;
    fireEvent.click(screen.getByRole('button', { name: 'Put back' }));
    expect(await screen.findByText('Person not found')).toBeInTheDocument();
  });

  test('moving to All people again shows the chosen columns', async () => {
    await openGrid();
    fireEvent.click(screen.getByRole('tab', { name: /No phone/ }));
    fireEvent.click(screen.getByRole('tab', { name: /All people/ }));
    expect(screen.getByLabelText('Email for Ray Harris')).toBeInTheDocument();
  });
});

// ─── Email members to update ─────────────────────────────────────────────────

describe('lastEmailedText', () => {
  test('says nobody has been emailed yet', () => {
    expect(lastEmailedText(null)).toBe('Members have not been emailed to update yet');
  });

  test('when, by whom, how many, which report and test mode', () => {
    const text = lastEmailedText({ sentAt: '2026-12-17 03:30:00', by: 'Office', addresses: 2, report: { id: 'no-phone', label: 'No phone' }, testMode: true });
    expect(text).toMatch(/^Last emailed .*2026.* by Office, to 2 addresses on No phone \(test mode\)$/);
  });

  test('one address, no sender, and a time it cannot read', () => {
    expect(lastEmailedText({ sentAt: 'soon', by: '', addresses: 1, report: null, testMode: false }))
      .toBe('Last emailed soon, to 1 address');
  });
});

const PREVIEW = {
  success: true, addresses: 3, people: 4, noEmail: 1, noEmailNames: ['Kit Harris'], testMode: true,
  last: null, sample: { subject: 'Please check your details in the church directory', body: 'We are bringing the church directory up to date' },
};
const SENT = {
  success: true, queued: 3,
  send: { id: 5, sentAt: '2026-12-17 03:30:00', by: 'Office', addresses: 3, people: 4, noEmail: 1, report: null, testMode: true },
};

describe('DirectoryGridView — email members to update', () => {
  test('shows who it reaches, test mode, the email, then sends and says when', async () => {
    const fetchMock = await openGrid({ 'GET /api/directory-grid/update-email': PREVIEW, 'POST /api/directory-grid/update-email': SENT });
    expect(screen.getByText('Members have not been emailed to update yet')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Email members to update' }));
    expect(await screen.findByText(/It goes to 3 addresses, for 4 people/)).toBeInTheDocument();
    expect(screen.getByText('1 person has no email address and will not get it.')).toBeInTheDocument();
    expect(screen.getByText(/Test mode is on/)).toBeInTheDocument();
    expect(screen.getByLabelText('Everyone in the directory')).toBeChecked();
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/directory-grid/update-email?report=')).toBe(true);

    fireEvent.change(screen.getByLabelText(/A note at the top/), { target: { value: 'New directory soon.' } });
    expect(screen.getByText(/^New directory soon\./, { selector: 'pre' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send to 3 addresses' }));
    expect(await screen.findByText('Queued the email to 3 addresses, in test mode.')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/api/directory-grid/update-email')).toEqual({ report: '', note: 'New directory soon.' });
    expect(screen.getByText(/^Last emailed .* by Office, to 3 addresses \(test mode\)$/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send to/ })).not.toBeInTheDocument();
  });

  test('on a report tab it can go to just that report, or to everyone', async () => {
    const fetchMock = await openGrid({
      'GET /api/directory-grid/update-email': url => respond({ ...PREVIEW, addresses: url.endsWith('no-phone') ? 1 : 3, noEmail: 0,
        testMode: false, last: SENT.send }),
    });
    fireEvent.click(screen.getByRole('tab', { name: /No phone/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Email members to update' }));
    expect(screen.getByLabelText('Only the people on No phone')).toBeChecked();
    expect(await screen.findByRole('button', { name: 'Send to 1 address' })).toBeEnabled();
    expect(screen.queryByText(/Test mode is on/)).not.toBeInTheDocument();
    expect(screen.queryByText(/no email address/)).not.toBeInTheDocument();
    expect(screen.getByText(/^Last emailed .* by Office, to 3 addresses \(test mode\)\.$/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Everyone in the directory'));
    expect(await screen.findByRole('button', { name: 'Send to 3 addresses' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/directory-grid/update-email?report=no-phone')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: /Send to/ })).not.toBeInTheDocument();
  });

  test('nobody to email: the button is off', async () => {
    await openGrid({ 'GET /api/directory-grid/update-email': { ...PREVIEW, addresses: 0, people: 0, sample: null } });
    fireEvent.click(screen.getByRole('button', { name: 'Email members to update' }));
    expect(await screen.findByRole('button', { name: 'Send to 0 addresses' })).toBeDisabled();
    expect(screen.queryByText('See the email')).not.toBeInTheDocument();
  });

  test('says why when it cannot count or cannot send', async () => {
    await openGrid({
      'GET /api/directory-grid/update-email': { success: false, error: 'There is no such report' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Email members to update' }));
    expect(await screen.findByText('There is no such report')).toBeInTheDocument();
  });

  test('a send the server refuses, and one that never arrives', async () => {
    let refuse = true;
    await openGrid({
      'GET /api/directory-grid/update-email': PREVIEW,
      'POST /api/directory-grid/update-email': () => (refuse
        ? respond({ success: false, error: 'Nobody in that list has an email address on file' })
        : Promise.reject(new Error(''))),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Email members to update' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Send to 3 addresses' }));
    expect(await screen.findByText('Nobody in that list has an email address on file')).toBeInTheDocument();

    refuse = false;
    fireEvent.click(screen.getByRole('button', { name: 'Send to 3 addresses' }));
    expect(await screen.findByText('The email was not sent')).toBeInTheDocument();
  });

  test('a count that never arrives', async () => {
    await openGrid({ 'GET /api/directory-grid/update-email': () => Promise.reject(new Error('')) });
    fireEvent.click(screen.getByRole('button', { name: 'Email members to update' }));
    expect(await screen.findByText('Could not count who it would reach')).toBeInTheDocument();
  });

  test('says it is counting until the numbers come', async () => {
    await openGrid({ 'GET /api/directory-grid/update-email': () => new Promise(() => {}) });
    fireEvent.click(screen.getByRole('button', { name: 'Email members to update' }));
    expect(screen.getByText('Counting who it would reach…')).toBeInTheDocument();
  });
});

describe('DirectoryView — the Data validation tab', () => {
  test('is there only for whoever looks after the directory', async () => {
    mockApi();
    const { unmount } = render(<DirectoryView />);
    await screen.findByRole('tab', { name: 'Families' });
    expect(screen.queryByRole('tab', { name: 'Data validation' })).not.toBeInTheDocument();
    unmount();

    render(<DirectoryView canEdit />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Data validation' }));
    expect(await screen.findByRole('tab', { name: /All people 4/ })).toBeInTheDocument();
  });
});
