import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import TitlePicker from '../components/TitlePicker';

// The job / major search box used on Work & School and the keeper's tools.

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

const JOBS = [
  { title: 'Registered Nurse', code: '29-1141.00', occupation: 'Registered Nurses', field: 'Healthcare' },
  { title: 'Nurse Practitioner', code: '29-1171.00', occupation: 'Nurse Practitioner', field: 'Healthcare' },
  { title: 'Nursery Worker', code: '45-2092.00', occupation: 'Farmworkers', field: '' },
];

function Harness({ initial = { title: '', code: '' }, onChange = () => {}, ...props }) {
  const [value, setValue] = useState(initial);
  return (
    <TitlePicker label="Occupation" value={value} {...props}
      onChange={v => { setValue(v); onChange(v); }} />
  );
}

function mockTitles(results = JOBS) {
  const fetchMock = vi.fn(() => respond({ success: true, results }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('TitlePicker', () => {
  test('waits a moment after typing and asks for that kind of title', async () => {
    vi.useFakeTimers();
    const fetchMock = mockTitles();
    render(<Harness kind="major" />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'nu' } });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'nurse & mid' } });
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(150); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/work/titles?kind=major&q=nurse%20%26%20mid', { credentials: 'include' });
  });

  test('describes each suggestion by its occupation and field, leaving out repeats', async () => {
    mockTitles();
    render(<Harness />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'nurs' } });
    const options = await screen.findAllByRole('option');
    expect(options.map(o => o.textContent)).toEqual([
      'Registered NurseRegistered Nurses · Healthcare',
      'Nurse PractitionerHealthcare',
      'Nursery WorkerFarmworkers',
    ]);
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'true');
  });

  test('a major shows its family', async () => {
    mockTitles([{ title: 'Nursing', code: '51.3801', family: 'Health Professions' }]);
    render(<Harness kind="major" />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'nurs' } });
    expect(await screen.findByRole('option')).toHaveTextContent('NursingHealth Professions');
  });

  test('arrow keys move through the list and Enter picks one', async () => {
    mockTitles();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: 'nurs' } });
    await screen.findAllByRole('option');

    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[2]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });

    expect(onChange).toHaveBeenLastCalledWith({ title: 'Nurse Practitioner', code: '29-1171.00' });
    expect(box).toHaveValue('Nurse Practitioner');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  test('Enter with nothing highlighted keeps what was typed; Escape closes the list', async () => {
    mockTitles();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: 'nurs' } });
    await screen.findAllByRole('option');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith({ title: 'nurs', code: '' });
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    fireEvent.keyDown(box, { key: 'Tab' });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByText('Saved as typed')).toBeInTheDocument();
    // Keys do nothing while the list is closed.
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  test('focusing a filled box opens its suggestions again, and leaving closes them', async () => {
    mockTitles();
    render(<Harness />);
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: 'nurs' } });
    await screen.findAllByRole('option');
    fireEvent.keyDown(box, { key: 'Escape' });
    fireEvent.focus(box);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.blur(box);
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
  });

  test('focusing an empty box opens nothing', () => {
    mockTitles();
    render(<Harness />);
    fireEvent.focus(screen.getByRole('combobox'));
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false');
  });

  test('clearing the box clears the suggestions without asking the server', async () => {
    const fetchMock = mockTitles();
    render(<Harness />);
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: 'nurs' } });
    await screen.findAllByRole('option');
    fireEvent.change(box, { target: { value: ' ' } });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('offers nothing when the server says no or cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond({ success: false })));
    render(<Harness />);
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: 'nurs' } });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('option')).not.toBeInTheDocument();

    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    fireEvent.change(box, { target: { value: 'nurse' } });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  test('a picked title does not say "Saved as typed"; a new value from outside shows up', () => {
    mockTitles();
    const { rerender } = render(<TitlePicker label="Occupation" value={{ title: 'Electrician', code: '47-2111.00' }} onChange={() => {}} />);
    expect(screen.getByRole('combobox')).toHaveValue('Electrician');
    expect(screen.queryByText('Saved as typed')).not.toBeInTheDocument();
    rerender(<TitlePicker label="Occupation" value={{ title: 'Plumber', code: '' }} onChange={() => {}} />);
    expect(screen.getByRole('combobox')).toHaveValue('Plumber');
    expect(screen.getByText('Saved as typed')).toBeInTheDocument();
    rerender(<TitlePicker label="Occupation" value={{}} onChange={() => {}} />);
    expect(screen.getByRole('combobox')).toHaveValue('');
  });

  test('clicking a suggestion picks it', async () => {
    mockTitles();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'nurs' } });
    fireEvent.mouseDown((await screen.findAllByRole('option'))[0]);
    expect(onChange).toHaveBeenLastCalledWith({ title: 'Registered Nurse', code: '29-1141.00' });
    expect(screen.getByRole('combobox')).toHaveValue('Registered Nurse');
  });
});
