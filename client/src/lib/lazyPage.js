import { Component, createElement, lazy } from 'react';

// The portal's pages are split into their own files (see App.jsx), so the
// first visit on a phone downloads only the sign-in page, the menu and My
// Week. A page's file is fetched the first time somebody opens it.
//
// Fetching a file can fail: the signal drops, or a new version went live
// while this tab was open and the old file names are gone. lazyPage tries
// once more after a short pause, and if that fails too PageLoadBoundary shows
// a message with a button that reloads the portal, which brings back the
// current files (the weak-signal banner's Try again also fetches it afresh).

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function loadWithRetry(loader, { retries = 1, delay = 800 } = {}) {
  try {
    return await loader();
  } catch (error) {
    if (retries <= 0) throw error;
    await wait(delay);
    return loadWithRetry(loader, { retries: retries - 1, delay });
  }
}

// React remembers a page whose file failed and would fail it again on every
// later visit. So a failed page is set to fetch afresh the next time a
// PageLoadBoundary is drawn: opening another page, or the weak-signal banner
// drawing the site again when the signal comes back (ConnectionBoundary).
const failedPages = new Set();

export function lazyPage(loader, options) {
  const fresh = () => lazy(() => loadWithRetry(loader, options).catch(error => {
    failedPages.add(refresh);
    throw error;
  }));
  const refresh = () => { current = fresh(); };
  let current = fresh();
  return function Page(props) {
    return createElement(current, props);
  };
}

function refreshFailedPages() {
  failedPages.forEach(refresh => refresh());
  failedPages.clear();
}

// The messages browsers give when a script file could not be fetched:
// Chrome and Edge, Safari, Firefox, and Vite's own preload helper.
const LOAD_ERROR = /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i;

export function isLoadError(error) {
  return Boolean(error) && LOAD_ERROR.test(String(error.message ?? error));
}

// Shown in place of a page while its file is on the way.
export function PageLoading() {
  return createElement(
    'main',
    { className: 'w-full max-w-6xl mx-auto px-3 sm:px-4 py-16 flex-1 text-center', role: 'status', 'aria-live': 'polite' },
    createElement('div', { className: 'animate-spin rounded-full h-10 w-10 border-b-2 border-church-gold mx-auto' }),
    createElement('span', { className: 'sr-only' }, 'Loading…'),
  );
}

// Catches a page whose file could not be fetched. Any other error is passed
// on unchanged, exactly as it was before pages were split.
export class PageLoadBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
    refreshFailedPages();
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (!isLoadError(error)) throw error;
    const reload = this.props.onReload ?? (() => window.location.reload());
    return createElement(
      'main',
      { className: 'w-full max-w-6xl mx-auto px-3 sm:px-4 py-16 flex-1 text-center' },
      createElement(
        'div',
        { className: 'inline-block bg-white rounded-xl shadow p-8 border border-gray-100 max-w-md', role: 'alert' },
        createElement('h2', { className: 'text-lg font-semibold text-church-navy mb-2' }, 'This page didn’t finish loading'),
        createElement('p', { className: 'text-gray-600 text-sm mb-4' }, 'Check your connection, then try again.'),
        createElement('button', { type: 'button', className: 'btn-primary', onClick: reload }, 'Try again'),
      ),
    );
  }
}
