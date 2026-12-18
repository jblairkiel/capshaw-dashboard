import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';

// What a phone reads when someone adds the portal to their home screen.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const publicFile = path => resolve(root, 'public', path.replace(/^\//, ''));
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const manifest = JSON.parse(readFileSync(publicFile('manifest.webmanifest'), 'utf8'));

describe('Add to Home Screen', () => {
  test('the page links the manifest, the iPhone icon and the navy theme colour', () => {
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />');
    expect(html).toContain('<meta name="theme-color" content="#1a2744" />');
    expect(html).not.toContain('vite.svg');
  });

  test('the manifest names the portal and opens it full screen at My Week', () => {
    expect(manifest).toMatchObject({ short_name: 'Capshaw', start_url: '/', scope: '/', display: 'standalone', theme_color: '#1a2744' });
    expect(manifest.short_name.length).toBeLessThanOrEqual(12); // what fits under a phone icon
  });

  test('every icon it names is there, with a maskable one for Android', () => {
    for (const icon of manifest.icons) expect(existsSync(publicFile(icon.src)), icon.src).toBe(true);
    expect(manifest.icons.map(i => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(manifest.icons.some(i => i.purpose === 'maskable')).toBe(true);
    expect(existsSync(publicFile('/icons/apple-touch-icon.png'))).toBe(true);
    expect(existsSync(publicFile('/icons/favicon.svg'))).toBe(true);
  });
});
