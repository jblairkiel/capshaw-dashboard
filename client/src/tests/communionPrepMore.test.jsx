import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import CommunionPrepView from '../components/CommunionPrepView';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const months = (over = {}, startedThrough = 10) => MONTH_NAMES.map((label, i) => ({
  month: i + 1, label, started: i + 1 <= startedThrough, signup: null, ...(over[i + 1] || {}),
}));

const page = (over = {}) => ({
  success: true, year: 2026, years: [2026], startable: [], canManage: false, people: [],
  months: months({
    3:  { signup: { id: 1, name: 'Al Adams', mine: false, hasEmail: true } },
    11: { signup: { id: 2, name: 'Joe Carter', mine: true, hasEmail: true } },
  }),
  ...over,
});

const reply = body => Promise.resolve({ json: () => Promise.resolve(body) });

// `answer(url, opts)` returns a body, or undefined to fall back to `base`.
function mockApi(base, answer = () => undefined) {
  const fetchMock = vi.fn((url, opts = {}) => {
    const body = answer(String(url), opts);
    return reply(body === undefined ? base : body);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('communion preparation — loading', () => {
  test('a list that cannot be loaded says why instead of spinning', async () => {
    mockApi({ success: false, error: 'You need to sign in' });
    render(<CommunionPrepView />);
    expect(await screen.findByText('You need to sign in')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Communion Preparation' })).not.toBeInTheDocument();
  });

  test('an answer that is not JSON reads as something went wrong', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('bad')) })));
    render(<CommunionPrepView />);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  test('every month taken, a begun month with nobody, and the year picker', async () => {
    const fetchMock = mockApi(
      page({
        years: [2025, 2026, 2027],
        months: months({
          2:  { signup: { id: 1, name: 'Al Adams', mine: false, hasEmail: true } },
          11: { signup: { id: 2, name: 'Joe Carter', mine: false, hasEmail: true } },
          12: { signup: { id: 3, name: 'Ned Poole', mine: false, hasEmail: true } },
        }),
      }),
      (url) => (url.endsWith('?year=2027')
        ? page({ year: 2027, years: [2025, 2026, 2027], months: months({}, 0) })
        : undefined),
    );
    render(<CommunionPrepView />);

    expect(await screen.findByText(/Every month ahead is taken/)).toBeInTheDocument();
    expect(within(screen.getByRole('listitem', { name: 'January 2026' })).getByText('Nobody signed up')).toBeInTheDocument();
    expect(within(screen.getByRole('listitem', { name: 'January 2026' })).getByText('begun')).toBeInTheDocument();

    const picker = screen.getByRole('combobox', { name: 'Year' });
    expect(within(picker).getAllByRole('option').map(o => o.textContent)).toEqual(['2025', '2026', '2027']);
    fireEvent.change(picker, { target: { value: '2027' } });

    expect(await screen.findByRole('list', { name: 'Communion preparation 2027' })).toBeInTheDocument();
    expect(screen.getByText(/12 months still open/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/communion-prep?year=2027', expect.objectContaining({ credentials: 'include' }));
  });

  test('a failed change of year keeps the list on screen and shows the reason above it', async () => {
    mockApi(page({ years: [2025, 2026] }), (url) => (url.endsWith('?year=2025') ? { success: false, error: 'No such year' } : undefined));
    render(<CommunionPrepView />);
    fireEvent.change(await screen.findByRole('combobox', { name: 'Year' }), { target: { value: '2025' } });
    expect(await screen.findByText('No such year')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Communion preparation 2026' })).toBeInTheDocument();
  });
});

describe('communion preparation — signing up and taking a name off', () => {
  test('saying no to taking your name off leaves it there', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const fetchMock = mockApi(page());
    render(<CommunionPrepView />);
    const nov = await screen.findByRole('listitem', { name: 'November 2026' });
    fireEvent.click(within(nov).getByRole('button', { name: 'Take my name off' }));
    expect(confirm).toHaveBeenCalledWith('Take your name off November 2026?');
    expect(fetchMock.mock.calls.filter(([, o]) => o?.method)).toHaveLength(0);
    expect(within(nov).getByText('Joe Carter')).toBeInTheDocument();
  });

  test('a refused sign-up shows the reason on that month and the button comes back', async () => {
    mockApi(page(), (url, o) => (o.method === 'POST' ? { success: false, error: 'Somebody took it first' } : undefined));
    render(<CommunionPrepView />);
    const dec = await screen.findByRole('listitem', { name: 'December 2026' });
    fireEvent.click(within(dec).getByRole('button', { name: 'Sign up for December' }));
    expect(await within(dec).findByText('Somebody took it first')).toBeInTheDocument();
    expect(within(dec).getByRole('button', { name: 'Sign up for December' })).not.toBeDisabled();
  });
});

describe('communion preparation — the keeper', () => {
  test('a name without an email is flagged only on months not yet begun', async () => {
    mockApi(page({
      canManage: true,
      months: months({
        2:  { signup: { id: 1, name: 'Old Timer', mine: false, hasEmail: false } },
        12: { signup: { id: 3, name: 'Ned Poole', mine: false, hasEmail: false } },
      }),
    }));
    render(<CommunionPrepView />);
    const dec = await screen.findByRole('listitem', { name: 'December 2026' });
    expect(within(dec).getByText(/No email on file/)).toBeInTheDocument();
    expect(within(screen.getByRole('listitem', { name: 'February 2026' })).queryByText(/No email on file/)).toBeNull();
    // An empty month is offered "Put someone down", a filled one "Change".
    expect(within(screen.getByRole('listitem', { name: 'January 2026' })).getByRole('button', { name: 'Change who prepares January' })).toHaveTextContent('Put someone down');
    expect(within(dec).getByRole('button', { name: 'Change who prepares December' })).toHaveTextContent('Change');
  });

  test('the edit box starts with the current name, offers the directory, and can be cancelled', async () => {
    const fetchMock = mockApi(page({ canManage: true, people: ['Joe Carter', 'Ned Poole'] }));
    const { container } = render(<CommunionPrepView />);
    const mar = await screen.findByRole('listitem', { name: 'March 2026' });
    fireEvent.click(within(mar).getByRole('button', { name: 'Change who prepares March' }));

    const box = within(mar).getByLabelText('Who prepares communion in March');
    expect(box).toHaveValue('Al Adams');
    expect([...container.querySelectorAll('#communion-prep-people option')].map(o => o.value)).toEqual(['Joe Carter', 'Ned Poole']);

    fireEvent.change(box, { target: { value: '   ' } });
    expect(within(mar).getByRole('button', { name: 'Save' })).toBeDisabled();

    fireEvent.click(within(mar).getByRole('button', { name: 'Cancel' }));
    expect(within(mar).queryByLabelText('Who prepares communion in March')).toBeNull();
    expect(within(mar).getByText('Al Adams')).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([, o]) => o?.method)).toHaveLength(0);
  });

  test('Clear the month saves an empty name; an empty month has no Clear', async () => {
    const fetchMock = mockApi(page({ canManage: true }), (url, o) => (o.method === 'PUT' ? { success: true, months: months() } : undefined));
    render(<CommunionPrepView />);

    const dec = await screen.findByRole('listitem', { name: 'December 2026' });
    fireEvent.click(within(dec).getByRole('button', { name: 'Change who prepares December' }));
    expect(within(dec).queryByRole('button', { name: 'Clear the month' })).toBeNull();
    fireEvent.click(within(dec).getByRole('button', { name: 'Cancel' }));

    const nov = screen.getByRole('listitem', { name: 'November 2026' });
    fireEvent.click(within(nov).getByRole('button', { name: 'Change who prepares November' }));
    fireEvent.click(within(nov).getByRole('button', { name: 'Clear the month' }));

    await waitFor(() => expect(within(screen.getByRole('listitem', { name: 'November 2026' })).getByText('Open')).toBeInTheDocument());
    const put = fetchMock.mock.calls.find(([, o]) => o?.method === 'PUT');
    expect(put[0]).toBe('/api/communion-prep/2026/11');
    expect(JSON.parse(put[1].body)).toEqual({ name: '' });
    expect(put[1].headers).toEqual({ 'Content-Type': 'application/json' });
  });

  test('a refused name keeps the edit box open with the reason', async () => {
    mockApi(page({ canManage: true }), (url, o) => (o.method === 'PUT' ? { success: false, error: 'That name is too long' } : undefined));
    render(<CommunionPrepView />);
    const dec = await screen.findByRole('listitem', { name: 'December 2026' });
    fireEvent.click(within(dec).getByRole('button', { name: 'Change who prepares December' }));
    fireEvent.change(within(dec).getByLabelText('Who prepares communion in December'), { target: { value: 'X' } });
    fireEvent.submit(within(dec).getByLabelText('Who prepares communion in December').closest('form'));

    expect(await within(dec).findByText('That name is too long')).toBeInTheDocument();
    expect(within(dec).getByRole('button', { name: 'Save' })).not.toBeDisabled();
  });

  test('starting a year can be called off, and a refused start says why', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const fetchMock = mockApi(
      page({ canManage: true, startable: [2027] }),
      (url, o) => (o.method === 'POST' ? { success: false, error: 'Already started' } : undefined),
    );
    render(<CommunionPrepView />);
    const start = await screen.findByRole('button', { name: 'Start the 2027 list' });

    fireEvent.click(start);
    expect(confirm).toHaveBeenCalledWith('Start the 2027 communion preparation list? Members can sign up for its months straight away.');
    expect(fetchMock.mock.calls.filter(([, o]) => o?.method)).toHaveLength(0);

    confirm.mockReturnValue(true);
    fireEvent.click(start);
    expect(await screen.findByText('Already started')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start the 2027 list' })).not.toBeDisabled();
    // The list already showing stays.
    expect(screen.getByRole('list', { name: 'Communion preparation 2026' })).toBeInTheDocument();
  });
});
