import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import BirthdayAnniversaryEditor from '../components/BirthdayAnniversaryEditor';
import AnniversariesView from '../components/AnniversariesView';
import { EMPTY_DATES, YEAR_NOTE, daysInMonth, datesToForm, formToDates } from '../lib/personDates';
import { isAnniversary, milestone } from '../lib/anniversaries';

// A person's birthday and wedding anniversary on their profile: the note that
// the years stay with the church office, what is sent, and how the dates show
// on Birthdays & Anniversaries.

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const RAY = { id: 7, name: 'Ray Harris', dates: { ...EMPTY_DATES } };

function respond(body) {
  const fetchMock = vi.fn(() => Promise.resolve({ json: () => Promise.resolve(body) }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('lib/personDates', () => {
  test('the day list follows the month and a full year', () => {
    expect(daysInMonth('', '')).toBe(31);
    expect(daysInMonth('13', '')).toBe(31);
    expect(daysInMonth('4', '')).toBe(30);
    expect(daysInMonth('2', '')).toBe(29);
    expect(daysInMonth('2', '19')).toBe(29);
    expect(daysInMonth('2', '1963')).toBe(28);
    expect(daysInMonth(2, 1964)).toBe(29);
  });

  test('the form holds strings and sends numbers or null', () => {
    const form = datesToForm({ ...EMPTY_DATES, birth_month: 3, birth_day: 14, birth_year: 1962 });
    expect(form).toEqual({ birth_month: '3', birth_day: '14', birth_year: '1962', anniversary_month: '', anniversary_day: '', anniversary_year: '' });
    expect(datesToForm(null).birth_month).toBe('');
    expect(formToDates(form)).toEqual({ ...EMPTY_DATES, birth_month: 3, birth_day: 14, birth_year: 1962 });
  });

  test('a day past the end of the month picked is dropped', () => {
    expect(formToDates({ ...datesToForm(EMPTY_DATES), anniversary_month: '4', anniversary_day: '31' }))
      .toMatchObject({ anniversary_month: 4, anniversary_day: null });
    expect(formToDates({ ...datesToForm(EMPTY_DATES), birth_month: '2', birth_day: '29', birth_year: '1963' }).birth_day).toBeNull();
    expect(formToDates({ ...datesToForm(EMPTY_DATES), birth_day: '31' }).birth_day).toBe(31);
  });

  test('a row says which kind it is, or the names are read', () => {
    expect(isAnniversary({ kind: 'anniversary', names: 'Ray Harris' })).toBe(true);
    expect(isAnniversary({ kind: 'birthday', names: 'Ray & Jo Harris' })).toBe(false);
    expect(isAnniversary({ names: 'Ray & Jo Harris' })).toBe(true);
    expect(milestone({ kind: 'anniversary', names: 'Ray Harris', year: 1985 }, 2027)).toBe('42 years');
  });
});

describe('BirthdayAnniversaryEditor', () => {
  test('shows the note on the years beside the boxes', () => {
    render(<BirthdayAnniversaryEditor person={RAY} />);
    expect(screen.getByRole('note')).toHaveTextContent(YEAR_NOTE);
    expect(YEAR_NOTE).toMatch(/not shown to other members/);
    expect(YEAR_NOTE).toMatch(/church office/);
  });

  test('saves both dates and hands back the person', async () => {
    const saved = { ...RAY, dates: { ...EMPTY_DATES, birth_month: 3, birth_day: 14, birth_year: 1962, anniversary_month: 6, anniversary_day: 2, anniversary_year: null } };
    const fetchMock = respond({ success: true, person: saved });
    const onSaved = vi.fn();
    const { rerender } = render(<BirthdayAnniversaryEditor person={RAY} onSaved={onSaved} />);

    const save = screen.getByRole('button', { name: 'Save birthday & anniversary' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Birthday month for Ray Harris'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Birthday day for Ray Harris'), { target: { value: '14' } });
    fireEvent.change(screen.getByLabelText('Birthday year for Ray Harris'), { target: { value: '19a62' } });
    fireEvent.change(screen.getByLabelText('Wedding anniversary month for Ray Harris'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('Wedding anniversary day for Ray Harris'), { target: { value: '2' } });
    expect(screen.getByLabelText('Birthday year for Ray Harris')).toHaveValue('1962');
    fireEvent.click(save);

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved, []));
    expect(fetchMock).toHaveBeenCalledWith('/api/profile/person/7/dates', expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ birth_month: 3, birth_day: 14, birth_year: 1962, anniversary_month: 6, anniversary_day: 2, anniversary_year: null }),
    }));
    // The page passes the saved person back in, and the form is clean again.
    rerender(<BirthdayAnniversaryEditor person={saved} onSaved={onSaved} />);
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  test('a refusal says why, and a failed request says it could not save', async () => {
    respond({ success: false, error: 'Pick both the month and the day of the birthday' });
    const { unmount } = render(<BirthdayAnniversaryEditor person={RAY} />);
    fireEvent.change(screen.getByLabelText('Birthday month for Ray Harris'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save birthday & anniversary' }));
    expect(await screen.findByText('Pick both the month and the day of the birthday')).toBeInTheDocument();
    unmount();

    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('bad json')) })));
    render(<BirthdayAnniversaryEditor person={RAY} />);
    fireEvent.change(screen.getByLabelText('Birthday month for Ray Harris'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save birthday & anniversary' }));
    expect(await screen.findByText('Could not save')).toBeInTheDocument();
  });

  test('read only shows the dates with no save button, and a new save starts the form again', () => {
    const withDates = { ...RAY, dates: { ...EMPTY_DATES, birth_month: 2, birth_day: 29 } };
    const { rerender } = render(<BirthdayAnniversaryEditor person={withDates} disabled />);
    expect(screen.getByLabelText('Birthday month for Ray Harris')).toHaveValue('2');
    expect(screen.getByLabelText('Birthday month for Ray Harris')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Save/ })).not.toBeInTheDocument();

    rerender(<BirthdayAnniversaryEditor person={{ id: 8, name: 'Jo Harris' }} disabled />);
    expect(screen.getByLabelText('Birthday month for Jo Harris')).toHaveValue('');
  });
});

describe('BirthdayAnniversaryEditor with a spouse', () => {
  const JO_DATES = { ...EMPTY_DATES, anniversary_month: 6, anniversary_day: 2, anniversary_year: 1990 };
  const WITH_OPTIONS = {
    ...RAY,
    spouse: null,
    spouse_options: [
      { id: 8, name: 'Jo Harris', spouse_id: null, dates: JO_DATES },
      { id: 9, name: 'Kit Harris', spouse_id: 12, dates: { ...EMPTY_DATES } },
    ],
  };

  test('picking a spouse fills a blank anniversary from theirs and sends spouse_id', async () => {
    const saved = { ...WITH_OPTIONS, spouse: { id: 8, name: 'Jo Harris' }, dates: JO_DATES };
    const jo = { id: 8, name: 'Jo Harris' };
    const fetchMock = respond({ success: true, person: saved, related: [jo] });
    const onSaved = vi.fn();
    render(<BirthdayAnniversaryEditor person={WITH_OPTIONS} onSaved={onSaved} />);

    const picker = screen.getByLabelText('Married to, for Ray Harris');
    expect(screen.getByRole('option', { name: 'Kit Harris (linked to someone else)' })).toBeInTheDocument();
    fireEvent.change(picker, { target: { value: '8' } });
    expect(screen.getByLabelText('Wedding anniversary month for Ray Harris')).toHaveValue('6');
    expect(screen.getByLabelText('Wedding anniversary year for Ray Harris')).toHaveValue('1990');
    expect(screen.getByText("Shared with Jo. A change here changes Jo's too.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save birthday & anniversary' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved, [jo]));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      ...EMPTY_DATES, anniversary_month: 6, anniversary_day: 2, anniversary_year: 1990, spouse_id: 8,
    });
  });

  test('says which anniversary the couple keeps when the two differ', () => {
    const ray = { ...WITH_OPTIONS, dates: { ...EMPTY_DATES, anniversary_month: 6, anniversary_day: 3 } };
    render(<BirthdayAnniversaryEditor person={ray} />);
    fireEvent.change(screen.getByLabelText('Married to, for Ray Harris'), { target: { value: '8' } });
    expect(screen.getByLabelText('Wedding anniversary day for Ray Harris')).toHaveValue('3');
    expect(screen.getByText("Jo Harris's profile says June 2, 1990. Saving puts June 3 on both of you.")).toBeInTheDocument();
  });

  test('unlinking sends spouse_id null, and without options nothing about a spouse is sent', async () => {
    const linked = { ...WITH_OPTIONS, spouse: { id: 8, name: 'Jo Harris' }, dates: JO_DATES };
    let fetchMock = respond({ success: true, person: WITH_OPTIONS });
    const { unmount } = render(<BirthdayAnniversaryEditor person={linked} />);
    expect(screen.getByLabelText('Married to, for Ray Harris')).toHaveValue('8');
    fireEvent.change(screen.getByLabelText('Married to, for Ray Harris'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save birthday & anniversary' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).spouse_id).toBeNull();
    unmount();

    fetchMock = respond({ success: true, person: RAY });
    render(<BirthdayAnniversaryEditor person={RAY} />);
    expect(screen.queryByLabelText('Married to, for Ray Harris')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Birthday month for Ray Harris'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save birthday & anniversary' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('spouse_id');
  });
});

describe('Birthdays & Anniversaries with dates from profiles', () => {
  const ROWS = [
    { key: 'b-7', kind: 'birthday', fromProfile: true, month: 'March', date: '3/14', names: 'Ray Harris', monthNum: 3, day: 14, year: 1962, hideYear: true },
    { key: 'a-7', kind: 'anniversary', fromProfile: true, month: 'March', date: '3/20', names: 'Ray Harris', monthNum: 3, day: 20, year: null },
  ];

  test('members see the kind and no edit button', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 5, 1));
    render(<AnniversariesView data={ROWS.map(r => ({ ...r, year: null, hideYear: undefined }))} />);
    expect(screen.getByText('birthday')).toBeInTheDocument();
    expect(screen.getByText('anniversary')).toBeInTheDocument();
    expect(screen.queryByText('from their profile')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /year for/ })).not.toBeInTheDocument();
  });

  test('the office sees the year, where it came from, and that members do not', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 5, 1));
    render(<AnniversariesView data={ROWS} canEdit />);
    expect(screen.getByText('3/14/1962')).toBeInTheDocument();
    expect(screen.getByText('year hidden from members')).toBeInTheDocument();
    expect(screen.getAllByText('from their profile')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /year for/ })).not.toBeInTheDocument();
  });
});
