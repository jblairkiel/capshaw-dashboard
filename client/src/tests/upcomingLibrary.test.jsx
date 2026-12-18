// Song Tracker → the song library, rendered on its own: every song with how
// often it has been sung, searching, and — for whoever keeps the songs —
// correcting a song or merging a duplicate into the one it repeats.
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import LibraryView from '../components/upcoming/LibraryView';

const SONGS = [
  { id: 1, title: 'Amazing Grace', hymnal: 'Praise for the Lord', number: '123', timesSung: 4, source: 'tracker' },
  { id: 2, title: 'Amazing Grace!', hymnal: '', number: '', timesSung: 0, source: 'portal' },
  { id: 3, title: 'Abide With Me', hymnal: '', number: '40', timesSung: 1 },
];

function mockApi({ canManage = true, songs = SONGS, write } = {}) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn((url, opts = {}) => {
    const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url, method, body });
    const answer = method === 'GET'
      ? { success: true, canManage, songs: typeof songs === 'function' ? songs(url) : songs }
      : (write?.(url, method, body) || { success: true });
    return Promise.resolve({ json: () => Promise.resolve(answer) });
  }));
  return calls;
}
const row = title => screen.getByText(title, { selector: 'span' }).closest('li');

beforeEach(() => { vi.spyOn(window, 'confirm').mockReturnValue(true); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the song library', () => {
  test('lists every song with its hymnal, how often it is sung, and songs added here', async () => {
    mockApi({ canManage: false });
    render(<LibraryView />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByText('3 songs')).toBeInTheDocument();
    expect(row('Amazing Grace')).toHaveTextContent('Praise for the Lord 123');
    expect(row('Amazing Grace')).toHaveTextContent('sung 4×');
    expect(row('Amazing Grace!')).toHaveTextContent('added here');
    expect(row('Amazing Grace!')).toHaveTextContent('not sung yet');
    expect(row('Abide With Me')).toHaveTextContent('40');
    // Members who do not keep the songs cannot change them.
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });

  test('a full page of 200 says there are more', async () => {
    mockApi({ songs: Array.from({ length: 200 }, (_, i) => ({ id: i + 1, title: `Song ${i + 1}`, hymnal: '', number: '' })) });
    render(<LibraryView />);
    expect(await screen.findByText('200+ songs')).toBeInTheDocument();
  });

  test('searching asks the server with the words typed', async () => {
    const calls = mockApi({ songs: url => (url.includes('q=abide') ? [SONGS[2]] : SONGS) });
    render(<LibraryView />);
    await screen.findByText('3 songs');
    fireEvent.change(screen.getByLabelText('Search the library'), { target: { value: ' abide ' } });
    expect(await screen.findByText('1 songs')).toBeInTheDocument();
    expect(calls.at(-1).url).toBe('/api/songs/library?q=abide&limit=200');
  });

  test('a library that cannot be read stays as it was', async () => {
    let fail = false;
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.resolve(fail ? { success: false } : { success: true, canManage: false, songs: SONGS }) })));
    const { rerender } = render(<LibraryView version={0} />);
    await screen.findByText('3 songs');
    fail = true;
    rerender(<LibraryView version={1} />);
    await new Promise(r => setTimeout(r, 300));
    expect(screen.getByText('3 songs')).toBeInTheDocument();
  });
});

describe('keeping the songs', () => {
  test('correcting a song saves its title, hymnal and number', async () => {
    const calls = mockApi();
    render(<LibraryView />);
    await screen.findByText('3 songs');
    fireEvent.click(within(row('Abide With Me')).getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Abide with Me' } });
    fireEvent.change(screen.getByLabelText('Hymnal'), { target: { value: 'Praise for the Lord' } });
    fireEvent.change(screen.getByLabelText('Number'), { target: { value: '41' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.filter(c => c.method === 'PUT')).toEqual([
      { url: '/api/songs/library/3', method: 'PUT', body: { title: 'Abide with Me', hymnal: 'Praise for the Lord', number: '41' } },
    ]));
    await waitFor(() => expect(screen.queryByLabelText('Title')).not.toBeInTheDocument());
  });

  test('Cancel puts back what was there', async () => {
    const calls = mockApi();
    render(<LibraryView />);
    await screen.findByText('3 songs');
    fireEvent.click(within(row('Abide With Me')).getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Something else' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Abide With Me')).toBeInTheDocument();
    fireEvent.click(within(row('Abide With Me')).getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Title')).toHaveValue('Abide With Me');
    expect(calls.some(c => c.method !== 'GET')).toBe(false);
  });

  test('a correction the server refuses shows why and stays open', async () => {
    mockApi({ write: () => ({ success: false, error: 'That title is taken' }) });
    render(<LibraryView />);
    await screen.findByText('3 songs');
    fireEvent.click(within(row('Abide With Me')).getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('That title is taken')).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toBeInTheDocument();
  });

  test('a duplicate is merged into the song it repeats, after a warning', async () => {
    const calls = mockApi();
    render(<LibraryView />);
    await screen.findByText('3 songs');
    fireEvent.click(within(row('Amazing Grace!')).getByRole('button', { name: 'Edit' }));
    const into = screen.getByLabelText('Merge into');
    // A song is not offered as a duplicate of itself; numbers help tell them apart.
    expect([...into.options].map(o => o.textContent)).toEqual(['choose the song it repeats…', 'Amazing Grace (123)', 'Abide With Me (40)']);
    expect(screen.getByRole('button', { name: 'Merge' })).toBeDisabled();
    fireEvent.change(into, { target: { value: '1' } });
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    expect(window.confirm).toHaveBeenCalledWith('Merge "Amazing Grace!" into "Amazing Grace"? Every service and request with it will have "Amazing Grace" instead.');
    expect(calls.some(c => c.method === 'POST')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(calls.filter(c => c.method === 'POST')).toEqual([
      { url: '/api/songs/library/2/merge', method: 'POST', body: { into: 1 } },
    ]));
  });
});
