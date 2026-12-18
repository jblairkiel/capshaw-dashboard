// Memory Verses → My classes, rendered on its own: starting a class, a
// teacher's class page (rename, put away, remove), adding and removing
// students and teachers, the board's period, scoring and taking back scores,
// and what a teacher sees when the server says no.
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import Classes from '../components/memoryVerses/Classes';

const ME = { id: 7, name: 'Ann' };
const SETS = [{ id: 4, title: 'First Verses' }, { id: 5, title: 'Psalm 23' }];
const CLASS = {
  id: 9, name: 'Wednesday 3rd–5th', description: '', archived: false,
  teachers: [{ id: 7, name: 'Ann' }, { id: 8, name: 'Bob' }],
  students: [{ id: 1, directoryId: 50, name: 'Lily Bell' }, { id: 2, directoryId: null, name: 'Ava' }],
  board: [{ id: 1, name: 'Lily Bell', points: 5, verses: 2, perfect: 1 }, { id: 2, name: 'Ava', points: 0, verses: 0, perfect: 0 }],
  recent: [{ id: 70, student: 'Lily Bell', reference: 'Genesis 1:1', stars: 3, scoredOn: '2026-10-28' }],
};

function mockApi(routes = {}) {
  const calls = [];
  const fetchMock = vi.fn((url, opts = {}) => {
    const u = String(url);
    const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url: u, method, body });
    let answer;
    for (const [key, fn] of Object.entries(routes)) {
      if (u.includes(key)) { answer = fn(u, method, body); if (answer !== undefined) break; }
    }
    if (answer === undefined) {
      if (u.includes('/people')) answer = { success: true, people: [{ id: 51, name: 'Noah Reed' }], accounts: [{ id: 12, name: 'Cara Fox' }] };
      else if (/\/classes\/9\/sets\/4/.test(u)) answer = { success: true, set: { id: 4, title: 'First Verses', verses: [{ id: 41, reference: 'Genesis 1:1' }, { id: 42, reference: 'John 3:16' }] }, grid: [{ studentId: 1, verseId: 41, stars: 2 }], students: CLASS.students };
      else if (u.includes('/classes/9/scores') && method === 'POST') answer = { success: true, grid: [{ studentId: body.studentId, verseId: body.verseId, stars: body.stars }], class: CLASS };
      else if (u.includes('/classes/9')) answer = { success: true, class: CLASS };
      else if (u.endsWith('/classes') && method === 'POST') answer = { success: true, id: 9 };
      else answer = { success: true };
    }
    return Promise.resolve({ json: () => Promise.resolve(answer) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}
const sent = (calls, method, part) => calls.filter(c => c.method === method && c.url.includes(part));

function renderClasses(props = {}) {
  const handlers = { onChanged: vi.fn(), onPresent: vi.fn() };
  render(<Classes classes={[{ id: 9, name: 'Wednesday 3rd–5th', students: 2, lastScored: '2026-10-28', archived: false }]} sets={SETS} me={ME} {...handlers} {...props} />);
  return handlers;
}
async function openClass(props) {
  const handlers = renderClasses(props);
  fireEvent.click(screen.getByText('Wednesday 3rd–5th'));
  await screen.findByRole('region', { name: 'Class board' });
  return handlers;
}

beforeEach(() => { vi.spyOn(window, 'confirm').mockReturnValue(true); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the list of classes', () => {
  test('a member who teaches nothing is told how to start', () => {
    mockApi();
    render(<Classes classes={[]} sets={[]} me={ME} onChanged={vi.fn()} onPresent={vi.fn()} />);
    expect(screen.getByText(/You do not teach any classes yet/)).toBeInTheDocument();
    // A name needs three letters before Start is allowed.
    fireEvent.change(screen.getByPlaceholderText('e.g. Wednesday 3rd–5th grade'), { target: { value: 'ab' } });
    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
  });

  test('each class shows its students, when it was last scored, and whether it is put away', () => {
    mockApi();
    render(<Classes me={ME} sets={[]} onChanged={vi.fn()} onPresent={vi.fn()} classes={[
      { id: 1, name: 'Teens', students: 1, lastScored: null, archived: true },
      { id: 2, name: 'Adults', students: 3, lastScored: '2026-11-02', archived: false },
    ]} />);
    expect(screen.getByText('Teens').closest('button')).toHaveTextContent('1 student · put away');
    expect(screen.getByText('Teens').closest('button')).toHaveClass('opacity-60');
    expect(screen.getByText('Adults').closest('button')).toHaveTextContent('3 students · last scored 2026-11-02');
  });

  test('a class that cannot be started says why and stays on the list', async () => {
    mockApi({ '/classes': (u, m) => (m === 'POST' ? { success: false, error: 'That name is taken' } : undefined) });
    const { onChanged } = renderClasses();
    fireEvent.change(screen.getByPlaceholderText('e.g. Wednesday 3rd–5th grade'), { target: { value: 'Sunday Teens' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(await screen.findByText('That name is taken')).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Class board' })).not.toBeInTheDocument();
  });

  test('a server that answers with nothing useful gives a plain error', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('not json')) })));
    renderClasses();
    fireEvent.change(screen.getByPlaceholderText('e.g. Wednesday 3rd–5th grade'), { target: { value: 'Sunday Teens' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });
});

describe('a class page', () => {
  test('shows the teachers, students not in the directory, the medal board and recent scores', async () => {
    const calls = mockApi();
    await openClass();
    expect(screen.getByText(/Teachers: Ann, Bob\./)).toBeInTheDocument();
    const students = screen.getByRole('region', { name: 'Students' });
    expect(within(students).getByText('Students (2)')).toBeInTheDocument();
    expect(within(students).getByText('Ava').closest('li')).toHaveTextContent('(not in the directory)');
    expect(within(students).getByText('Lily Bell').closest('li')).not.toHaveTextContent('(not in the directory)');
    const board = screen.getByRole('region', { name: 'Class board' });
    expect(within(board).getByText(/Lily Bell/)).toHaveTextContent('🥇 Lily Bell');
    // No medal for a student with no points.
    expect(within(board).getByText(/Ava/).textContent.trim()).toBe('Ava');
    const recent = screen.getByRole('region', { name: 'Recent scores' });
    expect(recent).toHaveTextContent('★★★ Lily Bell · Genesis 1:1');
    expect(screen.getByRole('region', { name: 'Teachers' })).toHaveTextContent('Ann (you)');
    // The board starts on this quarter.
    expect(calls[0].url).toMatch(/\/classes\/9\?from=\d{4}-(01|04|07|10)-01$/);
    expect(screen.getByRole('button', { name: 'This quarter' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('switching the board to all time asks again without a start date', async () => {
    const calls = mockApi();
    await openClass();
    fireEvent.click(screen.getByRole('button', { name: 'All time' }));
    await waitFor(() => expect(calls.some(c => c.method === 'GET' && c.url.endsWith('/classes/9'))).toBe(true));
    expect(screen.getByRole('button', { name: 'All time' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('an empty class says it has no students, and scoring asks for them first', async () => {
    const empty = { ...CLASS, students: [], board: [], recent: [], teachers: [{ id: 7, name: 'Ann' }] };
    mockApi({
      '/classes/9/sets/4': () => ({ success: true, set: { id: 4, title: 'First Verses', verses: [] }, grid: [], students: [] }),
      '/classes/9': () => ({ success: true, class: empty }),
    });
    await openClass();
    expect(screen.getByText('No students yet.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Recent scores' })).not.toBeInTheDocument();
    // A lone teacher cannot remove themself.
    expect(within(screen.getByRole('region', { name: 'Teachers' })).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('Choose the set the class is learning to score its verses.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Set to score'), { target: { value: '4' } });
    expect(await screen.findByText('Add students to the class first.')).toBeInTheDocument();
  });

  test('a class that will not load shows the error', async () => {
    mockApi({ '/classes/9': () => ({ success: false, error: 'You do not teach this class' }) });
    renderClasses();
    fireEvent.click(screen.getByText('Wednesday 3rd–5th'));
    expect(await screen.findByText('You do not teach this class')).toBeInTheDocument();
  });

  test('back goes to the list of classes', async () => {
    mockApi();
    await openClass();
    fireEvent.click(screen.getByRole('button', { name: '← All my classes' }));
    expect(screen.getByPlaceholderText('e.g. Wednesday 3rd–5th grade')).toBeInTheDocument();
  });

  test('renaming saves the new name; cancel leaves it', async () => {
    const calls = mockApi();
    const { onChanged } = await openClass();
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('Class name'), { target: { value: 'Wednesday Juniors' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(sent(calls, 'PUT', '/classes/9')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('Class name'), { target: { value: 'Wednesday Juniors' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent(calls, 'PUT', '/classes/9').map(c => c.body)).toEqual([{ name: 'Wednesday Juniors' }]));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Rename' })).toBeInTheDocument();
  });

  test('a rename the server refuses keeps the form open with the reason', async () => {
    mockApi({ '/classes/9': (u, m) => (m === 'PUT' ? { success: false, error: 'Name is too short' } : undefined) });
    const { onChanged } = await openClass();
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Name is too short')).toBeInTheDocument();
    expect(screen.getByLabelText('Class name')).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });

  test('putting a class away, and bringing it back', async () => {
    const calls = mockApi({ '/classes/9': (u, m, b) => (m === 'PUT' ? { success: true, class: { ...CLASS, archived: b.archived } } : undefined) });
    const { onChanged } = await openClass();
    fireEvent.click(screen.getByRole('button', { name: 'Put away' }));
    await screen.findByText('put away');
    expect(sent(calls, 'PUT', '/classes/9')[0].body).toEqual({ archived: true });
    expect(onChanged).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Bring back' }));
    await waitFor(() => expect(sent(calls, 'PUT', '/classes/9')[1].body).toEqual({ archived: false }));
  });

  test('removing a class asks first, and nothing is sent if the teacher says no', async () => {
    const calls = mockApi();
    window.confirm.mockReturnValueOnce(false);
    const { onChanged } = await openClass();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    expect(window.confirm).toHaveBeenCalledWith('Remove "Wednesday 3rd–5th" and all its scores? This cannot be undone.');
    expect(sent(calls, 'DELETE', '/classes/9')).toEqual([]);
    expect(onChanged).not.toHaveBeenCalled();
  });

  test('removing a class on yes deletes it and goes back to the list', async () => {
    const calls = mockApi({ '/classes/9': (u, m) => (m === 'DELETE' ? { success: true, class: null } : undefined) });
    const { onChanged } = await openClass();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    await waitFor(() => expect(sent(calls, 'DELETE', '/classes/9')).toHaveLength(1));
    expect(sent(calls, 'DELETE', '/classes/9')[0].url).toMatch(/\/classes\/9$/);
    expect(await screen.findByPlaceholderText('e.g. Wednesday 3rd–5th grade')).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  test('a student typed in by name is added without a directory link', async () => {
    const calls = mockApi();
    await openClass();
    const box = screen.getByLabelText('Add a student: search the directory or type a name');
    fireEvent.change(box, { target: { value: 'G' } });
    expect(screen.queryByRole('button', { name: /^Add “/ })).not.toBeInTheDocument();
    fireEvent.change(box, { target: { value: '  Grace Hill ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add “Grace Hill”' }));
    await waitFor(() => expect(sent(calls, 'POST', '/students').map(c => c.body)).toEqual([{ name: 'Grace Hill' }]));
    expect(box).toHaveValue('');
  });

  test('a student found in the directory is added by their directory entry', async () => {
    const calls = mockApi();
    await openClass();
    fireEvent.change(screen.getByLabelText('Add a student: search the directory or type a name'), { target: { value: 'Noah' } });
    const matches = await screen.findByRole('listbox', { name: 'Matches' });
    expect(calls.some(c => c.url.includes('/people?q=Noah'))).toBe(true);
    fireEvent.click(within(matches).getByRole('option', { name: 'Noah Reed' }));
    await waitFor(() => expect(sent(calls, 'POST', '/students').map(c => c.body)).toEqual([{ directoryId: 51 }]));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  test('a teacher is added from members\' accounts, with no typed-name option', async () => {
    const calls = mockApi();
    await openClass();
    fireEvent.change(screen.getByLabelText("Add a teacher: search members' accounts"), { target: { value: 'Cara' } });
    expect(screen.queryByRole('button', { name: /^Add “Cara”/ })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('option', { name: 'Cara Fox' }));
    await waitFor(() => expect(sent(calls, 'POST', '/teachers').map(c => c.body)).toEqual([{ userId: 12 }]));
  });

  test('a failed people search just shows no matches', async () => {
    mockApi({ '/people': () => ({ success: false }) });
    await openClass();
    fireEvent.change(screen.getByLabelText("Add a teacher: search members' accounts"), { target: { value: 'Cara' } });
    await new Promise(r => setTimeout(r, 300));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  test('removing a student asks first and sends nothing on no', async () => {
    const calls = mockApi();
    await openClass();
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Ava' }));
    expect(window.confirm).toHaveBeenCalledWith('Take Ava out of the class, with their scores?');
    expect(sent(calls, 'DELETE', '/students/')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Ava' }));
    await waitFor(() => expect(sent(calls, 'DELETE', '/students/2')).toHaveLength(1));
  });

  test('a teacher can stop teaching, or remove a co-teacher', async () => {
    const calls = mockApi();
    await openClass();
    const teachers = screen.getByRole('region', { name: 'Teachers' });
    fireEvent.click(within(teachers).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(sent(calls, 'DELETE', '/teachers/8')).toHaveLength(1));
    fireEvent.click(within(teachers).getByRole('button', { name: 'Stop teaching' }));
    await waitFor(() => expect(sent(calls, 'DELETE', '/teachers/7')).toHaveLength(1));
  });

  test('a score can be taken back', async () => {
    const calls = mockApi();
    await openClass();
    fireEvent.click(screen.getByRole('button', { name: "Take back Lily Bell's score on Genesis 1:1" }));
    await waitFor(() => expect(sent(calls, 'DELETE', '/scores/70')).toHaveLength(1));
  });

  test('an action the server refuses shows its reason on the page', async () => {
    mockApi({ '/scores/70': () => ({ success: false, error: 'Too late to take that back' }) });
    await openClass();
    fireEvent.click(screen.getByRole('button', { name: "Take back Lily Bell's score on Genesis 1:1" }));
    expect(await screen.findByText('Too late to take that back')).toBeInTheDocument();
  });
});

describe('scoring a set', () => {
  test('the grid shows each student\'s best stars, and Present this set opens it', async () => {
    mockApi();
    const { onPresent } = await openClass();
    fireEvent.change(screen.getByLabelText('Set to score'), { target: { value: '4' } });
    const grid = await screen.findByRole('table', { name: 'Scores for First Verses' });
    expect(within(grid).getByRole('button', { name: 'Lily Bell, Genesis 1:1: 1 star' })).toHaveClass('text-church-gold');
    expect(within(grid).getByRole('button', { name: 'Lily Bell, Genesis 1:1: 2 stars' })).toHaveClass('text-church-gold');
    expect(within(grid).getByRole('button', { name: 'Lily Bell, Genesis 1:1: 3 stars' })).not.toHaveClass('text-church-gold');
    expect(within(grid).getByRole('button', { name: 'Lily Bell, Genesis 1:1: 1 star' })).toHaveAttribute('title', 'Needed a lot of help');
    fireEvent.click(screen.getByRole('button', { name: 'Present this set' }));
    expect(onPresent).toHaveBeenCalledWith(4);
  });

  test('a score that cannot be saved says why and keeps the grid', async () => {
    mockApi({ '/classes/9/scores': () => ({ success: false, error: 'Scores are closed' }) });
    await openClass();
    fireEvent.change(screen.getByLabelText('Set to score'), { target: { value: '4' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Ava, John 3:16: 3 stars' }));
    expect(await screen.findByText('Scores are closed')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Scores for First Verses' })).toBeInTheDocument();
  });

  test('a set that will not load for scoring shows the error', async () => {
    mockApi({ '/classes/9/sets/5': () => ({ success: false, error: 'Set not found' }) });
    await openClass();
    fireEvent.change(screen.getByLabelText('Set to score'), { target: { value: '5' } });
    expect(await screen.findByText('Set not found')).toBeInTheDocument();
  });
});
