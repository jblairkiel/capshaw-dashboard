import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import PushInvite from '../components/PushInvite';

// The My Week card offering phone notifications: only from the Home Screen
// icon, only when push is on for the portal and not yet on this device; Not
// now up to three times, No thanks for good.

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });
const HERE = 'https://web.push.apple.com/this-phone';

function mockApi({ enabled = true, devices = [] } = {}) {
  const fetchMock = vi.fn((url, opts = {}) => {
    if (url === '/api/push' && !opts.method) {
      return respond({ success: true, enabled, publicKey: 'AQID', groups: [], prefs: {}, devices });
    }
    if (url === '/api/push/devices') return respond({ success: true, enabled, devices: [{ id: 1, endpoint: HERE }] });
    return respond({ success: false, error: 'unexpected' });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function stubBrowser({ standalone = true, endpoint = null, grant = 'granted' } = {}) {
  const sub = endpoint ? { endpoint } : null;
  const newSub = { endpoint: HERE, toJSON: () => ({ endpoint: HERE, keys: { p256dh: 'p', auth: 'a' } }) };
  const reg = { pushManager: { getSubscription: vi.fn().mockResolvedValue(sub), subscribe: vi.fn().mockResolvedValue(newSub) } };
  Object.defineProperty(window.navigator, 'serviceWorker', {
    configurable: true,
    value: { register: vi.fn().mockResolvedValue(reg), getRegistration: vi.fn().mockResolvedValue(reg), ready: Promise.resolve(reg) },
  });
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Linux; Android 14) Chrome/131' });
  window.PushManager = function PushManager() {};
  window.Notification = { permission: 'default', requestPermission: vi.fn().mockResolvedValue(grant) };
  window.matchMedia = vi.fn().mockReturnValue({ matches: standalone, addEventListener() {}, removeEventListener() {} });
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  vi.unstubAllGlobals();
  delete window.PushManager;
  delete window.Notification;
  delete window.navigator.serviceWorker;
});

const card = () => screen.findByRole('heading', { name: 'Get your bell on this phone?' });

describe('PushInvite', () => {
  test('offered from the Home Screen icon when push is on and this device is not', async () => {
    stubBrowser();
    mockApi();
    render(<PushInvite />);
    expect(await card()).toBeInTheDocument();
  });

  test('not offered in a browser tab', async () => {
    stubBrowser({ standalone: false });
    const fetchMock = mockApi();
    render(<PushInvite />);
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByRole('region', { name: 'Phone notifications' })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('not offered when push is not switched on, or is already on here', async () => {
    stubBrowser();
    mockApi({ enabled: false });
    const { unmount } = render(<PushInvite />);
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    unmount();

    stubBrowser({ endpoint: HERE });
    mockApi({ devices: [{ id: 1, endpoint: HERE }] });
    render(<PushInvite />);
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  test('Turn on asks the phone, sends the device, and points to Settings', async () => {
    stubBrowser();
    const fetchMock = mockApi();
    const onOpenSettings = vi.fn();
    render(<PushInvite onOpenSettings={onOpenSettings} />);
    await card();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(await screen.findByText('Phone notifications are on for this device.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u, o]) => u === '/api/push/devices' && o?.method === 'POST')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Choose what reaches your phone/ }));
    expect(onOpenSettings).toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('capshaw.pushInvite')).closed).toBe(true);
  });

  test('Not now hides it, and after three it is not offered again', async () => {
    stubBrowser();
    mockApi();
    for (let i = 0; i < 3; i += 1) {
      const { unmount } = render(<PushInvite />);
      await card();
      fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
      expect(screen.queryByRole('region')).not.toBeInTheDocument();
      unmount();
    }
    render(<PushInvite />);
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  test('No thanks is for good', async () => {
    stubBrowser();
    mockApi();
    const { unmount } = render(<PushInvite />);
    await card();
    fireEvent.click(screen.getByRole('button', { name: 'No thanks' }));
    unmount();
    render(<PushInvite />);
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  test('a phone that says no keeps the card, with the reason', async () => {
    stubBrowser({ grant: 'denied' });
    mockApi();
    render(<PushInvite />);
    await card();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(screen.getByText(/blocked for the portal/)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Turn on' })).toBeInTheDocument();
  });
});
