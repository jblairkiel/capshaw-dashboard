import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import CalendarView from '../components/CalendarView';

// More of the church calendar: a member reading an event, deleting one,
// every field of the editor, how events are coloured and ordered, and
// sign-ups opened without a handler.

const NOW = new Date(2026, 4, 15); // 15 May 2026

const EVENT = {
  id: 1, type: 'event', title: 'Fellowship Breakfast', body: 'Pancakes and eggs.',
  event_date: '2026-05-09', event_time: '8:00 AM', location: 'Fellowship Hall',
  priority: 'normal', active: 1,
};

function mockApi({ items = [EVENT], write = { success: true }, signups = [] } = {}) {
  const fetchMock = vi.fn((url, options = {}) => {
    let body;
    if (String(url).startsWith('/api/comments/')) body = { success: true, comments: [], canReply: false };
    else if (String(url) === '/api/signups/calendar') body = { success: true, dates: signups };
    else if (options.method && options.method !== 'GET') body = write;
    else body = { success: true, items };
    return Promise.resolve({ json: () => Promise.resolve(body) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const ADMIN = { role: 'admin' };
const MEMBER = { role: 'approved', areas: [] };

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('reading an event', () => {
  test('a member opens the details and the conversation, and closes them', async () => {
    const fetchMock = mockApi();
    render(<CalendarView user={MEMBER} />);
    fireEvent.click(await screen.findByText(/Fellowship Breakfast/));

    const dialog = screen.getByRole('dialog', { name: 'Fellowship Breakfast' });
    expect(within(dialog).getByText(/Saturday, May 9, 2026/)).toBeInTheDocument();
    expect(within(dialog).getByText('🕐 8:00 AM')).toBeInTheDocument();
    expect(within(dialog).getByText('📍 Fellowship Hall')).toBeInTheDocument();
    expect(within(dialog).getByText('Pancakes and eggs.')).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/comments/announcement/1', expect.anything()));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('clicking outside the details closes them; inside does not', async () => {
    mockApi({ items: [{ ...EVENT, event_time: '', location: '', body: '' }] });
    render(<CalendarView user={MEMBER} />);
    fireEvent.click(await screen.findByText(/Fellowship Breakfast/));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText(/🕐/)).not.toBeInTheDocument();
    fireEvent.click(dialog);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(dialog.parentElement);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('a member clicking a day opens nothing', async () => {
    mockApi();
    render(<CalendarView user={MEMBER} />);
    await screen.findByText(/Fellowship Breakfast/);
    fireEvent.click(screen.getByText('21'));
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.getByText(/Ask the church office to add or change one/)).toBeInTheDocument();
  });

  test('somebody with the calendar area can edit, without being an admin', async () => {
    mockApi();
    render(<CalendarView user={{ role: 'approved', areas: ['calendar'] }} />);
    expect(await screen.findByRole('button', { name: 'Add event' })).toBeInTheDocument();
  });
});

describe('the grid', () => {
  test('events on one day are ordered untimed first, then by time, and coloured by kind', async () => {
    mockApi({ items: [
      { ...EVENT, id: 2, title: 'Late one', event_time: '7:00 PM' },
      { ...EVENT, id: 3, title: 'All day', event_time: '' },
      { ...EVENT, id: 4, title: 'Urgent', event_time: '1:00 PM', priority: 'urgent' },
      { ...EVENT, id: 5, title: 'Hidden', event_time: '2:00 PM', active: 0 },
      { ...EVENT, id: 6, title: 'Notice', event_time: '3:00 PM', type: 'announcement' },
    ] });
    render(<CalendarView user={ADMIN} />);
    await screen.findByText('All day');
    const titles = screen.getAllByRole('button').map(b => b.textContent).filter(t => /All day|Late one|Urgent|Hidden|Notice/.test(t));
    expect(titles).toEqual(['All day', '1:00 PM Urgent', '2:00 PM Hidden', '3:00 PM Notice', '7:00 PM Late one']);
    expect(screen.getByText('Urgent').closest('button').className).toMatch(/bg-red-100/);
    expect(screen.getByText('Hidden').closest('button').className).toMatch(/line-through/);
    expect(screen.getByText('Notice').closest('button').className).toMatch(/bg-amber-100/);
    expect(screen.getByText('All day').closest('button')).toHaveAttribute('title', 'Fellowship Hall');
    expect(screen.getByText(/5 events this month/)).toBeInTheDocument();
  });

  test('today is marked', async () => {
    mockApi({ items: [] });
    render(<CalendarView user={ADMIN} />);
    await screen.findByText(/0 events this month/);
    expect(screen.getByText('15').className).toMatch(/font-bold/);
  });

  test('going back from January reaches December of the year before', async () => {
    vi.setSystemTime(new Date(2026, 0, 10));
    mockApi({ items: [] });
    render(<CalendarView user={ADMIN} />);
    await screen.findByText('January 2026');
    fireEvent.click(screen.getByLabelText('Previous month'));
    expect(screen.getByText('December 2025')).toBeInTheDocument();
  });

  test('a load failure with no message of its own says the calendar could not load', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: false }) })));
    render(<CalendarView user={ADMIN} />);
    expect(await screen.findByText('Could not load the calendar')).toBeInTheDocument();
  });

  test('a sign-up answer that is not a list shows no sign-ups', async () => {
    vi.stubGlobal('fetch', vi.fn(url => Promise.resolve({
      json: () => Promise.resolve(String(url) === '/api/signups/calendar' ? { success: true, dates: 'nope' } : { success: true, items: [EVENT] }),
    })));
    render(<CalendarView user={ADMIN} />);
    await screen.findByText(/Fellowship Breakfast/);
    expect(screen.queryByText(/Sign-up:/)).not.toBeInTheDocument();
  });
});

describe('sign-ups on the grid', () => {
  test('a filled sign-up and an open-ended one say so on hover, and one is counted singly', async () => {
    mockApi({ items: [], signups: [
      { listId: 7, dateId: 70, title: 'Meal train', closed: false, date: '2026-05-12', time: '17:00', note: 'Bring a dish', needed: 2, stillNeeded: 0, names: 2 },
      { listId: 8, dateId: 80, title: 'Prayer list', closed: false, date: '2026-06-12', time: '', note: '', needed: 0, stillNeeded: 0, names: 3 },
    ] });
    render(<CalendarView user={ADMIN} />);
    const meal = await screen.findByRole('button', { name: 'Sign-up: Meal train' });
    expect(meal).toHaveAttribute('title', '17:00 · Bring a dish · Filled');
    expect(screen.getByText(/0 events this month · 1 sign-up ·/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Next month'));
    expect(screen.getByRole('button', { name: 'Sign-up: Prayer list' })).toHaveAttribute('title', '3 signed up');
  });

  test('with no handler, choosing a sign-up goes to its page', async () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign });
    mockApi({ items: [], signups: [
      { listId: 7, dateId: 70, title: 'Meal train', closed: true, date: '2026-05-12', time: '', note: '', needed: 1, stillNeeded: 1, names: 0 },
    ] });
    render(<CalendarView user={ADMIN} />);
    const closed = await screen.findByRole('button', { name: 'Sign-up: Meal train' });
    expect(closed).toHaveAttribute('title', 'Closed');
    fireEvent.click(closed);
    expect(assign).toHaveBeenCalledWith('/?page=signups&list=7');
  });
});

describe('the editor', () => {
  test('Add event opens a new event dated the first of the month, with every field sent', async () => {
    const fetchMock = mockApi();
    render(<CalendarView user={ADMIN} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add event' }));
    const form = screen.getByRole('button', { name: 'Save' }).closest('form');
    expect(within(form).getByText('New event')).toBeInTheDocument();
    expect(within(form).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();

    fireEvent.change(within(form).getByLabelText(/^Title/), { target: { value: 'Singing' } });
    fireEvent.change(within(form).getByLabelText('Time'), { target: { value: '6:00 PM' } });
    fireEvent.change(within(form).getByLabelText('Location'), { target: { value: 'Auditorium' } });
    fireEvent.change(within(form).getByLabelText('Details'), { target: { value: 'Come sing' } });
    fireEvent.change(within(form).getByLabelText('Shows as'), { target: { value: 'announcement' } });
    fireEvent.change(within(form).getByLabelText('Priority'), { target: { value: 'urgent' } });
    fireEvent.click(within(form).getByLabelText('Visible on the announcements page'));
    fireEvent.change(form.querySelector('input[type="date"]'), { target: { value: '2026-05-30' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByText('New event')).not.toBeInTheDocument());
    const post = fetchMock.mock.calls.find(c => c[1]?.method === 'POST');
    expect(JSON.parse(post[1].body)).toEqual({
      type: 'announcement', title: 'Singing', body: 'Come sing', event_date: '2026-05-30',
      event_time: '6:00 PM', location: 'Auditorium', priority: 'urgent', active: 0,
    });
  });

  test('a refused save shows the server\'s reason, or a plain one', async () => {
    mockApi({ write: { success: false } });
    render(<CalendarView user={ADMIN} />);
    fireEvent.click(await screen.findByText(/Fellowship Breakfast/));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Could not save')).toBeInTheDocument();
  });

  test('deleting asks first, then deletes and closes', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const fetchMock = mockApi();
    render(<CalendarView user={ADMIN} />);
    fireEvent.click(await screen.findByText(/Fellowship Breakfast/));
    expect(screen.getByText('Edit event')).toBeInTheDocument();
    const del = screen.getByRole('button', { name: 'Delete' });

    fireEvent.click(del);
    expect(confirmSpy).toHaveBeenCalledWith('Delete this event?');
    expect(fetchMock.mock.calls.some(c => c[1]?.method === 'DELETE')).toBe(false);

    fireEvent.click(del);
    await waitFor(() => expect(screen.queryByText('Edit event')).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith('/api/announcements/1', expect.objectContaining({ method: 'DELETE' }));
  });

  test('a refused delete says why and keeps the editor open', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockApi({ write: { success: false, error: 'Locked' } });
    render(<CalendarView user={ADMIN} />);
    fireEvent.click(await screen.findByText(/Fellowship Breakfast/));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Locked')).toBeInTheDocument();
    expect(screen.getByText('Edit event')).toBeInTheDocument();
  });

  test('a delete with no reason of its own says it could not delete', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockApi({ write: { success: false } });
    render(<CalendarView user={ADMIN} />);
    fireEvent.click(await screen.findByText(/Fellowship Breakfast/));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Could not delete')).toBeInTheDocument();
  });

  test('Cancel, and clicking outside, close it; clicking inside does not', async () => {
    mockApi();
    render(<CalendarView user={ADMIN} />);
    fireEvent.click(await screen.findByText(/Fellowship Breakfast/));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Edit event')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(/Fellowship Breakfast/));
    const panel = screen.getByText('Edit event').closest('form').parentElement;
    fireEvent.click(panel);
    expect(screen.getByText('Edit event')).toBeInTheDocument();
    fireEvent.click(panel.parentElement);
    expect(screen.queryByText('Edit event')).not.toBeInTheDocument();
  });
});
