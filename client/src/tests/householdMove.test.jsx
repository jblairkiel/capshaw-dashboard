import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { MoveHouseholdDialog, HouseholdAddressCard } from '../components/HouseholdMove';

// Move household: who is going, finding the address with the lookup (which
// confirms it), typing it by hand when the lookup doesn't have it, moving in
// with another household, and the address card on My Household.

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

const INFO = {
  success: true, personId: 1, lookup: true, check: null,
  members: [{ id: 1, name: 'Ray Harris' }, { id: 2, name: 'Jo Harris' }, { id: 3, name: 'Sam Harris' }],
  current: { address: '1 Oak St', city: 'Harvest', state: 'AL', zip: '35749' },
};
const PLACE = {
  address: '200 Pine Rd', city: 'Toney', state: 'AL', zip: '35773', complete: true,
  placeId: 'ChIJ_new_home_place_id_123', formatted: '200 Pine Rd, Toney, AL 35773, USA', lat: 34.9, lng: -86.7,
};
const SUGGESTION = { placeId: PLACE.placeId, main: '200 Pine Rd', secondary: 'Toney, AL, USA' };

// Answers by address; `move` decides what a POST gets.
function mockApi({ info = INFO, suggestions = [SUGGESTION], place = PLACE, move } = {}) {
  const fetchMock = vi.fn((url, opts = {}) => {
    if (opts.method === 'POST') return respond(move ? move(JSON.parse(opts.body)) : { success: true, source: 'manual', household: info });
    if (url.startsWith('/api/household-address/lookup/place/')) return respond(place ? { success: true, place } : { success: false, error: 'That address could not be found. Type it in by hand instead.' });
    if (url.startsWith('/api/household-address/lookup')) return respond({ success: true, source: 'places', suggestions });
    return respond(info);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const posted = fetchMock => {
  const call = fetchMock.mock.calls.find(([, o]) => o?.method === 'POST');
  return call && { url: call[0], body: JSON.parse(call[1].body) };
};

async function typeSearch(text) {
  fireEvent.change(await screen.findByRole('combobox'), { target: { value: text } });
  return screen.findByRole('option', {}, { timeout: 2000 });
}

describe('MoveHouseholdDialog', () => {
  test('a picked address fills the boxes, is confirmed, and moves everybody', async () => {
    const fetchMock = mockApi({ move: () => ({ success: true, source: 'lookup', household: INFO }) });
    const onMoved = vi.fn();
    const onClose = vi.fn();
    render(<MoveHouseholdDialog personId={1} onClose={onClose} onMoved={onMoved} />);
    expect(await screen.findByText('1 Oak St, Harvest, AL 35749')).toBeInTheDocument();

    const option = await typeSearch('200 Pine');
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/household-address/lookup?q=200%20Pine')).toBe(true);
    fireEvent.mouseDown(option);

    await waitFor(() => expect(screen.getByLabelText('Street address')).toHaveValue('200 Pine Rd'));
    expect(screen.getByLabelText('City')).toHaveValue('Toney');
    expect(screen.getByLabelText('Zip')).toHaveValue('35773');
    expect(screen.getByText('✓ Confirmed with the address lookup')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Move 3 people' }));
    await waitFor(() => expect(onMoved).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalled();
    expect(posted(fetchMock)).toEqual({
      url: '/api/household-address/1/move',
      body: { address: '200 Pine Rd', city: 'Toney', state: 'AL', zip: '35773', placeId: PLACE.placeId },
    });
  });

  test('changing a picked address drops the confirmation and saves it as typed', async () => {
    const fetchMock = mockApi();
    render(<MoveHouseholdDialog personId={1} onClose={() => {}} />);
    fireEvent.mouseDown(await typeSearch('200 Pine'));
    await waitFor(() => expect(screen.getByLabelText('Street address')).toHaveValue('200 Pine Rd'));
    fireEvent.change(screen.getByLabelText('Street address'), { target: { value: '200 Pine Rd #4' } });
    expect(screen.getByText(/saved exactly as typed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Move 3 people' }));
    await waitFor(() => expect(posted(fetchMock)).toBeTruthy());
    expect(posted(fetchMock).body.placeId).toBeUndefined();
  });

  test('typed by hand, for only some of the household', async () => {
    const fetchMock = mockApi();
    render(<MoveHouseholdDialog personId={1} onClose={() => {}} />);
    await screen.findByText('Who is moving');
    fireEvent.click(screen.getByLabelText('Sam Harris'));
    expect(screen.getByText('Anyone not ticked stays at the old address.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Street address'), { target: { value: '12 Back Forty Ln' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Toney' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move 2 people' }));
    await waitFor(() => expect(posted(fetchMock)).toBeTruthy());
    expect(posted(fetchMock).body).toEqual({ address: '12 Back Forty Ln', city: 'Toney', state: '', zip: '', memberIds: [1, 2] });
  });

  test('a street with no house number asks for the number', async () => {
    mockApi({ place: { ...PLACE, address: 'Pine Rd', complete: false } });
    render(<MoveHouseholdDialog personId={1} onClose={() => {}} />);
    fireEvent.mouseDown(await typeSearch('Pine Rd Toney'));
    expect(await screen.findByText(/found the street but not the house/)).toBeInTheDocument();
    expect(screen.queryByText('✓ Confirmed with the address lookup')).not.toBeInTheDocument();
  });

  test('a place the lookup cannot open says to type it in', async () => {
    mockApi({ place: null });
    render(<MoveHouseholdDialog personId={1} onClose={() => {}} />);
    fireEvent.mouseDown(await typeSearch('200 Pine'));
    expect(await screen.findByText(/Type it in by hand instead/)).toBeInTheDocument();
  });

  test('moving in with another household is asked about, then sent with confirmJoin', async () => {
    const bodies = [];
    const fetchMock = mockApi({
      move: body => {
        bodies.push(body);
        return body.confirmJoin
          ? { success: true, source: 'manual', household: INFO }
          : { success: false, code: 'joins_household', names: ['Ann Lee'], error: 'Ann Lee already lives at that address.' };
      },
    });
    const onMoved = vi.fn();
    render(<MoveHouseholdDialog personId={1} onClose={() => {}} onMoved={onMoved} />);
    await screen.findByText('Who is moving');
    fireEvent.change(screen.getByLabelText('Street address'), { target: { value: '5 Elm St' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move 3 people' }));
    expect(await screen.findByText(/Ann Lee already lives at that address/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move 3 people' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move in together' }));
    await waitFor(() => expect(onMoved).toHaveBeenCalled());
    expect(bodies[1].confirmJoin).toBe(true);
    expect(fetchMock).toHaveBeenCalled();
  });

  test('without the lookup set up, only the boxes are shown', async () => {
    mockApi({ info: { ...INFO, lookup: false, members: [{ id: 1, name: 'Ray Harris' }] } });
    render(<MoveHouseholdDialog personId={1} onClose={() => {}} />);
    expect(await screen.findByText(/lookup isn.t set up/)).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByText('Who is moving')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Street address'), { target: { value: '9 Main' } });
    expect(screen.getByRole('button', { name: 'Move Ray Harris' })).toBeEnabled();
  });

  test('a server error is shown and nothing closes', async () => {
    mockApi({ move: () => ({ success: false, error: 'That is already the address on file' }) });
    const onClose = vi.fn();
    render(<MoveHouseholdDialog personId={1} onClose={onClose} />);
    await screen.findByText('Who is moving');
    fireEvent.change(screen.getByLabelText('Street address'), { target: { value: '1 Oak St' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move 3 people' }));
    expect(await screen.findByText('That is already the address on file')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('arrow keys and Enter pick a suggestion', async () => {
    mockApi();
    render(<MoveHouseholdDialog personId={1} onClose={() => {}} />);
    await typeSearch('200 Pine');
    const box = screen.getByRole('combobox');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getByRole('option')).toHaveAttribute('aria-selected', 'true');
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
    await waitFor(() => expect(screen.getByLabelText('Street address')).toHaveValue('200 Pine Rd'));
  });
});

describe('HouseholdAddressCard', () => {
  test('shows the address and how it was set, and opens Move household', async () => {
    mockApi({ info: { ...INFO, check: { source: 'manual', checkedAt: '2026-12-18 10:00:00' } } });
    render(<HouseholdAddressCard personId={1} canEdit />);
    expect(await screen.findByText('1 Oak St, Harvest, AL 35749')).toBeInTheDocument();
    expect(screen.getByText(/Typed in by hand/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Move household' }));
    expect(await screen.findByRole('dialog', { name: 'Move household' })).toBeInTheDocument();
  });

  test('after a move it says how the address was saved', async () => {
    mockApi({ move: () => ({ success: true, source: 'lookup', household: INFO }) });
    const onMoved = vi.fn();
    render(<HouseholdAddressCard personId={1} canEdit onMoved={onMoved} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Move household' }));
    await screen.findByText('Who is moving');
    fireEvent.change(screen.getByLabelText('Street address'), { target: { value: '9 Main' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move 3 people' }));
    expect(await screen.findByText(/confirmed with the address lookup\./)).toBeInTheDocument();
    expect(onMoved).toHaveBeenCalled();
  });

  test('read-only accounts see nothing and nothing is asked', () => {
    const fetchMock = mockApi();
    render(<HouseholdAddressCard personId={1} canEdit={false} />);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Move household' })).not.toBeInTheDocument();
  });
});
