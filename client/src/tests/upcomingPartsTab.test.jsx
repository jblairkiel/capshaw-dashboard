// Upcoming Service → Service Parts (the worship organizer's), rendered on its
// own: changing and retiring parts, the usual order for each service, and
// each service's start time — and what is shown when the server says no.
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import PartsTab from '../components/upcoming/PartsTab';

const PARTS = [
  { id: 1, name: 'Song', takesSong: true, takesPerson: false, detailLabel: '', servingJob: '', active: true },
  { id: 2, name: 'Opening prayer', takesSong: false, takesPerson: true, detailLabel: '', servingJob: 'Opening Prayer', active: true },
  { id: 3, name: 'Old reading', takesSong: false, takesPerson: true, detailLabel: '', servingJob: '', active: false },
];
const OUTLINES = {
  default: [1, 2, 3, 99],
  services: [
    { id: 2, name: 'Sunday AM', startTime: '', partIds: [1, 2], own: false },
    { id: 4, name: 'Wednesday', startTime: '19:00', partIds: [1, 1], own: true },
    { id: 5, name: 'Sunday PM', startTime: '18:00', partIds: [2], own: true },
  ],
};

function mockApi({ parts = PARTS, outlines = OUTLINES, write, load } = {}) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn((url, opts = {}) => {
    const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url, method, body });
    const answer = method === 'GET'
      ? (load?.() || { success: true, parts, outlines })
      : (write?.(url, method, body) || { success: true });
    return Promise.resolve({ json: () => Promise.resolve(answer) });
  }));
  return calls;
}
const writes = calls => calls.filter(c => c.method !== 'GET');
const order = () => screen.getByRole('region', { name: 'Usual order' });

// The order list is filled in by an effect after the section first renders.
// Editing before that effect has run gets overwritten by it, which leaves
// "Save order" disabled. Settling effects here closes that gap.
async function orderReady() {
  await screen.findByRole('region', { name: 'Usual order' });
  await act(async () => {});
}
const partRow = name => screen.getByDisplayValue(name).closest('form');

beforeEach(() => { vi.spyOn(window, 'confirm').mockReturnValue(true); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('loading', () => {
  test('says when the parts cannot be read', async () => {
    mockApi({ load: () => ({ success: false, error: 'Only the worship organizer can see this' }) });
    render(<PartsTab onChanged={vi.fn()} />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByText('Only the worship organizer can see this')).toBeInTheDocument();
  });
});

describe('the parts', () => {
  test('a part is changed in place, and Save waits for a change', async () => {
    const calls = mockApi();
    const onChanged = vi.fn();
    render(<PartsTab onChanged={onChanged} />);
    await screen.findByRole('region', { name: 'Service parts' });
    const row = partRow('Opening prayer');
    expect(within(row).getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(within(row).getByLabelText('Part name'), { target: { value: 'Prayer' } });
    fireEvent.click(within(row).getByLabelText('Song'));
    fireEvent.click(within(row).getByLabelText('Person'));
    fireEvent.change(within(row).getByLabelText('Detail label'), { target: { value: 'Topic' } });
    fireEvent.change(within(row).getByLabelText('Filled from the Serving Schedule job'), { target: { value: '' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes(calls)).toEqual([{ url: '/api/worship/parts/2', method: 'PUT', body: { name: 'Prayer', takesSong: true, takesPerson: false, detailLabel: 'Topic', servingJob: '' } }]));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  test('a part with no name cannot be saved, and a refused save says why', async () => {
    mockApi({ write: () => ({ success: false, error: 'That name is in use' }) });
    render(<PartsTab onChanged={vi.fn()} />);
    await screen.findByRole('region', { name: 'Service parts' });
    const row = partRow('Song');
    fireEvent.change(within(row).getByLabelText('Part name'), { target: { value: '  ' } });
    expect(within(row).getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(within(row).getByLabelText('Part name'), { target: { value: 'Opening prayer' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
    expect(await within(row).findByText('That name is in use')).toBeInTheDocument();
  });

  test('a retired part is greyed and can be brought back; a live one can be retired', async () => {
    const calls = mockApi();
    render(<PartsTab onChanged={vi.fn()} />);
    await screen.findByRole('region', { name: 'Service parts' });
    expect(within(partRow('Old reading')).getByLabelText('Part name')).toHaveClass('text-gray-400');
    fireEvent.click(within(partRow('Old reading')).getByRole('button', { name: 'Bring back' }));
    fireEvent.click(within(partRow('Song')).getByRole('button', { name: 'Retire' }));
    await waitFor(() => expect(writes(calls)).toEqual([
      { url: '/api/worship/parts/3', method: 'PUT', body: { active: true } },
      { url: '/api/worship/parts/1', method: 'PUT', body: { active: false } },
    ]));
  });

  test('retiring a part the server will not let go shows why', async () => {
    mockApi({ write: () => ({ success: false, error: 'That part is in use' }) });
    render(<PartsTab onChanged={vi.fn()} />);
    await screen.findByRole('region', { name: 'Service parts' });
    fireEvent.click(within(partRow('Song')).getByRole('button', { name: 'Retire' }));
    expect(await screen.findByText('That part is in use')).toBeInTheDocument();
  });

  test('a new part empties its form once added', async () => {
    mockApi();
    render(<PartsTab onChanged={vi.fn()} />);
    await screen.findByRole('region', { name: 'Service parts' });
    const names = screen.getAllByLabelText('Part name');
    const blank = names[names.length - 1];
    fireEvent.change(blank, { target: { value: 'Welcome' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(blank).toHaveValue(''));
  });
});

describe('the usual order', () => {
  test('names a retired part struck through, and one that is gone as removed', async () => {
    mockApi();
    render(<PartsTab onChanged={vi.fn()} />);
    await orderReady();
    expect(within(order()).getByText('Old reading')).toHaveClass('line-through');
    expect(within(order()).getByText('A removed part')).toBeInTheDocument();
    // A retired part is not offered to add.
    expect([...within(order()).getByLabelText('Add a part to the order').options].map(o => o.textContent)).toEqual(['+ Add a part…', 'Song', 'Opening prayer']);
    expect(order()).toHaveTextContent('Every service starts from this order except Wednesday, Sunday PM, which have their own.');
  });

  test('moving parts up and down, and Save waits for a change', async () => {
    const calls = mockApi();
    render(<PartsTab onChanged={vi.fn()} />);
    await orderReady();
    expect(within(order()).getByRole('button', { name: 'Save order' })).toBeDisabled();
    expect(within(order()).getByRole('button', { name: 'Move Song 1 up' })).toBeDisabled();
    fireEvent.click(within(order()).getByRole('button', { name: 'Move Song 1 down' }));
    fireEvent.click(within(order()).getByRole('button', { name: 'Move Old reading 3 up' }));
    // While the default is changed, it cannot be pushed to every service.
    expect(within(order()).getByRole('button', { name: 'Use this order for every service' })).toBeDisabled();
    fireEvent.change(within(order()).getByLabelText('Add a part to the order'), { target: { value: '' } });
    fireEvent.click(within(order()).getByRole('button', { name: 'Save order' }));
    await waitFor(() => expect(writes(calls)).toEqual([{ url: '/api/worship/outlines/default', method: 'PUT', body: { partIds: [2, 3, 1, 99] } }]));
  });

  test('an order with nothing in it cannot be saved', async () => {
    mockApi();
    render(<PartsTab onChanged={vi.fn()} />);
    await orderReady();
    fireEvent.change(within(order()).getByLabelText("Which service's order"), { target: { value: '5' } });
    fireEvent.click(within(order()).getByRole('button', { name: 'Remove Opening prayer 1' }));
    expect(within(order()).getByRole('button', { name: 'Save order' })).toBeDisabled();
  });

  test('a service on the default order says so, and has no "use the default" button', async () => {
    mockApi();
    render(<PartsTab onChanged={vi.fn()} />);
    await orderReady();
    fireEvent.change(within(order()).getByLabelText("Which service's order"), { target: { value: '2' } });
    expect(order()).toHaveTextContent('Sunday AM uses the default order. Change it below to give it its own.');
    expect(within(order()).queryByRole('button', { name: /Use the default order instead/ })).not.toBeInTheDocument();
    expect(within(order()).queryByRole('button', { name: 'Use this order for every service' })).not.toBeInTheDocument();
    expect(within(order()).getAllByRole('listitem')).toHaveLength(2);
  });

  test('an order the server refuses says why', async () => {
    mockApi({ write: () => ({ success: false, error: 'Unknown part' }) });
    render(<PartsTab onChanged={vi.fn()} />);
    await orderReady();
    fireEvent.click(within(order()).getByRole('button', { name: 'Remove Song 1' }));
    const save = within(order()).getByRole('button', { name: 'Save order' });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(await within(order()).findByText('Unknown part', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  test('using the default everywhere asks first and names every service that loses its own', async () => {
    const calls = mockApi({ write: () => ({ success: false, error: 'Could not reset' }) });
    render(<PartsTab onChanged={vi.fn()} />);
    await orderReady();
    window.confirm.mockReturnValueOnce(false);
    fireEvent.click(within(order()).getByRole('button', { name: 'Use this order for every service' }));
    expect(window.confirm).toHaveBeenCalledWith('Use the default order for every service? Wednesday, Sunday PM will lose their own order.');
    expect(writes(calls)).toEqual([]);
    fireEvent.click(within(order()).getByRole('button', { name: 'Use this order for every service' }));
    expect(await within(order()).findByText('Could not reset')).toBeInTheDocument();
  });

  test('with no service on its own order, the default says every service starts from it', async () => {
    mockApi({ outlines: { default: [1], services: [{ id: 2, name: 'Sunday AM', startTime: '', partIds: [1], own: false }] } });
    render(<PartsTab onChanged={vi.fn()} />);
    await orderReady();
    expect(order()).toHaveTextContent('Every service starts from this order.');
    expect(within(order()).queryByRole('button', { name: 'Use this order for every service' })).not.toBeInTheDocument();
  });
});

describe('service times', () => {
  test('a service with no time yet can be given one, and the save is confirmed', async () => {
    const calls = mockApi();
    render(<PartsTab onChanged={vi.fn()} />);
    const times = await screen.findByRole('region', { name: 'Service times' });
    const am = within(times).getByLabelText('Sunday AM starts at');
    expect(am).toHaveValue('');
    expect(within(am.closest('li')).getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(am, { target: { value: '09:30' } });
    fireEvent.click(within(am.closest('li')).getByRole('button', { name: 'Save' }));
    expect(await within(times).findByRole('status')).toHaveTextContent('Saved the time for Sunday AM.');
    expect(writes(calls)).toEqual([{ url: '/api/worship/services/2/start-time', method: 'PUT', body: { time: '09:30' } }]);
  });

  test('a time the server refuses says why', async () => {
    mockApi({ write: () => ({ success: false, error: 'Not a time' }) });
    render(<PartsTab onChanged={vi.fn()} />);
    const times = await screen.findByRole('region', { name: 'Service times' });
    const wed = within(times).getByLabelText('Wednesday starts at');
    fireEvent.change(wed, { target: { value: '18:30' } });
    fireEvent.click(within(wed.closest('li')).getByRole('button', { name: 'Save' }));
    expect(await within(times).findByRole('alert')).toHaveTextContent('Not a time');
  });
});
