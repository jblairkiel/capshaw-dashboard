import { vi, expect } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';

// jsdom can neither open a picture nor draw on a canvas. This stands in for
// both, so a test can pick a photo, let PhotoResizer "shrink" it, and upload.
//
//   const undo = stubPhotoResizing({ width: 4000, height: 3000 });
//   ...
//   undo();   // or vi.restoreAllMocks() + vi.unstubAllGlobals() in afterEach

export function stubPhotoResizing({ width = 4000, height = 3000, bytes = 200000, opens = true, blob } = {}) {
  const drawn = [];
  const urls = { created: 0, revoked: 0 };
  const hadCreate = 'createObjectURL' in URL;
  const before = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  URL.createObjectURL = vi.fn(() => `blob:fake-${++urls.created}`);
  URL.revokeObjectURL = vi.fn(() => { urls.revoked++; });

  vi.stubGlobal('Image', class {
    set src(value) {
      this._src = value;
      queueMicrotask(() => {
        if (!opens) return this.onerror?.();
        this.naturalWidth = width;
        this.naturalHeight = height;
        this.onload?.();
      });
    }
    get src() { return this._src; }
  });

  const ctx = {
    fillRect: vi.fn(),
    drawImage: vi.fn((...args) => drawn.push(args)),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx);
  const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb, type, quality) => {
    const made = typeof blob === 'function' ? blob(quality) : blob;
    cb(made === undefined ? new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }) : made);
  });

  const undo = () => {
    if (hadCreate) Object.assign(URL, { createObjectURL: before.create, revokeObjectURL: before.revoke });
    else { delete URL.createObjectURL; delete URL.revokeObjectURL; }
  };
  return Object.assign(undo, { drawn, ctx, toBlob, urls });
}

// Waits for the size dialog to be ready, then presses Upload photo.
export async function uploadFromResizer() {
  const button = await screen.findByRole('button', { name: 'Upload photo' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}
