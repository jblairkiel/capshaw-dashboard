import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import SignupsView from '../components/SignupsView';

// The rest of Sign-Ups: changing, closing and deleting a sign-up, putting a
// name down for somebody, taking a name off, copying the link, the email
// dialog's refusals and the analytics' empty states.

const summary = (over = {}) => ({
  id: 1, title: 'Fellowship meal', kind: 'one-date', closed: false, createdBy: 'Joe Carter',
  first: '2026-10-25', last: '2026-10-25', dateCount: 1, past: false, mine: false,
  totals: { entries: 2, needed: 6, filled: 2 }, ...over,
});

const detail = (over = {}) => ({
  id: 1, title: 'Fellowship meal', description: 'After morning worship.', kind: 'one-date',
  allowFree: false, freeLabel: '', closed: false, createdBy: 'Joe Carter', canEdit: true, past: false,
  items: [{ id: 10, label: 'Main dish', needed: 3 }, { id: 12, label: 'Ice', needed: null }],
  dates: [{
    id: 5, date: '2026-10-25', time: '18:30', note: 'In the fellowship hall', past: false,
    items: [
      { itemId: 10, taken: 1, needed: 3, full: false, entries: [
        { id: 100, name: 'Al Adams', note: 'lasagna', mine: false, canRemove: true },
      ] },
      { itemId: 12, taken: 0, needed: null, full: false, entries: [
        { id: 104, name: 'Joe Carter', note: '', mine: true, canRemove: true },
      ] },
    ],
    free: [],
  }],
  totals: { entries: 2, needed: 3, filled: 1 },
  ...over,
});

function mockApi(routes) {
  const fetchMock = vi.fn((url, opts = {}) => {
    const method = opts.method || 'GET';
    const hit = routes.find(r => (r.exact ? url === r.url : String(url).includes(r.url)) && (r.method || 'GET') === method);
    const body = hit ? (typeof hit.body === 'function' ? hit.body(opts) : hit.body) : { success: false, error: `no route for ${method} ${url}` };
    return Promise.resolve({ json: () => Promise.resolve(body) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const index = (lists, over = {}) => ({ url: '/api/signups', exact: true, body: { success: true, lists, canManage: false, ...over } });
const one = (list = detail(), extra = {}) => ({ url: `/api/signups/${list.id}`, exact: true, body: { success: true, list, emailGroups: [], ...extra } });
const refuse = (url, method, error) => ({ url, method, body: { success: false, error } });
const callTo = (fetchMock, url, method) => fetchMock.mock.calls.find(([u, o]) => u === url && (o?.method || 'GET') === method);

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the list of sign-ups', () => {
  test('shows Loading…, then each sign-up with its dates, owner and whether you are on it', async () => {
    mockApi([index([
      summary({ id: 3, title: 'Meal train', first: '2026-11-02', last: '2026-11-09', dateCount: 3, mine: true, totals: { entries: 1, needed: 0, filled: 0 } }),
      summary({ id: 4, title: 'Retired list', closed: true, createdBy: '' }),
    ])]);
    render(<SignupsView />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();

    const coming = await screen.findByRole('region', { name: 'Coming up' });
    const train = within(coming).getByRole('button', { name: /Meal train/ });
    expect(within(train).getByText(/· 3 dates/)).toBeInTheDocument();
    expect(within(train).getByText('You are signed up')).toBeInTheDocument();
    expect(within(train).getByText('1 name')).toBeInTheDocument();
    expect(within(train).queryByText(/filled/)).not.toBeInTheDocument();

    const done = screen.getByRole('region', { name: 'Past and closed' });
    expect(within(done).getByText('Closed')).toBeInTheDocument();
  });

  test('with nothing coming up, it says how to make one', async () => {
    mockApi([index([])]);
    render(<SignupsView />);
    expect(await screen.findByText(/No sign-ups coming up/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Past and closed' })).not.toBeInTheDocument();
  });

  test('a failure to load says why', async () => {
    mockApi([refuse('/api/signups', 'GET', 'Sign-ups are down')]);
    render(<SignupsView />);
    expect(await screen.findByText('Sign-ups are down')).toBeInTheDocument();
  });

  test('the list of sign-ups has its own address, keeping the page\'s place in the browser history', async () => {
    window.history.replaceState({ idx: 2, key: 'k' }, '', '/signups/9');
    mockApi([index([])]);
    const { unmount } = render(<SignupsView />);
    await screen.findByText(/No sign-ups coming up/);
    await waitFor(() => expect(window.location.pathname).toBe('/signups'));
    expect(window.history.state).toEqual({ idx: 2, key: 'k' });
    // Leaving the page is the portal's to show in the address bar, not this page's.
    unmount();
    expect(window.location.pathname).toBe('/signups');
    window.history.replaceState(null, '', '/');
  });
});

describe('one sign-up', () => {
  test('shows the date with its time and note, and an open-ended item\'s count', async () => {
    mockApi([one()]);
    render(<SignupsView initialListId={1} />);
    expect(await screen.findByRole('heading', { name: /6:30 PM/ })).toBeInTheDocument();
    expect(screen.getByText('In the fellowship hall')).toBeInTheDocument();
    expect(screen.getByText('0 signed up')).toBeInTheDocument();
    expect(screen.getByText('Al Adams — lasagna')).toBeInTheDocument();
    expect(screen.getByText('Made by Joe Carter')).toBeInTheDocument();
    expect(screen.getByText('1 of 3 filled · 2 still needed')).toBeInTheDocument();
  });

  test('a past sign-up is marked Past and nobody can be taken off it', async () => {
    const list = detail({ past: true });
    list.dates[0].past = true;
    mockApi([one(list)]);
    render(<SignupsView initialListId={1} />);
    expect(await screen.findByText('Past')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /off/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign up for/ })).not.toBeInTheDocument();
  });

  test('a sign-up that cannot be found says so and offers the way back', async () => {
    mockApi([refuse('/api/signups/1', 'GET', 'No such sign-up'), index([])]);
    render(<SignupsView initialListId={1} />);
    expect(await screen.findByText('No such sign-up')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to all sign-ups' }));
    expect(await screen.findByText(/No sign-ups coming up/)).toBeInTheDocument();
  });

  test('← All sign-ups goes back to the list', async () => {
    mockApi([one(), index([summary()])]);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: '← All sign-ups' }));
    expect(await screen.findByRole('region', { name: 'Coming up' })).toBeInTheDocument();
  });
});

describe('the link', () => {
  test('is copied to the clipboard when it can be', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    mockApi([one()]);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(await screen.findByRole('button', { name: 'Link copied' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/signups/1`);
    delete navigator.clipboard;
  });

  test('is shown to copy by hand when the clipboard is not allowed', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true });
    mockApi([one()]);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
    const box = await screen.findByRole('textbox', { name: 'Link to this sign-up' });
    expect(box.value).toBe(`${window.location.origin}/signups/1`);
    fireEvent.focus(box);
    delete navigator.clipboard;
  });
});

describe('names on a sign-up', () => {
  test('taking your own name off asks first and sends the delete', async () => {
    const after = detail();
    after.dates[0].items[1].entries = [];
    const fetchMock = mockApi([one(), { url: '/api/signups/entries/104', method: 'DELETE', body: { success: true, list: after } }]);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Take my name off' }));
    expect(confirmSpy).toHaveBeenCalledWith('Take your name off?');
    await waitFor(() => expect(screen.queryByText('Joe Carter (you)')).not.toBeInTheDocument());
    expect(callTo(fetchMock, '/api/signups/entries/104', 'DELETE')).toBeTruthy();
  });

  test('taking somebody else off names them, and saying no keeps them', async () => {
    const fetchMock = mockApi([one()]);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Take Al Adams off' }));
    expect(confirmSpy).toHaveBeenCalledWith('Take Al Adams off?');
    expect(callTo(fetchMock, '/api/signups/entries/100', 'DELETE')).toBeUndefined();
  });

  test('a refused removal says why', async () => {
    mockApi([one(), refuse('/api/signups/entries/100', 'DELETE', 'Not yours to remove')]);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Take Al Adams off' }));
    expect(await screen.findByText('Not yours to remove')).toBeInTheDocument();
  });

  test('whoever keeps it can put somebody down by name', async () => {
    const after = detail();
    after.dates[0].items[0].entries.push({ id: 105, name: 'Grandma Ruth', note: '', mine: false, canRemove: true });
    const fetchMock = mockApi([one(), { url: '/api/signups/1/entries', method: 'POST', body: { success: true, list: after } }]);
    render(<SignupsView initialListId={1} />);
    const slot = (await screen.findByRole('listitem', { name: /^Main dish,/ }));
    fireEvent.click(within(slot).getByRole('button', { name: 'Put someone down' }));
    const add = within(slot).getByRole('button', { name: 'Add' });
    expect(add).toBeDisabled();
    fireEvent.change(within(slot).getByRole('textbox', { name: 'Name to put down for Main dish' }), { target: { value: 'Grandma Ruth' } });
    fireEvent.click(add);

    expect(await screen.findByText('Grandma Ruth')).toBeInTheDocument();
    const call = callTo(fetchMock, '/api/signups/1/entries', 'POST');
    expect(JSON.parse(call[1].body)).toEqual({ dateId: 5, itemId: 10, note: '', name: 'Grandma Ruth' });
  });

  test('putting somebody down can be cancelled', async () => {
    mockApi([one()]);
    render(<SignupsView initialListId={1} />);
    const slot = (await screen.findByRole('listitem', { name: /^Main dish,/ }));
    fireEvent.click(within(slot).getByRole('button', { name: 'Put someone down' }));
    fireEvent.click(within(slot).getByRole('button', { name: 'Cancel' }));
    expect(within(slot).getByRole('button', { name: 'Put someone down' })).toBeInTheDocument();
  });

  test('a refused sign-up says why', async () => {
    mockApi([one(), refuse('/api/signups/1/entries', 'POST', 'That is full now')]);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: /Sign up for Main dish/ }));
    expect(await screen.findByText('That is full now')).toBeInTheDocument();
  });

  test('free sign-ups use the default label when none is set', async () => {
    mockApi([one(detail({ allowFree: true, freeLabel: '' }))]);
    render(<SignupsView initialListId={1} />);
    expect(await screen.findByText('Anything else you would like to bring or do')).toBeInTheDocument();
  });
});

describe('looking after a sign-up', () => {
  test('closing and reopening sends the new state', async () => {
    const fetchMock = mockApi([
      one(),
      { url: '/api/signups/1/close', method: 'POST', body: opts => ({ success: true, list: detail({ closed: JSON.parse(opts.body).closed }) }) },
    ]);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('button', { name: 'Reopen' })).toBeInTheDocument();
    expect(screen.getByText('Closed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(await screen.findByRole('button', { name: 'Close' })).toBeInTheDocument();

    const bodies = fetchMock.mock.calls.filter(([u]) => u === '/api/signups/1/close').map(([, o]) => JSON.parse(o.body));
    expect(bodies).toEqual([{ closed: true }, { closed: false }]);
  });

  test('a refused close says why', async () => {
    mockApi([one(), refuse('/api/signups/1/close', 'POST', 'Not allowed')]);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Not allowed')).toBeInTheDocument();
  });

  test('deleting warns how many names go with it, then goes back to the list', async () => {
    const fetchMock = mockApi([one(), { url: '/api/signups/1', exact: true, method: 'DELETE', body: { success: true } }, index([])]);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(confirmSpy).toHaveBeenCalledWith('Delete “Fellowship meal” and its 2 names? This cannot be undone.');
    expect(await screen.findByText(/No sign-ups coming up/)).toBeInTheDocument();
    expect(callTo(fetchMock, '/api/signups/1', 'DELETE')).toBeTruthy();
  });

  test('deleting an empty sign-up says nothing about names; saying no keeps it', async () => {
    const fetchMock = mockApi([one(detail({ totals: { entries: 0, needed: 0, filled: 0 } }))]);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(confirmSpy).toHaveBeenCalledWith('Delete “Fellowship meal”? This cannot be undone.');
    expect(callTo(fetchMock, '/api/signups/1', 'DELETE')).toBeUndefined();
  });

  test('a refused delete says why and stays put', async () => {
    mockApi([one(), refuse('/api/signups/1', 'DELETE', 'Cannot delete')]);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Cannot delete')).toBeInTheDocument();
  });

  test('Edit opens the form filled in, and saving sends a PUT', async () => {
    const fetchMock = mockApi([
      one(detail({ allowFree: true, freeLabel: 'Extras' })),
      { url: '/api/signups/1', exact: true, method: 'PUT', body: { success: true, list: detail({ title: 'Supper' }) } },
    ]);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));

    const form = screen.getByRole('form', { name: 'Change this sign-up' });
    expect(within(form).getByDisplayValue('Fellowship meal')).toBeInTheDocument();
    expect(within(form).getByRole('textbox', { name: 'What to call free sign-ups' }).value).toBe('Extras');
    fireEvent.change(within(form).getByPlaceholderText('Fellowship meal'), { target: { value: 'Supper' } });
    fireEvent.change(within(form).getByLabelText('Time 1'), { target: { value: '17:00' } });
    fireEvent.change(within(form).getByLabelText('Note for date 1'), { target: { value: 'Bring chairs' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Remove item 2' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(callTo(fetchMock, '/api/signups/1', 'PUT')).toBeTruthy());
    const sent = JSON.parse(callTo(fetchMock, '/api/signups/1', 'PUT')[1].body);
    expect(sent).toMatchObject({
      title: 'Supper', kind: 'one-date', allowFree: true, freeLabel: 'Extras',
      dates: [{ id: 5, date: '2026-10-25', time: '17:00', note: 'Bring chairs' }],
      items: [{ id: 10, label: 'Main dish', needed: 3 }],
    });
  });

  test('cancelling an edit goes back to the sign-up', async () => {
    mockApi([one()]);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('After morning worship.')).toBeInTheDocument();
  });
});

describe('making a sign-up', () => {
  test('several dates can be added and removed, and free sign-ups switched on', async () => {
    const fetchMock = mockApi([index([]), refuse('/api/signups', 'POST', 'A title is needed')]);
    render(<SignupsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'New sign-up' }));
    const form = screen.getByRole('form', { name: 'New sign-up' });

    fireEvent.change(within(form).getByPlaceholderText(/What it is for/), { target: { value: 'Help needed' } });
    fireEvent.click(within(form).getByRole('radio', { name: /Several dates/ }));
    expect(within(form).getByText(/on each date/)).toBeInTheDocument();
    // One date alone has no remove button.
    expect(within(form).queryByRole('button', { name: 'Remove date 1' })).not.toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: '+ Add a date' }));
    fireEvent.click(within(form).getByRole('button', { name: '+ Add a date' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Remove date 2' }));
    expect(within(form).queryByLabelText('Date 3')).not.toBeInTheDocument();

    fireEvent.click(within(form).getByRole('button', { name: '+ Add something that is needed' }));
    expect(within(form).getByLabelText('Item 2')).toBeInTheDocument();
    fireEvent.click(within(form).getByRole('checkbox', { name: /Allow free sign-ups/ }));
    fireEvent.change(within(form).getByRole('textbox', { name: 'What to call free sign-ups' }), { target: { value: 'Other help' } });

    // Back to one date sends only the first.
    fireEvent.click(within(form).getByRole('radio', { name: /One date/ }));
    fireEvent.submit(form);

    expect(await screen.findByText('A title is needed')).toBeInTheDocument();
    const sent = JSON.parse(callTo(fetchMock, '/api/signups', 'POST')[1].body);
    expect(sent.kind).toBe('one-date');
    expect(sent.dates).toHaveLength(1);
    expect(sent.allowFree).toBe(true);
    expect(sent.freeLabel).toBe('Other help');
    expect(sent.description).toBe('Help needed');
    expect(within(form).getByRole('button', { name: 'Make the sign-up' })).not.toBeDisabled();
  });

  test('cancelling a new one goes back to the list', async () => {
    mockApi([index([])]);
    render(<SignupsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'New sign-up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText(/No sign-ups coming up/)).toBeInTheDocument();
  });
});

describe('emailing about a sign-up', () => {
  test('a refused preview says why', async () => {
    mockApi([one(), refuse('/api/signups/1/email/preview', 'POST', 'Nobody to send to')]);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Email' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Preview' }));
    expect(await within(dialog).findByText('Nobody to send to')).toBeInTheDocument();
  });

  test('changing who it is to throws the preview away; a refused send says why; Cancel closes', async () => {
    mockApi([
      one(detail(), { emailGroups: [{ key: 'members', name: 'All members' }] }),
      { url: '/api/signups/1/email/preview', method: 'POST', body: { success: true, subject: 'Hello', body: 'Body', audience: 'All members', count: 1, missing: [] } },
      refuse('/api/signups/1/email', 'POST', 'Mail is switched off'),
    ]);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Email' }));
    const dialog = screen.getByRole('dialog');

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Subject' }), { target: { value: 'Hello' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Preview' }));
    expect(await within(dialog).findByText('To All members — 1 person')).toBeInTheDocument();
    // Send stays off until there is a message.
    expect(within(dialog).getByRole('button', { name: 'Send' })).toBeDisabled();

    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'members' } });
    expect(within(dialog).queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Your message' }), { target: { value: 'Come' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Preview' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Send' }));
    expect(await within(dialog).findByText('Mail is switched off')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('one person emailed is said in the singular', async () => {
    mockApi([
      one(),
      { url: '/api/signups/1/email/preview', method: 'POST', body: { success: true, subject: 's', body: 'b', audience: 'x', count: 1, missing: [] } },
      { url: '/api/signups/1/email', exact: true, method: 'POST', body: { success: true, sent: 1, missing: [] } },
    ]);
    render(<SignupsView initialListId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Email' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Your message' }), { target: { value: 'Hi' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Preview' }));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Emailed 1 person.')).toBeInTheDocument();
  });
});

describe('the analytics', () => {
  const empty = {
    success: true,
    totals: { lists: 0, open: 0, entries: 0, people: 0, fillRate: null },
    topPeople: [], byMonth: [], short: [], byCreator: [],
  };

  test('with nothing yet, every section says so', async () => {
    mockApi([index([], { canManage: true }), { url: '/api/signups/analytics', body: empty }]);
    render(<SignupsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Analytics' }));
    expect(await screen.findByText('—')).toBeInTheDocument();
    expect(screen.getByText(/Every sign-up coming up has what it asked for/)).toBeInTheDocument();
    expect(screen.getByText('Nobody has signed up yet.')).toBeInTheDocument();
    expect(screen.getAllByText('Nothing yet.')).toHaveLength(2);
  });

  test('a short sign-up opens from the list, and back returns to the index', async () => {
    mockApi([
      index([], { canManage: true }),
      { url: '/api/signups/analytics', body: {
        ...empty,
        topPeople: [{ name: 'Al Adams', count: 1, lists: 1 }],
        short: [{ id: 1, title: 'Fellowship meal', first: '2026-10-25', needed: 6, missing: 4 }],
      } },
      one(),
    ]);
    render(<SignupsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Analytics' }));
    expect(await screen.findByText('1 time · 1 sign-up')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('region', { name: 'Still short' })).getByRole('button', { name: 'Fellowship meal' }));
    expect(await screen.findByText('After morning worship.')).toBeInTheDocument();
  });

  test('back from the analytics returns to the list', async () => {
    mockApi([index([], { canManage: true }), { url: '/api/signups/analytics', body: empty }]);
    render(<SignupsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Analytics' }));
    fireEvent.click(await screen.findByRole('button', { name: '← All sign-ups' }));
    expect(await screen.findByText(/No sign-ups coming up/)).toBeInTheDocument();
  });

  test('a failure to load the analytics says why', async () => {
    mockApi([index([], { canManage: true }), refuse('/api/signups/analytics', 'GET', 'Only the Sign-Up Manager')]);
    render(<SignupsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Analytics' }));
    expect(await screen.findByText('Only the Sign-Up Manager')).toBeInTheDocument();
  });
});
