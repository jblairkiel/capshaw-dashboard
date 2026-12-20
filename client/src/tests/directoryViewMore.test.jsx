import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import DirectoryView from '../components/DirectoryView';
import { EMPTY_WORK } from '../lib/work';
import { stubPhotoResizing, uploadFromResizer } from './helpers/photoResizing';

// The Member Directory beyond the basics in directoryView.test.jsx: the Find
// by work tab and the work lines on the cards, and what the keeper can do in
// the Edit Member box (photo, work, worship) and the family photo box.

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

const row = over => ({
  id: 1, name: 'Ray Harris', address: '1 Oak St', city: 'Harvest', state: 'AL', zip: '35749',
  phone: '', cell: '', email: '', notes: '', photo: '', own_photo: '', ...over,
});
const ROWS = [
  row({ id: 1, name: 'Ray Harris' }),
  row({ id: 2, name: 'Jo Harris' }),
  row({ id: 3, name: 'Ann Lee', address: '5 Elm St', zip: '35750' }),
  row({ id: 4, name: 'Pat Nolan', address: '9 Pine St', zip: '35751' }),
];
const PROFILE = {
  id: 1, name: 'Ray Harris', has_photo: false, has_own_photo: false, has_family_photo: false,
  worship: { preferences: {}, notes: '' }, work: { ...EMPTY_WORK },
};

const FIELDS = { success: true, filled: 3, total: 4, fields: [], students: { k12: 0, college: 0, graduate: 0, trade: 0 }, sources: {} };

function mockApi({ lines = {}, filled = 3, routes = {} } = {}) {
  const fetchMock = vi.fn((url, opts = {}) => {
    const key = `${opts.method || 'GET'} ${url}`;
    for (const [k, r] of Object.entries(routes)) {
      if (key === k || (k.endsWith('*') && key.startsWith(k.slice(0, -1)))) return respond(typeof r === 'function' ? r(opts) : r);
    }
    if (url.startsWith('/api/work/directory')) return respond({ success: true, filled, total: 4, lines });
    if (url.startsWith('/api/work/fields'))    return respond(FIELDS);
    if (url.startsWith('/api/work/find'))      return respond({ success: true, title: 'Found', bands: [] });
    if (url === '/api/work/categories')         return respond({ success: true, categories: [] });
    if (url.startsWith('/api/records/directory')) return respond({ success: true, rows: ROWS });
    if (url === '/api/profile/person/1')        return respond({ success: true, person: PROFILE });
    return respond({ success: false, error: `unexpected ${key}` });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const findCalls = fetchMock => fetchMock.mock.calls.map(([u]) => u).filter(u => u.startsWith('/api/work/find'));

beforeEach(() => { vi.stubGlobal('confirm', vi.fn(() => true)); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('DirectoryView — Find by work', () => {
  test('the tab switches to Find by work and back', async () => {
    mockApi();
    render(<DirectoryView />);
    await screen.findByText('Harris Family');
    fireEvent.click(screen.getByRole('tab', { name: 'Find by work' }));
    expect(await screen.findByText('3 of 4 people have added their work or school.')).toBeInTheDocument();
    expect(screen.queryByText('Harris Family')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Families' }));
    expect(screen.getByRole('tab', { name: 'Families' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Harris Family')).toBeInTheDocument();
  });

  test('a typed job put in a category opens that category', async () => {
    const fetchMock = mockApi({ lines: { 1: { line: 'Lineman', title: 'Lineman', field: 'c1', field_name: 'Utility work' } } });
    render(<DirectoryView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Lineman' }));
    expect(await screen.findByRole('heading', { name: 'Utility work' })).toBeInTheDocument();
    await waitFor(() => expect(findCalls(fetchMock)).toContain('/api/work/find?field=c1'));
  });

  test('a typed job with no category searches for its words', async () => {
    const fetchMock = mockApi({ lines: { 1: { line: 'Test conductor', title: 'Test conductor' } } });
    render(<DirectoryView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test conductor' }));
    await waitFor(() => expect(findCalls(fetchMock)).toContain('/api/work/find?q=Test+conductor'));
    // The words show in the search box, ready to change.
    expect(screen.getByRole('searchbox')).toHaveValue('Test conductor');
  });

  test('a student\'s line finds the others at that kind of school', async () => {
    const fetchMock = mockApi({ lines: { 2: { line: 'Student · 8th grade', student: 'k12' } } });
    render(<DirectoryView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Student · 8th grade' }));
    await waitFor(() => expect(findCalls(fetchMock)).toContain('/api/work/find?students=k12'));
  });

  test('a line with nothing to look up stays on the families', async () => {
    const fetchMock = mockApi({ lines: { 3: { line: '(Stay at home)' } } });
    render(<DirectoryView />);
    fireEvent.click(await screen.findByRole('button', { name: '(Stay at home)' }));
    expect(screen.getByRole('tab', { name: 'Families' })).toHaveAttribute('aria-selected', 'true');
    expect(findCalls(fetchMock)).toHaveLength(0);
  });

  test('says nobody has added work yet, only when that is so', async () => {
    mockApi({ filled: 0 });
    const { unmount } = render(<DirectoryView />);
    expect(await screen.findByText(/Nobody has added their work or school yet/)).toBeInTheDocument();
    unmount();

    mockApi({ filled: 2 });
    render(<DirectoryView />);
    await screen.findByText('Harris Family');
    expect(screen.queryByText(/Nobody has added their work or school yet/)).not.toBeInTheDocument();
  });

  test('the cards still show when the work lines cannot be loaded', async () => {
    const fetchMock = vi.fn(url => (url.startsWith('/api/work/directory')
      ? Promise.reject(new Error('offline'))
      : respond({ success: true, rows: ROWS })));
    vi.stubGlobal('fetch', fetchMock);
    render(<DirectoryView />);
    expect(await screen.findByText('Harris Family')).toBeInTheDocument();
    expect(screen.queryByText(/Nobody has added/)).not.toBeInTheDocument();
  });

  test('the keeper gets the keeper tools on Find by work; a member does not', async () => {
    mockApi();
    const { unmount } = render(<DirectoryView canEdit />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Find by work' }));
    expect(await screen.findByText('Typed titles')).toBeInTheDocument();
    unmount();

    mockApi();
    render(<DirectoryView />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Find by work' }));
    await screen.findByText(/3 of 4/);
    expect(screen.queryByText('Typed titles')).not.toBeInTheDocument();
  });
});

describe('DirectoryView — the Edit Member box', () => {
  async function openEdit(routes) {
    const fetchMock = mockApi({ routes });
    render(<DirectoryView canEdit />);
    await screen.findByText('Harris Family');
    fireEvent.click(screen.getAllByTitle('Edit')[0]);
    await screen.findByRole('button', { name: /^Photo/ });
    return fetchMock;
  }
  const openPart = title => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${title}`) }));

  test('shows the photo, work, dates and worship parts for an existing member, each closed', async () => {
    await openEdit();
    for (const title of ['Photo', 'Work & school', 'Birthday & anniversary', 'Worship role preferences']) {
      expect(screen.getByRole('button', { name: new RegExp(`^${title}`) })).toHaveAttribute('aria-expanded', 'false');
    }
    expect(screen.queryByRole('form', { name: 'Work and school for Ray Harris' })).not.toBeInTheDocument();

    openPart('Photo');
    expect(screen.getByRole('group', { name: 'Photo of Ray Harris' })).toBeInTheDocument();
    openPart('Work & school');
    expect(screen.getByRole('form', { name: 'Work and school for Ray Harris' })).toBeInTheDocument();
    openPart('Worship role preferences');
    expect(screen.getByRole('button', { name: /save preferences/i })).toBeInTheDocument();
    // The contact boxes save with the button at the bottom, which says so.
    expect(screen.getByRole('button', { name: 'Save contact details' })).toBeInTheDocument();
  });

  test('a new member has none of those until saved', async () => {
    mockApi();
    render(<DirectoryView canEdit />);
    await screen.findByText('Harris Family');
    fireEvent.click(screen.getByRole('button', { name: /Add Member/ }));
    expect(await screen.findByText('Add Member', { selector: 'h3' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Photo/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  test('the profile not loading leaves just the contact form', async () => {
    mockApi({ routes: { 'GET /api/profile/person/1': { success: false } } });
    render(<DirectoryView canEdit />);
    await screen.findByText('Harris Family');
    fireEvent.click(screen.getAllByTitle('Edit')[0]);
    expect(await screen.findByText('Edit Member', { selector: 'h3' })).toBeInTheDocument();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/profile/person/1', expect.anything()));
    expect(screen.queryByRole('button', { name: /^Photo/ })).not.toBeInTheDocument();
  });

  test('saving worship preferences goes to the worship endpoint', async () => {
    const fetchMock = await openEdit({
      'PUT /api/profile/person/1/worship': { success: true, person: { ...PROFILE, worship: { preferences: { Usher: 'willing' }, notes: '' } } },
    });
    openPart('Worship role preferences');
    const group = screen.getByRole('group', { name: 'Usher preference' });
    fireEvent.click(within(group).getByRole('button', { name: /willing/i }));
    fireEvent.click(screen.getByRole('button', { name: /save preferences/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/profile/person/1/worship', expect.objectContaining({ method: 'PUT', credentials: 'include' })));
    const body = JSON.parse(fetchMock.mock.calls.find(([u]) => u.endsWith('/worship'))[1].body);
    expect(body.preferences.Usher).toBe('willing');
  });

  test('a refused worship save is reported', async () => {
    await openEdit({ 'PUT /api/profile/person/1/worship': { success: false } });
    openPart('Worship role preferences');
    const group = screen.getByRole('group', { name: 'Usher preference' });
    fireEvent.click(within(group).getByRole('button', { name: /willing/i }));
    fireEvent.click(screen.getByRole('button', { name: /save preferences/i }));
    expect(await screen.findByText('Save failed')).toBeInTheDocument();
  });

  test('saving work and school reloads the work lines on the cards', async () => {
    let lines = {};
    const fetchMock = await openEdit({
      'PUT /api/profile/person/1/work': opts => {
        lines = { 1: { line: 'Electrician', code: '47-2111.00' } };
        return { success: true, person: { ...PROFILE, work: { ...EMPTY_WORK, ...JSON.parse(opts.body) } } };
      },
      'GET /api/work/directory': () => ({ success: true, filled: 1, total: 4, lines }),
    });
    openPart('Work & school');
    fireEvent.change(screen.getByPlaceholderText(/e.g. Registered Nurse/), { target: { value: 'Electrician' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save work & school' }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([u]) => u === '/api/work/directory')).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Electrician' })).toBeInTheDocument();
  });

  test('a new photo shows on the card straight away', async () => {
    await openEdit({
      'PUT /api/profile/person/1/photo': { success: true, person: { ...PROFILE, has_photo: true, has_own_photo: true, photo_version: 'v2', own_photo_version: 'v2' } },
    });
    const undo = stubPhotoResizing();
    const file = new File(['x'], 'ray.jpg', { type: 'image/jpeg' });
    openPart('Photo');
    fireEvent.change(screen.getByLabelText('Add a photo of Ray'), { target: { files: [file] } });
    await uploadFromResizer();
    expect(await screen.findByRole('button', { name: 'Remove photo' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const harris = screen.getByText('Harris Family').closest('div.bg-white');
    await waitFor(() => expect(within(harris).getByRole('img', { name: 'Ray Harris' })).toHaveAttribute('src', '/api/profile/person/1/photo?v=v2'));
    undo();
  });

  test('a save with no reason from the server still says it failed', async () => {
    await openEdit({ 'PATCH /api/profile/person/1': { success: false } });
    fireEvent.click(screen.getByRole('button', { name: 'Save contact details' }));
    expect(await screen.findByText('Save failed')).toBeInTheDocument();
  });

  test('tapping outside the box closes it; tapping inside does not', async () => {
    await openEdit();
    const heading = screen.getByText('Edit Member', { selector: 'h3' });
    fireEvent.click(heading);
    expect(heading).toBeInTheDocument();
    fireEvent.click(heading.closest('.fixed'));
    expect(screen.queryByText('Edit Member', { selector: 'h3' })).not.toBeInTheDocument();
  });

  test('the ✕ closes it too', async () => {
    await openEdit();
    const header = screen.getByText('Edit Member', { selector: 'h3' }).parentElement;
    fireEvent.click(within(header).getByRole('button'));
    expect(screen.queryByText('Edit Member', { selector: 'h3' })).not.toBeInTheDocument();
  });
});

describe('DirectoryView — the family photo box', () => {
  async function openFamilyPhoto(routes) {
    const fetchMock = mockApi({ routes });
    render(<DirectoryView canEdit />);
    await screen.findByText('Harris Family');
    const harris = screen.getByText('Harris Family').closest('div.bg-white');
    fireEvent.click(within(harris).getByTitle('Add a family photo'));
    return { fetchMock, dialog: screen.getByRole('region', { name: 'Family photo' }) };
  }

  test('is for the household, counting its people', async () => {
    const { dialog } = await openFamilyPhoto();
    expect(screen.getByRole('heading', { name: 'Harris Family photo' })).toBeInTheDocument();
    expect(within(dialog).getByText(/\(2 people\)/)).toBeInTheDocument();
  });

  test('closes from the ✕ or a tap outside, but not a tap inside', async () => {
    await openFamilyPhoto();
    fireEvent.click(screen.getByRole('heading', { name: 'Harris Family photo' }));
    expect(screen.getByRole('region', { name: 'Family photo' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Family photo' })).not.toBeInTheDocument();

    const harris = screen.getByText('Harris Family').closest('div.bg-white');
    fireEvent.click(within(harris).getByTitle('Add a family photo'));
    fireEvent.click(screen.getByRole('heading', { name: 'Harris Family photo' }).closest('.fixed'));
    expect(screen.queryByRole('region', { name: 'Family photo' })).not.toBeInTheDocument();
  });

  test('a new family photo updates the card and the box together', async () => {
    const withPhoto = id => ({ id, has_photo: true, has_family_photo: true, has_own_photo: false, photo_version: 'f1', family_photo_version: 'f1' });
    const { dialog, fetchMock } = await openFamilyPhoto({
      'PUT /api/profile/person/1/family-photo': { success: true, household: [withPhoto(1), withPhoto(2)] },
    });
    const undo = stubPhotoResizing();
    fireEvent.change(within(dialog).getByLabelText('Add a family photo'), { target: { files: [new File(['x'], 'f.jpg', { type: 'image/jpeg' })] } });
    await uploadFromResizer();
    expect(await within(dialog).findByRole('button', { name: 'Replace family photo' })).toBeInTheDocument();
    undo();
    expect(fetchMock).toHaveBeenCalledWith('/api/profile/person/1/family-photo', expect.objectContaining({ method: 'PUT' }));

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const harris = screen.getByText('Harris Family').closest('div.bg-white');
    expect(within(harris).getByTitle('Change the family photo')).toBeInTheDocument();
    // Ann's family has nobody in the reply, so stays as it was.
    const lee = screen.getByText('Lee Family').closest('div.bg-white');
    expect(within(lee).getByTitle('Add a family photo')).toBeInTheDocument();
  });
});
