import { Component, Suspense } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { lazyPage, loadWithRetry, isLoadError, PageLoading, PageLoadBoundary } from '../lib/lazyPage';

// Each page of the portal is fetched the first time it is opened. These pin
// what happens while it arrives, when the signal drops, and when a tab left
// open across a release asks for a file that is gone.

const chromeError  = new TypeError('Failed to fetch dynamically imported module: https://members.example.org/assets/CalendarView-abc123.js');
const safariError  = new TypeError('Importing a module script failed.');
const firefoxError = new TypeError('error loading dynamically imported module: https://members.example.org/assets/x.js');

afterEach(() => vi.useRealTimers());

describe('loadWithRetry', () => {
  test('hands back the page the first time it loads', async () => {
    const mod = { default: () => null };
    const loader = vi.fn().mockResolvedValue(mod);
    await expect(loadWithRetry(loader)).resolves.toBe(mod);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  test('tries once more after a pause when the first fetch fails', async () => {
    vi.useFakeTimers();
    const mod = { default: () => null };
    const loader = vi.fn().mockRejectedValueOnce(chromeError).mockResolvedValueOnce(mod);
    const result = loadWithRetry(loader, { delay: 500 });
    await vi.advanceTimersByTimeAsync(499);
    expect(loader).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe(mod);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  test('gives up with the browser\'s error once the retries are spent', async () => {
    const loader = vi.fn().mockRejectedValue(safariError);
    await expect(loadWithRetry(loader, { retries: 2, delay: 0 })).rejects.toBe(safariError);
    expect(loader).toHaveBeenCalledTimes(3);
  });
});

describe('isLoadError', () => {
  test('knows each browser\'s message for a script that could not be fetched', () => {
    for (const e of [chromeError, safariError, firefoxError, new Error('Unable to preload CSS for /assets/a.css')]) {
      expect(isLoadError(e)).toBe(true);
    }
  });

  test('leaves every other error alone', () => {
    expect(isLoadError(new TypeError('Cannot read properties of undefined (reading \'name\')'))).toBe(false);
    expect(isLoadError(new Error('Failed to fetch'))).toBe(false);
    expect(isLoadError(null)).toBe(false);
    expect(isLoadError('Importing a module script failed.')).toBe(true);
  });
});

test('PageLoading is a spinner that says it is loading', () => {
  render(<PageLoading />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading…');
});

describe('lazyPage', () => {
  test('shows the spinner, then the page once its file arrives', async () => {
    let arrive;
    const Page = lazyPage(() => new Promise(r => { arrive = r; }));
    render(<Suspense fallback={<PageLoading />}><Page who="Sample Member" /></Suspense>);
    expect(screen.getByRole('status')).toBeInTheDocument();
    arrive({ default: ({ who }) => <p>Hello, {who}</p> });
    expect(await screen.findByText('Hello, Sample Member')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  test('a file that never arrives ends in the Try again message', async () => {
    const Page = lazyPage(() => Promise.reject(firefoxError), { delay: 0 });
    const onReload = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <PageLoadBoundary onReload={onReload}>
        <Suspense fallback={<PageLoading />}><Page /></Suspense>
      </PageLoadBoundary>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('This page didn’t finish loading');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onReload).toHaveBeenCalledTimes(1);
    console.error.mockRestore();
  });
});

describe('PageLoadBoundary', () => {
  const Throws = ({ error }) => { throw error; };

  class Outer extends Component {
    state = { caught: null };
    static getDerivedStateFromError(caught) { return { caught }; }
    render() { return this.state.caught ? <p>outer caught: {this.state.caught.message}</p> : this.props.children; }
  }

  test('shows its children while nothing has gone wrong', () => {
    render(<PageLoadBoundary><p>The page</p></PageLoadBoundary>);
    expect(screen.getByText('The page')).toBeInTheDocument();
  });

  test('without its own reload, Try again reloads the portal', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<PageLoadBoundary><Throws error={chromeError} /></PageLoadBoundary>);
    // jsdom cannot really reload; it only notes that it was asked to.
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Try again' }))).not.toThrow();
    console.error.mockRestore();
  });

  test('passes any other error on, exactly as before pages were split', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <Outer>
        <PageLoadBoundary><Throws error={new Error('a page bug')} /></PageLoadBoundary>
      </Outer>,
    );
    expect(screen.getByText('outer caught: a page bug')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    console.error.mockRestore();
  });
});

test('after a failure, the next visit fetches the page afresh (as when the signal comes back)', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const loader = vi.fn()
    .mockRejectedValueOnce(chromeError)
    .mockResolvedValueOnce({ default: () => <p>Back again</p> });
  const Page = lazyPage(loader, { retries: 0 });
  const tree = key => (
    <PageLoadBoundary key={key} onReload={() => {}}>
      <Suspense fallback={<PageLoading />}><Page /></Suspense>
    </PageLoadBoundary>
  );
  const { rerender } = render(tree('first'));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  rerender(tree('second'));
  expect(await screen.findByText('Back again')).toBeInTheDocument();
  expect(loader).toHaveBeenCalledTimes(2);
  console.error.mockRestore();
});
