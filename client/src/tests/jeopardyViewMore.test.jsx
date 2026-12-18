import { render, screen, within, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

// Playing is covered in jeopardy.test.jsx; here the classroom screen is a
// stand-in so these tests stay on the list, a game's page and uploading.
vi.mock('../components/jeopardy/JeopardyPlay', () => ({
  default: ({ game, onExit }) => (
    <div>
      <p>Now playing {game.title}</p>
      <button type="button" onClick={onExit}>Leave the game</button>
    </div>
  ),
}));

import JeopardyView from '../components/jeopardy/JeopardyView';

const type = (input, value) => fireEvent.change(input, { target: { value } });

const BOARD = {
  categories: [
    { name: 'Kings', clues: [
      { points: 100, clue: 'The first king of Israel.', answer: 'Who is Saul?', daily: false },
    ] },
  ],
  final: null,
};
const GAME = {
  id: 7, title: 'Kings review', author: 'Brother Lee', createdByName: 'Brother Lee',
  createdAt: '2026-10-18 10:00:00', updatedAt: '2026-11-02 09:00:00',
  categoryNames: ['Kings'], clueCount: 1, hasFinal: false, canEdit: true, board: BOARD,
};
const DAILIES = {
  ...GAME,
  createdByName: null,
  board: { categories: [{ name: 'Psalms', clues: [
    { points: 100, clue: 'a', answer: 'A', daily: true },
    { points: 200, clue: 'b', answer: 'B', daily: true },
  ] }, { name: 'Proverbs', clues: [] }], final: { category: 'Wisdom', clue: 'Fear of the Lord is its beginning.', answer: 'What is wisdom?' } },
};

function mockApi(routes = {}) {
  const fetchMock = vi.fn((url, options = {}) => {
    const key = `${options.method || 'GET'} ${String(url).replace(/\?.*$/, '')}`;
    const body = routes[key]?.(url, options) ?? (
      key === 'GET /api/jeopardy' ? { success: true, games: [GAME], authors: [{ name: 'Brother Lee', games: 1 }] }
        : key === 'GET /api/jeopardy/7' ? { success: true, game: GAME }
          : { success: false, error: `unexpected ${key}` });
    return Promise.resolve({ json: () => Promise.resolve(body) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const listLoads = fetchMock => fetchMock.mock.calls.filter(([url, o]) => String(url).startsWith('/api/jeopardy') && !/\/\d+$/.test(String(url).replace(/\?.*$/, '')) && !o?.method);

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Bible Jeopardy — the list', () => {
  test('with no games yet it points to the template', async () => {
    mockApi({ 'GET /api/jeopardy': () => ({ success: true, games: [] }) });
    render(<JeopardyView />);
    expect(await screen.findByText('No games yet. Download the template to make the first one.')).toBeInTheDocument();
    // No authors list in the answer: just "All authors".
    expect(within(screen.getByRole('combobox', { name: 'Author' })).getAllByRole('option')).toHaveLength(1);
  });

  test('a list that cannot be loaded says why', async () => {
    mockApi({ 'GET /api/jeopardy': () => ({ success: false, error: 'The games could not be read' }) });
    render(<JeopardyView />);
    expect(await screen.findByText('The games could not be read')).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
  });

  test('an answer that is not JSON reads as something went wrong', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('html')) })));
    render(<JeopardyView />);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  test('a card shows its clue count, Final, and the date it was last changed', async () => {
    mockApi({ 'GET /api/jeopardy': () => ({ success: true, games: [
      { ...GAME, hasFinal: true, clueCount: 25 },
      { ...GAME, id: 8, title: 'Undated', updatedAt: null },
    ], authors: [] }) });
    render(<JeopardyView />);
    const card = await screen.findByRole('button', { name: /Kings review/ });
    expect(card).toHaveTextContent(/25 clues · Final · Nov 2, 2026/);
    expect(screen.getByRole('button', { name: /Undated/ })).toHaveTextContent(/1 clues ·$/);
  });

  test('typing waits for a pause, trims the search, and a search with no results says so', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = mockApi({ 'GET /api/jeopardy': url => (String(url).includes('q=')
      ? { success: true, games: [], authors: [] }
      : undefined) });
    render(<JeopardyView />);
    await screen.findByRole('button', { name: /Kings review/ });

    const box = screen.getByRole('searchbox', { name: 'Search games' });
    type(box, 'no');
    type(box, '  noah  ');
    act(() => { vi.advanceTimersByTime(100); });
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('q='))).toBe(false);
    act(() => { vi.advanceTimersByTime(200); });

    expect(await screen.findByText('No games match that search.')).toBeInTheDocument();
    const searches = fetchMock.mock.calls.filter(([url]) => String(url).includes('q='));
    expect(searches.map(([url]) => url)).toEqual(['/api/jeopardy?q=noah']);
  });

  test('a blank search reloads the whole list', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = mockApi();
    render(<JeopardyView />);
    await screen.findByRole('button', { name: /Kings review/ });
    type(screen.getByRole('searchbox', { name: 'Search games' }), '   ');
    act(() => { vi.advanceTimersByTime(300); });
    await waitFor(() => expect(listLoads(fetchMock)).toHaveLength(2));
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/jeopardy');
  });

  test('an author chosen with no matching games says so, and "Show every author" clears it', async () => {
    const fetchMock = mockApi({ 'GET /api/jeopardy': url => (String(url).includes('author=')
      ? { success: true, games: [], authors: [{ name: 'Brother Lee', games: 1 }] }
      : undefined) });
    render(<JeopardyView />);
    await screen.findByRole('button', { name: /Kings review/ });
    expect(screen.queryByRole('button', { name: 'Show every author' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox', { name: 'Author' }), { target: { value: 'Brother Lee' } });
    expect(await screen.findByText('No games match that search.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show every author' }));
    expect(await screen.findByRole('button', { name: /Kings review/ })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Author' })).toHaveValue('');
    expect(fetchMock.mock.calls.at(-1)[0]).toBe('/api/jeopardy');
  });

  test('an author picked from a game but missing from the list is still offered', async () => {
    mockApi({ 'GET /api/jeopardy': () => ({ success: true, games: [GAME], authors: [{ name: 'Someone Else', games: 2 }] }) });
    render(<JeopardyView initialGameId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Brother Lee' }));
    const picker = await screen.findByRole('combobox', { name: 'Author' });
    await waitFor(() => expect(within(picker).getAllByRole('option').map(o => o.textContent))
      .toEqual(['All authors', 'Brother Lee', 'Someone Else (2)']));
    expect(picker).toHaveValue('Brother Lee');
  });
});

describe('Bible Jeopardy — a game page', () => {
  test('a game that cannot be opened says why', async () => {
    mockApi({ 'GET /api/jeopardy/7': () => ({ success: false, error: 'That game was deleted' }) });
    render(<JeopardyView initialGameId={7} />);
    expect(await screen.findByText('That game was deleted')).toBeInTheDocument();
  });

  test('shows the board summary in the singular, who uploaded it, and when it changed', async () => {
    mockApi();
    render(<JeopardyView initialGameId={7} />);
    expect(await screen.findByText('Loading the game…')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Kings review' })).toBeInTheDocument();
    expect(screen.getByText(/^1 category · 1 clues$/)).toBeInTheDocument();
    // The uploader is the author, so they are not named twice.
    expect(screen.getByText(/^Uploaded · Oct 18, 2026 · changed Nov 2, 2026$/)).toBeInTheDocument();
  });

  test('two Daily Doubles, Final Jeopardy, and a different uploader', async () => {
    mockApi({ 'GET /api/jeopardy/7': () => ({ success: true, game: { ...DAILIES, createdByName: 'Maker', updatedAt: DAILIES.createdAt } }) });
    render(<JeopardyView initialGameId={7} />);
    expect(await screen.findByText(/2 categories · 1 clues · 2 Daily Doubles · Final Jeopardy/)).toBeInTheDocument();
    expect(screen.getByText(/^Uploaded by Maker · Oct 18, 2026$/)).toBeInTheDocument();
    expect(screen.getByText('Final Jeopardy · Wisdom')).toBeInTheDocument();
    expect(screen.queryByText(/Fear of the Lord/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show the clues and answers' }));
    expect(screen.getByText(/Fear of the Lord is its beginning\./)).toHaveTextContent('— What is wisdom?');
    fireEvent.click(screen.getByRole('button', { name: 'Hide the clues and answers' }));
    expect(screen.queryByText(/Fear of the Lord/)).not.toBeInTheDocument();
  });

  test('a game someone else uploaded offers no changes or delete', async () => {
    mockApi({ 'GET /api/jeopardy/7': () => ({ success: true, game: { ...GAME, canEdit: false } }) });
    render(<JeopardyView initialGameId={7} />);
    await screen.findByRole('heading', { name: 'Kings review' });
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rename, change the author/ })).not.toBeInTheDocument();
  });

  test('Play this game opens the classroom screen, and leaving it comes back to the game', async () => {
    mockApi();
    render(<JeopardyView initialGameId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Play this game' }));
    expect(screen.getByText('Now playing Kings review')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Leave the game' }));
    expect(screen.getByRole('heading', { name: 'Kings review' })).toBeInTheDocument();
  });

  test('"All games" goes back to the list and reloads it', async () => {
    const fetchMock = mockApi();
    render(<JeopardyView initialGameId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: '← All games' }));
    expect(await screen.findByRole('button', { name: /Kings review/ })).toBeInTheDocument();
    expect(listLoads(fetchMock).length).toBeGreaterThanOrEqual(2);
  });

  test('opening a game from the list', async () => {
    const fetchMock = mockApi();
    render(<JeopardyView />);
    fireEvent.click(await screen.findByRole('button', { name: /Kings review/ }));
    expect(await screen.findByRole('heading', { name: 'Kings review' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/jeopardy/7')).toBe(true);
  });

  test('Copy link copies the permanent link, then goes back to "Copy link"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    mockApi();
    render(<JeopardyView initialGameId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(await screen.findByRole('button', { name: 'Link copied' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/?page=bible-class&game=7`);
    act(() => { vi.advanceTimersByTime(2600); });
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
  });

  test('with no clipboard, the link is shown to copy by hand', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    mockApi();
    render(<JeopardyView initialGameId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
    const box = await screen.findByRole('textbox', { name: 'Link to this game' });
    expect(box).toHaveValue(`${window.location.origin}/?page=bible-class&game=7`);
    fireEvent.focus(box);
  });

  test('Delete asks first; saying no keeps the game', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const fetchMock = mockApi();
    render(<JeopardyView initialGameId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(confirm).toHaveBeenCalledWith('Delete "Kings review"? Its link will stop working.');
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'DELETE')).toBe(false);
    expect(screen.getByRole('heading', { name: 'Kings review' })).toBeInTheDocument();
  });

  test('a confirmed delete removes the game and returns to the list', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const fetchMock = mockApi({ 'DELETE /api/jeopardy/7': () => ({ success: true }) });
    render(<JeopardyView initialGameId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('heading', { name: 'Bible Jeopardy' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url, o]) => url === '/api/jeopardy/7' && o?.method === 'DELETE')).toBe(true);
  });

  test('a refused delete shows the reason', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockApi({ 'DELETE /api/jeopardy/7': () => ({ success: false, error: 'Only its uploader can delete it' }) });
    render(<JeopardyView initialGameId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Only its uploader can delete it')).toBeInTheDocument();
  });
});

describe('Bible Jeopardy — uploading', () => {
  test('a new game needs a name, an author and a file before anything is sent', async () => {
    const fetchMock = mockApi();
    render(<JeopardyView />);
    fireEvent.click(await screen.findByRole('button', { name: 'New game' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('New Bible Jeopardy game')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: /Download the template/ })).toHaveAttribute('download', 'Bible Jeopardy template.xlsx');
    expect(within(dialog).getByLabelText(/^Author/)).toHaveValue('');   // no one signed in to credit

    fireEvent.click(within(dialog).getByRole('button', { name: 'Save the game' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Give the game a name');

    type(within(dialog).getByLabelText(/Name of the game/), 'Psalms');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save the game' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Say who wrote the game');

    type(within(dialog).getByLabelText(/^Author/), 'Sister Ann');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save the game' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Choose the filled-in template to upload');

    // Picking a file then clearing it again still counts as no file.
    const input = within(dialog).getByLabelText(/Filled-in template/);
    fireEvent.change(input, { target: { files: [new File(['x'], 'g.xlsx')] } });
    fireEvent.change(input, { target: { files: [] } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save the game' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Choose the filled-in template to upload');

    expect(fetchMock.mock.calls.some(([, o]) => o?.method)).toBe(false);
  });

  test('a new game is sent with its name and author trimmed, then opened', async () => {
    const fetchMock = mockApi({ 'POST /api/jeopardy': () => ({ success: true, game: GAME }) });
    render(<JeopardyView user={{ id: 1, name: 'Brother Lee' }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New game' }));
    const dialog = screen.getByRole('dialog');
    type(within(dialog).getByLabelText(/Name of the game/), '  Kings review  ');
    type(within(dialog).getByLabelText(/^Author/), '  Brother Lee ');
    const file = new File(['x'], 'kings.xlsx');
    fireEvent.change(within(dialog).getByLabelText(/Filled-in template/), { target: { files: [file] } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save the game' }));

    expect(await screen.findByRole('heading', { name: 'Kings review' })).toBeInTheDocument();
    const [, opts] = fetchMock.mock.calls.find(([url, o]) => url === '/api/jeopardy' && o?.method === 'POST');
    expect(opts.body.get('title')).toBe('Kings review');
    expect(opts.body.get('author')).toBe('Brother Lee');
    expect(opts.body.get('file').name).toBe('kings.xlsx');
  });

  test('a refusal with no list of rows shows just the reason', async () => {
    mockApi({ 'POST /api/jeopardy': () => ({ success: false, error: 'The file is not a spreadsheet' }) });
    render(<JeopardyView user={{ id: 1, name: 'Maker' }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New game' }));
    const dialog = screen.getByRole('dialog');
    type(within(dialog).getByLabelText(/Name of the game/), 'X');
    fireEvent.change(within(dialog).getByLabelText(/Filled-in template/), { target: { files: [new File(['x'], 'x.txt')] } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save the game' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('The file is not a spreadsheet');
    expect(within(alert).queryByRole('list')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save the game' })).not.toBeDisabled();
  });

  test('Cancel closes the new-game dialog', async () => {
    mockApi();
    render(<JeopardyView />);
    fireEvent.click(await screen.findByRole('button', { name: 'New game' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('changing a game: no file needed, sent as a PUT, and the page shows the new name', async () => {
    const renamed = { ...GAME, title: 'Kings and Prophets', author: 'Sister Ann' };
    const fetchMock = mockApi({ 'PUT /api/jeopardy/7': () => ({ success: true, game: renamed }) });
    render(<JeopardyView initialGameId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: /Rename, change the author/ }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Change Kings review')).toBeInTheDocument();
    expect(within(dialog).queryByRole('link', { name: /Download the template/ })).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Name of the game/)).toHaveValue('Kings review');
    expect(within(dialog).getByLabelText(/^Author/)).toHaveValue('Brother Lee');
    expect(within(dialog).getByLabelText(/A corrected template \(optional\)/)).toBeInTheDocument();

    type(within(dialog).getByLabelText(/Name of the game/), 'Kings and Prophets');
    type(within(dialog).getByLabelText(/^Author/), 'Sister Ann');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('heading', { name: 'Kings and Prophets' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const [, opts] = fetchMock.mock.calls.find(([url, o]) => url === '/api/jeopardy/7' && o?.method === 'PUT');
    expect(opts.body.get('title')).toBe('Kings and Prophets');
    expect(opts.body.get('file')).toBeNull();
    // The list behind it is refreshed too.
    await waitFor(() => expect(listLoads(fetchMock)).toHaveLength(2));
  });

  test('closing the change dialog keeps the game as it was', async () => {
    mockApi();
    render(<JeopardyView initialGameId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: /Rename, change the author/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Kings review' })).toBeInTheDocument();
  });
});
