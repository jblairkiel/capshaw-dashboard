// Upcoming Service → Song Requests, rendered on its own: asking for a song
// for a day, what each request says, what the asker and a song keeper can
// do with it, and the earlier requests.
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import RequestsTab from '../components/upcoming/RequestsTab';

const GRACE = { id: 10, title: 'Amazing Grace', hymnal: 'PFTL', number: '123' };
const ABIDE = { id: 11, title: 'Abide With Me', hymnal: '', number: '' };
const ME = { id: 4 };

const req = over => ({ id: 1, status: 'open', song: GRACE, requestedBy: 9, requesterName: 'Mo Member', forDate: '', note: '', plan: null, ...over });
const overview = over => ({
  keepsSongs: false, canOrganize: false, requests: [],
  upcoming: [{ date: '2026-10-04', service: 'Sunday AM' }, { date: '2026-10-04', service: 'Sunday PM' }, { date: '2026-10-07', service: 'Wednesday' }],
  ...over,
});

function mockApi({ past = [], pastFails = false, write } = {}) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn((url, opts = {}) => {
    const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url, method, body });
    let answer = { success: true };
    if (url.startsWith('/api/songs/search')) answer = { success: true, results: [GRACE, ABIDE] };
    else if (url.startsWith('/api/worship/requests?')) answer = pastFails ? { success: false } : { success: true, requests: past };
    else if (write) answer = write(url, method, body) || answer;
    return Promise.resolve({ json: () => Promise.resolve(answer) });
  }));
  return calls;
}
const requested = () => screen.getByRole('region', { name: 'Requested songs' });

afterEach(() => { vi.unstubAllGlobals(); });

describe('asking for a song', () => {
  test('for a particular day, with a note; the form clears and thanks the member', async () => {
    const calls = mockApi();
    const onChanged = vi.fn();
    render(<RequestsTab overview={overview()} user={ME} onChanged={onChanged} />);
    expect(screen.getByRole('button', { name: 'Ask for this song' })).toBeDisabled();
    // Each day is offered once, however many services it has.
    const when = screen.getByRole('combobox');
    expect(within(when).getAllByRole('option')).toHaveLength(3);
    fireEvent.change(screen.getByLabelText('Song to request'), { target: { value: 'abide' } });
    fireEvent.mouseDown(await screen.findByRole('option', { name: /Abide With Me/ }));
    fireEvent.change(when, { target: { value: '2026-10-07' } });
    fireEvent.change(screen.getByLabelText(/Why, or anything/), { target: { value: 'For Dad' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask for this song' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Thank you — “Abide With Me” is on the list for the song leaders.');
    expect(calls.filter(c => c.method === 'POST')).toEqual([{ url: '/api/worship/requests', method: 'POST', body: { songId: 11, forDate: '2026-10-07', note: 'For Dad' } }]);
    expect(onChanged).toHaveBeenCalled();
    expect(when).toHaveValue('');
    expect(screen.getByLabelText(/Why, or anything/)).toHaveValue('');
    expect(screen.getByLabelText('Song to request')).toBeInTheDocument();
  });

  test('a request the server refuses shows why and keeps the song chosen', async () => {
    mockApi({ write: () => ({ success: false, error: 'You already asked for that one' }) });
    const onChanged = vi.fn();
    render(<RequestsTab overview={overview()} user={ME} onChanged={onChanged} />);
    fireEvent.change(screen.getByLabelText('Song to request'), { target: { value: 'grace' } });
    fireEvent.mouseDown(await screen.findByRole('option', { name: /Amazing Grace/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask for this song' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You already asked for that one');
    expect(screen.getByText('Amazing Grace')).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe('the requests', () => {
  test('with none waiting, says so', () => {
    mockApi();
    render(<RequestsTab overview={overview()} user={ME} onChanged={vi.fn()} />);
    expect(within(requested()).getByText('No requests waiting.')).toBeInTheDocument();
  });

  test('each says who asked, for when, which service has it planned, and the asker\'s note', () => {
    mockApi();
    render(<RequestsTab user={ME} onChanged={vi.fn()} overview={overview({ requests: [
      req({ id: 1, requestedBy: 4, forDate: '2026-10-04', note: 'For my mother' }),
      req({ id: 2, song: ABIDE, requesterName: '', requestedBy: null, status: 'planned', plan: { id: 7, service: 'Sunday AM', date: '2026-10-04' } }),
    ] })} />);
    const [mine, planned] = within(requested()).getAllByRole('listitem');
    expect(mine).toHaveTextContent('Amazing GracePFTL 123');
    expect(mine).toHaveTextContent(/Asked by you · for \w+/);
    expect(mine).toHaveTextContent('For my mother');
    expect(mine).toHaveTextContent('Waiting');
    expect(planned).toHaveTextContent('Asked by a member · in the Sunday AM on');
    expect(planned).toHaveTextContent('Planned');
    // Only the asker can withdraw, and only while it waits.
    expect(within(mine).getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
    expect(within(planned).queryByRole('button')).not.toBeInTheDocument();
  });

  test('a song keeper marks a request sung or declines it', async () => {
    const calls = mockApi();
    const onChanged = vi.fn();
    render(<RequestsTab user={ME} onChanged={onChanged} overview={overview({ keepsSongs: true, requests: [req({ id: 1 }), req({ id: 2, song: ABIDE })] })} />);
    const [first, second] = within(requested()).getAllByRole('listitem');
    fireEvent.click(within(first).getByRole('button', { name: 'Mark sung' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    fireEvent.click(within(second).getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    expect(calls.filter(c => c.method === 'PATCH')).toEqual([
      { url: '/api/worship/requests/1', method: 'PATCH', body: { status: 'done' } },
      { url: '/api/worship/requests/2', method: 'PATCH', body: { status: 'declined' } },
    ]);
  });

  test('a change the server refuses is shown', async () => {
    mockApi({ write: () => ({ success: false, error: 'Request not found' }) });
    render(<RequestsTab user={ME} onChanged={vi.fn()} overview={overview({ canOrganize: true, requests: [req()] })} />);
    fireEvent.click(within(requested()).getByRole('button', { name: 'Decline' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Request not found');
  });
});

describe('earlier requests', () => {
  test('load when asked for, and a song keeper can reopen one', async () => {
    const calls = mockApi({ past: [req({ id: 5, status: 'done' }), req({ id: 6, status: 'withdrawn', song: ABIDE }), req({ id: 7, status: 'declined' })] });
    const onChanged = vi.fn();
    render(<RequestsTab user={ME} onChanged={onChanged} overview={overview({ keepsSongs: true })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show earlier requests' }));
    const earlier = screen.getByRole('region', { name: 'Earlier requests' });
    expect(within(earlier).getByText('Loading…')).toBeInTheDocument();
    const rows = await within(earlier).findAllByRole('listitem');
    expect(rows.map(r => within(r).getByText(/^(Sung|Withdrawn|Declined)$/).textContent)).toEqual(['Sung', 'Withdrawn', 'Declined']);
    expect(calls.some(c => c.url === '/api/worship/requests?status=done,declined,withdrawn')).toBe(true);
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(calls.filter(c => c.method === 'PATCH')).toEqual([{ url: '/api/worship/requests/5', method: 'PATCH', body: { status: 'open' } }]));
  });

  test('a member who does not keep the songs cannot reopen them', async () => {
    mockApi({ past: [req({ id: 5, status: 'done' })] });
    render(<RequestsTab user={ME} onChanged={vi.fn()} overview={overview()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show earlier requests' }));
    const earlier = screen.getByRole('region', { name: 'Earlier requests' });
    await within(earlier).findByText('Sung');
    expect(within(earlier).queryByRole('button')).not.toBeInTheDocument();
  });

  test('none, or none that could be read, says "None yet."', async () => {
    mockApi({ pastFails: true });
    render(<RequestsTab user={ME} onChanged={vi.fn()} overview={overview()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show earlier requests' }));
    expect(await screen.findByText('None yet.')).toBeInTheDocument();
  });
});
