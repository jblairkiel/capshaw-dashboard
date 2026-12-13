import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import LeadershipView from '../components/LeadershipView';

const ELDERS = [
  { id: 1, name: 'Tom Hale', phone: '256-555-0101', email: 'tom@example.com', duties: ['Shepherding group 1', 'Benevolence'], notes: 'Out in July' },
  { id: 2, name: 'Al Barnes', phone: '', email: '', duties: [] },
];
const DEACONS = [
  { id: 7, name: 'Cal Price', duties: ['Building'] },
  { id: 8, name: 'Bo Diaz', duties: ['Grounds', 'Benevolence', 'Youth'] },
  { name: 'No Id', duties: undefined },
];

function mockApi({ canManage = true, replies = {}, elders = ELDERS, deacons = DEACONS, bulletins } = {}) {
  const calls = [];
  const fetchMock = vi.fn((url, options = {}) => {
    const method = options.method || 'GET';
    calls.push({ url, method, body: options.body ? JSON.parse(options.body) : undefined });
    const key = `${method} ${url}`;
    let body = key in replies ? replies[key]
      : method === 'GET' ? { success: true, canManage, elders, deacons, bulletins } : { success: true };
    if (typeof body === 'function') body = body();
    if (body === 'not json') return Promise.resolve({ json: () => Promise.reject(new SyntaxError('bad')) });
    return Promise.resolve({ json: () => Promise.resolve(body) });
  });
  fetchMock.calls = calls;
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const grid = title => screen.getByRole('heading', { name: title }).closest('.space-y-3');
const names = title => [...grid(title).querySelectorAll('tbody tr td:first-child')].map(td => td.textContent);
const loads = api => api.calls.filter(c => c.method === 'GET').length;

describe('reading', () => {
  test('a failed load shows the reason; a reply that is not JSON a plain message', async () => {
    mockApi({ replies: { 'GET /api/leadership': { success: false, error: 'Offline' } } });
    const { unmount } = render(<LeadershipView />);
    expect(await screen.findByText('Offline')).toBeInTheDocument();
    unmount();
    mockApi({ replies: { 'GET /api/leadership': 'not json' } });
    render(<LeadershipView />);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  test('elders show their contact details, duties and notes; somebody with none shows dashes', async () => {
    mockApi({ canManage: false });
    render(<LeadershipView />);
    await screen.findByText('Tom Hale');
    const tom = screen.getByText('Tom Hale').closest('tr');
    expect(tom).toHaveTextContent('256-555-0101 · tom@example.com');
    expect(within(tom).getByText('Benevolence')).toBeInTheDocument();
    expect(within(tom).getByText('Out in July')).toBeInTheDocument();
    expect(within(screen.getByText('Al Barnes').closest('tr')).getAllByText('—')).toHaveLength(2);
    // Members read only.
    expect(screen.queryByRole('button', { name: 'Add an elder' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
    expect(grid('Elders')).toHaveTextContent('2 elders');
  });

  test('bulletins come from the page when given, else from the leadership reply', async () => {
    mockApi({ bulletins: [{ label: 'From the server', url: '/b/1.pdf' }] });
    const { unmount } = render(<LeadershipView />);
    expect(await screen.findByText('From the server')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'PDF' })).toHaveAttribute('href', '/b/1.pdf');
    unmount();

    mockApi({ bulletins: [{ label: 'From the server', url: '/b/1.pdf' }] });
    render(<LeadershipView bulletins={[{ label: 'Handed in', url: '/b/2.pdf' }, { label: 'Second', url: '/b/3.pdf' }]} />);
    expect(await screen.findByText('Handed in')).toBeInTheDocument();
    expect(screen.queryByText('From the server')).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'PDF' })).toHaveLength(2);
  });

  test('with nobody recorded each group says so, and there are no bulletins', async () => {
    mockApi({ elders: null, deacons: null });
    render(<LeadershipView />);
    expect(await screen.findByText('No elders recorded yet.')).toBeInTheDocument();
    expect(screen.getByText('No deacons recorded yet.')).toBeInTheDocument();
    expect(screen.getByText('No bulletins found.')).toBeInTheDocument();
    expect(grid('Deacons')).toHaveTextContent('0 deacons');
  });
});

describe('sorting and filtering', () => {
  test('filtering matches a responsibility as well as a name, and says when nothing matches', async () => {
    mockApi();
    render(<LeadershipView />);
    await screen.findByText('Cal Price');
    const filter = within(grid('Deacons')).getByPlaceholderText('Filter by name or responsibility…');
    fireEvent.change(filter, { target: { value: 'GROUNDS' } });
    expect(names('Deacons')).toEqual(['Bo Diaz']);
    expect(grid('Deacons')).toHaveTextContent('1 deacon');
    fireEvent.change(filter, { target: { value: 'nothing like this' } });
    expect(within(grid('Deacons')).getByText('No deacons match your filter.')).toBeInTheDocument();
    // The other group is untouched.
    expect(names('Elders')).toEqual(['Al Barnes', 'Tom Hale']);
  });

  test('names sort A to Z, then Z to A; responsibilities sort by how many', async () => {
    mockApi();
    render(<LeadershipView />);
    await screen.findByText('Cal Price');
    expect(names('Deacons')).toEqual(['Bo Diaz', 'Cal Price', 'No Id']);
    fireEvent.click(within(grid('Deacons')).getByRole('button', { name: 'Sort by Deacon' }));
    expect(names('Deacons')).toEqual(['No Id', 'Cal Price', 'Bo Diaz']);
    fireEvent.click(within(grid('Deacons')).getByRole('button', { name: 'Sort by Responsibilities' }));
    expect(names('Deacons')).toEqual(['No Id', 'Cal Price', 'Bo Diaz']);
    fireEvent.click(within(grid('Deacons')).getByRole('button', { name: 'Sort by Responsibilities' }));
    expect(names('Deacons')).toEqual(['Bo Diaz', 'Cal Price', 'No Id']);
  });
});

describe('managing the eldership and diaconate', () => {
  test('adding an elder sends the name, contact details, notes and one duty per line, then reloads', async () => {
    const api = mockApi();
    render(<LeadershipView />);
    await screen.findByText('Tom Hale');
    fireEvent.click(screen.getByRole('button', { name: 'Add an elder' }));
    const dialog = screen.getByRole('dialog', { name: 'Add an elder' });
    expect(within(dialog).queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Ed Moss' } });
    fireEvent.change(within(dialog).getByLabelText('Phone'), { target: { value: '256-555-0199' } });
    fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: 'ed@example.com' } });
    fireEvent.change(within(dialog).getByLabelText(/^Responsibilities/), { target: { value: ' Visiting \n\nTeaching ' } });
    fireEvent.change(within(dialog).getByLabelText('Notes'), { target: { value: 'New this year' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const post = api.calls.find(c => c.method === 'POST');
    expect(post.url).toBe('/api/leadership/elders');
    expect(post.body).toEqual({ name: 'Ed Moss', duties: ['Visiting', 'Teaching'], phone: '256-555-0199', email: 'ed@example.com', notes: 'New this year' });
    await waitFor(() => expect(loads(api)).toBe(2));
  });

  test('a deacon has no contact details or notes, and is saved with just a name and duties', async () => {
    const api = mockApi();
    render(<LeadershipView />);
    await screen.findByText('Cal Price');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Cal Price' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Cal Price' });
    expect(within(dialog).queryByLabelText('Phone')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Notes')).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Responsibilities/)).toHaveValue('Building');
    fireEvent.change(within(dialog).getByLabelText(/^Responsibilities/), { target: { value: 'Building\nSound' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.calls.some(c => c.method === 'PATCH')).toBe(true));
    const patch = api.calls.find(c => c.method === 'PATCH');
    expect(patch.url).toBe('/api/leadership/deacons/7');
    expect(patch.body).toEqual({ name: 'Cal Price', duties: ['Building', 'Sound'] });
  });

  // Known copy bug: the dialog title and the error both say "an deacon"
  // (LeadershipView.jsx PersonForm builds `Add an ${label}` and `An ${label} needs a name`).
  // These assertions document the current text.
  test('a blank deacon name is refused before anything is sent', async () => {
    const api = mockApi();
    render(<LeadershipView />);
    await screen.findByText('Cal Price');
    fireEvent.click(screen.getByRole('button', { name: 'Add a deacon' }));
    const dialog = screen.getByRole('dialog', { name: 'Add an deacon' });
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: '   ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByText('An deacon needs a name')).toBeInTheDocument();
    expect(api.calls.some(c => c.method !== 'GET')).toBe(false);
  });

  test('a refused save keeps the form open and says why', async () => {
    mockApi({ replies: { 'PATCH /api/leadership/elders/1': { success: false, error: 'Name taken' } } });
    render(<LeadershipView />);
    await screen.findByText('Tom Hale');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Tom Hale' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Tom Hale' });
    expect(within(dialog).getByLabelText('Notes')).toHaveValue('Out in July');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Name taken')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('Cancel closes the form without saving', async () => {
    const api = mockApi();
    render(<LeadershipView />);
    await screen.findByText('Tom Hale');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Al Barnes' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(api.calls.some(c => c.method !== 'GET')).toBe(false);
  });

  test('removing asks first, names the group, and deletes on Yes', async () => {
    const api = mockApi();
    render(<LeadershipView />);
    await screen.findByText('Tom Hale');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Bo Diaz' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Bo Diaz' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(confirm).toHaveBeenCalledWith('Remove Bo Diaz from the deacons?');
    expect(api.calls.some(c => c.method === 'DELETE')).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.calls.find(c => c.method === 'DELETE').url).toBe('/api/leadership/deacons/8');
  });

  test('a refused removal says why', async () => {
    mockApi({ replies: { 'DELETE /api/leadership/elders/1': { success: false, error: 'Locked' } } });
    render(<LeadershipView />);
    await screen.findByText('Tom Hale');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Tom Hale' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit Tom Hale' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(await within(dialog).findByText('Locked')).toBeInTheDocument();
    expect(window.confirm).toHaveBeenCalledWith('Remove Tom Hale from the elders?');
  });
});
