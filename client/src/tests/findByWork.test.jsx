import { render, screen, waitFor, fireEvent, within, act } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import FindByWork from '../components/FindByWork';

// Find by work, the directory's second view: the field list, the search box,
// the results and the directory keeper's "Typed titles" tools. The basics
// (bands, chips, Clear filters, download link) are in workSchool.test.jsx; this
// file covers the rest a member or the keeper would run into.

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

const FIELDS = {
  success: true, filled: 4, total: 40, unmatched: 0,
  fields: [
    { id: '29', name: 'Healthcare', count: 2 },
    { id: 'c1', name: 'Homeschool Co-op', count: 1, custom: true },
  ],
  students: { k12: 2, college: 1, graduate: 0, trade: 0 },
  sources: {},
};

const FOUND = {
  success: true, title: 'Registered Nurses',
  bands: [
    { id: 'same', label: 'Same work', people: [
      { id: 1, name: 'Ray Harris', line: 'Registered Nurse', cell: '', phone: '(256) 555-0100', email: 'ray@example.com' },
      { id: 2, name: 'Jo Harris', line: '', cell: '', phone: '', email: '' },
    ] },
  ],
};

function mockApi(routes = {}) {
  const fetchMock = vi.fn((url, opts = {}) => {
    const method = opts.method || 'GET';
    for (const [prefix, handler] of Object.entries(routes)) {
      const [m, path] = prefix.includes(' ') ? prefix.split(' ') : ['GET', prefix];
      if (m === method && url.startsWith(path)) return typeof handler === 'function' ? handler(url, opts) : respond(handler);
    }
    if (url.startsWith('/api/work/fields')) return respond(FIELDS);
    if (url.startsWith('/api/work/find'))   return respond(FOUND);
    return respond({ success: false, error: `unexpected ${method} ${url}` });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('FindByWork — the list of fields', () => {
  test('lists categories members added apart from the built-in fields', async () => {
    mockApi();
    render(<FindByWork query={{}} onQuery={() => {}} />);
    await screen.findByText('Added by members');
    expect(screen.getByRole('button', { name: /Homeschool Co-op/ })).toBeEnabled();
  });

  test('counts the students and picks a level', async () => {
    mockApi();
    const onQuery = vi.fn();
    render(<FindByWork query={{}} onQuery={onQuery} />);
    expect(await screen.findByText('Students (3)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Graduate school · 0' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'K-12 · 2' }));
    expect(onQuery).toHaveBeenCalledWith({ students: 'k12', label: 'K-12 students' });
  });

  test('says nothing about O*NET when the server names no release', async () => {
    mockApi();
    render(<FindByWork query={{}} onQuery={() => {}} />);
    await screen.findByText(/4 of 40/);
    expect(screen.queryByText(/O\*NET/)).not.toBeInTheDocument();
  });

  test('shows why the fields could not be loaded', async () => {
    mockApi({ '/api/work/fields': { success: false, error: 'Not signed in' } });
    render(<FindByWork query={{}} onQuery={() => {}} />);
    expect(await screen.findByText('Not signed in')).toBeInTheDocument();
  });

  test('a reply that is not JSON still shows a message', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('html')) })));
    render(<FindByWork query={{}} onQuery={() => {}} />);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });
});

describe('FindByWork — searching', () => {
  test('typing waits a moment, then asks for what was typed', () => {
    vi.useFakeTimers();
    mockApi();
    const onQuery = vi.fn();
    render(<FindByWork query={{}} onQuery={onQuery} />);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' nur' } });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' nurse ' } });
    expect(onQuery).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(250); });
    expect(onQuery).toHaveBeenCalledTimes(1);
    expect(onQuery).toHaveBeenCalledWith({ q: 'nurse' });

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '   ' } });
    act(() => { vi.advanceTimersByTime(250); });
    expect(onQuery).toHaveBeenLastCalledWith({});
  });

  test('Clear filters cancels a search still waiting to go', () => {
    vi.useFakeTimers();
    mockApi();
    const onQuery = vi.fn();
    render(<FindByWork query={{ field: '29', label: 'Healthcare' }} onQuery={onQuery} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nurse' } });
    fireEvent.click(screen.getByRole('button', { name: /Back to the list of fields/ }));
    act(() => { vi.advanceTimersByTime(500); });
    expect(onQuery).toHaveBeenCalledTimes(1);
    expect(onQuery).toHaveBeenCalledWith({});
  });

  test('shows the person\'s phone, falling back from cell, and email as links', async () => {
    mockApi();
    render(<FindByWork query={{ q: 'nurse' }} onQuery={() => {}} />);
    const same = await screen.findByRole('region', { name: 'Same work' });
    expect(within(same).getByText('(2)')).toBeInTheDocument();
    expect(within(same).getByRole('link', { name: /555-0100/ })).toHaveAttribute('href', 'tel:2565550100');
    expect(within(same).getByRole('link', { name: /ray@example.com/ })).toHaveAttribute('href', 'mailto:ray@example.com');
    // Jo has no phone or email, so only her name shows.
    expect(within(same).getAllByRole('link')).toHaveLength(2);
  });

  test('headings: the label passed in, else the server\'s title, else what was typed', async () => {
    mockApi({ '/api/work/find': { success: true, bands: [] } });
    const { rerender } = render(<FindByWork query={{ q: 'welder' }} onQuery={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'welder' })).toBeInTheDocument();

    mockApi();
    rerender(<FindByWork query={{ code: '29-1141.00' }} onQuery={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'Registered Nurses' })).toBeInTheDocument();

    rerender(<FindByWork query={{ field: '29', label: 'Healthcare' }} onQuery={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'Healthcare' })).toBeInTheDocument();
  });

  test('with nobody found, suggests adding their own', async () => {
    mockApi({ '/api/work/find': { success: true, title: 'Welders', bands: [{ id: 'same', label: 'Same work', people: [] }] } });
    render(<FindByWork query={{ q: 'welder' }} onQuery={() => {}} />);
    expect(await screen.findByText('Nobody has added this yet. Add yours on My Household.')).toBeInTheDocument();
  });

  test('says "Looking…" until the results come', async () => {
    let finish;
    mockApi({ '/api/work/find': () => new Promise(r => { finish = r; }) });
    render(<FindByWork query={{ q: 'nurse' }} onQuery={() => {}} />);
    expect(await screen.findByText('Looking…')).toBeInTheDocument();
    await act(async () => { finish({ json: () => Promise.resolve(FOUND) }); });
    expect(await screen.findByText('Ray Harris')).toBeInTheDocument();
    expect(screen.queryByText('Looking…')).not.toBeInTheDocument();
  });

  test('shows the error when the search fails', async () => {
    mockApi({ '/api/work/find': { success: false, error: 'Search is down' } });
    render(<FindByWork query={{ q: 'nurse' }} onQuery={() => {}} />);
    expect(await screen.findByText('Search is down')).toBeInTheDocument();
  });

  test('a slower answer to an old search does not replace the new one', async () => {
    const pending = [];
    mockApi({ '/api/work/find': url => new Promise(r => pending.push({ url, r })) });
    const { rerender } = render(<FindByWork query={{ q: 'nurse' }} onQuery={() => {}} />);
    await waitFor(() => expect(pending).toHaveLength(1));
    rerender(<FindByWork query={{ q: 'welder' }} onQuery={() => {}} />);
    await waitFor(() => expect(pending).toHaveLength(2));

    await act(async () => { pending[1].r({ json: () => Promise.resolve({ success: true, title: 'Welders', bands: [] }) }); });
    await act(async () => { pending[0].r({ json: () => Promise.resolve(FOUND) }); });
    expect(screen.getByRole('heading', { name: 'Welders' })).toBeInTheDocument();
    expect(screen.queryByText('Ray Harris')).not.toBeInTheDocument();
  });

  test('clears the box when the directory picks something other than typed words', async () => {
    mockApi();
    const { rerender } = render(<FindByWork query={{ q: 'nurse' }} onQuery={() => {}} />);
    expect(screen.getByRole('searchbox')).toHaveValue('nurse');
    rerender(<FindByWork query={{ field: '29', label: 'Healthcare' }} onQuery={() => {}} />);
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveValue(''));
  });

  test('the keeper\'s download link carries the search, status and retired switch', async () => {
    mockApi();
    render(<FindByWork query={{ q: 'nurse' }} onQuery={() => {}} canKeep />);
    await screen.findByText('Ray Harris');
    fireEvent.click(screen.getByRole('button', { name: 'Working' }));
    expect(screen.getByRole('link', { name: /Download this list/ })).toHaveAttribute('href', '/api/work/export?q=nurse&status=working');
  });
});

// ─── Typed titles (directory keeper) ─────────────────────────────────────────

const TYPED = {
  success: true,
  typed: [{ title: 'Lineman', count: 2 }],
  terms: [{ id: 4, term: 'Test Conductor', occupation: 'Electrical Engineers' }],
};
const TITLES = { success: true, results: [{ title: 'Electrical Power-Line Installers', code: '49-9051.00', occupation: 'Electrical Power-Line Installers', field: 'Installation' }] };

function openTyped() {
  render(<FindByWork query={{}} onQuery={() => {}} canKeep />);
  fireEvent.click(screen.getByRole('button', { name: /Typed titles/ }));
}

async function pickTitle(combobox, word) {
  fireEvent.change(combobox, { target: { value: word } });
  fireEvent.mouseDown(await screen.findByText('Electrical Power-Line Installers', { selector: 'span' }));
}

describe('FindByWork — Typed titles', () => {
  test('opens to the titles that matched nothing and the words in use', async () => {
    const fetchMock = mockApi({ '/api/work/typed': TYPED });
    openTyped();
    expect(screen.getByRole('button', { name: /Typed titles/ })).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText('Lineman (2)')).toBeInTheDocument();
    expect(screen.getByText('Test Conductor')).toBeInTheDocument();
    expect(screen.getByText('→ Electrical Engineers')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/work/typed', expect.objectContaining({ credentials: 'include' }));

    // Closing and opening again does not load it twice.
    fireEvent.click(screen.getByRole('button', { name: /Typed titles/ }));
    fireEvent.click(screen.getByRole('button', { name: /Typed titles/ }));
    expect(fetchMock.mock.calls.filter(([u]) => u === '/api/work/typed')).toHaveLength(1);
  });

  test('says when there is nothing to match', async () => {
    mockApi({ '/api/work/typed': { success: true, typed: [], terms: [] } });
    openTyped();
    expect(await screen.findByText('None right now.')).toBeInTheDocument();
  });

  test('shows why the list could not load', async () => {
    mockApi({ '/api/work/typed': { success: false, error: 'Keepers only' } });
    openTyped();
    expect(await screen.findByText('Keepers only')).toBeInTheDocument();
    expect(screen.getByText('Loading…')).toBeInTheDocument();
  });

  test('matches a typed title to a job from the list', async () => {
    const fetchMock = mockApi({
      '/api/work/typed': TYPED,
      '/api/work/titles': TITLES,
      'POST /api/work/typed/match': { success: true, typed: [], terms: TYPED.terms },
    });
    openTyped();
    await screen.findByText('Lineman (2)');
    const match = screen.getByRole('button', { name: 'Match' });
    expect(match).toBeDisabled();

    const [linemanBox] = screen.getAllByRole('combobox');
    await pickTitle(linemanBox, 'line');
    expect(match).toBeEnabled();
    fireEvent.click(match);

    expect(await screen.findByText('None right now.')).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([u]) => u === '/api/work/typed/match');
    expect(JSON.parse(post[1].body)).toEqual({ title: 'Lineman', code: '49-9051.00' });
  });

  test('adds a word for a job and clears the form', async () => {
    const fetchMock = mockApi({
      '/api/work/typed': TYPED,
      '/api/work/titles': TITLES,
      'POST /api/work/terms': { success: true, terms: [...TYPED.terms, { id: 5, term: 'Lineman', occupation: 'Electrical Power-Line Installers' }] },
    });
    openTyped();
    await screen.findByText('Lineman (2)');
    const add = screen.getByRole('button', { name: 'Add' });
    expect(add).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('e.g. Test Conductor'), { target: { value: 'Lineman' } });
    expect(add).toBeDisabled();
    await pickTitle(screen.getByPlaceholderText('Pick a job'), 'line');
    fireEvent.click(add);

    expect(await screen.findByText('→ Electrical Power-Line Installers')).toBeInTheDocument();
    // The typed list stays as it was, since the server sent only the words.
    expect(screen.getByText('Lineman (2)')).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([u]) => u === '/api/work/terms');
    expect(JSON.parse(post[1].body)).toEqual({ term: 'Lineman', code: '49-9051.00' });
    expect(screen.getByPlaceholderText('e.g. Test Conductor')).toHaveValue('');
  });

  test('keeps the word when adding it fails, and says why', async () => {
    mockApi({
      '/api/work/typed': TYPED,
      '/api/work/titles': TITLES,
      'POST /api/work/terms': { success: false, error: 'Already a word' },
    });
    openTyped();
    await screen.findByText('Lineman (2)');
    fireEvent.change(screen.getByPlaceholderText('e.g. Test Conductor'), { target: { value: 'Lineman' } });
    await pickTitle(screen.getByPlaceholderText('Pick a job'), 'line');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Already a word')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. Test Conductor')).toHaveValue('Lineman');
  });

  test('removes a word', async () => {
    const fetchMock = mockApi({
      '/api/work/typed': TYPED,
      'DELETE /api/work/terms/4': { success: true, terms: [] },
    });
    openTyped();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText('Test Conductor')).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith('/api/work/terms/4', expect.objectContaining({ method: 'DELETE' }));
  });

  test('says why a word could not be removed', async () => {
    mockApi({
      '/api/work/typed': TYPED,
      'DELETE /api/work/terms/4': { success: false, error: 'Could not remove it' },
    });
    openTyped();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Could not remove it')).toBeInTheDocument();
    expect(screen.getByText('Test Conductor')).toBeInTheDocument();
  });
});
