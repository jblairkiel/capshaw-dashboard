import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { useEffect } from 'react';
import App from '../App';
import ConnectionBanner from '../components/ConnectionBanner';
import ConnectionBoundary from '../components/ConnectionBoundary';
import {
  installConnectionWatch, getConnection, subscribe, resetConnection,
  reportLoadFailure, retry, dismiss, SLOW_AFTER_MS,
} from '../lib/connection';

// A stand-in window: its own fetch, timers and online/offline events, so the
// watch can be installed and taken off without touching the test's globals.
function fakeWindow({ fetchImpl, onLine = true } = {}) {
  const target = new EventTarget();
  return {
    fetch: vi.fn(fetchImpl || (() => Promise.resolve({ ok: true }))),
    location: { origin: 'https://members.example.org' },
    navigator: { onLine },
    setTimeout: (...a) => setTimeout(...a),
    clearTimeout: id => clearTimeout(id),
    addEventListener: (...a) => target.addEventListener(...a),
    removeEventListener: (...a) => target.removeEventListener(...a),
    dispatchEvent: e => target.dispatchEvent(e),
  };
}

const networkError = () => Promise.reject(new TypeError('Failed to fetch'));

beforeEach(() => resetConnection());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('connection watch', () => {
  test('a request that gets no answer is reported, and the error still reaches the page', async () => {
    const win = fakeWindow({ fetchImpl: networkError });
    installConnectionWatch(win);
    await expect(win.fetch('/api/members/data')).rejects.toThrow('Failed to fetch');
    expect(getConnection().failed).toBe(true);
  });

  test('an answered request passes through untouched', async () => {
    const res = { ok: false, status: 500 };
    const win = fakeWindow({ fetchImpl: () => Promise.resolve(res) });
    installConnectionWatch(win);
    await expect(win.fetch('/api/members/data', { method: 'POST' })).resolves.toBe(res);
    expect(getConnection().failed).toBe(false);
  });

  test('a page cancelling its own request is not a signal problem', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const win = fakeWindow({ fetchImpl: () => Promise.reject(abort) });
    installConnectionWatch(win);
    await expect(win.fetch('/api/x')).rejects.toBe(abort);
    expect(getConnection().failed).toBe(false);
  });

  test('another site failing says nothing about the member’s signal', async () => {
    const win = fakeWindow({ fetchImpl: networkError });
    installConnectionWatch(win);
    await expect(win.fetch('https://maps.example.com/tile.png')).rejects.toThrow();
    await expect(win.fetch(new URL('https://other.example.com/a'))).rejects.toThrow();
    await expect(win.fetch('http://[bad')).rejects.toThrow();
    expect(getConnection().failed).toBe(false);
  });

  test('a Request object to this site is watched too', async () => {
    const win = fakeWindow({ fetchImpl: networkError });
    installConnectionWatch(win);
    await expect(win.fetch({ url: 'https://members.example.org/api/a', method: 'GET' })).rejects.toThrow();
    expect(getConnection().failed).toBe(true);
  });

  test('a read that waits too long is counted as slow until it settles', async () => {
    vi.useFakeTimers();
    let finish;
    const win = fakeWindow({ fetchImpl: () => new Promise(r => { finish = r; }) });
    installConnectionWatch(win);
    const pending = win.fetch('/api/members/data');
    vi.advanceTimersByTime(SLOW_AFTER_MS - 1);
    expect(getConnection().slow).toBe(0);
    vi.advanceTimersByTime(1);
    expect(getConnection().slow).toBe(1);
    finish({ ok: true });
    await pending;
    expect(getConnection().slow).toBe(0);
  });

  test('a slow read that then fails stops counting as slow', async () => {
    vi.useFakeTimers();
    let fail;
    const win = fakeWindow({ fetchImpl: () => new Promise((_, r) => { fail = r; }) });
    installConnectionWatch(win);
    const pending = win.fetch('/api/members/data');
    vi.advanceTimersByTime(SLOW_AFTER_MS);
    fail(new TypeError('Failed to fetch'));
    await expect(pending).rejects.toThrow();
    expect(getConnection()).toMatchObject({ slow: 0, failed: true });
  });

  test('uploads are never counted as slow', () => {
    vi.useFakeTimers();
    const win = fakeWindow({ fetchImpl: () => new Promise(() => {}) });
    installConnectionWatch(win);
    win.fetch('/api/photos', { method: 'post' });
    win.fetch({ url: '/api/photos', method: 'PUT' });
    vi.advanceTimersByTime(SLOW_AFTER_MS * 2);
    expect(getConnection().slow).toBe(0);
  });

  test('going offline is shown, and coming back loads again what was missed', () => {
    const win = fakeWindow();
    installConnectionWatch(win);
    win.dispatchEvent(new Event('offline'));
    expect(getConnection().offline).toBe(true);
    win.dispatchEvent(new Event('online'));
    expect(getConnection()).toMatchObject({ offline: false, retries: 1 });
  });

  test('coming back online with nothing missed reloads nothing', () => {
    const win = fakeWindow();
    installConnectionWatch(win);
    win.dispatchEvent(new Event('online'));
    expect(getConnection().retries).toBe(0);
  });

  test('a phone that starts with no connection says so at once', () => {
    installConnectionWatch(fakeWindow({ onLine: false }));
    expect(getConnection().offline).toBe(true);
  });

  test('is installed once, and can be taken off again', async () => {
    const win = fakeWindow({ fetchImpl: networkError });
    const original = win.fetch;
    const undo = installConnectionWatch(win);
    const watched = win.fetch;
    expect(installConnectionWatch(win)()).toBeUndefined();
    expect(win.fetch).toBe(watched);
    undo();
    expect(win.fetch).toBe(original);
    win.dispatchEvent(new Event('offline'));
    expect(getConnection().offline).toBe(false);
    expect(installConnectionWatch(null)()).toBeUndefined();
    expect(installConnectionWatch({})()).toBeUndefined();
  });

  test('try again and hide clear the message; listeners hear each change', () => {
    const heard = vi.fn();
    const stop = subscribe(heard);
    reportLoadFailure();
    reportLoadFailure();
    expect(heard).toHaveBeenCalledTimes(1);
    dismiss();
    expect(getConnection().failed).toBe(false);
    reportLoadFailure();
    retry();
    expect(getConnection()).toMatchObject({ failed: false, retries: 1 });
    stop();
    reportLoadFailure();
    expect(heard).toHaveBeenCalledTimes(4);
  });
});

describe('ConnectionBanner', () => {
  test('shows nothing while all is well', () => {
    render(<ConnectionBanner />);
    expect(screen.queryByTestId('connection-banner')).not.toBeInTheDocument();
  });

  test('a failed load says why, with Try again and a way to hide it', () => {
    render(<ConnectionBanner />);
    act(() => reportLoadFailure());
    expect(screen.getByRole('status')).toHaveTextContent('Part of this page didn’t load. Your signal may be weak.');
    fireEvent.click(screen.getByRole('button', { name: 'Hide this message' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    act(() => reportLoadFailure());
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(getConnection().retries).toBe(1);
  });

  test('offline comes first, and cannot be hidden', () => {
    const win = fakeWindow();
    installConnectionWatch(win);
    render(<ConnectionBanner />);
    act(() => { reportLoadFailure(); win.dispatchEvent(new Event('offline')); });
    expect(screen.getByRole('status')).toHaveTextContent(/You’re offline/);
    expect(screen.queryByRole('button', { name: 'Hide this message' })).not.toBeInTheDocument();
  });

  test('a slow load says it is still loading', async () => {
    vi.useFakeTimers();
    const win = fakeWindow({ fetchImpl: () => new Promise(() => {}) });
    installConnectionWatch(win);
    render(<ConnectionBanner />);
    win.fetch('/api/members/data');
    act(() => { vi.advanceTimersByTime(SLOW_AFTER_MS); });
    expect(screen.getByRole('status')).toHaveTextContent('Still loading. Your signal may be weak.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('ConnectionBoundary', () => {
  test('Try again draws the page afresh so it loads again', () => {
    const loads = vi.fn();
    function Page() { useEffect(() => { loads(); }, []); return <p>Page</p>; }
    render(<ConnectionBoundary><Page /></ConnectionBoundary>);
    expect(loads).toHaveBeenCalledTimes(1);
    act(() => reportLoadFailure());
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(loads).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Page')).toBeInTheDocument();
  });
});

describe('App with no signal', () => {
  test('a sign-in check with no answer says so, instead of showing the sign-in page', async () => {
    let online = false;
    vi.stubGlobal('fetch', vi.fn(url => {
      if (!online) return Promise.reject(new TypeError('Failed to fetch'));
      if (url.startsWith('/api/auth/me')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ user: null }) });
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, providers: ['google'] }) });
    }));
    reportLoadFailure();
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t reach the members site');
    expect(screen.queryByRole('link', { name: /sign in with google/i })).not.toBeInTheDocument();
    await waitFor(() => expect(getConnection().failed).toBe(false));

    online = true;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: /sign in with google/i })).toBeInTheDocument();
  });
});
