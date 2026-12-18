import { useSyncExternalStore } from 'react';

// Weak or no signal, in the building for example, used to leave a page looking
// empty: most pages load with fetch and drop a failed load without a word. So
// fetch is watched once, for the whole site, and any page's failed or very
// slow load turns into one plain message along the bottom of the screen
// (ConnectionBanner). Pages keep their own error messages; this only adds the
// reason most of those failures happen on a phone.
//
// Three things are tracked:
//   offline — the phone says it has no connection at all
//   failed  — a request to this site never got an answer
//   slow    — a read has been waiting longer than SLOW_AFTER_MS
// and `retries` counts Try again presses, which ConnectionBoundary uses to
// reload what is on screen.

export const SLOW_AFTER_MS = 12000;

let state = { offline: false, failed: false, slow: 0, retries: 0 };
const listeners = new Set();

function set(patch) {
  state = { ...state, ...patch };
  listeners.forEach(fn => fn());
}

export function getConnection() {
  return state;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useConnection() {
  return useSyncExternalStore(subscribe, getConnection, getConnection);
}

export function reportLoadFailure() {
  if (!state.failed) set({ failed: true });
}

// Clears the message and asks for what is on screen to be loaded again.
export function retry() {
  set({ failed: false, retries: state.retries + 1 });
}

export function dismiss() {
  set({ failed: false });
}

// For tests: back to a fresh page.
export function resetConnection() {
  state = { offline: false, failed: false, slow: 0, retries: 0 };
  listeners.forEach(fn => fn());
}

// Only this site's own requests count. A failure on another site (a map tile,
// a blocked cross-site call) says nothing about the member's signal.
function isOwnRequest(input, origin) {
  const url = typeof input === 'string' ? input : input?.url ?? String(input);
  try {
    return new URL(url, origin).origin === origin;
  } catch {
    return false;
  }
}

function methodOf(input, init) {
  return (init?.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase();
}

// Wraps win.fetch. Returns a function that puts the original back.
export function installConnectionWatch(win = window) {
  if (!win || typeof win.fetch !== 'function' || win.fetch.__connectionWatch) return () => {};
  const original = win.fetch;
  const origin = win.location?.origin;

  const watched = function watchedFetch(input, init) {
    if (!isOwnRequest(input, origin)) return original.call(win, input, init);

    // Only reads count as slow: an upload on a weak line is expected to take
    // a while, and the page that sent it already says it is saving.
    let slowTimer = null;
    let markedSlow = false;
    if (methodOf(input, init) === 'GET') {
      slowTimer = win.setTimeout(() => {
        markedSlow = true;
        set({ slow: state.slow + 1 });
      }, SLOW_AFTER_MS);
    }
    const settle = () => {
      if (slowTimer !== null) win.clearTimeout(slowTimer);
      if (markedSlow) set({ slow: Math.max(0, state.slow - 1) });
    };

    return original.call(win, input, init).then(
      res => { settle(); return res; },
      err => {
        settle();
        // A page that cancels its own request on the way out is not a
        // signal problem.
        if (err?.name !== 'AbortError') reportLoadFailure();
        throw err;
      },
    );
  };
  watched.__connectionWatch = true;
  win.fetch = watched;

  const onOffline = () => set({ offline: true });
  const onOnline = () => {
    const missed = state.offline || state.failed;
    set({ offline: false });
    // Back in signal: load again what didn't arrive, without being asked.
    if (missed) retry();
  };
  win.addEventListener?.('offline', onOffline);
  win.addEventListener?.('online', onOnline);
  if (win.navigator && win.navigator.onLine === false) set({ offline: true });

  return () => {
    win.fetch = original;
    win.removeEventListener?.('offline', onOffline);
    win.removeEventListener?.('online', onOnline);
  };
}
