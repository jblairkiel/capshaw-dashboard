import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';

const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../index.css'), 'utf8');
const touch = css.slice(css.indexOf('@media (hover: none) and (pointer: coarse)'));

describe('touch screens', () => {
  test('buttons that appear on hover always show where there is no hover', () => {
    expect(css).toMatch(/\.hover-reveal \{ opacity: 0;/);
    expect(css).toMatch(/\.group:focus-within \.hover-reveal/);
    expect(css).toMatch(/@media \(hover: none\) \{\s*\.hover-reveal \{ opacity: 1; \}/);
  });

  test('small icon buttons grow to 44px on a touch screen', () => {
    expect(touch).toMatch(/\.tap-target \{[^}]*min-width: 44px;[^}]*min-height: 44px;/);
  });

  test('contact rows and A to Z letters grow too', () => {
    expect(touch).toMatch(/\.tap-row \{[^}]*min-height: 36px;/);
    expect(touch).toMatch(/\.tap-letter \{[^}]*width: 2\.25rem;/);
  });
});
