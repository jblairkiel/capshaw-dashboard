import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';
import { contactInputProps } from '../lib/worship';

// iPhone Safari zooms in on any text box under 16px (index.css), and the
// contact forms should open the right keyboard (lib/worship.js).

describe('text boxes on phones', () => {
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../index.css'), 'utf8');

  test('touch screens get 16px text boxes, lists and note boxes', () => {
    const rule = css.slice(css.indexOf('@media (hover: none) and (pointer: coarse)'));
    expect(rule).toMatch(/input:not\(\[type="checkbox"\]\)/);
    expect(rule).toMatch(/select,\s*textarea\s*\{\s*font-size: max\(16px, 1rem\);/);
  });
});

describe('contactInputProps', () => {
  test('phones open the phone pad and email opens the email keyboard', () => {
    expect(contactInputProps('phone')).toMatchObject({ type: 'tel' });
    expect(contactInputProps('cell')).toMatchObject({ type: 'tel' });
    expect(contactInputProps('email')).toMatchObject({ type: 'text', inputMode: 'email', autoCapitalize: 'none', spellCheck: false });
    expect(contactInputProps('zip')).toMatchObject({ inputMode: 'numeric' });
  });

  test('only the member\'s own address may autofill', () => {
    expect(contactInputProps('address', { ownAddress: true }).autoComplete).toBe('street-address');
    expect(contactInputProps('city', { ownAddress: true }).autoComplete).toBe('address-level2');
    expect(contactInputProps('state', { ownAddress: true }).autoComplete).toBe('address-level1');
    expect(contactInputProps('zip', { ownAddress: true }).autoComplete).toBe('postal-code');
    expect(contactInputProps('address').autoComplete).toBe('off');
    expect(contactInputProps('phone', { ownAddress: true }).autoComplete).toBe('off');
    expect(contactInputProps('name', { ownAddress: true }).autoComplete).toBe('off');
  });

  test('a field it does not know is a plain text box', () => {
    expect(contactInputProps('notes')).toEqual({ type: 'text', autoComplete: 'off' });
  });
});
