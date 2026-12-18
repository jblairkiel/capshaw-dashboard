import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import VisitorTracker from '../components/VisitorTracker';

const type = (input, value) => fireEvent.change(input, { target: { value } });

const GUESTS = [
  {
    id: 1, name: 'Pat Lane', phone: '256-555-0143', email: 'pat@example.com',
    city: 'Harvest', state: 'AL', invited_by: 'The Carters', status: 'Visited twice', notes: '',
    visits: [{ id: 1, date: '04/13/25', service: 'AM' }, { id: 2, date: '03/30/25', service: 'PM' }],
    followUp: { active: null, lastDone: null },
  },
  {
    id: 2, name: 'Sam Ford', phone: '', email: '', city: '', state: '', invited_by: '', status: '', notes: '',
    visits: [{ id: 3, date: 'sometime', service: 'AM' }],
    followUp: { active: null, lastDone: { id: 8, outcome: 'no-contact' } },
  },
];
const SERVICES = {
  everyday: [
    { label: 'Sun AM', name: 'Sunday AM Worship' },
    { label: 'Sun PM', name: 'Sunday PM Worship' },
    { label: 'Wed PM', name: 'Wednesday Bible Study' },
  ],
  other: ['Gospel Meeting'],
};
const LISTS = [{ key: 'announcements', name: 'Announcements', reachable: 1 }];

// Each request is answered by `replies[METHOD path]` when given, else a sensible default.
function mockApi({ visitors = GUESTS, canManage = true, replies = {} } = {}) {
  const calls = [];
  const fetchMock = vi.fn((url, options = {}) => {
    const method = options.method || 'GET';
    const path = String(url).replace('/api/visitors', '') || '/';
    calls.push({ method, path, body: options.body ? JSON.parse(options.body) : undefined });
    const key = `${method} ${path}`;
    const defaults = {
      'GET /': { success: true, visitors, canManage, services: SERVICES },
      'GET /mail-lists': { success: true, lists: LISTS, defaultList: 'announcements' },
    };
    let body = key in replies ? replies[key] : (defaults[key] ?? { success: true, visitor: visitors[0] });
    if (typeof body === 'function') body = body();
    if (body === 'not json') return Promise.resolve({ json: () => Promise.reject(new SyntaxError('bad')) });
    return Promise.resolve({ json: () => Promise.resolve(body) });
  });
  fetchMock.calls = calls;
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const listLoads = api => api.calls.filter(c => c.method === 'GET' && c.path === '/').length;

describe('loading the guests', () => {
  test('a refusal is shown in place of the page', async () => {
    mockApi({ replies: { 'GET /': { success: false, error: 'Sign in to see guests' } } });
    render(<VisitorTracker />);
    expect(await screen.findByText('Sign in to see guests')).toBeInTheDocument();
    expect(screen.queryByText('Our Guests')).not.toBeInTheDocument();
  });

  test('a reply that is not JSON falls back to a plain message', async () => {
    mockApi({ replies: { 'GET /': 'not json' } });
    render(<VisitorTracker />);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  test('with nobody on record the table says so', async () => {
    mockApi({ visitors: [] });
    render(<VisitorTracker />);
    expect(await screen.findByText('No guests recorded yet.')).toBeInTheDocument();
    expect(screen.getByText('0 guests')).toBeInTheDocument();
  });

  test('a visit date that cannot be read sorts its guest last', async () => {
    mockApi();
    render(<VisitorTracker />);
    await screen.findByRole('button', { name: 'Pat Lane' });
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Pat Lane')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Sam Ford')).toBeInTheDocument();
  });

  test('clicking anywhere on a row opens the guest', async () => {
    mockApi();
    render(<VisitorTracker />);
    await screen.findByRole('button', { name: 'Pat Lane' });
    fireEvent.click(screen.getByText('The Carters'));
    expect(screen.getByRole('dialog', { name: 'Pat Lane' })).toBeInTheDocument();
  });

  test('a guest tried but never reached is badged so', async () => {
    mockApi();
    render(<VisitorTracker />);
    await screen.findByRole('button', { name: 'Pat Lane' });
    const row = screen.getByRole('button', { name: 'Sam Ford' }).closest('tr');
    expect(within(row).getByText('Never reached')).toBeInTheDocument();
    expect(row.textContent).not.toMatch(/undefined/);
  });
});

describe('on a phone', () => {
  function narrow() {
    vi.stubGlobal('matchMedia', vi.fn(query => ({
      matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    })));
  }

  test('each guest is a card with what we know, and opens on a tap', async () => {
    narrow();
    mockApi();
    render(<VisitorTracker />);
    const card = await screen.findByRole('button', { name: /Pat Lane/ });
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(card).toHaveTextContent('2 visits');
    expect(card).toHaveTextContent('256-555-0143 · pat@example.com · Harvest');
    expect(card).toHaveTextContent('Last with us 04/13/25 · invited by The Carters');
    const sam = screen.getByRole('button', { name: /Sam Ford/ });
    expect(sam).toHaveTextContent('1 visit');
    expect(sam).toHaveTextContent('No contact details yet');
    fireEvent.click(card);
    expect(screen.getByRole('dialog', { name: 'Pat Lane' })).toBeInTheDocument();
  });

  test('a guest with no visits says so, and a search that matches nobody says so', async () => {
    narrow();
    mockApi({ visitors: [{ ...GUESTS[1], visits: [] }] });
    render(<VisitorTracker />);
    expect(await screen.findByRole('button', { name: /Sam Ford/ })).toHaveTextContent('No visits recorded');
    type(screen.getByPlaceholderText('Search guests…'), 'zzz');
    expect(screen.getByText('No guests match your search.')).toBeInTheDocument();
  });
});

describe('a guest’s details', () => {
  async function openPat(options) {
    const api = mockApi(options);
    render(<VisitorTracker />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pat Lane' }));
    return { api, dialog: screen.getByRole('dialog', { name: 'Pat Lane' }) };
  }

  test('a visit needs a date and a service before it is recorded', async () => {
    const { api, dialog } = await openPat();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record a visit' }));
    expect(within(dialog).getByText('A visit needs a date')).toBeInTheDocument();
    type(within(dialog).getByLabelText(/^Date/), '2025-05-04');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record a visit' }));
    expect(within(dialog).getByText('Choose the service')).toBeInTheDocument();
    expect(api.calls.some(c => c.method === 'POST')).toBe(false);
  });

  test('a refused visit shows the reason', async () => {
    const { dialog } = await openPat({ replies: { 'POST /1/visits': { success: false, error: 'Already recorded' } } });
    type(within(dialog).getByLabelText(/^Date/), '2025-05-04');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sun PM' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record a visit' }));
    expect(await within(dialog).findByText('Already recorded')).toBeInTheDocument();
  });

  test('removing a visit updates the history and the count', async () => {
    const after = { ...GUESTS[0], visits: [GUESTS[0].visits[0]] };
    const { api, dialog } = await openPat({ replies: { 'DELETE /1/visits/2': { success: true, visitor: after } } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove the visit on 03/30/25' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Pat Lane' })).toHaveTextContent('1 visit on record'));
    expect(api.calls.find(c => c.method === 'DELETE').path).toBe('/1/visits/2');
    expect(within(screen.getByRole('dialog', { name: 'Pat Lane' })).queryByText('03/30/25')).not.toBeInTheDocument();
  });

  test('a visit that cannot be removed says why', async () => {
    const { dialog } = await openPat({ replies: { 'DELETE /1/visits/1': { success: false, error: 'Not yours to remove' } } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove the visit on 04/13/25' }));
    expect(await within(dialog).findByText('Not yours to remove')).toBeInTheDocument();
  });

  test('a member who cannot manage guests sees no visit form, remove buttons or Edit', async () => {
    const { dialog } = await openPat({ canManage: false });
    expect(within(dialog).queryByRole('button', { name: 'Record a visit' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /Remove the visit/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Edit details' })).not.toBeInTheDocument();
  });

  test('the follow-up history lists each round, who did what, and what is still open', async () => {
    const history = [
      {
        id: 2, startedAt: '2026-09-13 14:02:11', assignedTo: 'Ray Harris', startedBy: 'Ann Bell', status: 'active',
        rounds: [
          { action: 'no-answer', by: 'Ray Harris', at: '2026-09-14 10:00:00', note: 'Will try Sunday' },
          { action: 'mystery' },
          {},
        ],
      },
      { id: 1, startedAt: 'not a date', assignedTo: '', rounds: [], status: 'done' },
    ];
    const { dialog } = await openPat({
      visitors: [{ ...GUESTS[0], followUp: { active: { id: 2, assignedTo: 'Ray Harris' }, lastDone: null, history } }],
    });
    expect(within(dialog).getByText('Somebody has been asked to reach out. It closes when they do.')).toBeInTheDocument();
    expect(within(dialog).getByText('Ray Harris is on it')).toBeInTheDocument();
    expect(within(dialog).getByText('Follow-ups on record')).toBeInTheDocument();
    expect(within(dialog).getByText('9/13/26')).toBeInTheDocument();
    expect(within(dialog).getByText('Ray Harris asked to reach out')).toBeInTheDocument();
    expect(within(dialog).getByText('by Ann Bell', { exact: false })).toBeInTheDocument();
    expect(within(dialog).getByText('No answer')).toBeInTheDocument();
    expect(within(dialog).getByText('“Will try Sunday”')).toBeInTheDocument();
    expect(within(dialog).getByText('mystery')).toBeInTheDocument();
    expect(within(dialog).getByText('Acted')).toBeInTheDocument();
    expect(within(dialog).getByText('— still open', { exact: false })).toBeInTheDocument();
    expect(within(dialog).getByText('Reached out')).toBeInTheDocument();
  });

  test('a guest reached by email, with nobody named, says so', async () => {
    const { dialog } = await openPat({
      visitors: [{ ...GUESTS[0], last_contacted_at: '2026-06-07 10:00:00', last_contact_method: 'email', followUp: { active: null, lastDone: null, history: [] } }],
    });
    expect(within(dialog).getByText('Last reached by email.')).toBeInTheDocument();
    expect(within(dialog).getByText('Emailed')).toBeInTheDocument();
  });
});

describe('editing a guest', () => {
  async function editPat(options) {
    const api = mockApi(options);
    render(<VisitorTracker />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pat Lane' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Pat Lane' })).getByRole('button', { name: 'Edit details' }));
    return { api, form: screen.getByRole('dialog', { name: 'Edit Pat Lane' }) };
  }

  test('saves every detail, minus the visits, and reads the list again', async () => {
    const { api, form } = await editPat();
    const before = listLoads(api);
    type(within(form).getByLabelText('City'), 'Madison');
    type(within(form).getByLabelText('Our notes'), 'Has two children');
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit Pat Lane' })).not.toBeInTheDocument());
    const patch = api.calls.find(c => c.method === 'PATCH');
    expect(patch.path).toBe('/1');
    expect(patch.body).toMatchObject({ name: 'Pat Lane', city: 'Madison', notes: 'Has two children', zip: '' });
    expect(patch.body).not.toHaveProperty('visits');
    expect(patch.body).not.toHaveProperty('id');
    await waitFor(() => expect(listLoads(api)).toBe(before + 1));
  });

  test('a blank name is refused before anything is sent', async () => {
    const { api, form } = await editPat();
    type(within(form).getByDisplayValue('Pat Lane'), '   ');
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(within(form).getByText('A guest needs a name')).toBeInTheDocument();
    expect(api.calls.some(c => c.method === 'PATCH')).toBe(false);
  });

  test('a refused save keeps the form open and says why', async () => {
    const { form } = await editPat({ replies: { 'PATCH /1': { success: false, error: 'Name already used' } } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(await within(form).findByText('Name already used')).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('Cancel goes back without saving', async () => {
    const { api, form } = await editPat();
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Edit Pat Lane' })).not.toBeInTheDocument();
    expect(api.calls.some(c => c.method === 'PATCH')).toBe(false);
  });

  test('Delete asks first; on Yes the guest is removed and the list read again', async () => {
    const { api, form } = await editPat();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(within(form).getByRole('button', { name: 'Delete' }));
    expect(confirm).toHaveBeenCalledWith('Remove Pat Lane and everything recorded about them?');
    expect(api.calls.some(c => c.method === 'DELETE')).toBe(false);

    const before = listLoads(api);
    fireEvent.click(within(form).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.calls.find(c => c.method === 'DELETE').path).toBe('/1');
    await waitFor(() => expect(listLoads(api)).toBe(before + 1));
  });

  test('a refused delete says why', async () => {
    const { form } = await editPat({ replies: { 'DELETE /1': { success: false, error: 'Has open follow-ups' } } });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(within(form).getByRole('button', { name: 'Delete' }));
    expect(await within(form).findByText('Has open follow-ups')).toBeInTheDocument();
  });
});

describe('recording the guests at a service', () => {
  async function openRecord(options) {
    const api = mockApi(options);
    render(<VisitorTracker />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record guests' }));
    return { api, dialog: screen.getByRole('dialog', { name: 'Record guests' }) };
  }

  test('Cancel closes without recording', async () => {
    const { api, dialog } = await openRecord();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Record guests' })).not.toBeInTheDocument();
    expect(api.calls.some(c => c.path === '/record')).toBe(false);
  });

  test('the date, at least one guest and every name are required', async () => {
    const { api, dialog } = await openRecord();
    type(within(dialog).getByLabelText(/^Date/), '');
    fireEvent.submit(within(dialog).getByRole('button', { name: 'Record guests' }).closest('form'));
    expect(within(dialog).getByText('Choose the date of the service')).toBeInTheDocument();

    type(within(dialog).getByLabelText(/^Date/), '2025-05-04');
    fireEvent.click(within(dialog).getByRole('button', { name: /Sun AM/ }));
    fireEvent.submit(within(dialog).getByRole('button', { name: 'Record guests' }).closest('form'));
    expect(within(dialog).getByText('Add at least one guest')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '+ New guest' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record 1 guest' }));
    expect(within(dialog).getByText('Every guest needs a name')).toBeInTheDocument();
    expect(api.calls.some(c => c.path === '/record')).toBe(false);
  });

  test('Enter on a search with one match adds that guest; with none it starts a new guest with that name', async () => {
    const { dialog } = await openRecord();
    const search = within(dialog).getByLabelText(/^Add a guest/);
    type(search, 'pat');
    fireEvent.keyDown(search, { key: 'a' });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(within(dialog).getByText('Returning')).toBeInTheDocument();
    expect(search).toHaveValue('');

    type(search, 'Jo Reed');
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(within(dialog).getByText('New')).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue('Jo Reed')).toBeInTheDocument();
    expect(within(dialog).getByText('2 guests at this service')).toBeInTheDocument();
  });

  test('a match with no contact details shows how often they have come', async () => {
    const { dialog } = await openRecord();
    type(within(dialog).getByLabelText(/^Add a guest/), 'sam');
    expect(within(dialog).getByRole('button', { name: /Sam Ford/ })).toHaveTextContent('1 visit');
    fireEvent.click(within(dialog).getByRole('button', { name: '+ Add “sam” as a new guest' }));
    expect(within(dialog).getByDisplayValue('sam')).toBeInTheDocument();
  });

  test('a guest can be taken off the list before saving', async () => {
    const { dialog } = await openRecord();
    fireEvent.click(within(dialog).getByRole('button', { name: '+ New guest' }));
    expect(within(dialog).getByText('1 guest at this service')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove this guest' }));
    expect(within(dialog).getByText('No guests added yet')).toBeInTheDocument();
  });

  test('“Use them instead” for somebody already picked drops the duplicate', async () => {
    const { dialog } = await openRecord();
    type(within(dialog).getByLabelText(/^Add a guest/), 'pat');
    fireEvent.click(within(dialog).getByRole('button', { name: /Pat Lane/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '+ New guest' }));
    const names = within(dialog).getAllByLabelText(/^Name/);
    type(names[names.length - 1], 'pat lane');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use them instead' }));
    expect(within(dialog).getByText('1 guest at this service')).toBeInTheDocument();
  });

  test('a returning guest whose details were edited sends only what changed', async () => {
    const { api, dialog } = await openRecord({ replies: { 'POST /record': { success: true, date: '05/04/25', service: '', added: 0, returning: 1 } } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Sun AM/ }));
    type(within(dialog).getByLabelText(/^Add a guest/), 'pat');
    fireEvent.click(within(dialog).getByRole('button', { name: /Pat Lane/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit details' }));
    type(within(dialog).getByLabelText(/^City/), 'Madison');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record 1 guest' }));
    await waitFor(() => expect(api.calls.some(c => c.path === '/record')).toBe(true));
    expect(api.calls.find(c => c.path === '/record').body.guests).toEqual([{ id: 1, city: 'Madison' }]);
    // No service named in the reply leaves the brackets off.
    expect(await screen.findByRole('status')).toHaveTextContent('Recorded 1 returning for 05/04/25.');
  });

  test('a refused recording keeps the dialog open and says why', async () => {
    const { dialog } = await openRecord({ replies: { 'POST /record': { success: false, error: 'That date is in the future' } } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Sun AM/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '+ New guest' }));
    type(within(dialog).getByLabelText(/^Name/), 'Jo Reed');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record 1 guest' }));
    expect(await within(dialog).findByText('That date is in the future')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Record 1 guest' })).toBeEnabled();
  });

  test('an email that could not go is reported beside what was recorded, and the notice can be dismissed', async () => {
    const { dialog } = await openRecord({
      replies: { 'POST /record': { success: true, date: '05/04/25', service: 'Sun AM', added: 2, returning: 0, emailed: { error: 'Mail is not set up' } } },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Sun AM/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '+ New guest' }));
    type(within(dialog).getByLabelText(/^Name/), 'Jo Reed');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Save & email' }));
    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('Recorded 2 new guests for 05/04/25 (Sun AM). The email was not sent: Mail is not set up.');
    fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  test('the list picker shows how many addresses each list reaches, singular for one', async () => {
    const { dialog } = await openRecord();
    expect(await within(dialog).findByRole('option', { name: 'Announcements (1 address)' })).toBeInTheDocument();
  });

  test('with no mail lists there is no Save & email', async () => {
    const { dialog } = await openRecord({ replies: { 'GET /mail-lists': { success: false } } });
    await new Promise(r => setTimeout(r, 0));
    expect(within(dialog).queryByRole('button', { name: 'Save & email' })).not.toBeInTheDocument();
  });
});

describe('the follow-ups board', () => {
  const USER = { id: 1, role: 'approved' };

  test('a search that matches nobody says so', async () => {
    mockApi();
    render(<VisitorTracker user={USER} />);
    await screen.findByRole('button', { name: 'Pat Lane' });
    fireEvent.click(screen.getByRole('tab', { name: /All follow-ups/ }));
    type(screen.getByPlaceholderText('Search guests…'), 'nobody at all');
    expect(screen.getByText('No guests match your search.')).toBeInTheDocument();
  });

  test('Details on a card opens that guest, and tried-but-unreached guests are grouped together', async () => {
    mockApi();
    render(<VisitorTracker user={USER} />);
    await screen.findByRole('button', { name: 'Pat Lane' });
    fireEvent.click(screen.getByRole('tab', { name: /All follow-ups/ }));
    expect(screen.getByText('Tried, nobody got hold of them')).toBeInTheDocument();
    const samCard = screen.getByRole('button', { name: 'Sam Ford' }).closest('.card');
    fireEvent.click(within(samCard).getByRole('button', { name: 'Details' }));
    expect(screen.getByRole('dialog', { name: 'Sam Ford' })).toBeInTheDocument();
  });
});
