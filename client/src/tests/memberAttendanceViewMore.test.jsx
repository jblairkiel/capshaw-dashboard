import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import MemberAttendanceView from '../components/MemberAttendanceView';

const STATUSES = [
  { id: 1, label: 'Present',     tone: 'blue',   counts_present: 1, sort_order: 0, active: 1, uses: 4 },
  { id: 2, label: 'Sick',        tone: 'orange', counts_present: 0, sort_order: 1, active: 1, uses: 1 },
  { id: 3, label: 'Out of town', tone: 'aqua',   counts_present: 0, sort_order: 2, active: 0, uses: 0 },
  { id: 4, label: 'Absent',      tone: 'yellow', counts_present: 0, sort_order: 3, active: 1, uses: 0 },
];
const SERVICES = [
  { id: 1, name: 'Sunday AM Worship', weekday: 0, active: 1 },
  { id: 3, name: 'Wednesday Bible Study', weekday: 3, active: 1 },
];
const PEOPLE = [
  { id: 11, name: 'Ada Archer', surname: 'Archer', letter: 'A', has_photo: false },
  { id: 12, name: 'Bob Baker',  surname: 'Baker',  letter: 'B', has_photo: false },
  { id: 13, name: 'Cy Zimmer',  surname: 'Zimmer', letter: 'Z', has_photo: false },
];

// One reply per kind of request; `replies` overrides any of them by key.
function mockApi(replies = {}) {
  const calls = [];
  const fetchMock = vi.fn((url, options = {}) => {
    const method = options.method || 'GET';
    let parsed;
    try { parsed = typeof options.body === 'string' ? JSON.parse(options.body) : options.body; } catch { parsed = options.body; }
    calls.push({ url, method, body: parsed });
    let key;
    if (url.endsWith('/roll/mark')) key = 'mark';
    else if (url.endsWith('/roll/mark-rest')) key = 'markRest';
    else if (url.includes('/roll?')) key = 'roll';
    else if (url.endsWith('/roll')) key = 'setup';
    else if (url.endsWith('/import')) key = 'import';
    else if (url.includes('/statuses')) key = `${method} statuses`;
    else if (url.includes('/analytics')) key = 'analytics';
    const defaults = {
      setup: { success: true, services: SERVICES, statuses: STATUSES, people: PEOPLE, marks: {} },
      roll: { success: true, people: PEOPLE, marks: { 11: { statusId: 1 } } },
      mark: { success: true },
      markRest: { success: true },
      analytics: { success: false, error: 'not in this test' },
    };
    let body = key in replies ? replies[key] : (defaults[key] ?? { success: true });
    if (typeof body === 'function') body = body(url, options);
    return Promise.resolve({ json: () => Promise.resolve(body) });
  });
  fetchMock.calls = calls;
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

const row = name => screen.getByRole('group', { name: `Mark ${name}` });
const sent = (api, test) => api.calls.filter(test);

describe('the page', () => {
  test('says Loading… first, then shows why the setup could not load', async () => {
    mockApi({ setup: { success: false, error: 'Not allowed' } });
    render(<MemberAttendanceView />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByText('Not allowed')).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Statuses' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Import from Excel' })).toBeDisabled();
  });

  test('with no services there is nothing to take the roll for, and importing is turned off', async () => {
    mockApi({ setup: { success: true, services: [], statuses: STATUSES } });
    render(<MemberAttendanceView />);
    expect(await screen.findByText(/There are no services to take the roll for yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import from Excel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Statuses' })).toBeEnabled();
  });

  test('the tabs switch between the roll and the analytics', async () => {
    mockApi();
    render(<MemberAttendanceView />);
    await screen.findByText('Ada Archer');
    expect(screen.getByRole('tab', { name: 'Take the Roll' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Analytics' }));
    expect(screen.getByRole('tab', { name: 'Analytics' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('Ada Archer')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Take the Roll' }));
    expect(await screen.findByText('Ada Archer')).toBeInTheDocument();
  });
});

describe('taking the roll', () => {
  test('a roll that will not load says why', async () => {
    mockApi({ roll: { success: false, error: 'Roll is locked' } });
    render(<MemberAttendanceView />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Roll is locked');
    expect(screen.getByText('Loading the roll…')).toBeInTheDocument();
  });

  test('retired statuses are not offered on the roll, and the tallies count each status', async () => {
    mockApi({ roll: { success: true, people: PEOPLE, marks: { 11: { statusId: 1 }, 12: { statusId: 1 }, 13: { statusId: 4 } } } });
    render(<MemberAttendanceView />);
    await screen.findByText('Ada Archer');
    expect(within(row('Ada Archer')).queryByRole('button', { name: /Out of town/ })).not.toBeInTheDocument();
    expect(screen.getByText('3 of 3 marked')).toBeInTheDocument();
    expect(screen.getByText('Present 2')).toBeInTheDocument();
    expect(screen.getByText('Absent 1')).toBeInTheDocument();
    expect(screen.getByText('Sick 0')).toBeInTheDocument();
    // Everyone is marked, so there is nobody left to mark at once.
    expect(screen.queryByLabelText('Status for everyone left')).not.toBeInTheDocument();
  });

  test('choosing another service loads that service’s roll', async () => {
    const api = mockApi();
    render(<MemberAttendanceView />);
    await screen.findByText('Ada Archer');
    const select = screen.getByDisplayValue(/Sunday AM Worship|Wednesday Bible Study/);
    const other = select.value === 'Sunday AM Worship' ? 'Wednesday Bible Study' : 'Sunday AM Worship';
    fireEvent.change(select, { target: { value: other } });
    await waitFor(() => expect(sent(api, c => c.url.includes(`service=${encodeURIComponent(other)}`))).toHaveLength(1));
  });

  test('a refused change to an existing mark puts the old mark back', async () => {
    mockApi({ mark: { success: false, error: 'Locked' } });
    render(<MemberAttendanceView />);
    await screen.findByText('Ada Archer');
    fireEvent.click(within(row('Ada Archer')).getByRole('button', { name: /Sick/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ada Archer was not saved: Locked');
    expect(within(row('Ada Archer')).getByRole('button', { name: /Present/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(row('Ada Archer')).getByRole('button', { name: /Sick/ })).toHaveAttribute('aria-pressed', 'false');
  });

  test('a successful mark clears an earlier error', async () => {
    let refuse = true;
    mockApi({ mark: () => (refuse ? { success: false, error: 'Busy' } : { success: true }) });
    render(<MemberAttendanceView />);
    await screen.findByText('Bob Baker');
    fireEvent.click(within(row('Bob Baker')).getByRole('button', { name: /Sick/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Bob Baker was not saved: Busy');
    refuse = false;
    fireEvent.click(within(row('Bob Baker')).getByRole('button', { name: /Sick/ }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  test('tapping the name steps through the statuses and, after the last, takes the mark off', async () => {
    const api = mockApi({ roll: { success: true, people: PEOPLE, marks: { 11: { statusId: 4 } } } });
    render(<MemberAttendanceView />);
    await screen.findByText('Ada Archer');
    expect(screen.getByRole('button', { name: 'Ada Archer: Absent. Tap to change.' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Ada Archer'));
    await waitFor(() => expect(sent(api, c => c.url.endsWith('/roll/mark'))).toHaveLength(1));
    expect(sent(api, c => c.url.endsWith('/roll/mark'))[0].body).toMatchObject({ personId: 11, statusId: null });
    expect(screen.getByRole('button', { name: 'Ada Archer: not marked. Tap to change.' })).toBeInTheDocument();

    fireEvent.click(screen.getByText('Ada Archer'));
    await waitFor(() => expect(sent(api, c => c.url.endsWith('/roll/mark'))).toHaveLength(2));
    expect(sent(api, c => c.url.endsWith('/roll/mark'))[1].body.statusId).toBe(1);
  });

  test('with every status retired, tapping a photo does nothing', async () => {
    const retired = STATUSES.map(s => ({ ...s, active: 0 }));
    const api = mockApi({ setup: { success: true, services: SERVICES, statuses: retired }, roll: { success: true, people: PEOPLE, marks: {} } });
    render(<MemberAttendanceView />);
    await screen.findByText('Ada Archer');
    fireEvent.click(screen.getByRole('button', { name: 'Ada Archer: not marked. Tap to change.' }));
    await new Promise(r => setTimeout(r, 0));
    expect(sent(api, c => c.url.endsWith('/roll/mark'))).toHaveLength(0);
  });

  test('marking everyone left asks first, names how many, and does nothing on No', async () => {
    const api = mockApi({ roll: { success: true, people: PEOPLE, marks: { 11: { statusId: 1 }, 12: { statusId: 1 } } } });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    render(<MemberAttendanceView />);
    await screen.findByText('Ada Archer');
    expect(screen.getByRole('button', { name: 'Mark' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Status for everyone left'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark' }));
    expect(confirm).toHaveBeenCalledWith('Mark the 1 person not yet marked as Absent?');
    expect(sent(api, c => c.url.endsWith('/roll/mark-rest'))).toHaveLength(0);
  });

  test('marking everyone left reloads the roll, or shows the server’s reason', async () => {
    let fail = false;
    const api = mockApi({ markRest: () => (fail ? { success: false, error: 'Roll is closed' } : { success: true }) });
    vi.stubGlobal('confirm', vi.fn(() => true));
    render(<MemberAttendanceView />);
    await screen.findByText('Ada Archer');
    fireEvent.change(screen.getByLabelText('Status for everyone left'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark' }));
    expect(window.confirm).toHaveBeenCalledWith('Mark the 2 people not yet marked as Sick?');
    await waitFor(() => expect(sent(api, c => c.url.includes('/roll?'))).toHaveLength(2));
    expect(sent(api, c => c.url.endsWith('/roll/mark-rest'))[0].body).toMatchObject({ statusId: 2, service: expect.any(String), date: expect.any(String) });

    fail = true;
    fireEvent.click(screen.getByRole('button', { name: 'Mark' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Roll is closed');
  });

  test('says when nobody matches the filter, and when the directory is empty', async () => {
    mockApi();
    const { unmount } = render(<MemberAttendanceView />);
    await screen.findByText('Ada Archer');
    fireEvent.change(screen.getByPlaceholderText('Type to filter'), { target: { value: 'nobody here' } });
    expect(screen.getByText('Nobody by that name.')).toBeInTheDocument();
    unmount();

    mockApi({ roll: { success: true, people: [], marks: {} } });
    render(<MemberAttendanceView />);
    expect(await screen.findByText('Nobody is in the directory yet.')).toBeInTheDocument();
    expect(screen.getByText('0 of 0 marked')).toBeInTheDocument();
  });
});

describe('the status list', () => {
  async function openStatuses(replies) {
    const api = mockApi(replies);
    render(<MemberAttendanceView />);
    await screen.findByText('Ada Archer');
    fireEvent.click(screen.getByRole('button', { name: 'Statuses' }));
    return { api, dialog: screen.getByRole('dialog', { name: 'Attendance statuses' }) };
  }
  const patches = api => sent(api, c => c.method === 'PATCH').map(c => ({ id: Number(c.url.split('/').pop()), ...c.body }));

  test('lists the statuses in order, with retired ones marked and how often each was used', async () => {
    const { dialog } = await openStatuses();
    expect(within(dialog).getByText('retired')).toBeInTheDocument();
    expect(within(dialog).getByText('4 marks')).toBeInTheDocument();
    expect(within(dialog).getByText('1 mark')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Move Present up' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Move Absent down' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Bring back Out of town' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Retire Present' })).toBeInTheDocument();
    expect(within(within(dialog).getByRole('radiogroup', { name: 'Colour for Present' })).getByRole('radio', { name: 'blue' }))
      .toHaveAttribute('aria-checked', 'true');
    expect(within(dialog).getByRole('button', { name: 'Add' })).toBeDisabled();
  });

  test('moving a status down renumbers every status in the new order', async () => {
    const { api, dialog } = await openStatuses();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move Present down' }));
    await waitFor(() => expect(patches(api)).toHaveLength(4));
    expect(patches(api)).toEqual([
      { id: 2, sortOrder: 0 }, { id: 1, sortOrder: 1 }, { id: 3, sortOrder: 2 }, { id: 4, sortOrder: 3 },
    ]);
    // The list is read again afterwards.
    await waitFor(() => expect(sent(api, c => c.url.endsWith('/roll') && c.method === 'GET')).toHaveLength(2));
  });

  test('moving a status up swaps it with the one above', async () => {
    const { api, dialog } = await openStatuses();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move Absent up' }));
    await waitFor(() => expect(patches(api)).toHaveLength(4));
    expect(patches(api).map(p => p.id)).toEqual([1, 2, 4, 3]);
  });

  test('rename asks for the new name and saves it trimmed; a cancel, a blank or the same name saves nothing', async () => {
    const { api, dialog } = await openStatuses();
    const prompt = vi.spyOn(window, 'prompt');
    prompt.mockReturnValueOnce(null).mockReturnValueOnce('   ').mockReturnValueOnce('Sick').mockReturnValueOnce('  Unwell ');
    for (let i = 0; i < 3; i++) fireEvent.click(within(dialog).getByRole('button', { name: 'Rename Sick' }));
    expect(prompt).toHaveBeenCalledWith('What should this status be called?', 'Sick');
    expect(patches(api)).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename Sick' }));
    await waitFor(() => expect(patches(api)).toEqual([{ id: 2, label: 'Unwell' }]));
    prompt.mockRestore();
  });

  test('retire, bring back, colour and counts-as-present each save just that change', async () => {
    const { api, dialog } = await openStatuses();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retire Sick' }));
    await waitFor(() => expect(patches(api)).toHaveLength(1));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Bring back Out of town' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Bring back Out of town' }));
    await waitFor(() => expect(patches(api)).toHaveLength(2));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Retire Sick' })).toBeEnabled());

    const colours = within(dialog).getByRole('radiogroup', { name: 'Colour for Sick' });
    // Choosing the colour it already has saves nothing.
    fireEvent.click(within(colours).getByRole('radio', { name: 'orange' }));
    fireEvent.click(within(colours).getByRole('radio', { name: 'violet' }));
    await waitFor(() => expect(patches(api)).toHaveLength(3));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Retire Sick' })).toBeEnabled());

    const boxes = within(dialog).getAllByRole('checkbox');
    expect(boxes[0]).toBeChecked();
    fireEvent.click(boxes[1]);
    await waitFor(() => expect(patches(api)).toHaveLength(4));
    expect(patches(api)).toEqual([
      { id: 2, active: false },
      { id: 3, active: true },
      { id: 2, tone: 'violet' },
      { id: 2, countsPresent: true },
    ]);
  });

  test('removing an unused status asks first and sends a DELETE only on Yes', async () => {
    const { api, dialog } = await openStatuses();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Absent' }));
    expect(confirm).toHaveBeenCalledWith('Remove "Absent"?');
    expect(sent(api, c => c.method === 'DELETE')).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Absent' }));
    await waitFor(() => expect(sent(api, c => c.method === 'DELETE')).toHaveLength(1));
    expect(sent(api, c => c.method === 'DELETE')[0].url).toBe('/api/member-attendance/statuses/4');
    confirm.mockRestore();
  });

  test('adding a status sends the trimmed label and empties the box; a refusal is shown', async () => {
    let fail = false;
    const { api, dialog } = await openStatuses({ 'POST statuses': () => (fail ? { success: false, error: 'Already a status' } : { success: true, status: {} }) });
    const box = within(dialog).getByPlaceholderText('Homebound');
    fireEvent.change(box, { target: { value: '  Homebound  ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(box).toHaveValue(''));
    expect(sent(api, c => c.method === 'POST')[0].body).toEqual({ label: 'Homebound' });

    fail = true;
    fireEvent.change(box, { target: { value: 'Present' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(await within(dialog).findByText('Already a status')).toBeInTheDocument();
    expect(box).toHaveValue('Present');
  });

  test('a blank status is not sent, even when the form is submitted', async () => {
    const { api, dialog } = await openStatuses();
    fireEvent.change(within(dialog).getByPlaceholderText('Homebound'), { target: { value: '   ' } });
    fireEvent.submit(within(dialog).getByPlaceholderText('Homebound').closest('form'));
    expect(sent(api, c => c.method === 'POST')).toHaveLength(0);
  });

  test('a refused change is shown in the dialog', async () => {
    const { dialog } = await openStatuses({ 'PATCH statuses': { success: false, error: 'Cannot retire the last status' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retire Present' }));
    expect(await within(dialog).findByText('Cannot retire the last status')).toBeInTheDocument();
  });

  test('closes with the Close button', async () => {
    const { dialog } = await openStatuses();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Attendance statuses' })).not.toBeInTheDocument();
  });
});

describe('importing from Excel', () => {
  const IMPORT = (url, options) => ({
    success: true, dryRun: options.body.get('dryRun') === 'true', sheets: [], sheet: '',
    pages: [{ id: '0#Sheet1', file: 'a.xlsx', sheet: 'Sheet1', layout: 'roster', dates: ['2026-09-20'], dateFound: true, problem: null, people: 3 }],
    dates: ['2026-09-20'], legend: [], keys: [], people: [],
    service: options.body.get('service'),
    counts: { add: 3, replace: 0, same: 0, keep: 0, unmapped: 0, unmatchedPeople: 0, skippedPeople: 0 },
    imported: options.body.get('dryRun') === 'true' ? undefined : 3,
  });

  test('opens the import dialog, and Cancel closes it', async () => {
    mockApi();
    render(<MemberAttendanceView />);
    await screen.findByText('Ada Archer');
    fireEvent.click(screen.getByRole('button', { name: 'Import from Excel' }));
    const dialog = screen.getByRole('dialog', { name: 'Import from Excel' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Import from Excel' })).not.toBeInTheDocument();
  });

  test('after an import the roll is read again so the new marks show', async () => {
    const api = mockApi({ import: IMPORT });
    render(<MemberAttendanceView />);
    await screen.findByText('Ada Archer');
    const rollReads = () => sent(api, c => c.url.includes('/roll?')).length;
    const before = rollReads();
    fireEvent.click(screen.getByRole('button', { name: 'Import from Excel' }));
    const dialog = screen.getByRole('dialog', { name: 'Import from Excel' });
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    fireEvent.change(within(dialog).getByLabelText('Spreadsheets (.xlsx)'), { target: { files: [new File(['x'], 'a.xlsx', { type })] } });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Import' }));
    expect(await within(dialog).findByText('Imported 3 marks.')).toBeInTheDocument();
    await waitFor(() => expect(rollReads()).toBeGreaterThan(before));
    const closes = within(dialog).getAllByRole('button', { name: 'Close' });
    fireEvent.click(closes[closes.length - 1]);
    expect(screen.queryByRole('dialog', { name: 'Import from Excel' })).not.toBeInTheDocument();
  });
});
