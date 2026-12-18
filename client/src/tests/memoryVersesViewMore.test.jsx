// Memory Verses, the whole page: more of the library's filters, a member's
// own set (change, copy, remove), what each verse's progress badge says,
// the practice and scores tabs when there is nothing yet, presenting from a
// class, and what the page shows when the server cannot be reached.
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import MemoryVersesView from '../components/memoryVerses/MemoryVersesView';

const ME = { id: 7, name: 'Ann', role: 'approved' };
const META = {
  success: true,
  categories: ['Salvation', 'Christian Living'],
  difficulties: ['beginner', 'intermediate'],
  audiences: ['children', 'everyone'],
  translations: ['NASB 1995', 'KJV'],
  defaultTranslation: 'NASB 1995',
  notice: 'Scripture quotations taken from the NASB.',
};
const MINE = {
  id: 99, title: 'Our VBS verses', description: 'For VBS week', category: 'Salvation', difficulty: 'beginner', audience: 'children',
  translation: 'KJV', tags: ['vbs', 'summer'], builtIn: false, createdBy: 'Ann', canEdit: true, canRemove: true,
  verses: [
    { id: 1, reference: 'John 3:16', text: 'For God so loved the world', progress: { learned: true } },
    { id: 2, reference: 'Romans 3:23', text: 'For all have sinned', progress: { learned: false, due: false, dueOn: '2026-12-20' } },
    { id: 3, reference: 'Romans 6:23', text: 'For the wages of sin is death', progress: { learned: false, due: true } },
  ],
};
const LIST = [
  { ...MINE, verseCount: 3, learned: 0, preview: 'John 3:16' },
  { id: 5, title: 'One verse', category: 'Other', difficulty: 'odd', audience: 'everyone', translation: 'KJV', builtIn: false, createdBy: null, verseCount: 1, learned: 0, preview: 'Jn 11:35' },
];
const EMPTY_ME = { success: true };

function mockApi(routes = {}) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn((url, opts = {}) => {
    const u = String(url);
    const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url: u, method, body });
    let answer;
    for (const [key, fn] of Object.entries(routes)) {
      // A key matches its own path, and anything under it or asked of it.
      if (u.endsWith(key) || u.includes(`${key}/`) || u.includes(`${key}?`)) { answer = fn(u, method, body); if (answer !== undefined) break; }
    }
    if (answer === undefined) {
      if (u.endsWith('/meta')) answer = META;
      else if (u.endsWith('/me')) answer = EMPTY_ME;
      else if (u.endsWith('/sets/99/copy')) answer = { success: true, set: { ...MINE, id: 100, title: 'Copy of Our VBS verses' } };
      else if (/\/sets\/(99|100)$/.test(u)) answer = { success: true, set: MINE };
      else if (u.includes('/sets')) answer = { success: true, sets: LIST };
      else answer = { success: true };
    }
    return Promise.resolve({ json: () => Promise.resolve(answer) });
  }));
  return calls;
}

beforeEach(() => {
  try { localStorage.clear(); } catch { /* none */ }
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function openMine() {
  render(<MemoryVersesView user={ME} />);
  fireEvent.click(await screen.findByText('Our VBS verses', { selector: 'span' }));
  return screen.findByRole('heading', { name: 'Our VBS verses' });
}

describe('loading', () => {
  test('a page that cannot load says so', async () => {
    mockApi({ '/meta': () => ({ success: false, error: 'Memory Verses is switched off' }) });
    render(<MemoryVersesView user={ME} />);
    expect(screen.getByText('Loading Memory Verses…')).toBeInTheDocument();
    expect(await screen.findByText('Memory Verses is switched off')).toBeInTheDocument();
  });

  test('a library that cannot load says so', async () => {
    mockApi({ '/sets': u => (u.includes('?') ? { success: false, error: 'Library is down' } : undefined) });
    render(<MemoryVersesView user={ME} />);
    expect(await screen.findByText('Library is down')).toBeInTheDocument();
  });
});

describe('the library', () => {
  test('cards show who made a set, its description and verse count, and filters can be cleared', async () => {
    const calls = mockApi();
    render(<MemoryVersesView user={ME} />);
    const sets = await screen.findByRole('list', { name: 'Sets' });
    expect(screen.getByText('2 sets')).toBeInTheDocument();
    const mine = within(sets).getByText('Our VBS verses').closest('button');
    expect(mine).toHaveTextContent('For VBS week');
    expect(mine).toHaveTextContent('3 verses');
    expect(mine).toHaveTextContent('By Ann · KJV');
    const other = within(sets).getByText('One verse').closest('button');
    expect(other).toHaveTextContent('1 verse');
    expect(other).toHaveTextContent('By a member · KJV');
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Salvation' } });
    fireEvent.change(screen.getByLabelText('Translation'), { target: { value: 'KJV' } });
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'newest' } });
    fireEvent.click(screen.getByLabelText('Only sets I made'));
    // "Everyone" is not offered as an age to filter by.
    expect(within(screen.getByLabelText('Age group')).queryByRole('option', { name: 'Everyone' })).not.toBeInTheDocument();
    await waitFor(() => expect(calls.some(c => /category=Salvation/.test(c.url) && /translation=KJV/.test(c.url) && /mine=1/.test(c.url) && /sort=newest/.test(c.url))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByLabelText('Category')).toHaveValue('');
    expect(screen.getByLabelText('Only sets I made')).not.toBeChecked();
    // Clearing keeps the chosen order.
    expect(screen.getByLabelText('Sort')).toHaveValue('newest');
  });

  test('when nothing matches the member is told what to try', async () => {
    mockApi({ '/sets': u => (u.includes('?') ? { success: true, sets: [] } : undefined) });
    render(<MemoryVersesView user={ME} />);
    expect(await screen.findByText(/No sets match/)).toBeInTheDocument();
    expect(screen.getByText('0 sets')).toBeInTheDocument();
  });
});

describe('a set the member made', () => {
  test('shows its description, tags, who made it and each verse\'s progress, without the NASB notice', async () => {
    mockApi();
    await openMine();
    expect(screen.getByText('For VBS week')).toBeInTheDocument();
    expect(screen.getByText('Made by Ann · KJV · vbs, summer')).toBeInTheDocument();
    const verses = screen.getByRole('list', { name: 'Verses' });
    expect(within(verses).getByText('John 3:16').closest('li')).toHaveTextContent('Learned');
    expect(within(verses).getByText('Romans 3:23').closest('li')).toHaveTextContent('Next on 2026-12-20');
    expect(within(verses).getByText('Romans 6:23').closest('li')).toHaveTextContent('Due today');
    expect(screen.getByLabelText('1 of 3 learned')).toBeInTheDocument();
    // The notice under the set is only for the default translation; the page's own footer still has it.
    expect(screen.getAllByText('Scripture quotations taken from the NASB.')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '← The library' }));
    expect(await screen.findByRole('list', { name: 'Sets' })).toBeInTheDocument();
  });

  test('Change opens the editor filled in, and saving goes back to the set', async () => {
    const calls = mockApi();
    await openMine();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    const dialog = screen.getByRole('dialog', { name: 'Change "Our VBS verses"' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(calls.some(c => c.method === 'PUT' && c.url.endsWith('/sets/99'))).toBe(true));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByRole('heading', { name: 'Our VBS verses' })).toBeInTheDocument();
  });

  test('the editor can be closed without saving', async () => {
    mockApi();
    await openMine();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('Make a copy makes one and opens it to change', async () => {
    const calls = mockApi();
    await openMine();
    fireEvent.click(screen.getByRole('button', { name: 'Make a copy' }));
    expect(await screen.findByRole('dialog', { name: 'Change "Copy of Our VBS verses"' })).toBeInTheDocument();
    expect(calls.filter(c => c.method === 'POST' && c.url.endsWith('/sets/99/copy'))).toHaveLength(1);
  });

  test('a copy that fails says why', async () => {
    mockApi({ '/copy': () => ({ success: false, error: 'Could not copy' }) });
    await openMine();
    fireEvent.click(screen.getByRole('button', { name: 'Make a copy' }));
    expect(await screen.findByText('Could not copy')).toBeInTheDocument();
  });

  test('Remove asks first, then removes it and goes back to the library', async () => {
    const calls = mockApi();
    await openMine();
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(calls.some(c => c.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(window.confirm).toHaveBeenLastCalledWith('Remove "Our VBS verses" from the library? Everybody\'s practice on it goes too.');
    expect(await screen.findByRole('list', { name: 'Sets' })).toBeInTheDocument();
    expect(calls.filter(c => c.method === 'DELETE' && c.url.endsWith('/sets/99'))).toHaveLength(1);
  });

  test('a removal the server refuses says why', async () => {
    mockApi({ '/sets/99': (u, m) => (m === 'DELETE' ? { success: false, error: 'Not yours to remove' } : undefined) });
    await openMine();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Not yours to remove')).toBeInTheDocument();
  });

  test('a set that will not open says why', async () => {
    mockApi({ '/sets/99': () => ({ success: false, error: 'That set is gone' }) });
    render(<MemoryVersesView user={ME} />);
    fireEvent.click(await screen.findByText('Our VBS verses', { selector: 'span' }));
    expect(await screen.findByText('That set is gone')).toBeInTheDocument();
  });

  test('closing practice goes back to the set', async () => {
    mockApi();
    await openMine();
    fireEvent.click(screen.getByRole('button', { name: 'Practise' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to the set' }));
    expect(await screen.findByRole('heading', { name: 'Our VBS verses' })).toBeInTheDocument();
  });
});

describe('my practice and my scores', () => {
  test('with nothing practised yet: no streak nudge, nothing due, and no scores', async () => {
    mockApi();
    render(<MemoryVersesView user={ME} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'My practice' }));
    expect(screen.getByText(/Nothing due/)).toBeInTheDocument();
    expect(screen.queryByText(/streak going/)).not.toBeInTheDocument();
    expect(screen.queryByText('Sets you are learning')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'My scores' }));
    expect(screen.getByText(/No class scores yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'My classes' }));
    expect(screen.getByText(/You do not teach any classes yet/)).toBeInTheDocument();
  });

  test('due verses from one set are grouped, and Open goes to that set', async () => {
    mockApi({
      '/me': () => ({
        success: true,
        practice: {
          learned: 0, streak: 2, practisedToday: true, sets: [{ id: 99, title: 'Our VBS verses', learned: 1, verseCount: 3 }],
          due: [{ verseId: 2, reference: 'Romans 3:23', setId: 99, setTitle: 'Our VBS verses' }, { verseId: 3, reference: 'Romans 6:23', setId: 99, setTitle: 'Our VBS verses' }],
        },
      }),
    });
    render(<MemoryVersesView user={ME} />);
    const tab = await screen.findByRole('tab', { name: /My practice/ });
    expect(tab).toHaveTextContent('2');
    fireEvent.click(tab);
    // Practised today already, so no nudge about the streak.
    expect(screen.queryByText(/streak going/)).not.toBeInTheDocument();
    const due = screen.getByText('Due for review').closest('section');
    expect(within(due).getAllByRole('listitem')).toHaveLength(1);
    expect(due).toHaveTextContent('Our VBS verses · Romans 3:23, Romans 6:23');
    fireEvent.click(within(due).getByRole('button', { name: 'Open' }));
    expect(await screen.findByRole('heading', { name: 'Our VBS verses' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true');
  });

  test('a set being learned opens from the list', async () => {
    mockApi({ '/me': () => ({ success: true, practice: { sets: [{ id: 99, title: 'Our VBS verses', learned: 1, verseCount: 3 }] } }) });
    render(<MemoryVersesView user={ME} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'My practice' }));
    const learning = screen.getByText('Sets you are learning').closest('section');
    expect(learning).toHaveTextContent('1 of 3 learned');
    fireEvent.click(within(learning).getByRole('button'));
    expect(await screen.findByRole('heading', { name: 'Our VBS verses' })).toBeInTheDocument();
  });

  test('a member\'s own scores are headed by the class alone', async () => {
    mockApi({
      '/me': () => ({
        success: true,
        scores: [{ classId: 9, className: 'Adult class', student: 'Ann', self: true, points: 1, verses: 1, perfect: 0, scores: [{ reference: 'John 3:16', stars: 1, scoredOn: '2026-11-01' }] }],
      }),
    });
    render(<MemoryVersesView user={ME} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'My scores' }));
    const region = screen.getByRole('region', { name: 'Ann in Adult class' });
    expect(within(region).getByRole('heading')).toHaveTextContent(/^Adult class$/);
    expect(region).toHaveTextContent('1 point · 1 verse · 0 word-perfect');
    expect(region).toHaveTextContent('★☆☆ John 3:16');
  });
});

describe('presenting from a class', () => {
  const CLASS = { id: 9, name: 'Teens', archived: false, teachers: [{ id: 7, name: 'Ann' }], students: [], board: [], recent: [] };
  const withClass = extra => mockApi({
    '/me': () => ({ success: true, classes: [{ id: 9, name: 'Teens', students: 0 }] }),
    '/classes/9/sets': () => ({ success: true, set: { id: 99, title: 'Our VBS verses', verses: [] }, grid: [], students: [] }),
    '/classes/9': () => ({ success: true, class: CLASS }),
    ...extra,
  });

  test('Present this set loads the set and opens Present mode', async () => {
    withClass();
    render(<MemoryVersesView user={ME} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'My classes' }));
    fireEvent.click(await screen.findByText('Teens'));
    await screen.findByRole('region', { name: 'Class board' });
    await waitFor(() => expect(within(screen.getByLabelText('Set to score')).getAllByRole('option')).toHaveLength(3));
    fireEvent.change(screen.getByLabelText('Set to score'), { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Present this set' }));
    expect(await screen.findByRole('dialog', { name: 'Present: Our VBS verses' })).toBeInTheDocument();
  });

  test('a set that cannot be loaded for presenting shows the error', async () => {
    withClass({ '/sets/99': (u) => (u.endsWith('/api/memory-verses/sets/99') ? { success: false, error: 'Cannot present that' } : undefined) });
    render(<MemoryVersesView user={ME} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'My classes' }));
    fireEvent.click(await screen.findByText('Teens'));
    await screen.findByRole('region', { name: 'Class board' });
    await waitFor(() => expect(within(screen.getByLabelText('Set to score')).getAllByRole('option')).toHaveLength(3));
    fireEvent.change(screen.getByLabelText('Set to score'), { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Present this set' }));
    // The page says why; the class stays open and no Present screen opens.
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot present that');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Class board' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
