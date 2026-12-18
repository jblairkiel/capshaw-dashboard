import { describe, test, expect } from 'vitest';
import { PHONE_TEXT, PHONE_MAX_WIDTH, phoneTextBase, THEMES, CHURCH, triplet } from '../../theme/palettes.js';
import { tourStepsFor } from '../lib/tour.js';

// Darker small gray text on phones (theme/palettes.js): the Standard theme's
// text-gray-400 and text-gray-500 turn darker on phone-width screens, the
// navy panels keep the usual light grays, and Dark and High contrast are not
// touched.

function luminance(hex) {
  return triplet(hex).split(' ').map(Number).map(v => v / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const std = THEMES.standard.c;

describe('the darker grays', () => {
  test('both pass 4.5 to 1 on white, the cream page and a gray row, where the usual gray-400 did not', () => {
    for (const bg of ['#ffffff', CHURCH.cream, std['gray-50'], std['gray-100']]) {
      for (const shade of ['gray-400', 'gray-500']) {
        expect(contrast(PHONE_TEXT.text[shade], bg)).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(std['gray-400'], '#ffffff')).toBeLessThan(3);
  });

  test('each is darker than before, and the order light to dark is kept', () => {
    const order = [PHONE_TEXT.text['gray-400'], PHONE_TEXT.text['gray-500'], std['gray-600'], std['gray-700']].map(luminance);
    for (let i = 1; i < order.length; i++) expect(order[i]).toBeLessThan(order[i - 1]);
    expect(luminance(PHONE_TEXT.text['gray-400'])).toBeLessThan(luminance(std['gray-400']));
    expect(luminance(PHONE_TEXT.text['gray-500'])).toBeLessThan(luminance(std['gray-500']));
  });

  test('only text changes: borders, backgrounds and placeholders keep their grays', () => {
    expect(Object.keys(PHONE_TEXT)).toEqual(['text']);
  });
});

describe('the base styles', () => {
  const base = phoneTextBase();
  const [query] = Object.keys(base);
  const rules = base[query];
  const [rootSel, panelSel] = Object.keys(rules);

  test('apply below the sm breakpoint only', () => {
    expect(PHONE_MAX_WIDTH).toBe(639);
    expect(query).toBe('@media (max-width: 639px)');
  });

  test('set the darker grays for the Standard theme only, leaving Dark and High contrast alone', () => {
    expect(rootSel).toBe(':root:not([data-theme])');
    expect(rules[rootSel]).toEqual({
      '--text-gray-400': triplet(PHONE_TEXT.text['gray-400']),
      '--text-gray-500': triplet(PHONE_TEXT.text['gray-500']),
    });
  });

  test('put the usual grays back inside the navy header and other dark panels', () => {
    const selectors = panelSel.split(',\n');
    expect(selectors).toContain(':root:not([data-theme]) .bg-church-navy');
    expect(selectors).toContain(':root:not([data-theme]) .btn-primary');
    for (const s of selectors) expect(s.startsWith(':root:not([data-theme]) ')).toBe(true);
    expect(rules[panelSel]).toEqual({
      '--text-gray-400': triplet(std['gray-400']),
      '--text-gray-500': triplet(std['gray-500']),
    });
  });
});

describe('the welcome tour', () => {
  test('the profile stop points to the Display setting for larger or darker text', () => {
    const profile = tourStepsFor({ id: 3, role: 'approved', areas: [] })[0];
    expect(profile.id).toBe('profile');
    const body = profile.body.join(' ');
    expect(body).toMatch(/Display on this page makes the text larger/);
    expect(body).toMatch(/High contrast/);
    // The last line still tells them how to move on.
    expect(profile.body.at(-1)).toMatch(/choose Next/);
  });
});
