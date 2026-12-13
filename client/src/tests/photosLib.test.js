import { describe, test, expect, vi, afterEach } from 'vitest';
import { HAS_PHOTO, photoUrl, cropToFile, CROP_OUTPUT_SIZE } from '../lib/photos';

// Which photo to show and where from, and turning a crop into a file.

afterEach(() => { vi.restoreAllMocks(); });

describe('HAS_PHOTO', () => {
  test('reads the flag for each kind, and copes with nobody', () => {
    const p = { has_photo: true, has_own_photo: false, has_family_photo: true };
    expect(HAS_PHOTO.face(p)).toBe(true);
    expect(HAS_PHOTO.own(p)).toBe(false);
    expect(HAS_PHOTO.family(p)).toBe(true);
    expect(HAS_PHOTO.face(null)).toBeUndefined();
  });
});

describe('photoUrl', () => {
  test('the face needs no kind, and has no version until there is one', () => {
    expect(photoUrl({ id: 3 })).toBe('/api/profile/person/3/photo');
    expect(photoUrl({ id: 3, photo_version: 'a1' })).toBe('/api/profile/person/3/photo?v=a1');
  });

  test('own and family photos say which, with their own version', () => {
    const p = { id: 3, photo_version: 'a', own_photo_version: 'b', family_photo_version: 'c' };
    expect(photoUrl(p, 'own')).toBe('/api/profile/person/3/photo?kind=own&v=b');
    expect(photoUrl(p, 'family')).toBe('/api/profile/person/3/photo?kind=family&v=c');
    expect(photoUrl({ id: 3 }, 'own')).toBe('/api/profile/person/3/photo?kind=own');
  });
});

describe('cropToFile', () => {
  function stubCanvas(blob) {
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage }));
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(cb => cb(blob));
    return { drawImage, toBlob };
  }

  test('a big crop is drawn at the output size as a JPEG', async () => {
    const { drawImage, toBlob } = stubCanvas(new Blob(['x'], { type: 'image/jpeg' }));
    const image = {};
    const file = await cropToFile(image, { x: 10, y: 20, size: 900 });
    expect(drawImage).toHaveBeenCalledWith(image, 10, 20, 900, 900, 0, 0, CROP_OUTPUT_SIZE, CROP_OUTPUT_SIZE);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.9);
    expect(file.name).toBe('photo.jpg');
    expect(file.type).toBe('image/jpeg');
  });

  test('a small crop is drawn at twice its size, not blown up further', async () => {
    const { drawImage } = stubCanvas(new Blob(['x']));
    await cropToFile({}, { x: 0, y: 0, size: 100 }, 'jo.jpg');
    expect(drawImage.mock.calls[0].slice(5)).toEqual([0, 0, 200, 200]);
  });

  test('fails when the browser gives no picture back', async () => {
    stubCanvas(null);
    await expect(cropToFile({}, { x: 0, y: 0, size: 100 })).rejects.toThrow('The photo could not be cropped');
  });
});
