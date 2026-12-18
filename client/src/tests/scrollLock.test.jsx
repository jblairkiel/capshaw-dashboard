import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render } from '@testing-library/react';
import { describe, test, expect, afterEach } from 'vitest';
import { lockScroll, ScrollLock } from '../lib/scrollLock';
import Dialog from '../components/Dialog';

const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../index.css'), 'utf8');
const locked = () => document.body.style.overflow === 'hidden' && document.documentElement.style.overflow === 'hidden';

afterEach(() => {
  document.body.style.overflow = '';
  document.documentElement.style.overflow = '';
});

describe('lockScroll', () => {
  test('holds the page still until released, then puts it back as it was', () => {
    document.body.style.overflow = 'auto';
    const release = lockScroll();
    expect(locked()).toBe(true);
    release();
    expect(document.body.style.overflow).toBe('auto');
    expect(document.documentElement.style.overflow).toBe('');
  });

  test('a pop-up over a pop-up keeps the page still until both close', () => {
    const first = lockScroll();
    const second = lockScroll();
    first();
    expect(locked()).toBe(true);
    second();
    expect(locked()).toBe(false);
  });

  test('releasing twice does not let go of another pop-up', () => {
    const first = lockScroll();
    const second = lockScroll();
    first();
    first();
    expect(locked()).toBe(true);
    second();
    expect(locked()).toBe(false);
  });
});

describe('pop-ups', () => {
  test('ScrollLock holds the page while it is on screen', () => {
    const { unmount } = render(<ScrollLock />);
    expect(locked()).toBe(true);
    unmount();
    expect(locked()).toBe(false);
  });

  test('Dialog holds the page while it is open', () => {
    const { unmount } = render(<Dialog title="Test" onClose={() => {}}>Hello</Dialog>);
    expect(locked()).toBe(true);
    unmount();
    expect(locked()).toBe(false);
  });

  test('pop-up heights count only the part of a phone screen that shows', () => {
    expect(css).toMatch(/\.popup-fit \{\s*max-height: 90vh;\s*overscroll-behavior: contain;/);
    expect(css).toMatch(/@supports \(height: 100dvh\) \{\s*\.popup-fit \{ max-height: 90dvh; \}\s*\.popup-fit-tall \{ max-height: 92dvh; \}/);
  });
});
