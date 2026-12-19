import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import Header from '../components/Header';

// The portal's top bar: the church name, today's date, the notifications bell
// and the signed-in member's menu (role, tour, sign out).

const respond = body => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn(url => (url.startsWith('/api/notifications')
    ? respond({ success: true, unread: 0, notifications: [] })
    : respond({ success: true })));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const RAY = { id: 1, name: 'ray Harris', email: 'ray@example.com', role: 'approved', photo: '/photos/ray.jpg' };

const openMenu = () => fireEvent.click(screen.getByRole('button', { name: /ray Harris/ }));

describe('Header', () => {
  test('signed out: the church name and date, but no bell or menu', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 13, 10));
    render(<Header user={null} onLogout={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Capshaw Church of Christ' })).toBeInTheDocument();
    expect(screen.getByText('Sunday, December 13, 2026')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Notifications/ })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('signed in: the bell and the member\'s photo', async () => {
    render(<Header user={RAY} onLogout={() => {}} onGoToPage={() => {}} />);
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'ray Harris' })).toHaveAttribute('src', '/photos/ray.jpg');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/notifications/count', expect.anything()));
  });

  test('a photo that will not load falls back to the first initial', () => {
    render(<Header user={RAY} onLogout={() => {}} />);
    fireEvent.error(screen.getByRole('img', { name: 'ray Harris' }));
    expect(screen.queryByRole('img', { name: 'ray Harris' })).not.toBeInTheDocument();
    expect(screen.getByText('R')).toBeInTheDocument();
  });

  test('no photo and no name shows a question mark', () => {
    render(<Header user={{ id: 3, role: 'pending' }} onLogout={() => {}} />);
    expect(screen.getByText('?')).toBeInTheDocument();
  });

  test('the menu shows the email and the role badge, and closes when tapping outside', () => {
    const { container } = render(<Header user={RAY} onLogout={() => {}} />);
    openMenu();
    expect(screen.getByText('ray@example.com')).toBeInTheDocument();
    expect(screen.getByText('Member')).toBeInTheDocument();
    fireEvent.click(container.querySelector('.fixed.inset-0'));
    expect(screen.queryByText('ray@example.com')).not.toBeInTheDocument();
  });

  test('an account with no email says so, and shows its own role', () => {
    render(<Header user={{ ...RAY, email: '', role: 'admin' }} onLogout={() => {}} />);
    openMenu();
    expect(screen.getByText('No email')).toBeInTheDocument();
    expect(screen.getByText('Admin')).toBeInTheDocument();
  });

  test('Take the tour shows only when offered, and closes the menu', () => {
    const onTakeTour = vi.fn();
    const { rerender } = render(<Header user={RAY} onLogout={() => {}} />);
    openMenu();
    expect(screen.queryByRole('button', { name: 'Take the tour' })).not.toBeInTheDocument();

    rerender(<Header user={RAY} onLogout={() => {}} onTakeTour={onTakeTour} />);
    fireEvent.click(screen.getByRole('button', { name: 'Take the tour' }));
    expect(onTakeTour).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Take the tour' })).not.toBeInTheDocument();
  });

  test('Settings opens the Settings page and closes the menu', () => {
    const onGoToPage = vi.fn();
    render(<Header user={RAY} onLogout={() => {}} onGoToPage={onGoToPage} />);
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onGoToPage).toHaveBeenCalledWith('profile');
    expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument();
  });

  test('Sign out tells the server, then the app', async () => {
    const onLogout = vi.fn();
    render(<Header user={RAY} onLogout={onLogout} />);
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(onLogout).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
  });
});
