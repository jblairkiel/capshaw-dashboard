import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import PhotoResizer from '../components/PhotoResizer';
import { FamilyPhotoEditor, OwnPhotoEditor } from '../components/PhotoEditor';
import { MAX_INPUT_BYTES } from '../lib/photoResize';
import { stubPhotoResizing, uploadFromResizer } from './helpers/photoResizing';

// Choosing how big a photo is kept before it is uploaded.

let undo = null;
afterEach(() => { undo?.(); undo = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const photo = (name = 'IMG_0042.jpg', size = 1) => {
  const file = new File(['x'], name, { type: 'image/jpeg' });
  if (size !== 1) Object.defineProperty(file, 'size', { value: size });
  return file;
};

function open(props = {}) {
  const handlers = { onResized: vi.fn(), onClose: vi.fn() };
  render(<PhotoResizer file={photo()} title="Photo of Jo" {...handlers} {...props} />);
  return handlers;
}

const choice = name => screen.getByRole('radio', { name: new RegExp(`^${name}\\b`) });

describe('PhotoResizer', () => {
  test('offers each size with its pixels, starts on medium for one person, and previews it', async () => {
    undo = stubPhotoResizing({ width: 4032, height: 3024, bytes: 180 * 1024 });
    open();
    expect(screen.getByText('Getting the preview ready…')).toBeTruthy();
    expect(await screen.findByText(/Your photo is 4032 × 3024 pixels/)).toBeTruthy();
    expect(screen.getByText('Small')).toBeTruthy();
    expect(screen.getByText('· 2048 × 1536')).toBeTruthy();
    await waitFor(() => expect(choice('Medium')).toBeChecked());
    expect(await screen.findByText('Will upload at 1024 × 768 pixels, 180 KB.')).toBeTruthy();
    // The preview URL is made in an effect after the size settles: a render later on React 19.
    expect((await screen.findByAltText('Preview at the chosen size')).getAttribute('src')).toMatch(/^blob:fake/);
    expect(screen.getByText('· Suggested')).toBeTruthy();
  });

  test('a family photo starts a size up', async () => {
    undo = stubPhotoResizing({ width: 4032, height: 3024 });
    open({ kind: 'family', title: 'Family photo' });
    await waitFor(() => expect(choice('Large')).toBeChecked());
    expect(await screen.findByText(/Will upload at 1600 × 1200/)).toBeTruthy();
  });

  test('picking another size shrinks it again and uploads that one', async () => {
    undo = stubPhotoResizing({ width: 4032, height: 3024 });
    const { onResized } = open();
    await screen.findByText(/Will upload at 1024 × 768/);
    fireEvent.click(choice('Small'));
    expect(await screen.findByText(/Will upload at 640 × 480/)).toBeTruthy();
    await uploadFromResizer();
    expect(onResized).toHaveBeenCalledWith(expect.objectContaining({ name: 'IMG_0042.jpg', type: 'image/jpeg' }));
    // The last drawing was at the size picked.
    expect(undo.drawn.at(-1).slice(3)).toEqual([640, 480]);
  });

  test('a photo smaller than the suggestion offers it at full size', async () => {
    undo = stubPhotoResizing({ width: 900, height: 900 });
    open({ kind: 'family' });
    await waitFor(() => expect(choice('Full size')).toBeChecked());
    expect(screen.queryByText('Large')).toBeNull();
  });

  test('shows actual pixels on request', async () => {
    undo = stubPhotoResizing();
    open();
    await screen.findByText(/Will upload at/);
    // React 19 can draw the preview a moment after the size line, so wait for it too.
    const preview = await screen.findByAltText('Preview at the chosen size');
    expect(preview.className).toContain('object-contain');
    fireEvent.click(screen.getByLabelText('Show actual pixels'));
    expect(preview.className).toContain('max-w-none');
  });

  test('a file too big to open is turned away before trying', async () => {
    undo = stubPhotoResizing();
    open({ file: photo('huge.jpg', MAX_INPUT_BYTES + 1) });
    expect(await screen.findByText(/too big to open here. Choose a photo under 40.0 MB/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload photo' })).toBeDisabled();
    expect(screen.getByText('No preview')).toBeTruthy();
  });

  test('a photo the browser cannot open says so', async () => {
    undo = stubPhotoResizing({ opens: false });
    open();
    expect(await screen.findByText('That photo could not be opened. Try a JPEG or PNG.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload photo' })).toBeDisabled();
  });

  test('a shrink that fails says so and cannot be uploaded', async () => {
    undo = stubPhotoResizing({ blob: null });
    open();
    expect(await screen.findByText('The photo could not be resized')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload photo' })).toBeDisabled();
  });

  test('shows the save error and Saving… while busy', async () => {
    undo = stubPhotoResizing();
    open({ busy: true, saveError: 'That photo is larger than 5 MB' });
    expect(screen.getByText('That photo is larger than 5 MB')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    await screen.findByText(/Will upload at/);
  });

  test('closes from Cancel, the cross, or outside the box, but not from inside', async () => {
    undo = stubPhotoResizing();
    const { onClose } = open();
    await screen.findByText(/Will upload at/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('dialog').parentElement);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  test('closing before the photo opens does nothing more', async () => {
    undo = stubPhotoResizing();
    const { unmount } = render(<PhotoResizer file={photo()} title="t" onResized={() => {}} onClose={() => {}} />);
    unmount();
    await new Promise(r => setTimeout(r, 0));
    expect(undo.drawn).toHaveLength(0);
  });

  test('a failed open after closing is ignored', async () => {
    undo = stubPhotoResizing({ opens: false });
    const { unmount } = render(<PhotoResizer file={photo()} title="t" onResized={() => {}} onClose={() => {}} />);
    unmount();
    await new Promise(r => setTimeout(r, 0));
    expect(undo.urls.revoked).toBe(1);
  });
});

describe('the photo editors open the size box first', () => {
  const person = { id: 7, name: 'Jo Harris', has_photo: false, has_family_photo: false, has_own_photo: false };

  test('own photo: nothing is sent until Upload photo, and Cancel sends nothing', async () => {
    undo = stubPhotoResizing();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<OwnPhotoEditor person={person} canEdit onSaved={() => {}} />);
    fireEvent.change(screen.getByLabelText('Add a photo of Jo'), { target: { files: [photo()] } });
    expect(await screen.findByRole('dialog', { name: 'Photo of Jo' })).toBeTruthy();
    await screen.findByText(/Will upload at/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('family photo: uploads the shrunk copy and closes', async () => {
    undo = stubPhotoResizing();
    const onSaved = vi.fn();
    const fetchMock = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: true, household: [] }) }));
    vi.stubGlobal('fetch', fetchMock);
    render(<FamilyPhotoEditor person={person} canEdit onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText('Add a family photo'), { target: { files: [photo('us.png')] } });
    expect(await screen.findByRole('dialog', { name: 'Family photo' })).toBeTruthy();
    await uploadFromResizer();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ success: true, household: [] }));
    expect(fetchMock.mock.calls[0][1].body.get('photo')).toMatchObject({ name: 'us.jpg', type: 'image/jpeg' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('family photo: Cancel closes the size box and sends nothing', async () => {
    undo = stubPhotoResizing();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<FamilyPhotoEditor person={person} canEdit onSaved={() => {}} />);
    fireEvent.change(screen.getByLabelText('Add a family photo'), { target: { files: [photo('us.png')] } });
    await screen.findByText(/Will upload at/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
