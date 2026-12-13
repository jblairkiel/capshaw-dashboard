import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import WorkSchoolEditor from '../components/WorkSchoolEditor';
import { EMPTY_WORK, displayLine } from '../lib/work';

// One person's Work & School form: second occupation, categories, students,
// saving and its errors. The first steps are in workSchool.test.jsx.

afterEach(() => { vi.unstubAllGlobals(); });

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

const CATEGORIES = [
  { id: '29', name: 'Healthcare', custom: false },
  { id: '45', name: 'Farming', custom: false },
  { id: 'c1', name: 'Homeschool Co-op', custom: true },
];
const TITLES = {
  occupation: [
    { title: 'Registered Nurse', code: '29-1141.00', occupation: 'Registered Nurses', field: 'Healthcare' },
    { title: 'Nurse Practitioner', code: '29-1171.00', occupation: 'Nurse Practitioners', field: 'Healthcare' },
    { title: 'Cattle Farmer', code: '45-1011.00', occupation: 'Farmers', field: 'Farming' },
  ],
  major: [{ title: 'Nursing', code: '51.3801', family: 'Health' }],
};

const person = (work = {}) => ({ id: 7, name: 'Ray Harris', work: { ...EMPTY_WORK, ...work } });

function mockApi({ categories = { success: true, categories: CATEGORIES }, save } = {}) {
  const fetchMock = vi.fn((url, opts = {}) => {
    if (url === '/api/work/categories') return respond(categories);
    if (url.startsWith('/api/work/titles')) {
      const kind = new URL(url, 'http://x').searchParams.get('kind');
      return respond({ success: true, results: TITLES[kind] });
    }
    if (opts.method === 'PUT') {
      if (save) return typeof save === 'function' ? save() : respond(save);
      const work = JSON.parse(opts.body);
      return respond({ success: true, person: { ...person(), work }, line: displayLine(work) });
    }
    return respond({ success: false });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const putBody = fetchMock => JSON.parse(fetchMock.mock.calls.find(([, o]) => o?.method === 'PUT')[1].body);
const jobBox = () => screen.getByPlaceholderText(/e.g. Registered Nurse/);
const saveButton = () => screen.getByRole('button', { name: /Save work & school|Saving…/ });

async function pick(combobox, typed, title) {
  fireEvent.change(combobox, { target: { value: typed } });
  fireEvent.mouseDown(await screen.findByText(title, { selector: 'span' }));
}

describe('WorkSchoolEditor', () => {
  test('a fresh form says "Nothing yet" and cannot be saved until something changes', () => {
    mockApi();
    render(<WorkSchoolEditor person={{ id: 7, name: 'Ray Harris' }} />);
    expect(screen.getByTestId('work-preview')).toHaveTextContent('Nothing yet');
    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('form', { name: 'Work and school for Ray Harris' })).toBeInTheDocument();
  });

  test('shows the employer box once there is a job, and calls it "Where" for someone retired', async () => {
    mockApi();
    render(<WorkSchoolEditor person={person({ occupation_title: 'Registered Nurse', occupation_code: '29-1141.00' })} />);
    expect(screen.getByText('Employer (optional)')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Retired'));
    expect(screen.getByText('Where (optional)')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('e.g. Huntsville Hospital'), { target: { value: 'Crestwood' } });
    expect(screen.getByTestId('work-preview')).toHaveTextContent('(Retired) Registered Nurse');
    // Unticking Retired leaves Stay at home off.
    fireEvent.click(screen.getByLabelText('Retired'));
    expect(screen.getByLabelText('Stay at home')).not.toBeChecked();
    fireEvent.click(screen.getByLabelText('Stay at home'));
    fireEvent.click(screen.getByLabelText('Stay at home'));
    expect(screen.getByLabelText('Retired')).not.toBeChecked();
    await screen.findByLabelText('Category');
  });

  test('a stay-at-home parent is told the occupation is optional', () => {
    mockApi();
    render(<WorkSchoolEditor person={person({ stay_at_home: true })} />);
    expect(screen.getByRole('combobox')).toHaveAttribute('placeholder', 'Optional');
    expect(screen.queryByText('Employer (optional)')).not.toBeInTheDocument();
  });

  test('picking a different job sends its category back to automatic', async () => {
    const fetchMock = mockApi();
    render(<WorkSchoolEditor person={person({ occupation_title: 'Registered Nurse', occupation_code: '29-1141.00', occupation_category: 'c1' })} />);
    expect(await screen.findByLabelText('Category')).toHaveValue('c1');

    // Typing alone keeps the category the member chose...
    fireEvent.change(jobBox(), { target: { value: 'Registered Nurse (ICU)' } });
    expect(screen.getByLabelText('Category')).toHaveValue('c1');
    // ...but typing clears the job's code, so picking even the SAME job again
    // counts as a different job and resets the category (current behaviour,
    // noted in the report as a quirk).
    await pick(jobBox(), 'regis', 'Registered Nurse');
    expect(screen.getByLabelText('Category')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'c1' } });

    await pick(jobBox(), 'pract', 'Nurse Practitioner');
    expect(screen.getByLabelText('Category')).toHaveValue('');
    expect(screen.getByRole('option', { name: 'Automatic: Healthcare' })).toBeInTheDocument();

    fireEvent.click(saveButton());
    await waitFor(() => expect(putBody(fetchMock)).toMatchObject({ occupation_title: 'Nurse Practitioner', occupation_code: '29-1171.00', occupation_category: '' }));
  });

  test('clearing the job hides the category and resets it', async () => {
    mockApi();
    render(<WorkSchoolEditor person={person({ occupation_title: 'Lineman', occupation_category: 'c1' })} />);
    await screen.findByLabelText('Category');
    fireEvent.change(jobBox(), { target: { value: '' } });
    expect(screen.queryByLabelText('Category')).not.toBeInTheDocument();
  });

  test('no category picker when the categories cannot be loaded', async () => {
    const fetchMock = mockApi({ categories: { success: false } });
    render(<WorkSchoolEditor person={person({ occupation_title: 'Lineman' })} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/work/categories', { credentials: 'include' }));
    await Promise.resolve();
    expect(screen.queryByLabelText('Category')).not.toBeInTheDocument();

    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    render(<WorkSchoolEditor person={person({ occupation_title: 'Lineman' })} />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByLabelText('Category')).not.toBeInTheDocument();
  });

  describe('a second occupation', () => {
    test('can be added with its own category and saved', async () => {
      const fetchMock = mockApi();
      render(<WorkSchoolEditor person={person({ occupation_title: 'Registered Nurse', occupation_code: '29-1141.00' })} />);
      fireEvent.click(screen.getByRole('button', { name: '+ Add another occupation' }));
      await pick(screen.getByPlaceholderText('e.g. Cattle Farmer'), 'cattle', 'Cattle Farmer');

      const second = await screen.findByLabelText('Second occupation\'s category');
      expect(within(second).getByRole('option', { name: 'Automatic: Farming' })).toBeInTheDocument();
      fireEvent.change(second, { target: { value: 'c1' } });
      expect(screen.getByTestId('work-preview')).toHaveTextContent('Registered Nurse · also Cattle Farmer');

      fireEvent.click(saveButton());
      await waitFor(() => expect(putBody(fetchMock)).toMatchObject({
        second_title: 'Cattle Farmer', second_code: '45-1011.00', second_category: 'c1',
      }));
    });

    test('Remove takes it off, and an emptied second job is never sent', async () => {
      const fetchMock = mockApi();
      render(<WorkSchoolEditor person={person({ occupation_title: 'Pharmacist', second_title: 'Cattle Farmer', second_code: '45-1011.00', second_category: '45' })} />);
      expect(screen.getByPlaceholderText('e.g. Cattle Farmer')).toHaveValue('Cattle Farmer');
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
      expect(screen.queryByPlaceholderText('e.g. Cattle Farmer')).not.toBeInTheDocument();
      expect(screen.getByTestId('work-preview')).toHaveTextContent(/^Pharmacist$/);

      fireEvent.click(saveButton());
      await waitFor(() => expect(putBody(fetchMock)).toMatchObject({ second_title: '', second_code: '', second_category: '' }));
    });

    test('a read-only form shows it without Remove, and offers no new one', () => {
      mockApi();
      const { rerender } = render(<WorkSchoolEditor disabled person={person({ occupation_title: 'Pharmacist', second_title: 'Cattle Farmer' })} />);
      expect(screen.getByPlaceholderText('e.g. Cattle Farmer')).toBeDisabled();
      expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
      rerender(<WorkSchoolEditor disabled person={{ ...person({ occupation_title: 'Pharmacist' }), id: 8 }} />);
      expect(screen.queryByRole('button', { name: '+ Add another occupation' })).not.toBeInTheDocument();
    });
  });

  describe('a student', () => {
    test('a college student picks a major; switching to K-12 drops it', async () => {
      const fetchMock = mockApi();
      render(<WorkSchoolEditor person={person()} />);
      fireEvent.click(screen.getByLabelText('Currently a student'));
      expect(screen.getByRole('radio', { name: 'College' })).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByPlaceholderText('e.g. UAH')).toBeInTheDocument();

      await pick(screen.getByPlaceholderText('e.g. Nursing, Mechanical Engineering'), 'nurs', 'Nursing');
      expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('kind=major'), expect.anything());
      fireEvent.change(screen.getByPlaceholderText('e.g. UAH'), { target: { value: 'UAH' } });
      expect(screen.getByTestId('work-preview')).toHaveTextContent('Student · Nursing major · UAH');

      fireEvent.click(screen.getByRole('radio', { name: 'K-12' }));
      expect(screen.getByPlaceholderText('e.g. Madison Academy')).toHaveValue('UAH');
      fireEvent.click(screen.getByLabelText('Show the school name to other families'));
      fireEvent.click(screen.getByRole('radio', { name: 'Trade school' }));
      fireEvent.click(saveButton());
      await waitFor(() => expect(putBody(fetchMock)).toMatchObject({ student_level: 'trade', major_title: '', grade: '', show_school: false }));
    });

    test('unticking "Currently a student" clears the school details', async () => {
      const fetchMock = mockApi();
      render(<WorkSchoolEditor person={person({ student_level: 'k12', grade: '8', school: 'Madison Academy', show_school: true })} />);
      expect(screen.getByLabelText('Grade')).toHaveValue('8');
      fireEvent.click(screen.getByLabelText('Currently a student'));
      expect(screen.queryByLabelText('Grade')).not.toBeInTheDocument();
      fireEvent.click(saveButton());
      await waitFor(() => expect(putBody(fetchMock)).toMatchObject({ student_level: '', grade: '', school: '', show_school: false }));
    });
  });

  describe('saving', () => {
    test('says "Saving…" while it goes, then "Saved" once the page has the new details', async () => {
      let finish;
      mockApi({ save: () => new Promise(r => { finish = r; }) });
      const onSaved = vi.fn();
      const { rerender } = render(<WorkSchoolEditor person={person()} onSaved={onSaved} />);
      fireEvent.click(screen.getByLabelText('Stay at home'));
      fireEvent.click(saveButton());
      expect(await screen.findByRole('button', { name: 'Saving…' })).toBeDisabled();

      const saved = { ...person({ stay_at_home: true }) };
      finish({ json: () => Promise.resolve({ success: true, person: saved }) });
      await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
      rerender(<WorkSchoolEditor person={saved} onSaved={onSaved} />);
      expect(await screen.findByText('Saved')).toBeInTheDocument();

      // Changing anything again takes "Saved" away.
      fireEvent.click(screen.getByLabelText('Retired'));
      expect(screen.queryByText('Saved')).not.toBeInTheDocument();
    });

    test('shows the server\'s reason a save failed, or a plain one', async () => {
      const fetchMock = mockApi({ save: { success: false, error: 'You can only edit your household' } });
      render(<WorkSchoolEditor person={person()} />);
      fireEvent.click(screen.getByLabelText('Retired'));
      fireEvent.click(saveButton());
      expect(await screen.findByText('You can only edit your household')).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledWith('/api/profile/person/7/work', expect.objectContaining({ method: 'PUT', credentials: 'include' }));

      vi.stubGlobal('fetch', vi.fn(url => (url === '/api/work/categories'
        ? respond({ success: false })
        : Promise.resolve({ json: () => Promise.reject(new Error('html')) }))));
      fireEvent.click(saveButton());
      expect(await screen.findByText('Could not save')).toBeInTheDocument();
      expect(saveButton()).toBeEnabled();
    });

    test('a different person, or a save elsewhere, starts the form again', () => {
      mockApi();
      const { rerender } = render(<WorkSchoolEditor person={person({ occupation_title: 'Pharmacist' })} />);
      fireEvent.click(screen.getByLabelText('Retired'));
      rerender(<WorkSchoolEditor person={{ id: 8, name: 'Jo Harris', work: { ...EMPTY_WORK, occupation_title: 'Teacher', second_title: 'Coach' } }} />);
      expect(screen.getByLabelText('Retired')).not.toBeChecked();
      expect(screen.getAllByRole('combobox')[0]).toHaveValue('Teacher');
      expect(screen.getByPlaceholderText('e.g. Cattle Farmer')).toHaveValue('Coach');
      rerender(<WorkSchoolEditor person={{ id: 8, name: 'Jo Harris' }} />);
      expect(screen.getByRole('combobox')).toHaveValue('');
    });
  });
});
