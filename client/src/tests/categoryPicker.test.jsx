import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import CategoryPicker from '../components/CategoryPicker';

// The category picker under an occupation on Work & School.

afterEach(() => { vi.unstubAllGlobals(); });

const respond = body => Promise.resolve({ json: () => Promise.resolve(body) });

const CATEGORIES = [
  { id: '29', name: 'Healthcare', custom: false },
  { id: '47', name: 'Construction & Trades', custom: false },
  { id: 'c1', name: 'Homeschool Co-op', custom: true },
];

function startAdding(props = {}) {
  const onChange = vi.fn();
  const onCategories = vi.fn();
  render(<CategoryPicker categories={CATEGORIES} onChange={onChange} onCategories={onCategories} {...props} />);
  fireEvent.change(screen.getByLabelText('Category'), { target: { value: '__new__' } });
  return { onChange, onCategories };
}

describe('CategoryPicker', () => {
  test('with no job picked, the first choice is "No category"', () => {
    render(<CategoryPicker categories={CATEGORIES} onChange={() => {}} />);
    const select = screen.getByLabelText('Category');
    expect(within(select).getByRole('option', { name: 'No category' })).toHaveValue('');
    expect(within(select).getByRole('group', { name: 'Fields' })).toBeInTheDocument();
    expect(within(select).getByRole('group', { name: 'Added by members' })).toBeInTheDocument();
  });

  test('a job outside the fields it knows still says "No category"', () => {
    render(<CategoryPicker code="99-0000.00" categories={CATEGORIES} onChange={() => {}} />);
    expect(screen.getByRole('option', { name: 'No category' })).toBeInTheDocument();
  });

  test('leaves out the "Added by members" group when there are none, and copes with no list', () => {
    const { rerender } = render(<CategoryPicker categories={CATEGORIES.slice(0, 2)} onChange={() => {}} />);
    expect(screen.queryByRole('group', { name: 'Added by members' })).not.toBeInTheDocument();
    rerender(<CategoryPicker onChange={() => {}} />);
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['No category', '+ Add a new category…']);
  });

  test('picking a category reports it', () => {
    const onChange = vi.fn();
    render(<CategoryPicker code="29-1141.00" categories={CATEGORIES} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'c1' } });
    expect(onChange).toHaveBeenCalledWith('c1');
  });

  test('read-only: no way to add one', () => {
    render(<CategoryPicker categories={CATEGORIES} onChange={() => {}} disabled />);
    expect(screen.getByLabelText('Category')).toBeDisabled();
    expect(screen.queryByRole('option', { name: /Add a new category/ })).not.toBeInTheDocument();
  });

  test('adds a new category with Enter and picks it', async () => {
    const fetchMock = vi.fn(() => respond({ success: true, category: { id: 'c2', name: 'Missions' }, categories: [...CATEGORIES, { id: 'c2', name: 'Missions', custom: true }] }));
    vi.stubGlobal('fetch', fetchMock);
    const { onChange, onCategories } = startAdding();
    const box = screen.getByLabelText('New category');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(box, { target: { value: 'Missions' } });
    fireEvent.keyDown(box, { key: 'a' });
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter' });

    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith('c2'));
    expect(onCategories).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ id: 'c2' })]));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ name: 'Missions', force: false });
    expect(screen.queryByLabelText('New category')).not.toBeInTheDocument();
  });

  test('Cancel puts the new-category box away', () => {
    startAdding();
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Missions' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('New category')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Category')).toHaveValue('');
  });

  test('picking another category while adding puts the box away too', () => {
    const { onChange } = startAdding();
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: '47' } });
    expect(onChange).toHaveBeenCalledWith('47');
    expect(screen.queryByLabelText('New category')).not.toBeInTheDocument();
  });

  test('shows the server\'s reason a category could not be added', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond({ success: false, error: 'Name is taken' })));
    startAdding();
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Missions' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Name is taken')).toBeInTheDocument();
  });

  test('a reply that is not JSON gets a plain message', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('html')) })));
    const { onCategories } = startAdding();
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Missions' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Could not add the category')).toBeInTheDocument();
    expect(onCategories).not.toHaveBeenCalled();
  });

  test('a "Did you mean" without a new list leaves the list alone', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond({ success: true, similar: { id: '29', name: 'Healthcare' } })));
    const { onCategories } = startAdding();
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Helthcare' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Did you mean “Healthcare”? It is already a category.');
    expect(onCategories).not.toHaveBeenCalled();
    // Typing again puts the question away.
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Helthcar' } });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  test('"Did you mean" can use the one there, or add the new name anyway', async () => {
    const fetchMock = vi.fn((url, opts) => (JSON.parse(opts.body).force
      ? respond({ success: true, category: { id: 'c2', name: 'Helthcare' } })
      : respond({ success: true, similar: { id: '29', name: 'Healthcare' }, categories: CATEGORIES })));
    vi.stubGlobal('fetch', fetchMock);
    const { onChange } = startAdding();
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Helthcare ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use “Healthcare”' }));
    expect(onChange).toHaveBeenLastCalledWith('29');
    expect(screen.queryByLabelText('New category')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Category'), { target: { value: '__new__' } });
    fireEvent.change(screen.getByLabelText('New category'), { target: { value: 'Helthcare ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add “Helthcare” anyway' }));
    await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith('c2'));
    expect(JSON.parse(fetchMock.mock.calls.at(-1)[1].body)).toEqual({ name: 'Helthcare ', force: true });
  });
});
