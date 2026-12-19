import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import PhoneNotifications from '../components/PhoneNotifications';
import { deviceSupport, keyBytes, showBadge } from '../lib/push';

// Settings → Notifications → Phone notifications: off until turned on for a
// device, what each kind of phone is told when it cannot be turned on here,
// the device list, the group choices, quiet hours and the test push.

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

const GROUPS = [
  { id: 'serving', label: 'Your serving and turns', help: 'Replacements.' },
  { id: 'replies', label: 'Replies and answers', help: 'Replies.' },
];
const PREFS = { groups: { serving: true, replies: false }, quiet: { on: true, from: 21, to: 7 } };
const HERE = 'https://web.push.apple.com/this-phone';
const OTHER = 'https://fcm.googleapis.com/fcm/send/other';

function payload(over = {}) {
  return { success: true, enabled: true, publicKey: 'BAAA', groups: GROUPS, prefs: PREFS, devices: [], ...over };
}

function mockApi(state = payload(), routes = {}) {
  const fetchMock = vi.fn((url, opts = {}) => {
    const key = `${opts.method || 'GET'} ${url}`;
    if (key in routes) {
      const r = routes[key];
      return typeof r === 'function' ? r(opts) : respond(r);
    }
    if (url === '/api/push') return respond(state);
    return respond({ success: false, error: `unexpected ${key}` });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

// A browser that can do push, with or without a subscription already.
function stubBrowser({ endpoint = null, permission = 'default', grant = 'granted', userAgent = 'Mozilla/5.0 (Linux; Android 14) Chrome/131' } = {}) {
  const sub = endpoint
    ? { endpoint, unsubscribe: vi.fn().mockResolvedValue(true), toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }) }
    : null;
  const newSub = { endpoint: HERE, toJSON: () => ({ endpoint: HERE, keys: { p256dh: 'p', auth: 'a' } }) };
  const pushManager = {
    getSubscription: vi.fn().mockResolvedValue(sub),
    subscribe: vi.fn().mockImplementation(async () => { pushManager.getSubscription.mockResolvedValue(newSub); return newSub; }),
  };
  const reg = { pushManager };
  Object.defineProperty(window.navigator, 'serviceWorker', {
    configurable: true,
    value: { register: vi.fn().mockResolvedValue(reg), getRegistration: vi.fn().mockResolvedValue(reg), ready: Promise.resolve(reg) },
  });
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: userAgent });
  window.PushManager = function PushManager() {};
  window.Notification = { permission, requestPermission: vi.fn().mockResolvedValue(grant) };
  return { pushManager, sub };
}

beforeEach(() => { stubBrowser(); });
afterEach(() => {
  vi.unstubAllGlobals();
  delete window.PushManager;
  delete window.Notification;
  delete window.navigator.serviceWorker;
});

describe('PhoneNotifications', () => {
  test('says so when push is not switched on for the portal', async () => {
    mockApi(payload({ enabled: false }));
    render(<PhoneNotifications />);
    expect(await screen.findByText(/aren.t switched on for the portal yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn on for this phone' })).not.toBeInTheDocument();
  });

  test('an iPhone in Safari is shown how to add the Home Screen icon instead of a button', async () => {
    stubBrowser({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)' });
    mockApi();
    render(<PhoneNotifications />);
    expect(await screen.findByText(/Add to Home Screen/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn on for this phone' })).not.toBeInTheDocument();
  });

  test('turning it on asks the phone, subscribes, and sends the device to the server', async () => {
    const { pushManager } = stubBrowser();
    const fetchMock = mockApi(payload(), {
      'POST /api/push/devices': () => respond(payload({ devices: [{ id: 5, label: 'Android phone', endpoint: HERE, addedAt: '2026-12-19 15:00:00' }] })),
    });
    render(<PhoneNotifications />);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on for this phone' }));

    expect(await screen.findByText('Phone notifications are on for this device.')).toBeInTheDocument();
    expect(window.Notification.requestPermission).toHaveBeenCalled();
    expect(pushManager.subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
    const post = fetchMock.mock.calls.find(([u, o]) => u === '/api/push/devices' && o?.method === 'POST');
    expect(JSON.parse(post[1].body)).toEqual({ subscription: { endpoint: HERE, keys: { p256dh: 'p', auth: 'a' } } });

    const list = screen.getByRole('list', { name: 'Devices' });
    expect(within(list).getByText('Android phone')).toBeInTheDocument();
    expect(within(list).getByText('This device')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn on for this phone' })).not.toBeInTheDocument();
  });

  test('saying no on the phone leaves it off, with a reason', async () => {
    stubBrowser({ grant: 'denied' });
    const fetchMock = mockApi();
    render(<PhoneNotifications />);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on for this phone' }));
    expect(await screen.findByText(/blocked for the portal on this device/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/push/devices')).toBe(false);
  });

  test('a device that already said no is told how to allow it', async () => {
    stubBrowser({ permission: 'denied' });
    mockApi();
    render(<PhoneNotifications />);
    expect(await screen.findByText(/Allow them in the device.s settings/)).toBeInTheDocument();
  });

  test('with a device on, the choices show and save', async () => {
    stubBrowser({ endpoint: HERE });
    const devices = [{ id: 5, label: 'iPhone', endpoint: HERE, addedAt: '2026-12-19 15:00:00' }];
    const fetchMock = mockApi(payload({ devices }), {
      'PATCH /api/push/prefs': opts => {
        const change = JSON.parse(opts.body);
        return respond(payload({ devices, prefs: { ...PREFS, groups: { ...PREFS.groups, ...change.groups }, quiet: { ...PREFS.quiet, ...change.quiet } } }));
      },
    });
    render(<PhoneNotifications />);
    const replies = await screen.findByRole('checkbox', { name: /Replies and answers/ });
    expect(screen.getByRole('checkbox', { name: /Your serving and turns/ })).toBeChecked();
    expect(replies).not.toBeChecked();

    fireEvent.click(replies);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Replies and answers/ })).toBeChecked());
    const patch = fetchMock.mock.calls.find(([u]) => u === '/api/push/prefs');
    expect(JSON.parse(patch[1].body)).toEqual({ groups: { replies: true } });

    expect(screen.getByRole('combobox', { name: 'Quiet hours start' })).toHaveValue('21');
    fireEvent.change(screen.getByRole('combobox', { name: 'Quiet hours end' }), { target: { value: '6' } });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Quiet hours end' })).toHaveValue('6'));
  });

  test('a test notification can be sent', async () => {
    stubBrowser({ endpoint: HERE });
    mockApi(payload({ devices: [{ id: 5, label: 'iPhone', endpoint: HERE }] }), {
      'POST /api/push/test': { success: true, sent: 1, total: 1 },
    });
    render(<PhoneNotifications />);
    fireEvent.click(await screen.findByRole('button', { name: 'Send a test notification' }));
    expect(await screen.findByText(/Test sent/)).toBeInTheDocument();
  });

  test('turning off this device unsubscribes it; another device is removed by id', async () => {
    const { sub } = stubBrowser({ endpoint: HERE });
    const devices = [
      { id: 5, label: 'iPhone', endpoint: HERE },
      { id: 6, label: 'Android phone', endpoint: OTHER },
    ];
    const fetchMock = mockApi(payload({ devices }), {
      'DELETE /api/push/devices/0': () => respond(payload({ devices: [devices[1]] })),
      'DELETE /api/push/devices/6': () => respond(payload({ devices: [] })),
    });
    render(<PhoneNotifications />);
    const list = await screen.findByRole('list', { name: 'Devices' });
    const [first] = within(list).getAllByRole('button', { name: 'Turn off' });
    fireEvent.click(first);
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Devices' })).queryByText('iPhone')).not.toBeInTheDocument());
    expect(sub.unsubscribe).toHaveBeenCalled();
    const del = fetchMock.mock.calls.find(([u]) => u === '/api/push/devices/0');
    expect(JSON.parse(del[1].body)).toEqual({ endpoint: HERE });

    fireEvent.click(within(screen.getByRole('list', { name: 'Devices' })).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Devices' })).not.toBeInTheDocument());
  });
});

describe('lib/push', () => {
  test('deviceSupport tells the four cases apart', () => {
    const win = (ua, { standalone = false, push = true, permission = 'default' } = {}) => ({
      navigator: { userAgent: ua, standalone, ...(push ? { serviceWorker: {} } : {}) },
      matchMedia: () => ({ matches: standalone }),
      ...(push ? { PushManager: function P() {}, Notification: { permission } } : {}),
    });
    expect(deviceSupport(win('iPhone Safari'))).toBe('add-icon');
    expect(deviceSupport(win('iPhone Safari', { standalone: true }))).toBe('ready');
    expect(deviceSupport(win('Android Chrome'))).toBe('ready');
    expect(deviceSupport(win('Android Chrome', { permission: 'denied' }))).toBe('blocked');
    expect(deviceSupport(win('Old browser', { push: false }))).toBe('unsupported');
  });

  test('keyBytes turns the server key into bytes', () => {
    expect(Array.from(keyBytes('AQID'))).toEqual([1, 2, 3]);
    expect(Array.from(keyBytes('-_8'))).toEqual([251, 255]);
  });

  test('showBadge sets or clears the icon badge where there is one', () => {
    const nav = { setAppBadge: vi.fn().mockResolvedValue(), clearAppBadge: vi.fn().mockResolvedValue() };
    showBadge(3, nav);
    expect(nav.setAppBadge).toHaveBeenCalledWith(3);
    showBadge(0, nav);
    expect(nav.clearAppBadge).toHaveBeenCalled();
    expect(() => showBadge(2, {})).not.toThrow();
  });
});
