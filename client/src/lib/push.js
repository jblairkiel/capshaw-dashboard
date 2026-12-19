// ─── Phone notifications, the browser's side ──────────────────────────────────
//
// Turning push on for this device: the service worker (public/sw.js), the
// browser's permission, and the subscription the server keeps
// (server/routes/push.js). Kept apart from the Settings card so each step can
// be tested without a real browser.

const API = '/api/push';

async function send(url, options) {
  const res  = await fetch(url, { credentials: 'include', ...options });
  const json = await res.json().catch(() => ({}));
  if (!json.success) throw new Error(json.error || 'Something went wrong');
  return json;
}

export const loadPush = () => send(API);

export function savePushPrefs(change) {
  return send(`${API}/prefs`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change),
  });
}

export function removePushDevice(id, endpoint) {
  return send(`${API}/devices/${id}`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(endpoint ? { endpoint } : {}),
  });
}

export const sendTestPush = () => send(`${API}/test`, { method: 'POST' });

// ─── What this device can do ──────────────────────────────────────────────────

const isAppleMobile = (nav = navigator) =>
  /iPhone|iPad|iPod/.test(nav.userAgent || '') ||
  // iPadOS asks for the desktop site and reports itself as a Mac with touch.
  (/Macintosh/.test(nav.userAgent || '') && (nav.maxTouchPoints || 0) > 1);

export const isStandalone = (win = window) =>
  !!(win.matchMedia?.('(display-mode: standalone)').matches || win.navigator?.standalone);

/**
 * 'ready'      — push can be turned on here
 * 'add-icon'   — an iPhone or iPad in Safari: push only works from the Home
 *                Screen icon, so the card shows how to add it
 * 'blocked'    — the person said no to notifications for this site before
 * 'unsupported'— this browser has no push at all
 */
export function deviceSupport(win = window) {
  const nav = win.navigator;
  if (isAppleMobile(nav) && !isStandalone(win)) return 'add-icon';
  if (!('serviceWorker' in nav) || !('PushManager' in win) || !('Notification' in win)) return 'unsupported';
  if (win.Notification.permission === 'denied') return 'blocked';
  return 'ready';
}

// ─── The worker ───────────────────────────────────────────────────────────────

export function registerWorker(nav = navigator) {
  if (!('serviceWorker' in nav)) return Promise.resolve(null);
  return nav.serviceWorker.register('/sw.js').catch(() => null);
}

// The key the server gave, as the bytes the browser wants.
export function keyBytes(base64Url) {
  const padded = (base64Url + '='.repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

// This device's push address, if push is already on here.
export async function currentEndpoint(nav = navigator) {
  try {
    const reg = await nav.serviceWorker?.getRegistration?.('/');
    const sub = await reg?.pushManager?.getSubscription();
    return sub?.endpoint || null;
  } catch {
    return null;
  }
}

/**
 * Turn push on for this device. Must run straight from a tap: phones only
 * show the permission question then.
 */
export async function turnOnHere(publicKey, win = window) {
  const permission = await win.Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(permission === 'denied'
      ? 'Notifications are blocked for the portal on this device. You can allow them in its settings.'
      : 'Notifications were not allowed.');
  }
  const reg = (await registerWorker(win.navigator)) || (await win.navigator.serviceWorker.ready);
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  return send(`${API}/devices`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON() }),
  });
}

/** Turn push off for this device, here and on the server. */
export async function turnOffHere(win = window) {
  const reg = await win.navigator.serviceWorker?.getRegistration?.('/');
  const sub = await reg?.pushManager?.getSubscription();
  const endpoint = sub?.endpoint;
  if (sub) await sub.unsubscribe().catch(() => {});
  return removePushDevice(0, endpoint);
}

// ─── The badge on the Home Screen icon ────────────────────────────────────────

export function showBadge(count, nav = navigator) {
  try {
    if (count > 0) nav.setAppBadge?.(count)?.catch?.(() => {});
    else nav.clearAppBadge?.()?.catch?.(() => {});
  } catch { /* a browser without badges */ }
}
