import { describe, test, expect, vi, afterEach } from 'vitest';
import {
  fitWithin, choicesFor, defaultChoice, resizeSteps, describeBytes, jpegName, loadImage, resizeToFile,
  MAX_SIDE, MAX_UPLOAD_BYTES, QUALITIES, SIZE_CHOICES,
} from '../lib/photoResize';
import { stubPhotoResizing } from './helpers/photoResizing';

// Shrinking a photo in the browser before it is uploaded.

let undo = null;
afterEach(() => { undo?.(); undo = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('fitWithin', () => {
  test('shrinks the longest side to the size and keeps the shape', () => {
    expect(fitWithin(4032, 3024, 1024)).toEqual({ width: 1024, height: 768 });
    expect(fitWithin(3024, 4032, 1024)).toEqual({ width: 768, height: 1024 });
  });

  test('never makes a photo bigger', () => {
    expect(fitWithin(800, 600, 1024)).toEqual({ width: 800, height: 600 });
  });

  test('keeps at least one pixel on a very thin picture', () => {
    expect(fitWithin(10000, 2, 640)).toEqual({ width: 640, height: 1 });
  });
});

describe('choicesFor', () => {
  test('a phone photo gets every size, up to the cap', () => {
    const list = choicesFor(4032, 3024);
    expect(list.map(c => c.id)).toEqual(['small', 'medium', 'large', 'xl']);
    expect(list.map(c => c.width)).toEqual([640, 1024, 1600, MAX_SIDE]);
    expect(list.at(-1).height).toBe(1536);
  });

  test('a smaller photo stops at its own size', () => {
    const list = choicesFor(1200, 900);
    expect(list.map(c => c.id)).toEqual(['small', 'medium', 'full']);
    expect(list.at(-1)).toMatchObject({ label: 'Full size', width: 1200, height: 900, side: 1200 });
  });

  test('a photo exactly a choice\'s size calls it full size, not a shrink', () => {
    expect(choicesFor(1024, 1024).map(c => c.id)).toEqual(['small', 'full']);
  });

  test('a tiny photo has only full size', () => {
    expect(choicesFor(300, 200).map(c => c.id)).toEqual(['full']);
  });

  test('the largest choice is the server\'s cap', () => {
    expect(SIZE_CHOICES.at(-1).side).toBe(MAX_SIDE);
  });
});

describe('defaultChoice', () => {
  test('medium for one person, large for a family', () => {
    const list = choicesFor(4032, 3024);
    expect(defaultChoice(list, 'own').id).toBe('medium');
    expect(defaultChoice(list, 'family').id).toBe('large');
    expect(defaultChoice(list).id).toBe('medium');
    expect(defaultChoice(list, 'something else').id).toBe('medium');
  });

  test('the biggest there is when the photo is smaller than that', () => {
    expect(defaultChoice(choicesFor(1200, 900), 'family').id).toBe('full');
  });
});

describe('resizeSteps', () => {
  test('halves on the way down, then lands on the size', () => {
    expect(resizeSteps({ width: 4000, height: 3000 }, { width: 640, height: 480 })).toEqual([
      { width: 2000, height: 1500 },
      { width: 1000, height: 750 },
      { width: 640, height: 480 },
    ]);
  });

  test('a small shrink is one step', () => {
    expect(resizeSteps({ width: 1200, height: 900 }, { width: 1024, height: 768 })).toEqual([{ width: 1024, height: 768 }]);
  });

  test('no shrink at all is still one step, to draw it afresh', () => {
    expect(resizeSteps({ width: 800, height: 600 }, { width: 800, height: 600 })).toEqual([{ width: 800, height: 600 }]);
  });

  test('skips a step too big for a phone to draw', () => {
    const steps = resizeSteps({ width: 12000, height: 9000 }, { width: 1024, height: 768 }, 16777216);
    // Half of 12000 × 9000 is 27 million pixels, over the limit.
    expect(steps[0]).toEqual({ width: 3000, height: 2250 });
  });
});

describe('describeBytes and jpegName', () => {
  test('kilobytes under a megabyte, megabytes with a decimal above', () => {
    expect(describeBytes(200)).toBe('1 KB');
    expect(describeBytes(180 * 1024)).toBe('180 KB');
    expect(describeBytes(3.4 * 1024 * 1024)).toBe('3.4 MB');
  });

  test('the original name as a .jpg, without anything odd in it', () => {
    expect(jpegName('IMG_1234.HEIC')).toBe('IMG_1234.jpg');
    expect(jpegName('Our family (2024).png')).toBe('Our-family-2024.jpg');
    expect(jpegName('')).toBe('photo.jpg');
    expect(jpegName('.png')).toBe('photo.jpg');
    expect(jpegName(undefined)).toBe('photo.jpg');
  });
});

describe('loadImage', () => {
  test('opens a picked file and lets go of its address', async () => {
    undo = stubPhotoResizing({ width: 3000, height: 2000 });
    const img = await loadImage(new File(['x'], 'a.jpg'));
    expect([img.naturalWidth, img.naturalHeight]).toEqual([3000, 2000]);
    expect(img.src).toBe('blob:fake-1');
    expect(undo.urls.revoked).toBe(1);
  });

  test('says so when the browser cannot open it', async () => {
    undo = stubPhotoResizing({ opens: false });
    await expect(loadImage(new File(['x'], 'a.heic'))).rejects.toThrow('That photo could not be opened. Try a JPEG or PNG.');
    expect(undo.urls.revoked).toBe(1);
  });
});

describe('resizeToFile', () => {
  const image = { naturalWidth: 4000, naturalHeight: 3000 };

  test('draws through each step on white, with high-quality smoothing, and gives back a JPEG', async () => {
    undo = stubPhotoResizing();
    const out = await resizeToFile(image, { width: 640, height: 480 }, 'jo.jpg');
    expect(undo.drawn.map(args => args.slice(1))).toEqual([[0, 0, 2000, 1500], [0, 0, 1000, 750], [0, 0, 640, 480]]);
    expect(undo.drawn[0][0]).toBe(image);
    expect(undo.drawn[1][0]).toBeInstanceOf(HTMLCanvasElement);
    expect(undo.ctx.imageSmoothingQuality).toBe('high');
    expect(undo.ctx.fillStyle).toBe('#ffffff');
    expect(undo.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', QUALITIES[0]);
    expect(out).toMatchObject({ width: 640, height: 480, quality: QUALITIES[0] });
    expect(out.file).toMatchObject({ name: 'jo.jpg', type: 'image/jpeg' });
  });

  test('turns the quality down until it fits the upload limit', async () => {
    undo = stubPhotoResizing({
      blob: q => new Blob([new Uint8Array(q > 0.75 ? MAX_UPLOAD_BYTES + 1 : 1000)]),
    });
    const out = await resizeToFile(image, { width: 2048, height: 1536 });
    expect(out.quality).toBe(0.7);
    expect(out.file.name).toBe('photo.jpg');
  });

  test('gives up when even the lowest quality is too big', async () => {
    undo = stubPhotoResizing({ bytes: MAX_UPLOAD_BYTES + 1 });
    await expect(resizeToFile(image, { width: 2048, height: 1536 })).rejects.toThrow('Choose a smaller size');
  });

  test('fails when the browser gives no picture back', async () => {
    undo = stubPhotoResizing({ blob: null });
    await expect(resizeToFile(image, { width: 640, height: 480 })).rejects.toThrow('The photo could not be resized');
  });
});
