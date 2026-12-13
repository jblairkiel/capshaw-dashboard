import { renderHook, act } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import { useMediaQuery, useIsPhone, useIsNarrow } from '../lib/useMediaQuery';

// Which layout a screen gets: true when the media query matches, following the
// window as it is resized, and the wide layout (false) where there is no
// matchMedia at all.

afterEach(() => { vi.unstubAllGlobals(); });

// A MediaQueryList stand-in whose `matches` can be flipped, in the modern
// (addEventListener) or the old Safari (addListener) shape.
function fakeMatchMedia({ initial = false, legacy = false } = {}) {
  const lists = [];
  const matchMedia = vi.fn(query => {
    const listeners = new Set();
    const list = {
      query,
      matches: initial,
      flip(next) { list.matches = next; listeners.forEach(fn => fn({ matches: next })); },
      listeners,
    };
    if (legacy) {
      list.addListener    = vi.fn(fn => listeners.add(fn));
      list.removeListener = vi.fn(fn => listeners.delete(fn));
    } else {
      list.addEventListener    = vi.fn((_, fn) => listeners.add(fn));
      list.removeEventListener = vi.fn((_, fn) => listeners.delete(fn));
    }
    lists.push(list);
    return list;
  });
  vi.stubGlobal('matchMedia', matchMedia);
  return { matchMedia, lists };
}

describe('useMediaQuery', () => {
  test('without matchMedia it is the wide layout', () => {
    vi.stubGlobal('matchMedia', undefined);
    const { result } = renderHook(() => useMediaQuery('(max-width: 767px)'));
    expect(result.current).toBe(false);
  });

  test('starts from whether the query matches now, and follows changes', () => {
    const { lists } = fakeMatchMedia({ initial: true });
    const { result, unmount } = renderHook(() => useMediaQuery('(max-width: 767px)'));
    expect(result.current).toBe(true);

    const live = lists.at(-1);
    act(() => live.flip(false));
    expect(result.current).toBe(false);
    act(() => live.flip(true));
    expect(result.current).toBe(true);

    unmount();
    expect(live.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    expect(live.listeners.size).toBe(0);
  });

  test('works with older Safari\'s addListener', () => {
    const { lists } = fakeMatchMedia({ legacy: true });
    const { result, unmount } = renderHook(() => useMediaQuery('(max-width: 639px)'));
    expect(result.current).toBe(false);
    const live = lists.at(-1);
    expect(live.addListener).toHaveBeenCalled();
    act(() => live.flip(true));
    expect(result.current).toBe(true);
    unmount();
    expect(live.removeListener).toHaveBeenCalled();
  });

  test('a new query listens to the new one and stops listening to the old', () => {
    const { lists } = fakeMatchMedia();
    const { rerender } = renderHook(({ q }) => useMediaQuery(q), { initialProps: { q: '(max-width: 767px)' } });
    const first = lists.at(-1);
    rerender({ q: '(max-width: 639px)' });
    expect(first.removeEventListener).toHaveBeenCalled();
    expect(lists.at(-1).query).toBe('(max-width: 639px)');
  });

  test('useIsPhone and useIsNarrow ask for the md and sm breakpoints', () => {
    const { matchMedia } = fakeMatchMedia();
    renderHook(() => useIsPhone());
    renderHook(() => useIsNarrow());
    expect(matchMedia).toHaveBeenCalledWith('(max-width: 767px)');
    expect(matchMedia).toHaveBeenCalledWith('(max-width: 639px)');
  });
});
