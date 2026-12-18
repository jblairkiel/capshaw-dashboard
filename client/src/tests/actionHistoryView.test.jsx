import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import ActionHistoryView from '../components/ActionHistoryView';

const ROWS = [
  {
    id: 3, user_id: 2, user_name: 'Mel', acting_user_id: 1, acting_user_name: 'Ada', area: 'my-household', action: 'update',
    entity: 'household', summary: 'Changed the Ross household', created_at: '2026-06-02 10:00:00',
    details: { changes: { phone: { from: null, to: '256-555-0100' }, city: { from: 'Harvest', to: '' } } },
  },
  {
    id: 2, user_id: null, user_name: null, area: null, action: 'delete', entity: 'event',
    summary: 'Deleted the picnic', created_at: 'yesterday',
    details: { removed: { title: 'Picnic', place: null } },
  },
  {
    id: 1, user_id: 4, user_name: 'Gus', area: 'accounts', action: 'approve', entity: 'user',
    summary: 'Approved Pat', created_at: null,
    details: { role: 'approved', grants: ['songs'], note: null },
  },
  { id: 0, user_id: 4, user_name: 'Gus', area: 'impersonation', action: 'other', entity: 'session', summary: 'Started viewing as Mel', created_at: '2026-06-01 09:00:00', details: null },
];
const AREAS = [
  { area: 'accounts', entries: 1 }, { area: 'my-household', entries: 1 }, { area: 'impersonation', entries: 1 },
  { area: 'bug-reports', entries: 2 }, { area: null, entries: 1 }, { area: 'songs', entries: 3 },
];
const ACTORS = [{ id: 4, name: 'Gus', entries: 2 }, { id: null, name: 'Somebody', entries: 1 }];

function mockHistory({ rows = ROWS, total = rows.length, impersonated = 1, reply } = {}) {
  const fetchMock = vi.fn(() => Promise.resolve({
    json: () => Promise.resolve(reply ?? { success: true, rows, total, actors: ACTORS, areas: AREAS, impersonated }),
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
const lastQuery = api => new URL(api.mock.calls.at(-1)[0], 'http://x').searchParams;

afterEach(() => vi.unstubAllGlobals());

describe('the list', () => {
  test('names who did it, crediting the admin who was viewing as somebody, and labels each area', async () => {
    mockHistory();
    render(<ActionHistoryView />);
    const row = (await screen.findByText('Changed the Ross household')).closest('tr');
    expect(within(row).getByText('Ada')).toBeInTheDocument();
    expect(within(row).getByText('viewing as Mel')).toBeInTheDocument();
    expect(within(row).getByText('Their own household')).toBeInTheDocument();

    const deleted = screen.getByText('Deleted the picnic').closest('tr');
    expect(within(deleted).getByText('Somebody')).toBeInTheDocument();
    expect(within(deleted).getByText('Elsewhere')).toBeInTheDocument();
    // A time the browser cannot read is shown as written.
    expect(within(deleted).getByText('yesterday')).toBeInTheDocument();
    expect(within(screen.getByText('Approved Pat').closest('tr')).getByText('Members & Access')).toBeInTheDocument();
    expect(within(screen.getByText('Started viewing as Mel').closest('tr')).getByText('Viewing as somebody')).toBeInTheDocument();
    expect(screen.getByText(/Showing 1–4 of 4/)).toBeInTheDocument();
  });

  test('the filters list each area by name and only actors with an account', async () => {
    mockHistory();
    render(<ActionHistoryView />);
    await screen.findByText('Approved Pat');
    expect(screen.getByRole('option', { name: 'Bug Reports (2)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Elsewhere (1)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Song Tracker (3)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Gus (2)' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Somebody (1)' })).not.toBeInTheDocument();
  });

  test('what happened, who, search and viewing-as each go to the server', async () => {
    const api = mockHistory();
    render(<ActionHistoryView />);
    await screen.findByText('Approved Pat');
    fireEvent.change(screen.getByLabelText(/^What happened/), { target: { value: 'delete' } });
    await waitFor(() => expect(lastQuery(api).get('action')).toBe('delete'));
    fireEvent.change(screen.getByLabelText(/^Who/), { target: { value: '4' } });
    await waitFor(() => expect(lastQuery(api).get('userId')).toBe('4'));
    fireEvent.change(screen.getByLabelText(/^Search/), { target: { value: 'picnic' } });
    await waitFor(() => expect(lastQuery(api).get('search')).toBe('picnic'));
    const acting = await screen.findByLabelText(/Only while viewing as somebody \(1\)/);
    fireEvent.click(acting);
    await waitFor(() => expect(lastQuery(api).get('actingOnly')).toBe('true'));
    fireEvent.click(screen.getByLabelText(/Only while viewing as somebody/));
    await waitFor(() => expect(lastQuery(api).has('actingOnly')).toBe(false));
    expect(lastQuery(api).get('limit')).toBe('50');
  });

  test('with nobody viewing as anyone, the viewing-as filter is not offered', async () => {
    mockHistory({ impersonated: 0 });
    render(<ActionHistoryView />);
    await screen.findByText('Approved Pat');
    expect(screen.queryByLabelText(/Only while viewing as somebody/)).not.toBeInTheDocument();
  });

  test('a failed load shows the reason, or a plain message without one', async () => {
    mockHistory({ reply: { success: false, error: 'Admins only' } });
    const { unmount } = render(<ActionHistoryView />);
    expect(await screen.findByText('Admins only')).toBeInTheDocument();
    unmount();
    mockHistory({ reply: { success: false } });
    render(<ActionHistoryView />);
    expect(await screen.findByText('Could not load the history')).toBeInTheDocument();
  });

  test('Refresh reads the history again', async () => {
    const api = mockHistory();
    render(<ActionHistoryView />);
    await screen.findByText('Approved Pat');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  });
});

describe('paging', () => {
  test('Older and Newer move fifty at a time, and a filter goes back to the first page', async () => {
    const api = mockHistory({ total: 120 });
    render(<ActionHistoryView />);
    await screen.findByText('Approved Pat');
    expect(screen.getByRole('button', { name: 'Newer' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(lastQuery(api).get('offset')).toBe('50'));
    expect(await screen.findByText(/Showing 51–54 of 120/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(lastQuery(api).get('offset')).toBe('100'));
    await screen.findByText(/Showing 101–104 of 120/);
    fireEvent.click(screen.getByRole('button', { name: 'Newer' }));
    await waitFor(() => expect(lastQuery(api).get('offset')).toBe('50'));
    await screen.findByText(/Showing 51–54/);
    fireEvent.change(screen.getByLabelText(/^What happened/), { target: { value: 'create' } });
    await waitFor(() => expect(lastQuery(api).get('offset')).toBe('0'));
  });

  test('the last page cannot go older', async () => {
    mockHistory({ total: 51, rows: ROWS });
    render(<ActionHistoryView />);
    await screen.findByText('Approved Pat');
    expect(screen.getByRole('button', { name: 'Older' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    await screen.findByText(/Showing 51–54 of 51/);
    expect(screen.getByRole('button', { name: 'Older' })).toBeDisabled();
  });
});

describe('opening an entry', () => {
  test('a change made while viewing as somebody names both, with blanks shown as dashes', async () => {
    mockHistory();
    render(<ActionHistoryView />);
    fireEvent.click(await screen.findByText('Changed the Ross household'));
    const dialog = screen.getByRole('dialog', { name: 'Changed the Ross household' });
    expect(dialog).toHaveTextContent('Ada, viewing as Mel');
    expect(dialog).toHaveTextContent('Their own household');
    const phone = within(dialog).getByText('phone').closest('tr');
    expect(within(phone).getByText('—')).toBeInTheDocument();
    expect(within(phone).getByText('256-555-0100')).toBeInTheDocument();
    const city = within(dialog).getByText('city').closest('tr');
    expect(within(city).getByText('Harvest')).toBeInTheDocument();
    expect(within(city).getByText('—')).toBeInTheDocument();
  });

  test('something removed lists what it was', async () => {
    mockHistory();
    render(<ActionHistoryView />);
    fireEvent.click(await screen.findByText('Deleted the picnic'));
    const dialog = screen.getByRole('dialog', { name: 'Deleted the picnic' });
    expect(dialog).toHaveTextContent('Somebody · yesterday · Elsewhere');
    expect(within(dialog).getByText('Picnic')).toBeInTheDocument();
    expect(within(dialog).getByText('place').nextSibling).toHaveTextContent('—');
  });

  test('anything else recorded is listed as it is, objects written out', async () => {
    mockHistory();
    render(<ActionHistoryView />);
    fireEvent.click(await screen.findByText('Approved Pat'));
    const dialog = screen.getByRole('dialog', { name: 'Approved Pat' });
    expect(within(dialog).getByText('role').nextSibling).toHaveTextContent('approved');
    expect(within(dialog).getByText('grants').nextSibling).toHaveTextContent('["songs"]');
    // null is an object to typeof, so it is written out as JSON.
    expect(within(dialog).getByText('note').nextSibling).toHaveTextContent('null');
  });

  test('an entry with nothing more recorded says so, and the dialog closes', async () => {
    mockHistory();
    render(<ActionHistoryView />);
    fireEvent.click(await screen.findByText('Started viewing as Mel'));
    const dialog = screen.getByRole('dialog', { name: 'Started viewing as Mel' });
    expect(within(dialog).getByText('Nothing more was recorded.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('on a phone', () => {
  function narrow() {
    vi.stubGlobal('matchMedia', vi.fn(query => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  }

  test('each entry is a card naming who did it, and opens on a tap', async () => {
    narrow();
    mockHistory();
    render(<ActionHistoryView />);
    const card = (await screen.findByText('Changed the Ross household')).closest('button');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(card).toHaveTextContent('Ada viewing as Mel');
    expect(screen.getByText('Deleted the picnic').closest('button')).toHaveTextContent('Somebody · yesterday');
    expect(within(screen.getByText('Approved Pat').closest('button')).getByText('approve')).toBeInTheDocument();
    fireEvent.click(card);
    expect(screen.getByRole('dialog', { name: 'Changed the Ross household' })).toBeInTheDocument();
  });

  test('says so when nothing matches', async () => {
    narrow();
    mockHistory({ rows: [], total: 0 });
    render(<ActionHistoryView />);
    expect(await screen.findByText('Nothing matches these filters.')).toBeInTheDocument();
    expect(screen.getByText(/Showing 0 of 0/)).toBeInTheDocument();
  });
});
