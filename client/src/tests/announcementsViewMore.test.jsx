// Announcements & Events, more of it: saving a change to an item, urgent and
// event cards with their details, a card's comments, a save the server
// refuses, a list that cannot be reached, and the fullscreen slideshow
// (moving between slides, pausing, timing, and leaving full screen).
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import AnnouncementsView from '../components/AnnouncementsView';

vi.mock('../components/EventComments', () => ({ default: ({ subjectType, subjectId }) => <div>Comments on {subjectType} {subjectId}</div> }));

const ADMIN = { id: 1, role: 'admin' };
const MEMBER = { id: 2, role: 'approved' };
const item = over => ({
  id: 1, type: 'announcement', title: 'Potluck Sunday', body: 'Bring a dish.',
  event_date: null, event_time: null, location: null, priority: 'normal', active: 1, ...over,
});

function mockApi(items, { write } = {}) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn((url, opts = {}) => {
    const method = opts.method || 'GET';
    calls.push({ url, method, body: opts.body ? JSON.parse(opts.body) : null });
    let body = { success: true, items };
    if (method !== 'GET') body = write?.(url, method) || (url.endsWith('/toggle') ? { success: true, active: 1 } : { success: true, item: { id: 9, ...JSON.parse(opts.body || '{}') } });
    return Promise.resolve({ json: () => Promise.resolve(body) });
  }));
  return calls;
}

beforeEach(() => { vi.stubGlobal('confirm', vi.fn(() => true)); });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete HTMLElement.prototype.requestFullscreen;
  delete HTMLElement.prototype.webkitRequestFullscreen;
  delete document.exitFullscreen;
  delete document.fullscreenElement;
});

describe('the list', () => {
  test('an urgent notice and an event show their kind and the event\'s date, time and place', async () => {
    mockApi([
      item({ id: 1, priority: 'urgent', title: 'Roads closed', body: '' }),
      item({ id: 2, type: 'event', title: 'Gospel Meeting', event_date: '2026-05-09', event_time: '7:00 PM', location: 'Auditorium' }),
    ]);
    render(<AnnouncementsView user={MEMBER} />);
    const urgent = (await screen.findByText('Roads closed')).closest('.card');
    expect(urgent).toHaveTextContent('Urgent');
    expect(urgent).toHaveClass('border-l-red-500');
    const event = screen.getByText('Gospel Meeting').closest('.card');
    expect(event).toHaveTextContent('Event');
    expect(event).toHaveTextContent(/📆 Saturday, May 9, 2026/);
    expect(event).toHaveTextContent('🕐 7:00 PM');
    expect(event).toHaveTextContent('📍 Auditorium');
    expect(screen.getByText('2 items')).toBeInTheDocument();
  });

  test('a card\'s comments open on request and close again', async () => {
    mockApi([item()]);
    render(<AnnouncementsView user={MEMBER} />);
    fireEvent.click(await screen.findByRole('button', { name: '💬 Comments' }));
    expect(screen.getByText('Comments on announcement 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide comments' }));
    expect(screen.queryByText('Comments on announcement 1')).not.toBeInTheDocument();
  });

  test('a list the server cannot be reached for says so', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    render(<AnnouncementsView user={MEMBER} />);
    expect(await screen.findByText('Could not load announcements.')).toBeInTheDocument();
  });

  test('an inactive item can be switched back on', async () => {
    const calls = mockApi([item({ active: 0 })]);
    render(<AnnouncementsView user={ADMIN} />);
    fireEvent.click(await screen.findByLabelText(/Show inactive/));
    fireEvent.click(screen.getByRole('button', { name: '○ Off' }));
    expect(await screen.findByRole('button', { name: '✓ On' })).toBeInTheDocument();
    expect(calls.filter(c => c.method === 'PATCH').map(c => c.url)).toEqual(['/api/announcements/1/toggle']);
  });

  test('a toggle the server refuses leaves the item as it was', async () => {
    mockApi([item()], { write: () => ({ success: false }) });
    render(<AnnouncementsView user={ADMIN} />);
    fireEvent.click(await screen.findByRole('button', { name: '✓ On' }));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.getByRole('button', { name: '✓ On' })).toBeInTheDocument();
  });
});

describe('editing', () => {
  test('a change to an item is saved in place, keeping it switched on', async () => {
    const calls = mockApi([item({ id: 4 })]);
    render(<AnnouncementsView user={ADMIN} />);
    fireEvent.click(await screen.findByTitle('Edit'));
    expect(screen.getByText('Edit Item')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '⚠️ Urgent' }));
    fireEvent.change(screen.getByDisplayValue('Potluck Sunday'), { target: { value: '  Potluck moved  ' } });
    fireEvent.change(screen.getByDisplayValue('Bring a dish.'), { target: { value: 'Bring two.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(await screen.findByText('Potluck moved')).toBeInTheDocument();
    expect(calls.filter(c => c.method === 'PUT')).toEqual([{
      url: '/api/announcements/4', method: 'PUT',
      body: { type: 'announcement', title: 'Potluck moved', body: 'Bring two.', priority: 'urgent', event_date: null, event_time: null, location: null, active: 1 },
    }]);
    expect(screen.getByText('Potluck moved').closest('.card')).toHaveTextContent('Urgent');
    expect(screen.queryByText('Edit Item')).not.toBeInTheDocument();
  });

  test('an event is saved with its date, time and place', async () => {
    const calls = mockApi([]);
    render(<AnnouncementsView user={ADMIN} />);
    fireEvent.click(await screen.findByRole('button', { name: /Add Item/ }));
    fireEvent.click(screen.getByRole('button', { name: '📅 Event' }));
    expect(screen.queryByRole('button', { name: '⚠️ Urgent' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("e.g. Men's Fellowship Breakfast"), { target: { value: 'Breakfast' } });
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '2026-06-06' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 8:00 AM'), { target: { value: ' 8:00 AM ' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. Fellowship Hall'), { target: { value: 'Fellowship Hall' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Breakfast');
    expect(calls.filter(c => c.method === 'POST')[0].body).toMatchObject({ type: 'event', title: 'Breakfast', event_date: '2026-06-06', event_time: '8:00 AM', location: 'Fellowship Hall' });
  });

  test('a save the server refuses shows why and keeps the editor open', async () => {
    mockApi([], { write: () => ({ success: false, error: 'Title is too long' }) });
    render(<AnnouncementsView user={ADMIN} />);
    fireEvent.click(await screen.findByRole('button', { name: /Add Item/ }));
    fireEvent.change(screen.getByPlaceholderText('e.g. Vacation Bible School Registration Open'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Title is too long')).toBeInTheDocument();
    expect(screen.getByText('New Item')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '✕' }));
    expect(screen.queryByText('New Item')).not.toBeInTheDocument();
  });
});

describe('the fullscreen slideshow', () => {
  const SLIDES = [
    item({ id: 1, title: 'Potluck Sunday' }),
    item({ id: 2, type: 'event', title: 'A very long title for the gospel meeting this coming spring', event_date: '2026-05-09', event_time: '7:00 PM', location: 'Auditorium', body: '' }),
    item({ id: 3, priority: 'urgent', title: 'Roads closed' }),
  ];
  async function open(items = SLIDES) {
    mockApi(items);
    render(<AnnouncementsView user={MEMBER} />);
    fireEvent.click(await screen.findByRole('button', { name: /Fullscreen Display/ }));
  }

  test('moves between slides by arrow buttons, keys and dots, wrapping round', async () => {
    await open();
    expect(screen.getByText('📢 Announcement')).toBeInTheDocument();
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText('📅 Upcoming Event')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('text-3xl');
    expect(screen.getByText('Saturday, May 9, 2026')).toBeInTheDocument();
    expect(screen.getByText('📍 Auditorium')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText('⚠ Urgent Announcement')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'a' });
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    // The dots, and the arrow buttons either side of them.
    const [prev, ...rest] = screen.getAllByRole('button').filter(b => !b.textContent && !b.title);
    const next = rest.pop();
    fireEvent.click(rest[1]);
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    fireEvent.click(next);
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    fireEvent.click(prev);
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
  });

  test('advances by itself at the chosen pace, and space or the button pauses it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    act(() => { vi.advanceTimersByTime(8000); });
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '5s' }));
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByTitle('Play')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(20000); });
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Play'));
    expect(screen.getByTitle('Pause')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
  });

  test('the controls fade after a few seconds and come back when the mouse moves', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open([SLIDES[0]]);
    const top = screen.getByText('Capshaw Church of Christ').closest('div').parentElement;
    expect(top).toHaveClass('opacity-100');
    act(() => { vi.advanceTimersByTime(3100); });
    expect(top).toHaveClass('opacity-0');
    fireEvent.mouseMove(top);
    expect(top).toHaveClass('opacity-100');
    // One slide: no arrows, dots or progress bar, and no advancing.
    expect(screen.getByText('1 / 1')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(60000); });
    expect(screen.getByText('Potluck Sunday')).toBeInTheDocument();
  });

  test('the exit button returns to the list', async () => {
    await open();
    fireEvent.click(screen.getByTitle('Exit (Esc)'));
    expect(await screen.findByText('Announcements & Events')).toBeInTheDocument();
  });

  test('goes full screen where it can, and leaving full screen leaves the slideshow', async () => {
    let full = null;
    HTMLElement.prototype.requestFullscreen = vi.fn(function request() { full = this; return Promise.resolve(); });
    document.exitFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full });
    await open();
    expect(HTMLElement.prototype.requestFullscreen).toHaveBeenCalled();
    // Escape is the browser's while full screen; the page waits for it to say so.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    full = null;
    fireEvent(document, new Event('fullscreenchange'));
    expect(await screen.findByText('Announcements & Events')).toBeInTheDocument();
  });

  test('an older browser\'s full screen is used where that is all there is', async () => {
    HTMLElement.prototype.webkitRequestFullscreen = vi.fn();
    await open();
    expect(HTMLElement.prototype.webkitRequestFullscreen).toHaveBeenCalled();
  });

  test('closing the slideshow while still full screen leaves full screen too', async () => {
    let full = null;
    HTMLElement.prototype.requestFullscreen = vi.fn(function request() { full = this; return Promise.resolve(); });
    document.exitFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full });
    await open();
    await waitFor(() => expect(full).not.toBeNull());
    fireEvent.click(screen.getByTitle('Exit (Esc)'));
    expect(document.exitFullscreen).toHaveBeenCalled();
  });
});
