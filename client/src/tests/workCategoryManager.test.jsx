import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import WorkCategoryManager from '../components/WorkCategoryManager';

// The keeper's Categories card on Find by work: every occupation and the
// category it is in, moving occupations between categories, and adding,
// renaming, merging and removing the categories members added.

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

const PAT  = { directory_id: 5, name: 'Pat Nolan', slot: 'first', title: 'Lineman', by_hand: false, automatic: '' };
const ANN  = { directory_id: 6, name: 'Ann Lee', slot: 'second', title: 'Cattle Farmer', by_hand: false, automatic: '' };
const RAY  = { directory_id: 1, name: 'Ray Harris', slot: 'first', title: 'Registered Nurse', retired: true, by_hand: true, automatic: '29' };
const JO   = { directory_id: 2, name: 'Jo Harris', slot: 'first', title: 'Teacher', stay_at_home: true, by_hand: true, automatic: 'zz' };

const BOARD = {
  success: true,
  categories: [
    { id: '29', name: 'Healthcare', custom: false, count: 0, occupations: [] },
    { id: '25', name: 'Education', custom: false, count: 0, occupations: [] },
    { id: 'c1', name: 'Homeschool Co-op', custom: true, created_by: 'Ray Harris', count: 2, occupations: [RAY, JO] },
    { id: 'c2', name: 'Ranching', custom: true, count: 0, occupations: [] },
  ],
  none: [PAT, ANN],
};

function mockApi(routes = {}) {
  const fetchMock = vi.fn((url, opts = {}) => {
    const key = `${opts.method || 'GET'} ${url}`;
    if (key in routes) {
      const r = routes[key];
      return respond(typeof r === 'function' ? r(JSON.parse(opts.body || 'null')) : r);
    }
    if (url === '/api/work/categories/board') return respond(BOARD);
    return respond({ success: false, error: `unexpected ${key}` });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const bodyOf = (fetchMock, method, url) => {
  const call = fetchMock.mock.calls.find(([u, o]) => u === url && o?.method === method);
  return call && JSON.parse(call[1].body);
};

async function open() {
  render(<WorkCategoryManager />);
  fireEvent.click(screen.getByRole('button', { name: /^Categories/ }));
  return screen.findByRole('region', { name: 'No category' });
}

const sectionToggle = name => within(screen.getByRole('region', { name })).getAllByRole('button')[0];

beforeEach(() => { vi.stubGlobal('confirm', vi.fn(() => true)); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('WorkCategoryManager — opening', () => {
  test('stays closed, and loads nothing, until the keeper opens it', async () => {
    const fetchMock = mockApi();
    render(<WorkCategoryManager />);
    expect(screen.getByText('For the directory keeper')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /^Categories/ }));
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'No category' })).toBeInTheDocument();
    expect(screen.getByText('Hide')).toBeInTheDocument();
  });

  test('shows why the board could not load', async () => {
    mockApi({ 'GET /api/work/categories/board': { success: false, error: 'Keepers only' } });
    render(<WorkCategoryManager />);
    fireEvent.click(screen.getByRole('button', { name: /^Categories/ }));
    expect(await screen.findByText('Keepers only')).toBeInTheDocument();
  });

  test('lists only categories with people in them or that members added', async () => {
    mockApi();
    await open();
    expect(screen.getByRole('region', { name: 'Homeschool Co-op' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Ranching' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Healthcare' })).not.toBeInTheDocument();
  });

  test('"No category" starts open; the others open when tapped', async () => {
    mockApi();
    const none = await open();
    expect(within(none).getByLabelText('Pat Nolan: Lineman')).toBeInTheDocument();
    expect(within(none).getByText(/Cattle Farmer \(second job\)/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Ray Harris: Registered Nurse')).not.toBeInTheDocument();

    fireEvent.click(sectionToggle('Homeschool Co-op'));
    const co = screen.getByRole('region', { name: 'Homeschool Co-op' });
    expect(within(co).getByText(/Registered Nurse \(retired\)/)).toBeInTheDocument();
    expect(within(co).getByText(/Teacher \(stay at home\)/)).toBeInTheDocument();
    expect(within(co).getByText('Put here by hand; the job alone would go in Healthcare')).toBeInTheDocument();
    // Jo's job points at no category the board knows, so it just says by hand.
    expect(within(co).getByText('Put here by hand')).toBeInTheDocument();

    fireEvent.click(sectionToggle('No category'));
    expect(screen.queryByLabelText('Pat Nolan: Lineman')).not.toBeInTheDocument();
  });

  test('an empty category a member added says nobody is in it', async () => {
    mockApi();
    await open();
    fireEvent.click(sectionToggle('Ranching'));
    expect(within(screen.getByRole('region', { name: 'Ranching' })).getByText('Nobody is in it right now.')).toBeInTheDocument();
    // No creator recorded, so the badge has no name.
    expect(screen.getByText('Added by a member')).toBeInTheDocument();
  });

  test('with nobody left uncategorised, there is no "No category" section', async () => {
    mockApi({ 'GET /api/work/categories/board': { ...BOARD, none: [] } });
    render(<WorkCategoryManager />);
    fireEvent.click(screen.getByRole('button', { name: /^Categories/ }));
    await screen.findByRole('region', { name: 'Homeschool Co-op' });
    expect(screen.queryByRole('region', { name: 'No category' })).not.toBeInTheDocument();
  });
});

describe('WorkCategoryManager — finding and moving', () => {
  test('the search opens every match and hides what does not match', async () => {
    mockApi();
    await open();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nurse' } });
    expect(screen.queryByRole('region', { name: 'No category' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Ranching' })).not.toBeInTheDocument();
    const co = screen.getByRole('region', { name: 'Homeschool Co-op' });
    expect(within(co).getByLabelText('Ray Harris: Registered Nurse')).toBeInTheDocument();
    expect(within(co).queryByLabelText('Jo Harris: Teacher')).not.toBeInTheDocument();
    // The rename/merge tools are put away while searching.
    expect(screen.queryByRole('button', { name: 'Save name' })).not.toBeInTheDocument();
  });

  test('a search that matches nobody without a category hides that section', async () => {
    mockApi();
    await open();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'pat' } });
    expect(screen.getByRole('region', { name: 'No category' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'teacher' } });
    expect(screen.queryByRole('region', { name: 'No category' })).not.toBeInTheDocument();
  });

  test('Tick all ticks and unticks a whole section', async () => {
    mockApi();
    const none = await open();
    const all = within(none).getByLabelText('Tick all 2');
    fireEvent.click(all);
    expect(screen.getByText('2 ticked')).toBeInTheDocument();
    expect(within(none).getByLabelText('Pat Nolan: Lineman')).toBeChecked();
    expect(all).toBeChecked();

    fireEvent.click(within(none).getByLabelText('Ann Lee: Cattle Farmer'));
    expect(all).not.toBeChecked();
    expect(screen.getByText('1 ticked')).toBeInTheDocument();

    fireEvent.click(all);
    fireEvent.click(all);
    expect(screen.getByText('0 ticked')).toBeInTheDocument();
  });

  test('Move waits for both a tick and a category', async () => {
    mockApi();
    const none = await open();
    const moveBtn = screen.getByRole('button', { name: 'Move' });
    expect(moveBtn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Move to'), { target: { value: 'c2' } });
    expect(moveBtn).toBeDisabled();
    fireEvent.click(within(none).getByLabelText('Pat Nolan: Lineman'));
    expect(moveBtn).toBeEnabled();
  });

  test('moves people back to the category their job gives', async () => {
    const fetchMock = mockApi({
      'POST /api/work/categories/move': { ...BOARD, none: [], moved: 2 },
    });
    const none = await open();
    fireEvent.click(within(none).getByLabelText('Tick all 2'));
    fireEvent.change(screen.getByLabelText('Move to'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));

    expect(await screen.findByText('Moved 2 occupations.')).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'POST', '/api/work/categories/move')).toEqual({
      items: [{ directory_id: 5, slot: 'first' }, { directory_id: 6, slot: 'second' }],
      category: '',
    });
    expect(screen.getByLabelText('Move to')).toHaveValue('-');
  });

  test('keeps the ticks and says why when a move fails', async () => {
    mockApi({ 'POST /api/work/categories/move': { success: false, error: 'That category is gone' } });
    const none = await open();
    fireEvent.click(within(none).getByLabelText('Pat Nolan: Lineman'));
    fireEvent.change(screen.getByLabelText('Move to'), { target: { value: 'c2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    expect(await screen.findByText('That category is gone')).toBeInTheDocument();
    expect(screen.getByText('1 ticked')).toBeInTheDocument();
  });
});

describe('WorkCategoryManager — adding a category', () => {
  test('adds one and loads the board again', async () => {
    const fetchMock = mockApi({
      'POST /api/work/categories': { success: true, existing: false, category: { id: 'c3', name: 'Missions' } },
    });
    await open();
    const add = screen.getByRole('button', { name: 'Add' });
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('e.g. Homeschool Co-op'), { target: { value: 'Missions' } });
    fireEvent.click(add);

    expect(await screen.findByRole('status')).toHaveTextContent('Added "Missions".');
    expect(bodyOf(fetchMock, 'POST', '/api/work/categories')).toEqual({ name: 'Missions', force: false });
    expect(fetchMock.mock.calls.filter(([u]) => u === '/api/work/categories/board')).toHaveLength(2);
    expect(screen.getByPlaceholderText('e.g. Homeschool Co-op')).toHaveValue('');
  });

  test('says so when the name is already a category', async () => {
    mockApi({ 'POST /api/work/categories': { success: true, existing: true, category: { id: 'c2', name: 'Ranching' } } });
    await open();
    fireEvent.change(screen.getByPlaceholderText('e.g. Homeschool Co-op'), { target: { value: 'ranching' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('status')).toHaveTextContent('"Ranching" is already a category.');
  });

  test('a near miss asks first, and can be added anyway', async () => {
    const fetchMock = mockApi({
      'POST /api/work/categories': body => (body.force
        ? { success: true, existing: false, category: { id: 'c3', name: 'Ranchers' } }
        : { success: true, similar: { id: 'c2', name: 'Ranching' } }),
    });
    await open();
    fireEvent.change(screen.getByPlaceholderText('e.g. Homeschool Co-op'), { target: { value: 'Ranchers ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/“Ranching” is already a category./)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add “Ranchers” anyway' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Added "Ranchers".');
    const posts = fetchMock.mock.calls.filter(([u, o]) => u === '/api/work/categories' && o.method === 'POST');
    expect(JSON.parse(posts[1][1].body)).toEqual({ name: 'Ranchers ', force: true });
    expect(screen.queryByText(/anyway/)).not.toBeInTheDocument();
  });

  test('typing again puts the "Did you mean" away', async () => {
    mockApi({ 'POST /api/work/categories': { success: true, similar: { id: 'c2', name: 'Ranching' } } });
    await open();
    const box = screen.getByPlaceholderText('e.g. Homeschool Co-op');
    fireEvent.change(box, { target: { value: 'Ranchers' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await screen.findByText(/anyway/);
    fireEvent.change(box, { target: { value: 'Ranchers!' } });
    expect(screen.queryByText(/anyway/)).not.toBeInTheDocument();
  });

  test('says why a category could not be added', async () => {
    mockApi({ 'POST /api/work/categories': { success: false, error: 'Too long' } });
    await open();
    fireEvent.change(screen.getByPlaceholderText('e.g. Homeschool Co-op'), { target: { value: 'X' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Too long')).toBeInTheDocument();
  });
});

describe('WorkCategoryManager — a member\'s category', () => {
  async function openCoOp(fetchRoutes) {
    const fetchMock = mockApi(fetchRoutes);
    await open();
    fireEvent.click(sectionToggle('Homeschool Co-op'));
    return { fetchMock, co: screen.getByRole('region', { name: 'Homeschool Co-op' }) };
  }

  test('renames it', async () => {
    const renamed = { ...BOARD, categories: BOARD.categories.map(c => (c.id === 'c1' ? { ...c, name: 'Co-op' } : c)) };
    const { fetchMock, co } = await openCoOp({ 'PUT /api/work/categories/c1': renamed });
    const save = within(co).getByRole('button', { name: 'Save name' });
    expect(save).toBeDisabled();
    fireEvent.change(within(co).getByDisplayValue('Homeschool Co-op'), { target: { value: 'Co-op' } });
    fireEvent.click(save);
    expect(await screen.findByRole('region', { name: 'Co-op' })).toBeInTheDocument();
    expect(bodyOf(fetchMock, 'PUT', '/api/work/categories/c1')).toEqual({ name: 'Co-op' });
  });

  test('merges it into another, after asking', async () => {
    const { fetchMock, co } = await openCoOp({ 'POST /api/work/categories/c1/merge': { ...BOARD, categories: BOARD.categories.filter(c => c.id !== 'c1') } });
    const merge = within(co).getByRole('button', { name: 'Merge' });
    expect(merge).toBeDisabled();
    fireEvent.change(within(co).getByRole('combobox'), { target: { value: 'c2' } });
    fireEvent.click(merge);

    expect(window.confirm).toHaveBeenCalledWith('Move everybody in "Homeschool Co-op" to "Ranching" and remove "Homeschool Co-op"?');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Homeschool Co-op' })).not.toBeInTheDocument());
    expect(bodyOf(fetchMock, 'POST', '/api/work/categories/c1/merge')).toEqual({ into: 'c2' });
  });

  test('does nothing when the keeper says no', async () => {
    window.confirm.mockReturnValue(false);
    const { fetchMock, co } = await openCoOp();
    fireEvent.click(within(co).getByRole('button', { name: 'Remove category' }));
    expect(window.confirm).toHaveBeenCalledWith('Remove "Homeschool Co-op"? Anybody in it goes back to the category their job gives.');
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'DELETE')).toBe(false);
  });

  test('removes it, and shows the error if that fails', async () => {
    const { fetchMock, co } = await openCoOp({ 'DELETE /api/work/categories/c1': { success: false, error: 'Could not remove it' } });
    fireEvent.click(within(co).getByRole('button', { name: 'Remove category' }));
    expect(await screen.findByText('Could not remove it')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/work/categories/c1', expect.objectContaining({ method: 'DELETE', headers: undefined }));
    expect(within(co).getByRole('button', { name: 'Remove category' })).toBeEnabled();
  });
});
