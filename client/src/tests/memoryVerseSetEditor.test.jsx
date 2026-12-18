// Memory Verses → making or changing a set, rendered on its own: verses
// added, moved and removed, pasting, saving a change to an existing set, and
// what happens when saving fails.
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import SetEditor from '../components/memoryVerses/SetEditor';

const META = {
  categories: ['Salvation', 'Christian Living'],
  difficulties: ['beginner', 'intermediate', 'advanced'],
  audiences: ['children', 'everyone'],
  translations: ['NASB 1995', 'CSB'],
  defaultTranslation: 'NASB 1995',
};
const MINE = {
  id: 99, title: 'Our VBS verses', description: 'For VBS', category: 'Salvation', difficulty: 'advanced', audience: 'children',
  translation: 'KJV', tags: ['vbs', 'summer'],
  verses: [{ id: 1, reference: 'John 3:16', text: 'For God so loved' }, { id: 2, reference: 'Romans 3:23', text: 'For all have sinned' }],
};

function stubFetch(answer) {
  const calls = [];
  vi.stubGlobal('fetch', vi.fn((url, opts) => {
    calls.push({ url, method: opts.method, body: JSON.parse(opts.body) });
    return Promise.resolve({ json: () => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)) });
  }));
  return calls;
}
const refs = () => screen.getAllByLabelText(/^Verse \d+ reference$/).map(i => i.value);

afterEach(() => { vi.unstubAllGlobals(); });

describe('the set editor', () => {
  test('a new set starts with one empty verse and the default translation', () => {
    stubFetch({ success: true });
    render(<SetEditor meta={META} onClose={vi.fn()} onSaved={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Make a new set' });
    expect(within(dialog).getByText('Every member can find it in the library and practise it')).toBeInTheDocument();
    expect(refs()).toEqual(['']);
    expect(screen.getByDisplayValue('NASB 1995')).toBeInTheDocument();
    // Its suggestions have no repeats.
    const options = [...dialog.querySelectorAll('#memory-translations option')].map(o => o.value);
    expect(options).toEqual(['NASB 1995', 'KJV', 'NKJV', 'ESV', 'ASV', 'CSB']);
    expect(screen.getByRole('button', { name: 'Move verse 1 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move verse 1 down' })).toBeDisabled();
  });

  test('changing a set fills in what it has, and saves it in place', async () => {
    const calls = stubFetch({ success: true, set: { ...MINE, title: 'VBS 2027' } });
    const onSaved = vi.fn();
    render(<SetEditor meta={META} set={MINE} onClose={vi.fn()} onSaved={onSaved} />);
    expect(screen.getByRole('dialog', { name: 'Change "Our VBS verses"' })).toBeInTheDocument();
    expect(screen.getByDisplayValue('vbs, summer')).toBeInTheDocument();
    expect(screen.getByDisplayValue('For VBS')).toBeInTheDocument();
    expect(refs()).toEqual(['John 3:16', 'Romans 3:23']);
    fireEvent.change(screen.getByDisplayValue('Our VBS verses'), { target: { value: 'VBS 2027' } });
    fireEvent.change(screen.getByDisplayValue('For VBS'), { target: { value: 'Summer week' } });
    fireEvent.change(screen.getByDisplayValue('KJV'), { target: { value: 'ESV' } });
    fireEvent.change(screen.getByDisplayValue('vbs, summer'), { target: { value: 'vbs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ ...MINE, title: 'VBS 2027' }));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: '/api/memory-verses/sets/99', method: 'PUT' });
    expect(calls[0].body).toMatchObject({ title: 'VBS 2027', description: 'Summer week', translation: 'ESV', tags: 'vbs', category: 'Salvation', difficulty: 'advanced', audience: 'children' });
  });

  test('verses can be added, moved up and down, and removed, and blank ones are not saved', async () => {
    const calls = stubFetch({ success: true, set: { id: 99 } });
    render(<SetEditor meta={META} set={MINE} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Add a verse' }));
    expect(refs()).toEqual(['John 3:16', 'Romans 3:23', '']);
    fireEvent.change(screen.getByLabelText('Verse 3 reference'), { target: { value: 'Psalm 119:11' } });
    fireEvent.change(screen.getByLabelText('Verse 3 words'), { target: { value: 'Your word I have treasured' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move verse 3 up' }));
    expect(refs()).toEqual(['John 3:16', 'Psalm 119:11', 'Romans 3:23']);
    fireEvent.click(screen.getByRole('button', { name: 'Move verse 1 down' }));
    expect(refs()).toEqual(['Psalm 119:11', 'John 3:16', 'Romans 3:23']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove verse 2' }));
    expect(refs()).toEqual(['Psalm 119:11', 'Romans 3:23']);
    fireEvent.click(screen.getByRole('button', { name: '+ Add a verse' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body.verses).toEqual([
      { reference: 'Psalm 119:11', text: 'Your word I have treasured' },
      { reference: 'Romans 3:23', text: 'For all have sinned' },
    ]);
  });

  test('removing the only verse leaves an empty one to fill in', () => {
    stubFetch({ success: true });
    render(<SetEditor meta={META} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Verse 1 reference'), { target: { value: 'John 1:1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove verse 1' }));
    expect(refs()).toEqual(['']);
  });

  test('a paste with no references says how to lay it out; the paste box toggles', () => {
    stubFetch({ success: true });
    render(<SetEditor meta={META} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste several at once' }));
    fireEvent.change(screen.getByLabelText('Verses to paste'), { target: { value: 'just some words' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add these verses' }));
    expect(screen.getByText(/Put each reference on its own line/)).toBeInTheDocument();
    expect(refs()).toEqual(['']);
    fireEvent.click(screen.getByRole('button', { name: 'Paste several at once' }));
    expect(screen.queryByLabelText('Verses to paste')).not.toBeInTheDocument();
  });

  test('a save the server refuses shows why and lets the member try again', async () => {
    stubFetch({ success: false, error: 'A set needs at least one verse' });
    const onSaved = vi.fn();
    render(<SetEditor meta={META} onClose={vi.fn()} onSaved={onSaved} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Verses for VBS week'), { target: { value: 'Empty' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to the library' }));
    expect(await screen.findByText('A set needs at least one verse')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to the library' })).toBeEnabled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  test('a garbled answer from the server still gives a plain error', async () => {
    stubFetch(new Error('not json'));
    render(<SetEditor meta={META} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Verses for VBS week'), { target: { value: 'Empty' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to the library' }));
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  test('Cancel and the close button both close without saving', () => {
    const calls = stubFetch({ success: true });
    const onClose = vi.fn();
    render(<SetEditor meta={META} onClose={onClose} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(calls).toEqual([]);
  });
});
