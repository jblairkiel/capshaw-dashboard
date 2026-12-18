import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import ServingSchedule from '../components/ServingSchedule';

// The parts of the serving schedule dataViews.test.jsx leaves alone: adding
// and editing a single slot by hand, refusals from the server, switching
// months, the replacement history, and the special-service dialog's edges.

const ASSIGNMENTS = [
  { id: 1, month: 'April 2025', date: 'April 6',  service: 'Sunday Worship', job: 'Song Leader',    name: 'Tom Nelson' },
  { id: 2, month: 'April 2025', date: 'April 6',  service: 'Sunday Worship', job: 'Opening Prayer', name: 'Ray Harris' },
  { id: 3, month: 'April 2025', date: 'April 6',  service: 'Wednesday',      job: 'Song Leader',    name: '' },
  { id: 4, month: 'April 2025', date: 'Someday',  service: 'Gospel Meeting', job: 'Song Leader',    name: '' },
];

const JOBS = ['Song Leader', 'Opening Prayer', 'Closing Prayer', 'Speaker'];

function mockSchedule(overrides = {}, routes = {}) {
  const body = {
    success: true,
    months: [{ month: 'April 2025' }, { month: 'May 2025' }],
    month: 'April 2025',
    assignments: ASSIGNMENTS,
    jobs: JOBS,
    services: ['Sunday Worship', 'Sunday Evening', 'Wednesday'],
    specialServices: ['Gospel Meeting'],
    serviceJobs: [],
    canManage: true,
    blackouts: [],
    me: { directoryId: null, name: '', blackouts: [] },
    ...overrides,
  };
  const fetchMock = vi.fn((url, options = {}) => {
    const route = Object.keys(routes).find(k => String(url).includes(k) && !k.startsWith('!'));
    let answer = route ? routes[route] : body;
    if (!route && String(url).includes('/replacements')) answer = { success: true, replacements: [] };
    return Promise.resolve({ json: () => Promise.resolve(typeof answer === 'function' ? answer(url, options) : answer) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const callTo = (fetchMock, test, method) =>
  fetchMock.mock.calls.find(([url, o]) => test(String(url)) && (o?.method || 'GET') === method);
const card = name => screen.findByRole('region', { name: new RegExp(`^${name}`) });

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('loading', () => {
  test('a failure to load says why', async () => {
    mockSchedule({ success: false, error: 'Schedule is down' });
    render(<ServingSchedule />);
    expect(await screen.findByText('Schedule is down')).toBeInTheDocument();
  });

  test('a reply that is not JSON still ends in a message', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('html')) })));
    render(<ServingSchedule />);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  test('a keeper whose replacement list will not load still sees the schedule', async () => {
    mockSchedule({}, { '/replacements': { success: false, error: 'nope' } });
    render(<ServingSchedule />);
    expect(await card('Sunday Worship')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Replacement requests' })).not.toBeInTheDocument();
  });

  test('a day that cannot be read as a date goes after those that can', async () => {
    mockSchedule();
    render(<ServingSchedule />);
    await card('Sunday Worship');
    const names = screen.getAllByRole('region').map(r => r.getAttribute('aria-label'));
    expect(names).toEqual(['Sunday Worship, Sunday, April 6', 'Wednesday, Sunday, April 6', 'Gospel Meeting, Someday']);
  });

  test('a fully filled month says so', async () => {
    mockSchedule({ assignments: ASSIGNMENTS.slice(0, 2) });
    render(<ServingSchedule />);
    expect(await screen.findByText('Every slot is filled')).toBeInTheDocument();
  });

  test('a keeper with nothing built is told how to lay a month out', async () => {
    mockSchedule({ assignments: [], months: [] });
    render(<ServingSchedule />);
    expect(await screen.findByText(/choose Build a month to lay one out/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Email everyone (PDF)' })).not.toBeInTheDocument();
  });
});

describe('switching months', () => {
  test('choosing another month loads it', async () => {
    const fetchMock = mockSchedule();
    render(<ServingSchedule />);
    fireEvent.change(await screen.findByRole('combobox', { name: 'Month' }), { target: { value: 'May 2025' } });
    await waitFor(() => expect(callTo(fetchMock, u => u === `/api/serving?month=${encodeURIComponent('May 2025')}`, 'GET')).toBeTruthy());
  });
});

describe('the notice line', () => {
  test('emailing can be called off, and a refused email says why and can be dismissed', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const fetchMock = mockSchedule({}, { '/months/notify': { success: false, error: 'Mail is off' } });
    render(<ServingSchedule />);
    const email = await screen.findByRole('button', { name: 'Email everyone (PDF)' });
    fireEvent.click(email);
    expect(callTo(fetchMock, u => u.endsWith('/months/notify'), 'POST')).toBeUndefined();

    fireEvent.click(email);
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('Mail is off')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'dismiss' }));
    expect(screen.queryByText('Mail is off')).not.toBeInTheDocument();
  });

  test('one man emailed is said in the singular, with nobody unreachable', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockSchedule({}, { '/months/notify': { success: true, emailed: 1, unreachable: [] } });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Email everyone (PDF)' }));
    expect(await screen.findByText('Emailed 1 man their jobs for April 2025, with the schedule as a PDF.')).toBeInTheDocument();
  });

  test('removing an empty service says nobody is told; a refused removal says why', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockSchedule({}, { '/occasions': { success: false, error: 'Locked month' } });
    render(<ServingSchedule />);
    await card('Wednesday');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Wednesday, Sunday, April 6' }));
    expect(confirmSpy).toHaveBeenCalledWith('Remove Wednesday, April 6 from the schedule, with all 1 of its slots?');
    expect(await screen.findByText('Locked month')).toBeInTheDocument();
  });

  test('saying no to removing a service sends nothing; one slot removed is singular', async () => {
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const fetchMock = mockSchedule({}, { '/occasions': { success: true, removed: 1 } });
    render(<ServingSchedule />);
    await card('Wednesday');
    const remove = screen.getByRole('button', { name: 'Remove Wednesday, Sunday, April 6' });
    fireEvent.click(remove);
    expect(callTo(fetchMock, u => u.endsWith('/occasions'), 'DELETE')).toBeUndefined();
    fireEvent.click(remove);
    expect(await screen.findByText('Removed Wednesday, April 6 — 1 slot.')).toBeInTheDocument();
  });

  test('two people down for a service are both named in the question', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    mockSchedule();
    render(<ServingSchedule />);
    await card('Sunday Worship');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Sunday Worship, Sunday, April 6' }));
    expect(confirmSpy.mock.calls[0][0]).toMatch(/Tom Nelson, Ray Harris are down for it and will be told/);
  });
});

describe('building a month', () => {
  test('services can be left out, and Build stays off with none chosen; a refusal says why', async () => {
    const fetchMock = mockSchedule({}, { '/months': (url, o) => (o.method === 'POST' ? { success: false, error: 'Month already locked' } : {}) });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Build a month' }));
    const dialog = screen.getByRole('dialog');
    const build = within(dialog).getByRole('button', { name: /^Build / });

    for (const s of ['Sunday Worship', 'Sunday Evening', 'Wednesday']) fireEvent.click(within(dialog).getByLabelText(s));
    expect(build).toBeDisabled();
    fireEvent.click(within(dialog).getByLabelText('Wednesday'));
    fireEvent.click(build);

    expect(await within(dialog).findByText('Month already locked')).toBeInTheDocument();
    const call = callTo(fetchMock, u => u.endsWith('/months'), 'POST');
    expect(JSON.parse(call[1].body)).toMatchObject({ services: ['Wednesday'], fill: true });
  });

  test('a build with nothing left open says what it made and loads that month', async () => {
    const fetchMock = mockSchedule({}, {
      '/api/serving/months': (url, o) => (o.method === 'POST'
        ? { success: true, month: 'May 2025', created: 1, filled: 1, open: 0 }
        : undefined),
    });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Build a month' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Build / }));
    expect(await screen.findByText('Built May 2025: 1 new slot, 1 filled in. Click any name to change it; nobody has been emailed yet.')).toBeInTheDocument();
    expect(callTo(fetchMock, u => u.includes(`month=${encodeURIComponent('May 2025')}`), 'GET')).toBeTruthy();
  });

  test('Cancel closes the dialog', async () => {
    mockSchedule();
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Build a month' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('a single slot by hand', () => {
  test('Add a single job posts the month, day, service, job and name', async () => {
    const fetchMock = mockSchedule({}, {
      '/assignments': (url, o) => (o.method === 'POST' ? { success: true, assignment: { id: 9, month: 'April 2025' }, warning: 'Lee Park is away that day' } : {}),
    });
    const { container } = render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a single job' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a serving job' });
    expect(within(dialog).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();

    fireEvent.change(container.ownerDocument.querySelector('[role="dialog"] input[type="date"]'), { target: { value: '2025-04-20' } });
    fireEvent.change(within(dialog).getByLabelText('Service'), { target: { value: 'Gospel Meeting' } });
    fireEvent.change(within(dialog).getByLabelText('Job'), { target: { value: 'Speaker' } });
    fireEvent.change(within(dialog).getByLabelText('Who is serving'), { target: { value: 'Lee Park' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Lee Park is away that day')).toBeInTheDocument();
    const call = callTo(fetchMock, u => u === '/api/serving/assignments', 'POST');
    expect(JSON.parse(call[1].body)).toEqual({
      month: 'April 2025', date: 'April 20', service: 'Gospel Meeting', job: 'Speaker', name: 'Lee Park',
    });
  });

  test('clearing the day makes the job cover the whole month', async () => {
    const fetchMock = mockSchedule({}, {
      '/assignments': (url, o) => (o.method === 'POST' ? { success: true, assignment: null } : {}),
    });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a single job' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a serving job' });
    const day = dialog.querySelector('input[type="date"]');
    fireEvent.change(day, { target: { value: '2025-04-20' } });
    fireEvent.change(day, { target: { value: '' } });
    fireEvent.change(within(dialog).getByLabelText('Service'), { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const call = callTo(fetchMock, u => u === '/api/serving/assignments', 'POST');
    expect(JSON.parse(call[1].body)).toMatchObject({ date: '', service: '' });
  });

  test('a refused save keeps the dialog open', async () => {
    mockSchedule({}, { '/assignments': { success: false, error: 'Job is required' } });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a single job' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Job is required')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  async function openEditor(routes) {
    const fetchMock = mockSchedule({}, { '/candidates': { success: true, candidates: [] }, ...routes });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Song Leader: Tom Nelson — change' }));
    expect(await screen.findByText(/Nobody free has said they will do this/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change the date or job, or remove the slot' }));
    return fetchMock;
  }

  test('from the picker, a slot can be changed by hand with a PATCH', async () => {
    const fetchMock = await openEditor({ '/assignments/1': (url, o) => (o.method === 'PATCH' ? { success: true, assignment: ASSIGNMENTS[0] } : {}) });
    const dialog = screen.getByRole('dialog', { name: 'Edit this serving job' });
    expect(within(dialog).getByLabelText('Who is serving')).toHaveValue('Tom Nelson');
    fireEvent.change(within(dialog).getByLabelText('Job'), { target: { value: 'Closing Prayer' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(callTo(fetchMock, u => u.endsWith('/assignments/1'), 'PATCH')).toBeTruthy());
    expect(JSON.parse(callTo(fetchMock, u => u.endsWith('/assignments/1'), 'PATCH')[1].body)).toMatchObject({ job: 'Closing Prayer', date: 'April 6' });
  });

  test('deleting a slot asks first; saying no keeps it', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const fetchMock = await openEditor({ '/assignments/1': (url, o) => (o.method === 'DELETE' ? { success: true } : {}) });
    const dialog = screen.getByRole('dialog', { name: 'Edit this serving job' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(confirmSpy).toHaveBeenCalledWith('Remove this slot from the roster?');
    expect(callTo(fetchMock, u => u.endsWith('/assignments/1'), 'DELETE')).toBeUndefined();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(callTo(fetchMock, u => u.endsWith('/assignments/1'), 'DELETE')).toBeTruthy();
  });

  test('a refused delete says why', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await openEditor({ '/assignments/1': { success: false, error: 'Cannot delete a past slot' } });
    const dialog = screen.getByRole('dialog', { name: 'Edit this serving job' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await within(dialog).findByText('Cannot delete a past slot')).toBeInTheDocument();
  });
});

describe('the picker', () => {
  test('a failure to find candidates says why; a refused name says why too', async () => {
    mockSchedule({}, {
      '/candidates': { success: false, error: 'No candidates today' },
      '/assignments/3': { success: false, error: 'Not a man on the list' },
    });
    render(<ServingSchedule />);
    fireEvent.click(within(await card('Wednesday')).getByRole('button', { name: 'Song Leader: open — change' }));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText('No candidates today')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Leave it open' })).not.toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('Or type a name'), { target: { value: 'Somebody' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put in' }));
    expect(await within(dialog).findByText('Not a man on the list')).toBeInTheDocument();
  });

  test('says why somebody is not a fit, and who is down for it now', async () => {
    mockSchedule({}, {
      '/candidates': { success: true, candidates: [
        { id: 1, name: 'Busy Bob', level: 'willing', busy: true, turns: 1, current: false, free: false },
        { id: 2, name: 'Reluctant Rick', level: 'unavailable', turns: 0, current: false, free: true },
        { id: 3, name: 'Tom Nelson', level: 'preferred', turns: 3, current: true, free: true },
      ] },
    });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Song Leader: Tom Nelson — change' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show everyone (3)' }));
    const list = screen.getByRole('list', { name: 'Who could take it' });
    expect(within(list).getByText('Already serving at this service')).toBeInTheDocument();
    expect(within(list).getByText('Would rather not')).toBeInTheDocument();
    expect(within(list).getByText('1 turn this month')).toBeInTheDocument();
    expect(within(list).getByText('· down for it now')).toBeInTheDocument();
    expect(within(list).getByText('Rather not')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Only the best fits' }));
    expect(within(list).queryByText('Busy Bob')).not.toBeInTheDocument();
  });
});

describe('replacement requests', () => {
  const REQUESTS = [
    { id: 1, open: true, slotId: null, name: 'Ray Harris', job: 'Opening Prayer', month: 'April 2025', date: '', iso: '', service: '', askedBy: '', askedAt: '' },
    { id: 2, open: false, name: 'Tom Nelson', job: 'Song Leader', iso: '2025-04-06', date: 'April 6', service: 'Sunday Worship', outcome: 'replaced', replacedBy: '', askedBy: 'Tom', askedAt: '2025-04-01 10:00:00', settledBy: 'Cora', settledAt: '2025-04-02 10:00:00' },
    { id: 3, open: false, name: 'Lee Park', job: 'Speaker', iso: '', month: 'March 2025', date: '', service: '', outcome: 'kept', note: 'he can make it', askedBy: 'Lee', askedAt: '2025-03-01 10:00:00', reason: 'unsure' },
    { id: 4, open: false, name: 'Al Adams', job: 'Speaker', iso: '', month: 'March 2025', date: '', service: '', outcome: 'opened', askedBy: '', askedAt: '' },
    { id: 5, open: false, name: 'Bo Bell', job: 'Speaker', iso: '', month: 'March 2025', date: '', service: '', outcome: 'cancelled', askedBy: 'Bo', askedAt: '' },
    { id: 6, open: false, name: 'Cy Cole', job: 'Speaker', iso: '', month: 'March 2025', date: '', service: '', outcome: 'mystery', askedBy: 'Cy', askedAt: '' },
  ];

  test('an open request with no slot and no service offers neither button', async () => {
    mockSchedule({}, { '/replacements': { success: true, replacements: REQUESTS } });
    render(<ServingSchedule />);
    const section = await screen.findByRole('region', { name: 'Replacement requests' });
    expect(within(section).getByText('Waiting on a replacement (1)')).toBeInTheDocument();
    expect(within(section).getByText(/asked by someone/)).toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: 'Choose someone' })).not.toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: 'Show →' })).not.toBeInTheDocument();
  });

  test('the history spells out how each ended, and hides again', async () => {
    mockSchedule({}, { '/replacements': { success: true, replacements: REQUESTS } });
    render(<ServingSchedule />);
    const section = await screen.findByRole('region', { name: 'Replacement requests' });
    fireEvent.click(within(section).getByRole('button', { name: 'Show replacement history (5)' }));
    const history = within(section).getByRole('list', { name: 'Replacement history' });
    expect(within(history).getByText(/^Replaced by someone else by Cora,/)).toBeInTheDocument();
    expect(within(history).getByText(/^Kept on — he can make it/)).toBeInTheDocument();
    expect(within(history).getByText(/“unsure”/)).toBeInTheDocument();
    expect(within(history).getByText(/^Left open/)).toBeInTheDocument();
    expect(within(history).getByText(/^Withdrawn/)).toBeInTheDocument();
    expect(within(history).getByText(/^mystery/)).toBeInTheDocument();
    fireEvent.click(within(section).getByRole('button', { name: 'Hide replacement history (5)' }));
    expect(within(section).queryByRole('list', { name: 'Replacement history' })).not.toBeInTheDocument();
  });

  test('"Show →" on a request in another month loads that month', async () => {
    const fetchMock = mockSchedule({}, { '/replacements': { success: true, replacements: [
      { id: 7, open: true, slotId: 99, name: 'Ray Harris', job: 'Speaker', iso: '2025-05-04', date: 'May 4', month: 'May 2025', service: 'Sunday Worship', askedBy: 'Ray', askedAt: '' },
    ] } });
    render(<ServingSchedule />);
    const section = await screen.findByRole('region', { name: 'Replacement requests' });
    fireEvent.click(within(section).getByRole('button', { name: 'Show →' }));
    await waitFor(() => expect(callTo(fetchMock, u => u.includes(`month=${encodeURIComponent('May 2025')}`), 'GET')).toBeTruthy());
  });
});

describe('asking to be replaced', () => {
  test('a refused request keeps the dialog open; Cancel closes it', async () => {
    mockSchedule({ canManage: false, me: { directoryId: 3, name: 'tom nelson ', blackouts: [] } }, {
      '/replacement': { success: false, error: 'Already asked' },
    });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ask to be replaced' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ask to be replaced' }));
    expect(await within(dialog).findByText('Already asked')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('a monthly job is described by its month in the dialog and in Your jobs', async () => {
    mockSchedule({ canManage: false, me: { directoryId: 3, name: 'Sam Ford', blackouts: [], jobs: {
      thisMonth: { month: 'April 2025', jobs: [{ id: 5, job: 'Visual Preparation', month: 'April 2025', date: '', iso: '', service: '', past: false }] },
      nextMonth: { month: 'May 2025', jobs: [] },
    } } });
    render(<ServingSchedule />);
    const yours = await screen.findByRole('region', { name: 'Your jobs' });
    expect(within(yours).getByText('April 2025', { selector: 'span.flex-1' })).toBeInTheDocument();
    expect(within(yours).queryByRole('button', { name: /^Show/ })).not.toBeInTheDocument();
    fireEvent.click(within(yours).getByRole('button', { name: 'Ask to be replaced' }));
    expect(screen.getByRole('dialog', { name: /Ask to be replaced/ })).toHaveTextContent('Visual Preparation · April 2025');
  });
});

describe('the special-service dialog', () => {
  test('choosing another service starts from its usual jobs', async () => {
    mockSchedule({ specialServices: ['Gospel Meeting', 'Singing'], serviceJobs: [
      { service: 'Singing', special: true, jobs: ['Song Leader'], defaults: [], custom: true },
    ] });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a special service' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Opening Prayer')).toBeChecked();
    fireEvent.change(within(dialog).getByLabelText('Service'), { target: { value: 'Singing' } });
    expect(within(dialog).getByLabelText('Opening Prayer')).not.toBeChecked();
    expect(within(dialog).getByLabelText('Song Leader')).toBeChecked();
    // Unticking the last job turns Add it off, even with a night chosen.
    fireEvent.change(within(dialog).getByLabelText('First night'), { target: { value: '2026-11-15' } });
    fireEvent.click(within(dialog).getByLabelText('Song Leader'));
    expect(within(dialog).getByRole('button', { name: 'Add it' })).toBeDisabled();
  });

  test('a first night after the last clears the last; one night is sent as both', async () => {
    const fetchMock = mockSchedule({}, { '/special': { success: true, month: 'November 2026' } });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a special service' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Last night/), { target: { value: '2026-11-10' } });
    fireEvent.change(within(dialog).getByLabelText('First night'), { target: { value: '2026-11-15' } });
    expect(within(dialog).getByLabelText(/^Last night/)).toHaveValue('');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const call = callTo(fetchMock, u => u.endsWith('/special'), 'POST');
    expect(JSON.parse(call[1].body)).toMatchObject({ from: '2026-11-15', through: '2026-11-15' });
  });

  test('a refused special service says why', async () => {
    mockSchedule({}, { '/special': { success: false, error: 'Clashes with another meeting' } });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a special service' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('First night'), { target: { value: '2026-11-15' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add it' }));
    expect(await within(dialog).findByText('Clashes with another meeting')).toBeInTheDocument();
  });

  test('taking a kind off the list can be called off, and a refusal says why', async () => {
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const fetchMock = mockSchedule({}, { '/service-kinds/': { success: false, error: 'It has meetings booked' } });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a special service' }));
    const dialog = screen.getByRole('dialog');
    const takeOff = within(dialog).getByRole('button', { name: 'Take Gospel Meeting off the list' });
    fireEvent.click(takeOff);
    expect(callTo(fetchMock, u => u.includes('/service-kinds/'), 'DELETE')).toBeUndefined();
    fireEvent.click(takeOff);
    expect(await within(dialog).findByText('It has meetings booked')).toBeInTheDocument();
  });

  test('a new kind is added with Enter, can be cancelled, and a refusal says why', async () => {
    const fetchMock = mockSchedule({}, { '/service-kinds': { success: false, error: 'Already on the list' } });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a special service' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /not on the list/i }));
    const box = within(dialog).getByLabelText('New kind of service');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(callTo(fetchMock, u => u.endsWith('/service-kinds'), 'POST')).toBeUndefined();
    fireEvent.keyDown(box, { key: 'a' });
    fireEvent.change(box, { target: { value: 'Gospel Meeting' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await within(dialog).findByText('Already on the list')).toBeInTheDocument();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Cancel' })[0]);
    expect(within(dialog).queryByLabelText('New kind of service')).not.toBeInTheDocument();
  });

  test('with no kinds yet, Close shuts the dialog', async () => {
    mockSchedule({ specialServices: [] });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a special service' }));
    fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Close' }).at(-1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('jobs for each service', () => {
  test('a refused save says why, and Done closes the dialog', async () => {
    mockSchedule({ serviceJobs: [
      { service: 'Wednesday', special: false, jobs: ['Song Leader'], defaults: ['Song Leader'], custom: true, updatedBy: '' },
    ] }, { '/service-jobs': { success: false, error: 'Not allowed' } });
    render(<ServingSchedule />);
    fireEvent.click(await screen.findByRole('button', { name: 'Jobs for each service' }));
    const row = screen.getByRole('region', { name: 'Jobs for Wednesday' });
    expect(within(row).getByText('Set')).toBeInTheDocument();
    // Unticking the only job leaves nothing to save.
    fireEvent.click(within(row).getByLabelText('Wednesday: Song Leader'));
    expect(within(row).getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(within(row).getByLabelText('Wednesday: Speaker'));
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
    expect(await within(row).findByText('Not allowed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
