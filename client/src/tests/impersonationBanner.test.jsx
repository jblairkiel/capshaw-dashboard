import { render, screen, fireEvent } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import ImpersonationBanner from '../components/ImpersonationBanner';

// The rest of the banner is in impersonation.test.jsx; these cover the wait
// and the replies that are not a clean yes or no.

afterEach(() => { vi.unstubAllGlobals(); });

const MEMBER = { id: 2, name: 'Mel', role: 'approved' };
const ADMIN  = { id: 1, name: 'Ada' };

describe('ImpersonationBanner — stopping', () => {
  test('says "Stopping…" and cannot be pressed twice while it waits', async () => {
    let finish;
    const fetchMock = vi.fn(() => new Promise(r => { finish = r; }));
    vi.stubGlobal('fetch', fetchMock);
    const onStopped = vi.fn();
    render(<ImpersonationBanner user={MEMBER} impersonatedBy={ADMIN} onStopped={onStopped} />);

    fireEvent.click(screen.getByRole('button', { name: 'Back to my own account' }));
    const button = await screen.findByRole('button', { name: 'Stopping…' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/impersonate', { method: 'DELETE', credentials: 'include' });

    finish({ json: () => Promise.resolve({ success: true, user: ADMIN }) });
    await vi.waitFor(() => expect(onStopped).toHaveBeenCalledWith(ADMIN));
  });

  test('a reply that is not JSON says it could not stop, and lets them try again', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('html')) })));
    const onStopped = vi.fn();
    render(<ImpersonationBanner user={MEMBER} impersonatedBy={ADMIN} onStopped={onStopped} />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to my own account' }));
    expect(await screen.findByText('Could not stop')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to my own account' })).toBeEnabled();
    expect(onStopped).not.toHaveBeenCalled();
  });

  test('a network failure is shown too', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('Failed to fetch'))));
    render(<ImpersonationBanner user={MEMBER} impersonatedBy={ADMIN} onStopped={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to my own account' }));
    expect(await screen.findByText('Failed to fetch')).toBeInTheDocument();
  });

  test('copes with the names not being known yet', () => {
    render(<ImpersonationBanner user={null} impersonatedBy={null} onStopped={() => {}} />);
    expect(screen.getByText(/You are seeing the portal as/)).toBeInTheDocument();
  });
});
