import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import DateInput, { MonthInput } from '../components/DateInput';

// The edges of the site's date box and month picker not covered in
// dateInput.test.jsx: clearing a date, an empty month, and years outside the
// usual range.

afterEach(() => { vi.useRealTimers(); });

describe('DateInput', () => {
  test('clearing the picker hands back an empty value', () => {
    const onChange = vi.fn();
    render(<DateInput aria-label="When" value="2026-06-07" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('When'), { target: { value: '' } });
    expect(onChange).toHaveBeenCalledWith('');
  });

  test('no value means an empty picker with no "Saved as" note', () => {
    render(<DateInput aria-label="When" value={null} onChange={() => {}} />);
    expect(screen.getByLabelText('When')).toHaveValue('');
    expect(screen.queryByText(/Saved as/)).not.toBeInTheDocument();
  });

  test('passes other attributes through and uses the site\'s field style by default', () => {
    render(<DateInput aria-label="When" value="" onChange={() => {}} required min="2026-01-01" />);
    const input = screen.getByLabelText('When');
    expect(input).toBeRequired();
    expect(input).toHaveAttribute('min', '2026-01-01');
    expect(input.className).toContain('border-gray-200');
  });
});

describe('MonthInput', () => {
  const freezeYear = () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 15));
  };

  test('offers five years back and two ahead, and nothing picked to start', () => {
    freezeYear();
    render(<MonthInput value="" onChange={() => {}} />);
    const years = within(screen.getByLabelText('Month: year')).getAllByRole('option').slice(1).map(o => o.textContent);
    expect(years).toEqual(['2021', '2022', '2023', '2024', '2025', '2026', '2027', '2028']);
    expect(screen.getByLabelText('Month: month')).toHaveValue('');
    expect(screen.queryByText(/Saved as/)).not.toBeInTheDocument();
  });

  test('with nothing picked, a month means this year and a year means this month', () => {
    freezeYear();
    const onChange = vi.fn();
    render(<MonthInput value="" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Month: month'), { target: { value: '11' } });
    expect(onChange).toHaveBeenLastCalledWith('December 2026');
    fireEvent.change(screen.getByLabelText('Month: year'), { target: { value: '2027' } });
    expect(onChange).toHaveBeenLastCalledWith('March 2027');
  });

  test('a saved month far in the past is still offered, in order', () => {
    freezeYear();
    render(<MonthInput label="Roster" value="April 2012" onChange={() => {}} />);
    const year = screen.getByLabelText('Roster: year');
    expect(year).toHaveValue('2012');
    expect(within(year).getAllByRole('option')[1]).toHaveTextContent('2012');
  });

  test('says what is saved when the month cannot be read', () => {
    render(<MonthInput value="Spring term" onChange={() => {}} />);
    expect(screen.getByText(/Saved as “Spring term”/)).toBeInTheDocument();
  });

  test('can be required or turned off', () => {
    render(<MonthInput value="May 2026" onChange={() => {}} required disabled className="w-40" />);
    expect(screen.getByLabelText('Month: month')).toBeRequired();
    expect(screen.getByLabelText('Month: year')).toBeDisabled();
    expect(screen.getByLabelText('Month: month').parentElement.className).toContain('w-40');
  });
});
