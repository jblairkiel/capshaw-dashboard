import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import CalendarView from '../components/CalendarView';

const NOW = new Date(2026, 4, 15); // 15 May 2026

const BREAKFAST = {
  id: 1, type: 'event', title: 'Fellowship Breakfast', body: '',
  event_date: '2026-05-09', event_time: '8:00 AM', location: 'Fellowship Hall',
  priority: 'normal', active: 1, created_at: '',
};
const SINGING = { ...BREAKFAST, id: 3, title: 'Singing Night', event_date: '2026-05-15', event_time: '6:00 PM', location: '' };
const JUNE    = { ...BREAKFAST, id: 4, title: 'Summer Picnic', event_date: '2026-06-06' };
const SIGNUP  = { listId: 9, dateId: 21, date: '2026-05-09', title: 'Nursery helpers', time: '', note: '', needed: 2, stillNeeded: 1, names: 1, closed: false };

function mockApi(items = [BREAKFAST, SINGING, JUNE], signups = [SIGNUP]) {
  vi.stubGlobal('fetch', vi.fn(url => Promise.resolve({
    json: () => Promise.resolve(String(url).includes('signups') ? { success: true, dates: signups } : { success: true, items }),
  })));
}

function phone(isPhone) {
  vi.stubGlobal('matchMedia', vi.fn(query => ({
    matches: isPhone && query === '(max-width: 639px)',
    addEventListener: () => {},
    removeEventListener: () => {},
  })));
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  mockApi();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the calendar on a phone', () => {
  test('shows the month as a list of days with something on, not a grid', async () => {
    phone(true);
    render(<CalendarView user={{ role: 'approved', areas: [] }} />);
    const list = await screen.findByRole('list', { name: 'Events this month' });
    const days = within(list).getAllByRole('listitem');
    expect(days).toHaveLength(2);
    expect(within(days[0]).getByText('Fellowship Breakfast')).toBeInTheDocument();
    expect(within(days[0]).getByText('8:00 AM · Fellowship Hall')).toBeInTheDocument();
    expect(within(days[0]).getByText('Nursery helpers')).toBeInTheDocument();
    expect(within(days[0]).getByText('1 still needed')).toBeInTheDocument();
    expect(within(days[1]).getByText('Today')).toBeInTheDocument();
    expect(within(days[1]).getByText('Singing Night')).toBeInTheDocument();
    expect(screen.queryByText('Summer Picnic')).toBeNull();
    expect(screen.queryByText('Wed')).toBeNull();
  });

  test('a member taps an event to read it, with a way to add it to their calendar', async () => {
    phone(true);
    render(<CalendarView user={{ role: 'approved', areas: [] }} />);
    fireEvent.click(await screen.findByText('Singing Night'));
    const dialog = await screen.findByRole('dialog', { name: 'Singing Night' });
    expect(within(dialog).getByRole('link', { name: /Add to my calendar/ })).toHaveAttribute('href', '/api/announcements/3/calendar.ics');
  });

  test('tapping a sign-up opens it', async () => {
    phone(true);
    const onOpenSignup = vi.fn();
    render(<CalendarView user={{ role: 'approved', areas: [] }} onOpenSignup={onOpenSignup} />);
    fireEvent.click(await screen.findByText('Nursery helpers'));
    expect(onOpenSignup).toHaveBeenCalledWith(9);
  });

  test('an editor taps an event to edit it, and can add it to their calendar too', async () => {
    phone(true);
    render(<CalendarView user={{ role: 'admin' }} />);
    fireEvent.click(await screen.findByText('Fellowship Breakfast'));
    expect(await screen.findByText('Edit event')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Add to my calendar/ })).toHaveAttribute('href', '/api/announcements/1/calendar.ics');
  });

  test('a month with nothing on says so', async () => {
    phone(true);
    mockApi([], []);
    render(<CalendarView user={{ role: 'approved', areas: [] }} />);
    expect(await screen.findByText('Nothing on the calendar this month.')).toBeInTheDocument();
  });

  test('a wider screen keeps the grid', async () => {
    phone(false);
    render(<CalendarView user={{ role: 'approved', areas: [] }} />);
    await screen.findByText(/Fellowship Breakfast/);
    expect(screen.getByText('Wed')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Events this month' })).toBeNull();
  });

  test('a hidden event offers no calendar file', async () => {
    phone(true);
    mockApi([{ ...SINGING, active: 0 }], []);
    render(<CalendarView user={{ role: 'approved', areas: [] }} />);
    fireEvent.click(await screen.findByText('Singing Night'));
    await screen.findByRole('dialog', { name: 'Singing Night' });
    expect(screen.queryByRole('link', { name: /Add to my calendar/ })).toBeNull();
  });
});
