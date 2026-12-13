import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import FamilyPhotoCropper from '../components/FamilyPhotoCropper';

// The crop dialog on its own: dragging and resizing the square with a mouse
// or finger, the keys, and what happens when the photo or the crop fails. The
// round trip through the photo editor is in familyPhotoCropper.test.jsx.

const person = { id: 7, name: 'Jo Harris', has_family_photo: true, family_photo_version: 'fam' };

let toBlobResult;
beforeEach(() => {
  toBlobResult = new Blob(['jpeg'], { type: 'image/jpeg' });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage: () => {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(cb => cb(toBlobResult));
});
afterEach(() => { vi.restoreAllMocks(); });

// The photo is 1000px wide but drawn 500px wide, so one screen pixel is two
// photo pixels.
function loadPhoto(width = 1000, height = 600, shownWidth = 500) {
  const img = screen.getByRole('img');
  Object.defineProperty(img, 'naturalWidth',  { value: width });
  Object.defineProperty(img, 'naturalHeight', { value: height });
  img.parentElement.getBoundingClientRect = () => ({ width: shownWidth, height: shownWidth * height / width, left: 0, top: 0 });
  fireEvent.load(img);
  return screen.getByRole('slider');
}

const where = square => square.getAttribute('aria-valuetext');

function renderCropper(props = {}) {
  const handlers = { onCropped: vi.fn(), onClose: vi.fn() };
  const utils = render(<FamilyPhotoCropper person={person} {...handlers} {...props} />);
  return { ...handlers, ...utils };
}

describe('FamilyPhotoCropper', () => {
  test('has no square, and cannot be saved, until the photo has loaded', () => {
    renderCropper();
    expect(screen.getByRole('dialog', { name: 'Crop Jo from the family photo' })).toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: "Use as Jo's photo" })).toBeDisabled();
  });

  test('starts with a square in the middle, half the shorter side', () => {
    renderCropper();
    const square = loadPhoto();
    expect(where(square)).toBe('300 pixels at 350, 150');
    expect(square.style.left).toBe('35%');
    expect(square.style.top).toBe('25%');
    expect(square.style.width).toBe('30%');
    expect(square.style.height).toBe('50%');
  });

  test('dragging the square moves it, in photo pixels, and stops at the edge', () => {
    renderCropper();
    const square = loadPhoto();
    const frame = square.parentElement;

    fireEvent.pointerDown(square, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(frame, { clientX: 120, clientY: 90 });
    expect(where(square)).toBe('300 pixels at 390, 130');
    fireEvent.pointerMove(frame, { clientX: 1000, clientY: 1000 });
    expect(where(square)).toBe('300 pixels at 700, 300');
    fireEvent.pointerUp(frame);

    // Once let go, moving the pointer does nothing.
    fireEvent.pointerMove(frame, { clientX: 0, clientY: 0 });
    expect(where(square)).toBe('300 pixels at 700, 300');
  });

  test('dragging the corner resizes the square', () => {
    const { container } = renderCropper();
    const square = loadPhoto();
    const frame = square.parentElement;
    const corner = container.querySelector('.cursor-nwse-resize');

    fireEvent.pointerDown(corner, { clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(frame, { clientX: 10, clientY: 40 });
    expect(where(square)).toBe('380 pixels at 350, 150');
    fireEvent.pointerCancel(frame);

    fireEvent.pointerDown(corner, { clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(frame, { clientX: -500, clientY: -500 });
    expect(where(square)).toBe('24 pixels at 350, 150');
  });

  test('arrow keys move it, + and = grow it, and other keys do nothing', () => {
    renderCropper();
    const square = loadPhoto();
    fireEvent.keyDown(square, { key: 'ArrowRight' });
    fireEvent.keyDown(square, { key: 'ArrowDown' });
    expect(where(square)).toBe('300 pixels at 360, 160');
    fireEvent.keyDown(square, { key: 'ArrowUp', shiftKey: true });
    expect(where(square)).toBe('300 pixels at 360, 110');
    fireEvent.keyDown(square, { key: '+' });
    fireEvent.keyDown(square, { key: '=' });
    expect(where(square)).toBe('320 pixels at 360, 110');
    fireEvent.keyDown(square, { key: 'a' });
    expect(where(square)).toBe('320 pixels at 360, 110');
  });

  test('on a small photo a key still moves it at least two pixels', () => {
    renderCropper();
    const square = loadPhoto(120, 100, 120);
    fireEvent.keyDown(square, { key: 'ArrowLeft' });
    expect(where(square)).toBe('50 pixels at 33, 25');
  });

  test('saves the crop as a JPEG named after the person', async () => {
    const { onCropped } = renderCropper();
    loadPhoto();
    fireEvent.click(screen.getByRole('button', { name: "Use as Jo's photo" }));
    await waitFor(() => expect(onCropped).toHaveBeenCalled());
    const file = onCropped.mock.calls[0][0];
    expect(file.name).toBe('jo.jpg');
    expect(file.type).toBe('image/jpeg');
  });

  test('says so when the photo could not be cropped', async () => {
    toBlobResult = null;
    const { onCropped } = renderCropper();
    loadPhoto();
    fireEvent.click(screen.getByRole('button', { name: "Use as Jo's photo" }));
    expect(await screen.findByText('The photo could not be cropped')).toBeInTheDocument();
    expect(onCropped).not.toHaveBeenCalled();
  });

  test('says so when the family photo will not load', () => {
    renderCropper();
    fireEvent.error(screen.getByRole('img'));
    expect(screen.getByText('The family photo could not be loaded')).toBeInTheDocument();
  });

  test('shows the upload\'s error and "Saving…" while busy', () => {
    renderCropper({ busy: true, saveError: 'Too big' });
    loadPhoto();
    expect(screen.getByText('Too big')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
  });

  test('closes from the ✕, Cancel or a tap outside, but not a tap inside', () => {
    const { onClose, container } = renderCropper();
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(container.firstChild);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  test('without a name it says "them"', () => {
    render(<FamilyPhotoCropper person={{ id: 8 }} onCropped={() => {}} onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'Crop them from the family photo' })).toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveAttribute('alt', ' family');
  });
});
