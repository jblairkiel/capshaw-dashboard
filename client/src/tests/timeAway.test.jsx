import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi } from 'vitest';
import TimeAway from '../components/TimeAway';

// The "Time away" list and form, used on the Serving Schedule (a member's own)
// and the Service Roster (the keeper's, for anybody).

const RANGES = [
  { id: 1, startsOn: '2026-07-04', endsOn: '2026-07-11', reason: 'Beach' },
  { id: 2, startsOn: '2026-08-02', endsOn: '2026-08-02', reason: '' },
];

describe('TimeAway', () => {
  test('with none, says they are available for every service', () => {
    render(<TimeAway onAdd={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Time away' })).toBeInTheDocument();
    expect(screen.getByText(/No time away/)).toBeInTheDocument();
  });

  test('the keeper\'s page can word it its own way', () => {
    render(<TimeAway heading="Ray's time away" hint="Ray is away on these days." emptyText="Ray has none." onAdd={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.getByRole('heading', { name: "Ray's time away" })).toBeInTheDocument();
    expect(screen.getByText('Ray is away on these days.')).toBeInTheDocument();
    expect(screen.getByText('Ray has none.')).toBeInTheDocument();
  });

  test('lists each range with its reason, and a Clear button for each', () => {
    render(<TimeAway blackouts={RANGES} onAdd={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.getByText('July 4 – July 11, 2026')).toBeInTheDocument();
    expect(screen.getByText('· Beach')).toBeInTheDocument();
    expect(screen.getByText('August 2, 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear time away July 4 – July 11, 2026' })).toBeInTheDocument();
  });

  test('a single day is saved with the same first and last day, and the form clears', async () => {
    const onAdd = vi.fn(() => Promise.resolve());
    render(<TimeAway onAdd={onAdd} onRemove={vi.fn()} />);
    const block = screen.getByRole('button', { name: 'Block out these days' });
    expect(block).toBeDisabled();

    fireEvent.change(screen.getByLabelText('First day away'), { target: { value: '2026-09-06' } });
    expect(screen.getByLabelText('Last day away')).toHaveAttribute('min', '2026-09-06');
    fireEvent.change(screen.getByPlaceholderText(/Away with family/), { target: { value: 'Surgery' } });
    fireEvent.click(block);

    await waitFor(() => expect(onAdd).toHaveBeenCalledWith({ startsOn: '2026-09-06', endsOn: '2026-09-06', reason: 'Surgery' }));
    await waitFor(() => expect(screen.getByLabelText('First day away')).toHaveValue(''));
    expect(screen.getByPlaceholderText(/Away with family/)).toHaveValue('');
  });

  test('a range keeps its last day', async () => {
    const onAdd = vi.fn(() => Promise.resolve());
    render(<TimeAway onAdd={onAdd} onRemove={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('First day away'), { target: { value: '2026-09-06' } });
    fireEvent.change(screen.getByLabelText('Last day away'), { target: { value: '2026-09-13' } });
    fireEvent.click(screen.getByRole('button', { name: 'Block out these days' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith({ startsOn: '2026-09-06', endsOn: '2026-09-13', reason: '' }));
  });

  test('says "Saving…" while it saves, and keeps the dates when it fails', async () => {
    let fail;
    const onAdd = vi.fn(() => new Promise((_, reject) => { fail = reject; }));
    render(<TimeAway onAdd={onAdd} onRemove={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('First day away'), { target: { value: '2026-09-06' } });
    fireEvent.click(screen.getByRole('button', { name: 'Block out these days' }));
    expect(await screen.findByRole('button', { name: 'Saving…' })).toBeDisabled();

    fail(new Error('Overlaps a job you are down for'));
    expect(await screen.findByText('Overlaps a job you are down for')).toBeInTheDocument();
    expect(screen.getByLabelText('First day away')).toHaveValue('2026-09-06');
    expect(screen.getByRole('button', { name: 'Block out these days' })).toBeEnabled();
  });

  test('Clear removes a range, greyed out while it goes', async () => {
    let done;
    const onRemove = vi.fn(() => new Promise(r => { done = r; }));
    render(<TimeAway blackouts={RANGES} onAdd={vi.fn()} onRemove={onRemove} />);
    const clear = screen.getByRole('button', { name: 'Clear time away August 2, 2026' });
    fireEvent.click(clear);
    expect(onRemove).toHaveBeenCalledWith(2);
    await waitFor(() => expect(clear).toBeDisabled());
    expect(screen.getByRole('button', { name: /Clear time away July 4/ })).toBeEnabled();
    done();
    await waitFor(() => expect(clear).toBeEnabled());
  });

  test('says why a range could not be cleared', async () => {
    const onRemove = vi.fn(() => Promise.reject(new Error('Not yours to clear')));
    render(<TimeAway blackouts={RANGES} onAdd={vi.fn()} onRemove={onRemove} />);
    fireEvent.click(screen.getByRole('button', { name: /Clear time away July 4/ }));
    expect(await screen.findByText('Not yours to clear')).toBeInTheDocument();
  });

  test('read-only: the list without Clear buttons or the form', () => {
    render(<TimeAway blackouts={RANGES} disabled onAdd={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.getByText('July 4 – July 11, 2026')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('First day away')).not.toBeInTheDocument();
  });
});
