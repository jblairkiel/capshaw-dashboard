import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import WorkSchoolEditor from '../components/WorkSchoolEditor';
import FindByWork from '../components/FindByWork';
import WorkCategoryManager from '../components/WorkCategoryManager';
import DirectoryView from '../components/DirectoryView';
import { displayLine, gradeLabel, EMPTY_WORK } from '../lib/work';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

// ─── The line ────────────────────────────────────────────────────────────────

describe('displayLine', () => {
  const line = w => displayLine({ ...EMPTY_WORK, ...w });

  test('matches the server for each kind of person', () => {
    expect(line({ occupation_title: 'Registered Nurse', employer: 'Crestwood' })).toBe('Registered Nurse · Crestwood');
    expect(line({ occupation_title: 'Electrical Engineer', retired: true })).toBe('(Retired) Electrical Engineer');
    expect(line({ stay_at_home: true })).toBe('(Stay at home)');
    expect(line({ student_level: 'k12', grade: '8' })).toBe('Student · 8th grade');
    expect(line({ student_level: 'college', major_title: 'Nursing', school: 'UAH' })).toBe('Student · Nursing major · UAH');
    expect(line({ occupation_title: 'Pharmacist', second_title: 'Cattle Farmer' })).toBe('Pharmacist · also Cattle Farmer');
    expect(line({})).toBe('');
  });

  test('grade names', () => {
    expect(['PK', 'K', '1', '3', '12'].map(gradeLabel)).toEqual(['Pre-K', 'Kindergarten', '1st grade', '3rd grade', '12th grade']);
  });
});

// ─── The form ────────────────────────────────────────────────────────────────

describe('WorkSchoolEditor', () => {
  const PERSON = { id: 7, name: 'Ray Harris', work: { ...EMPTY_WORK } };

  function mockApi() {
    const fetchMock = vi.fn((url, opts = {}) => {
      if (url.startsWith('/api/work/titles')) {
        return respond({ success: true, results: [
          { title: 'Registered Nurse', code: '29-1141.00', occupation: 'Registered Nurses', field: 'Healthcare' },
        ] });
      }
      if (opts.method === 'PUT') {
        const work = JSON.parse(opts.body);
        return respond({ success: true, person: { ...PERSON, work }, line: displayLine(work) });
      }
      return respond({ success: false });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  test('Retired and Stay at home are one or the other', () => {
    mockApi();
    render(<WorkSchoolEditor person={PERSON} />);
    const retired = screen.getByLabelText('Retired');
    const home    = screen.getByLabelText('Stay at home');
    fireEvent.click(retired);
    expect(retired).toBeChecked();
    fireEvent.click(home);
    expect(home).toBeChecked();
    expect(retired).not.toBeChecked();
    expect(screen.getByTestId('work-preview')).toHaveTextContent('(Stay at home)');
    expect(screen.getByText('Prior occupation')).toBeInTheDocument();
  });

  test('picks a suggestion, previews the line and saves the code', async () => {
    const fetchMock = mockApi();
    const onSaved = vi.fn();
    render(<WorkSchoolEditor person={PERSON} onSaved={onSaved} />);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'rn' } });
    fireEvent.mouseDown(await screen.findByText('Registered Nurse'));
    fireEvent.click(screen.getByLabelText('Retired'));
    expect(screen.getByTestId('work-preview')).toHaveTextContent('(Retired) Registered Nurse');

    fireEvent.click(screen.getByRole('button', { name: 'Save work & school' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const put = fetchMock.mock.calls.find(([, o]) => o?.method === 'PUT');
    expect(put[0]).toBe('/api/profile/person/7/work');
    expect(JSON.parse(put[1].body)).toMatchObject({ occupation_title: 'Registered Nurse', occupation_code: '29-1141.00', retired: true });
  });

  test('a K-12 student gets a grade and the school switch', () => {
    mockApi();
    render(<WorkSchoolEditor person={PERSON} />);
    fireEvent.click(screen.getByLabelText('Currently a student'));
    fireEvent.click(screen.getByRole('radio', { name: 'K-12' }));
    fireEvent.change(screen.getByLabelText('Grade'), { target: { value: '8' } });
    expect(screen.getByLabelText('Show the school name to other families')).not.toBeChecked();
    expect(screen.getByTestId('work-preview')).toHaveTextContent('Student · 8th grade');
  });

  test('read-only for an account still being confirmed', () => {
    mockApi();
    render(<WorkSchoolEditor person={PERSON} disabled />);
    expect(screen.getByRole('combobox')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save work & school' })).not.toBeInTheDocument();
  });
});

// ─── Find by work ────────────────────────────────────────────────────────────

const FIELDS = {
  success: true, filled: 3, total: 40, unmatched: 0,
  fields: [{ id: '29', name: 'Healthcare', count: 2 }, { id: '47', name: 'Construction & Trades', count: 0 }],
  students: { k12: 1, college: 0, graduate: 0, trade: 0 },
  sources: { onet: { release: '31.0' } },
};
const FOUND = {
  success: true, title: 'Registered Nurses',
  bands: [
    { id: 'same', label: 'Same work', people: [{ id: 1, name: 'Ray Harris', line: 'Registered Nurse', cell: '(256) 555-0101', email: '' }] },
    { id: 'group', label: 'Same line of work', people: [{ id: 2, name: 'Jo Harris', line: '(Retired) Pharmacist', cell: '', email: 'jo@example.com' }] },
    { id: 'related', label: 'Related fields', people: [] },
  ],
};

function mockFind() {
  const fetchMock = vi.fn(url => {
    if (url.startsWith('/api/work/fields')) return respond(FIELDS);
    if (url.startsWith('/api/work/find'))   return respond(FOUND);
    return respond({ success: false });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('FindByWork', () => {
  test('lists the fields with counts and how many have filled it in', async () => {
    mockFind();
    const onQuery = vi.fn();
    render(<FindByWork query={{}} onQuery={onQuery} />);
    expect(await screen.findByText('3 of 40 people have added their work or school.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Healthcare/ }));
    expect(onQuery).toHaveBeenCalledWith({ field: '29', label: 'Healthcare' });
    expect(screen.getByRole('button', { name: /Construction/ })).toBeDisabled();
    expect(screen.getByText(/O\*NET 31.0/)).toBeInTheDocument();
  });

  test('shows the bands that have people, nearest first', async () => {
    const fetchMock = mockFind();
    render(<FindByWork query={{ code: '29-1141.00' }} onQuery={() => {}} />);
    const same = await screen.findByRole('region', { name: 'Same work' });
    expect(within(same).getByText('Ray Harris')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Same line of work' })).toHaveTextContent('(Retired) Pharmacist');
    expect(screen.queryByRole('region', { name: 'Related fields' })).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/work/find?code=29-1141.00', expect.anything());
  });

  test('the chips narrow the search', async () => {
    const fetchMock = mockFind();
    render(<FindByWork query={{ q: 'nurse' }} onQuery={() => {}} />);
    await screen.findByText('Ray Harris');
    fireEvent.click(screen.getByLabelText('Include retired'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/work/find?q=nurse&retired=0', expect.anything()));
    fireEvent.click(screen.getByRole('button', { name: 'Students' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/work/find?q=nurse&status=student&retired=0', expect.anything()));
  });

  test('Clear filters shows once something narrows the list, and puts all of it back', async () => {
    const fetchMock = mockFind();
    const onQuery = vi.fn();
    const { rerender } = render(<FindByWork query={{}} onQuery={onQuery} />);
    await screen.findByText(/3 of 40/);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();

    rerender(<FindByWork query={{ q: 'nurse' }} onQuery={onQuery} />);
    await screen.findByText('Ray Harris');
    fireEvent.click(screen.getByRole('button', { name: 'Students' }));
    fireEvent.click(screen.getByLabelText('Include retired'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/work/find?q=nurse&status=student&retired=0', expect.anything()));

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onQuery).toHaveBeenLastCalledWith({});
    expect(screen.getByRole('button', { name: 'Everyone' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Include retired')).toBeChecked();
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });

  test('a status chip alone is a filter too', async () => {
    mockFind();
    render(<FindByWork query={{}} onQuery={() => {}} />);
    await screen.findByText(/3 of 40/);
    fireEvent.click(screen.getByRole('button', { name: 'Retired' }));
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
  });

  test('the results have a way back to the list of fields', async () => {
    mockFind();
    const onQuery = vi.fn();
    render(<FindByWork query={{ field: '29', label: 'Healthcare' }} onQuery={onQuery} />);
    fireEvent.click(await screen.findByRole('button', { name: /Back to the list of fields/ }));
    expect(onQuery).toHaveBeenCalledWith({});
  });

  test('only the directory keeper gets the download, and it follows the filters', async () => {
    mockFind();
    const { rerender } = render(<FindByWork query={{}} onQuery={() => {}} />);
    await screen.findByText(/3 of 40/);
    expect(screen.queryByRole('link', { name: /Download/ })).not.toBeInTheDocument();

    rerender(<FindByWork query={{}} onQuery={() => {}} canKeep />);
    expect(screen.getByRole('link', { name: /Download members by field/ })).toHaveAttribute('href', '/api/work/export');

    rerender(<FindByWork query={{ field: '29', label: 'Healthcare' }} onQuery={() => {}} canKeep />);
    await screen.findByText('Ray Harris');
    fireEvent.click(screen.getByLabelText('Include retired'));
    expect(screen.getByRole('link', { name: /Download this list/ })).toHaveAttribute('href', '/api/work/export?field=29&retired=0');
  });

  test('only the directory keeper gets the typed-titles tools', async () => {
    mockFind();
    const { rerender } = render(<FindByWork query={{}} onQuery={() => {}} />);
    await screen.findByText(/3 of 40/);
    expect(screen.queryByText('Typed titles')).not.toBeInTheDocument();
    rerender(<FindByWork query={{}} onQuery={() => {}} canKeep />);
    expect(screen.getByText('Typed titles')).toBeInTheDocument();
  });
});

// ─── On the directory ────────────────────────────────────────────────────────

describe('the directory card line', () => {
  test('shows under the name, and tapping it finds others in that work', async () => {
    const fetchMock = vi.fn(url => {
      if (url.startsWith('/api/work/directory')) {
        return respond({ success: true, filled: 1, total: 1, lines: { 1: { line: 'Registered Nurse · Crestwood', code: '29-1141.00', field: '29' } } });
      }
      if (url.startsWith('/api/work/fields')) return respond(FIELDS);
      if (url.startsWith('/api/work/find'))   return respond(FOUND);
      return respond({ success: true, rows: [{ id: 1, name: 'Ray Harris', address: '1 Oak St', zip: '35749', phone: '', cell: '', email: '', notes: '', photo: '' }] });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<DirectoryView />);

    fireEvent.click(await screen.findByRole('button', { name: 'Registered Nurse · Crestwood' }));
    expect(await screen.findByRole('tab', { name: 'Find by work', selected: true })).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/work/find?code=29-1141.00', expect.anything()));
  });

  test('the directory search matches work too', async () => {
    vi.stubGlobal('fetch', vi.fn(url => (url.startsWith('/api/work/directory')
      ? respond({ success: true, filled: 1, total: 2, lines: { 1: { line: 'Electrician', code: '47-2111.00' } } })
      : respond({ success: true, rows: [
        { id: 1, name: 'Ray Harris', address: '1 Oak St', zip: '1', notes: '', photo: '' },
        { id: 2, name: 'Tom Nelson', address: '2 Elm St', zip: '2', notes: '', photo: '' },
      ] }))));
    render(<DirectoryView />);
    await screen.findByText('Electrician');
    fireEvent.change(screen.getByPlaceholderText(/Search name/), { target: { value: 'electric' } });
    expect(screen.getByText('Ray Harris')).toBeInTheDocument();
    expect(screen.queryByText('Tom Nelson')).not.toBeInTheDocument();
  });
});

// ─── Categories ──────────────────────────────────────────────────────────────

const CATEGORIES = [
  { id: '29', name: 'Healthcare', custom: false },
  { id: 'c1', name: 'Homeschool Co-op', custom: true },
];

describe('picking a category', () => {
  const PERSON = { id: 7, name: 'Ray Harris', work: { ...EMPTY_WORK, occupation_title: 'Registered Nurse', occupation_code: '29-1141.00' } };

  test('starts automatic, adds a new one after "Did you mean", and saves it', async () => {
    let list = [...CATEGORIES];
    const fetchMock = vi.fn((url, opts = {}) => {
      if (url === '/api/work/categories' && opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        if (!body.force) return respond({ success: true, similar: { id: '29', name: 'Healthcare' }, categories: list });
        list = [...list, { id: 'c2', name: body.name, custom: true }];
        return respond({ success: true, category: { id: 'c2', name: body.name, custom: true }, existing: false, categories: list });
      }
      if (url === '/api/work/categories') return respond({ success: true, categories: list });
      if (opts.method === 'PUT') {
        const work = JSON.parse(opts.body);
        return respond({ success: true, person: { ...PERSON, work } });
      }
      return respond({ success: false });
    });
    vi.stubGlobal('fetch', fetchMock);
    const onSaved = vi.fn();
    render(<WorkSchoolEditor person={PERSON} onSaved={onSaved} />);

    const picker = await screen.findByLabelText('Category');
    expect(within(picker).getByRole('option', { name: 'Automatic: Healthcare' })).toBeInTheDocument();
    expect(within(picker).getByRole('option', { name: 'Homeschool Co-op' })).toBeInTheDocument();

    fireEvent.change(picker, { target: { value: '__new__' } });
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Helthcare' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/Did you mean “Healthcare”/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add “Helthcare” anyway' }));
    await waitFor(() => expect(screen.getByLabelText('Category')).toHaveValue('c2'));

    fireEvent.click(screen.getByRole('button', { name: 'Save work & school' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const put = fetchMock.mock.calls.find(([, o]) => o?.method === 'PUT');
    expect(JSON.parse(put[1].body)).toMatchObject({ occupation_title: 'Registered Nurse', occupation_category: 'c2' });
  });

  test('"Did you mean" can pick the one already there', async () => {
    vi.stubGlobal('fetch', vi.fn((url, opts = {}) => (opts.method === 'POST'
      ? respond({ success: true, similar: { id: '29', name: 'Healthcare' }, categories: CATEGORIES })
      : respond({ success: true, categories: CATEGORIES }))));
    render(<WorkSchoolEditor person={PERSON} />);
    fireEvent.change(await screen.findByLabelText('Category'), { target: { value: '__new__' } });
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Helthcare' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use “Healthcare”' }));
    expect(screen.getByLabelText('Category')).toHaveValue('29');
  });
});

describe('the keeper\'s Categories card', () => {
  const BOARD = {
    success: true,
    categories: [
      { id: '29', name: 'Healthcare', custom: false, count: 0, occupations: [] },
      { id: 'c1', name: 'Homeschool Co-op', custom: true, created_by: 'Ray Harris', count: 0, occupations: [] },
    ],
    none: [{ directory_id: 5, name: 'Pat Nolan', slot: 'first', title: 'Lineman', by_hand: false, automatic: '' }],
  };

  test('ticks an occupation and moves it to a category', async () => {
    const fetchMock = vi.fn((url, opts = {}) => {
      if (url === '/api/work/categories/move') {
        return respond({ ...BOARD, moved: 1, none: [], categories: [BOARD.categories[0], { ...BOARD.categories[1], count: 1, occupations: [{ ...BOARD.none[0], by_hand: true }] }] });
      }
      if (url === '/api/work/categories/board') return respond(BOARD);
      return respond({ success: false, opts });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<WorkCategoryManager />);
    fireEvent.click(screen.getByRole('button', { name: /^Categories/ }));

    fireEvent.click(await screen.findByLabelText('Pat Nolan: Lineman'));
    expect(screen.getByText('1 ticked')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Move to'), { target: { value: 'c1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));

    expect(await screen.findByText('Moved 1 occupation.')).toBeInTheDocument();
    const move = fetchMock.mock.calls.find(([u]) => u === '/api/work/categories/move');
    expect(JSON.parse(move[1].body)).toEqual({ items: [{ directory_id: 5, slot: 'first' }], category: 'c1' });
    expect(screen.getByText('0 ticked')).toBeInTheDocument();
  });

  test('a member\'s category can be merged; a built-in field cannot', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond(BOARD)));
    render(<WorkCategoryManager />);
    fireEvent.click(screen.getByRole('button', { name: /^Categories/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Homeschool Co-op/ }));
    expect(screen.getByText(/Added by a member: Ray Harris/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Merge' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove category' })).toBeInTheDocument();
    // Healthcare has nobody in it and is built in, so it is not listed.
    expect(screen.queryByRole('button', { name: /^Healthcare/ })).not.toBeInTheDocument();
  });
});
