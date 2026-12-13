import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import UsersView from '../components/UsersView';
import { deleteCookie } from '../lib/cookies';

const ME = { id: 1, role: 'admin' };
const USERS = [
  { id: 1, name: 'Ada', email: 'ada@example.com', provider: 'google', role: 'admin', is_owner: false, created_at: '2024-01-02', directory_name: 'Ada Byron', directory_id: 100 },
  { id: 2, name: 'Mel', email: 'mel@example.com', provider: 'local', role: 'approved', is_owner: false, created_at: '2024-03-04', email_verified_at: '2024-03-04', areas: ['songs', 'calendar', 'signups', 'rotations'], last_login: '2026-11-01T10:00:00Z', directory_name: 'Mel Ross', directory_id: 101 },
  { id: 3, name: 'Pat', email: 'pat@example.com', provider: 'local', role: 'pending', is_owner: false, created_at: '2024-05-06' },
  { id: 4, name: 'Yu', email: '', provider: 'yahoo', role: 'pending', is_owner: false, created_at: 'not a date', photo: '/broken.png' },
  { id: 5, name: 'Own', email: 'own@example.com', provider: 'apple', role: 'admin', is_owner: true, created_at: null },
  { id: 6, name: '', email: 'x@example.com', provider: 'weird', role: 'approved', is_owner: false, created_at: '2024-06-01' },
];
const PEOPLE = [
  { id: 100, name: 'Ada Byron', email: 'ada@example.com' },
  { id: 101, name: 'Mel Ross', email: 'mel@example.com' },
  { id: 102, name: 'Pat Quinn', email: 'PAT@example.com' },
  { id: 103, name: 'No Email' },
];

// Every request is answered by replies['METHOD url'] when given, else a default.
function mockApi(replies = {}) {
  const calls = [];
  const fetchMock = vi.fn((url, options = {}) => {
    const method = options.method || 'GET';
    calls.push({ url, method, body: options.body ? JSON.parse(options.body) : undefined });
    const key = `${method} ${url.split('?')[0]}`;
    const defaults = {
      'GET /api/auth/users': { success: true, users: USERS },
      'GET /api/records/directory': { success: true, rows: PEOPLE },
      'GET /api/auth/link-requests': { success: true, requests: [] },
    };
    let body = key in replies ? replies[key] : (defaults[key] ?? { success: true });
    if (typeof body === 'function') body = body();
    if (body instanceof Error) return Promise.reject(body);
    if (body === 'not json') return Promise.resolve({ json: () => Promise.reject(new SyntaxError('bad')) });
    return Promise.resolve({ json: () => Promise.resolve(body) });
  });
  fetchMock.calls = calls;
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => deleteCookie('capshaw.users.columns'));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function renderView(replies) {
  const api = mockApi(replies);
  render(<UsersView currentUser={ME} />);
  await screen.findByRole('button', { name: 'Manage Ada' });
  return api;
}
const userLoads = api => api.calls.filter(c => c.method === 'GET' && c.url === '/api/auth/users').length;
const openDetail = name => {
  fireEvent.click(screen.getByRole('button', { name: `Manage ${name}` }));
  return screen.getByRole('dialog', { name: `Details for ${name}` });
};

describe('loading', () => {
  test('a refusal from the server is shown instead of the grid', async () => {
    mockApi({ 'GET /api/auth/users': { success: false, error: 'Admins only' } });
    render(<UsersView currentUser={ME} />);
    expect(await screen.findByText('Admins only')).toBeInTheDocument();
  });

  test('the grid still loads if the directory cannot be read', async () => {
    await renderView({ 'GET /api/records/directory': 'not json' });
    const dialog = openDetail('Mel');
    expect(within(dialog).getByLabelText('Directory entry for Mel').options).toHaveLength(1);
  });

  test('Refresh reads every account again', async () => {
    const api = await renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(userLoads(api)).toBe(2));
    await screen.findByRole('button', { name: 'Manage Ada' });
  });
});

describe('the grid', () => {
  test('shows each sign-in, unconfirmed or missing addresses, and a fallback initial', async () => {
    await renderView();
    // A nameless account's button reads just "Manage".
    const row = name => screen.getByRole('button', { name: name ? `Manage ${name}` : 'Manage' }).closest('tr');
    expect(within(row('Yu')).getByText('Yahoo')).toBeInTheDocument();
    expect(within(row('Own')).getByText('Apple')).toBeInTheDocument();
    expect(within(row('Own')).getByText('(owner)')).toBeInTheDocument();
    expect(within(row('Ada')).getByText('(you)')).toBeInTheDocument();
    expect(within(row('Yu')).getByText('No email')).toBeInTheDocument();
    expect(within(row('Pat')).getByText('Waiting on them')).toBeInTheDocument();
    expect(within(row('Mel')).getByText('Confirmed')).toBeInTheDocument();
    expect(within(row('Mel')).getByText('+1 more')).toBeInTheDocument();
    expect(within(row('Pat')).getByText('Nothing yet')).toBeInTheDocument();
    expect(within(row('Yu')).getByText('not a date')).toBeInTheDocument();
    // An unknown sign-in shows a dash, and a nameless account a question mark.
    expect(within(row('')).getByText('?')).toBeInTheDocument();
    expect(within(row('')).getAllByText('—').length).toBeGreaterThan(0);
  });

  test('a photo that fails to load falls back to the initial', async () => {
    await renderView();
    const row = screen.getByRole('button', { name: 'Manage Yu' }).closest('tr');
    const img = row.querySelector('img');
    expect(img).toHaveAttribute('src', '/broken.png');
    fireEvent.error(img);
    expect(row.querySelector('img')).toBeNull();
    expect(within(row).getByText('Y')).toBeInTheDocument();
  });

  test('the waiting banner filters to the people waiting', async () => {
    await renderView();
    fireEvent.click(screen.getByRole('button', { name: /2 people are waiting to be confirmed/ }));
    expect(screen.getByLabelText('Filter by Role')).toHaveValue('pending');
    expect(screen.getAllByRole('button', { name: /^Manage / })).toHaveLength(2);
  });

  test('the confirmed and sign-in filters match exactly', async () => {
    await renderView();
    fireEvent.change(screen.getByLabelText('Filter by Confirmed'), { target: { value: 'Not confirmed' } });
    expect(screen.getAllByRole('button', { name: /^Manage / }).map(b => b.getAttribute('aria-label'))).toEqual(['Manage Pat']);
    fireEvent.change(screen.getByLabelText('Filter by Confirmed'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Filter by Sign-in'), { target: { value: 'local' } });
    expect(screen.getAllByRole('button', { name: /^Manage / })).toHaveLength(2);
  });

  test('sorting by what they look after puts the most areas last, then first when reversed', async () => {
    await renderView();
    const names = () => screen.getAllByRole('button', { name: /^Manage / }).map(b => b.getAttribute('aria-label').replace('Manage ', ''));
    fireEvent.click(screen.getByRole('button', { name: 'Sort by Looks after' }));
    expect(names().slice(-2).sort()).toEqual(['Ada', 'Own']);
    fireEvent.click(screen.getByRole('button', { name: 'Sort by Looks after' }));
    expect(names().slice(0, 2).sort()).toEqual(['Ada', 'Own']);
    fireEvent.click(screen.getByRole('button', { name: 'Sort by Joined' }));
    expect(names()[0]).toBe('Own');
  });

  test('clicking a row opens its details', async () => {
    await renderView();
    fireEvent.click(within(screen.getByRole('button', { name: 'Manage Mel' }).closest('tr')).getByText('mel@example.com'));
    expect(screen.getByRole('dialog', { name: 'Details for Mel' })).toBeInTheDocument();
  });

  test('the column picker closes on a click outside it or on Escape', async () => {
    await renderView();
    const button = screen.getByRole('button', { name: /Columns/ });
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    fireEvent.mouseDown(screen.getByText('Members & Access'));
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    fireEvent.mouseDown(screen.getByText('Shown columns are remembered on this device.'));
    expect(button).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(button).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('on a phone', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn(query => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  });

  test('each account is a card, with Approve for those waiting and no column picker', async () => {
    await renderView();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Columns/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Tap somebody to open their details/)).toBeInTheDocument();
    const mel = screen.getByRole('button', { name: 'Manage Mel' }).parentElement.parentElement;
    expect(mel).toHaveTextContent('Directory: Mel Ross');
    expect(mel).toHaveTextContent('last seen');
    expect(mel).toHaveTextContent('+2 more');
    const yu = screen.getByRole('button', { name: 'Manage Yu' }).parentElement.parentElement;
    expect(yu).toHaveTextContent('No email on file');
    expect(yu).toHaveTextContent('Not linked to the directory');
    expect(screen.getByRole('button', { name: 'Manage Own' }).parentElement.parentElement).toHaveTextContent('(owner)');
    expect(screen.getByRole('button', { name: 'Manage Ada' }).parentElement.parentElement).toHaveTextContent('(you)');
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(2);

    fireEvent.click(within(yu).getByRole('button', { name: 'Approve' }));
    expect(screen.getByRole('dialog', { name: 'Approve Yu' })).toBeInTheDocument();
  });

  test('tapping a card or Manage opens the details, and a filter with no matches says so', async () => {
    await renderView();
    fireEvent.click(screen.getByText('mel@example.com'));
    expect(screen.getByRole('dialog', { name: 'Details for Mel' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Manage Pat' }));
    expect(screen.getByRole('dialog', { name: 'Details for Pat' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close details' }));

    // The banner's filter applies on a phone too; there is no filter row to clear it, but Clear filters is there.
    fireEvent.click(screen.getByRole('button', { name: /waiting to be confirmed/ }));
    expect(screen.getAllByRole('button', { name: /^Manage / })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /Clear filters/ }));
    expect(screen.getAllByRole('button', { name: /^Manage/ })).toHaveLength(6);
  });

  test('with no accounts the cards say nothing matches', async () => {
    mockApi({ 'GET /api/auth/users': { success: true, users: [] } });
    render(<UsersView currentUser={ME} />);
    expect(await screen.findByText('No users match these filters.')).toBeInTheDocument();
    expect(screen.getByText(/of 0 accounts/)).toBeInTheDocument();
  });
});

describe('one account’s details', () => {
  test('a waiting account with no address from its sign-in explains why, and can be approved from here', async () => {
    await renderView();
    const dialog = openDetail('Yu');
    expect(within(dialog).getByText('This account is waiting on you.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Their Yahoo gave no email address/)).toBeInTheDocument();
    expect(within(dialog).getByText('No email on file')).toBeInTheDocument();
    expect(within(dialog).getByText('Approve this account first — an area means nothing until they can sign in.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve and give them a profile…' }));
    expect(screen.getByRole('dialog', { name: 'Approve Yu' })).toBeInTheDocument();
  });

  test('a waiting email account that has not confirmed is told the approval will wait for them', async () => {
    await renderView();
    const dialog = openDetail('Pat');
    expect(within(dialog).getByText(/They have not opened the confirmation email yet/)).toBeInTheDocument();
    expect(within(dialog).getByText('Never')).toBeInTheDocument();
  });

  test('a member’s areas can be changed, and a refusal is shown and can be dismissed', async () => {
    const api = await renderView({ 'PATCH /api/auth/users/2/areas': { success: false } });
    const dialog = openDetail('Mel');
    expect(within(dialog).getByLabelText('Directory entry for Mel')).toHaveValue('101');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Song Tracker' }));
    await waitFor(() => expect(api.calls.some(c => c.url === '/api/auth/users/2/areas')).toBe(true));
    expect(api.calls.find(c => c.url === '/api/auth/users/2/areas').body.areas.sort()).toEqual(['calendar', 'rotations', 'signups']);
    expect(await screen.findByText('Could not change what they look after')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'dismiss' }));
    expect(screen.queryByText('Could not change what they look after')).not.toBeInTheDocument();
  });

  test('a role change the server refuses is reported', async () => {
    await renderView({ 'PATCH /api/auth/users/2/role': 'not json' });
    const dialog = openDetail('Mel');
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Admin role' }));
    expect(await screen.findByText('Could not change that role')).toBeInTheDocument();
  });

  test('a refused link to the directory is reported; unlinking sends null', async () => {
    const api = await renderView({ 'PATCH /api/auth/users/2/directory': { success: false, error: 'Already linked to Ada' } });
    const dialog = openDetail('Mel');
    fireEvent.change(within(dialog).getByLabelText('Directory entry for Mel'), { target: { value: '' } });
    expect(await screen.findByText('Already linked to Ada')).toBeInTheDocument();
    expect(api.calls.find(c => c.url === '/api/auth/users/2/directory').body).toEqual({ directory_id: null });
  });

  test('a directory link that fails with no reason has a plain message', async () => {
    await renderView({ 'PATCH /api/auth/users/2/directory': { success: false } });
    const dialog = openDetail('Mel');
    fireEvent.change(within(dialog).getByLabelText('Directory entry for Mel'), { target: { value: '103' } });
    expect(await screen.findByText('Could not link that account')).toBeInTheDocument();
  });

  test('View as from the details asks the server, and a refusal stays on the page', async () => {
    const api = await renderView({ 'POST /api/auth/impersonate': { success: false } });
    const dialog = openDetail('Mel');
    fireEvent.click(within(dialog).getByRole('button', { name: 'View as Mel' }));
    expect(await screen.findByText('Could not view as that account')).toBeInTheDocument();
    expect(api.calls.find(c => c.url === '/api/auth/impersonate').body).toEqual({ userId: 2 });
  });

  test('removing an account asks first, and on Yes deletes it and closes the details', async () => {
    const api = await renderView();
    const dialog = openDetail('Mel');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove from the portal' }));
    expect(confirm).toHaveBeenCalledWith('Remove Mel from the member portal? They will need to sign in again and be confirmed.');
    expect(api.calls.some(c => c.method === 'DELETE')).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove from the portal' }));
    await waitFor(() => expect(api.calls.some(c => c.method === 'DELETE' && c.url === '/api/auth/users/2')).toBe(true));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Details for Mel' })).not.toBeInTheDocument());
  });

  test('a refused removal keeps the details open and says why', async () => {
    await renderView({ 'DELETE /api/auth/users/2': { success: false } });
    const dialog = openDetail('Mel');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove from the portal' }));
    expect(await screen.findByText('Could not remove that user')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Details for Mel' })).toBeInTheDocument();
  });

  test('the owner cannot be removed', async () => {
    await renderView();
    const dialog = openDetail('Own');
    expect(within(dialog).getByText('The owner account is always an admin.')).toBeInTheDocument();
    expect(within(dialog).getByText('This account cannot be removed.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Admins look after every area/)).toBeInTheDocument();
  });

  test('Escape closes the details, as does a click on the backdrop', async () => {
    await renderView();
    openDetail('Mel');
    fireEvent.keyDown(document, { key: 'a' });
    expect(screen.getByRole('dialog', { name: 'Details for Mel' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Details for Mel' })).not.toBeInTheDocument();
    const dialog = openDetail('Mel');
    fireEvent.click(dialog.parentElement);
    expect(screen.queryByRole('dialog', { name: 'Details for Mel' })).not.toBeInTheDocument();
  });
});

describe('approving somebody', () => {
  async function openApprove(name, replies) {
    const api = await renderView(replies);
    const row = screen.getByRole('button', { name: `Manage ${name}` }).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Approve' }));
    return { api, dialog: screen.getByRole('dialog', { name: `Approve ${name}` }) };
  }
  const approvals = api => api.calls.filter(c => c.url.endsWith('/approve'));

  test('suggests the directory entry with the same address, whatever its case', async () => {
    const { dialog } = await openApprove('Pat');
    expect(within(dialog).getByLabelText('Member directory entry')).toHaveValue('102');
    expect(within(dialog).getByText(/Suggested because it matches this account/)).toBeInTheDocument();
    expect(within(dialog).getByText(/signed up with an email address and password/)).toBeInTheDocument();
  });

  test('pairing with a different entry, as a member with areas, sends the directory id and those areas', async () => {
    const { api, dialog } = await openApprove('Pat');
    fireEvent.change(within(dialog).getByLabelText('Member directory entry'), { target: { value: '103' } });
    expect(within(dialog).queryByText(/Suggested because/)).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Song Tracker' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rotations' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rotations' }));
    expect(within(dialog).getByRole('button', { name: 'Song Tracker' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve Pat' }));
    await waitFor(() => expect(approvals(api)).toHaveLength(1));
    expect(approvals(api)[0].body).toEqual({ role: 'approved', areas: ['songs'], directory_id: 103 });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Approve Pat' })).not.toBeInTheDocument());
  });

  test('somebody new gets their directory entry made from the fields; an admin gets no areas', async () => {
    const { api, dialog } = await openApprove('Yu');
    // No address, so nothing is suggested and "new" is chosen.
    expect(within(dialog).getByText(/No email on file · signed up with yahoo/)).toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: /Somebody new to us/ })).toBeChecked();
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Yu Chen' } });
    fireEvent.change(within(dialog).getByLabelText('Mobile'), { target: { value: '256-555-0100' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Song Tracker' }));
    fireEvent.change(within(dialog).getByLabelText('What may they do?'), { target: { value: 'admin' } });
    expect(within(dialog).queryByText('Anything for them to look after?')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve Yu' }));
    await waitFor(() => expect(approvals(api)).toHaveLength(1));
    expect(approvals(api)[0].body).toEqual({ role: 'admin', areas: [], person: { name: 'Yu Chen', email: '', cell: '256-555-0100' } });
  });

  test('focusing a field picks its choice, and nothing is sent until the choice is complete', async () => {
    const { api, dialog } = await openApprove('Yu');
    const name = within(dialog).getByLabelText(/^Name/);
    fireEvent.change(name, { target: { value: '  ' } });
    expect(within(dialog).getByRole('button', { name: 'Approve Yu' })).toBeDisabled();
    fireEvent.submit(dialog);
    expect(approvals(api)).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('radio', { name: /Someone already in the directory/ }));
    expect(name).toBeDisabled();
    fireEvent.focus(name);
    expect(within(dialog).getByRole('radio', { name: /Somebody new to us/ })).toBeChecked();
    fireEvent.focus(within(dialog).getByLabelText('Member directory entry'));
    expect(within(dialog).getByRole('radio', { name: /Someone already in the directory/ })).toBeChecked();
    fireEvent.click(within(dialog).getByRole('radio', { name: /Somebody new to us/ }));
    expect(within(dialog).getByRole('radio', { name: /Somebody new to us/ })).toBeChecked();
  });

  test('a refused approval stays open with the reason; one with no reason gets a plain message', async () => {
    let reply = { success: false, error: 'That entry already has an account' };
    const { dialog } = await openApprove('Pat', { 'PATCH /api/auth/users/3/approve': () => reply });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve Pat' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('That entry already has an account');
    reply = 'not json';
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve Pat' }));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('Could not approve that account'));
  });

  test('an account already linked to the directory suggests that entry', async () => {
    const users = USERS.map(u => (u.id === 3 ? { ...u, directory_id: 101 } : u));
    const { dialog } = await openApprove('Pat', { 'GET /api/auth/users': { success: true, users } });
    expect(within(dialog).getByLabelText('Member directory entry')).toHaveValue('101');
  });

  test('two directory entries with the same address suggest neither', async () => {
    const people = [...PEOPLE, { id: 104, name: 'Pat Twin', email: 'pat@example.com' }];
    const { dialog } = await openApprove('Pat', { 'GET /api/records/directory': { success: true, rows: people } });
    expect(within(dialog).getByRole('radio', { name: /Somebody new to us/ })).toBeChecked();
    expect(within(dialog).getByLabelText(/^Name/)).toHaveValue('Pat');
    expect(within(dialog).getByLabelText('Email')).toHaveValue('pat@example.com');
  });

  test('Cancel, Escape and the backdrop each close it without approving', async () => {
    const { api, dialog } = await openApprove('Pat');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Approve Pat' })).not.toBeInTheDocument();

    const row = screen.getByRole('button', { name: 'Manage Pat' }).closest('tr');
    fireEvent.click(within(row).getByRole('button', { name: 'Approve' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Approve Pat' })).not.toBeInTheDocument();

    fireEvent.click(within(row).getByRole('button', { name: 'Approve' }));
    fireEvent.click(screen.getByRole('dialog', { name: 'Approve Pat' }).parentElement);
    expect(screen.queryByRole('dialog', { name: 'Approve Pat' })).not.toBeInTheDocument();
    expect(approvals(api)).toHaveLength(0);
  });
});

describe('sign-ins waiting to be joined', () => {
  const REQUEST = { id: 7, user_id: 2, provider: 'microsoft', email: 'mel@example.com', account_name: 'Mel', account_email: '', account_provider: 'local', created_at: 'later' };

  test('a request names the account, with no address shown as such, and a non-date timestamp as written', async () => {
    await renderView({ 'GET /api/auth/link-requests': { success: true, requests: [REQUEST] } });
    expect(screen.getByText(/no address, signs in with email and password/)).toBeInTheDocument();
    expect(screen.getByText(/asked later/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve Microsoft sign-in for Mel' })).toBeInTheDocument();
  });

  test('a decision that cannot reach the server is reported, and one that updates the account is applied', async () => {
    let reply = new Error('offline');
    await renderView({
      'GET /api/auth/link-requests': { success: true, requests: [REQUEST] },
      'PATCH /api/auth/link-requests/7/approve': () => reply,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Approve Microsoft sign-in for Mel' }));
    expect(await screen.findByText('Could not save that decision.')).toBeInTheDocument();

    reply = { success: true, user: { id: 2, linked_providers: ['microsoft'] } };
    fireEvent.click(screen.getByRole('button', { name: 'Approve Microsoft sign-in for Mel' }));
    await waitFor(() => expect(screen.queryByText('Sign-ins waiting to be joined to an account')).not.toBeInTheDocument());
    const row = screen.getByRole('button', { name: 'Manage Mel' }).closest('tr');
    expect(within(row).getByText('Microsoft')).toBeInTheDocument();
  });

  test('a refusal with no reason has a plain message', async () => {
    await renderView({
      'GET /api/auth/link-requests': { success: true, requests: [REQUEST] },
      'PATCH /api/auth/link-requests/7/decline': { success: false },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Decline Microsoft sign-in for Mel' }));
    expect(await screen.findByText('Could not save that decision.')).toBeInTheDocument();
  });
});
