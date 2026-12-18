// Memory Verses → practising one set, rendered on its own: every game, the
// card shown verse-first, the end of a round, practising again, and Present
// mode (full screen on a TV, Escape to leave, nothing recorded).
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import Practice from '../components/memoryVerses/Practice';

const SET = {
  id: 3, title: 'Short verses', translation: 'NASB 1995',
  verses: [
    { id: 1, reference: 'John 11:35', text: 'Jesus wept.', progress: null },
    { id: 2, reference: 'Numbers 1:1', text: 'one two three four five six seven eight', progress: { due: true } },
  ],
};

let calls;
beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn((url, opts = {}) => {
    calls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    return Promise.resolve({ json: () => Promise.resolve({ success: true }) });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete HTMLElement.prototype.requestFullscreen;
  delete document.exitFullscreen;
  delete document.fullscreenElement;
});

const game = name => fireEvent.click(within(screen.getByRole('group', { name: 'Game' })).getByRole('button', { name }));

describe('practising a set', () => {
  test('starts on flash cards with the due verse first, and counts the verses', () => {
    render(<Practice set={SET} onClose={vi.fn()} />);
    expect(screen.getByText('Short verses')).toBeInTheDocument();
    expect(screen.getByText('Verse 1 of 2 · NASB 1995')).toBeInTheDocument();
    expect(screen.getByText('Numbers 1:1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Flash cards' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Say it, then tap to turn over')).toBeInTheDocument();
  });

  test('a flash card turns over and back', () => {
    render(<Practice set={SET} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Turn the card over' }));
    expect(screen.getByText('one two three four five six seven eight')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'I knew it' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Turn the card back' }));
    expect(screen.getByText('Numbers 1:1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I knew it' })).not.toBeInTheDocument();
  });

  test('"Show the verse first" puts the words on the front and the reference on the back', () => {
    render(<Practice set={SET} onClose={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Show the verse first'));
    expect(screen.getByText('one two three four five six seven eight')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Turn the card over' }));
    expect(screen.getByText('Numbers 1:1')).toBeInTheDocument();
    // The option belongs to flash cards only.
    game('First letters');
    expect(screen.queryByLabelText('Show the verse first')).not.toBeInTheDocument();
  });

  test('fill in the blanks hides more words at each level, and a tapped blank shows its word', () => {
    render(<Practice set={SET} initialGame="blanks" onClose={vi.fn()} />);
    const blanks = () => screen.queryAllByRole('button', { name: /^Show word / });
    expect(screen.getByRole('button', { name: 'A few' })).toHaveAttribute('aria-pressed', 'true');
    expect(blanks()).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Half' }));
    expect(blanks()).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: 'Most' }));
    expect(blanks()).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(blanks()).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: 'Show word 3' }));
    expect(blanks()).toHaveLength(7);
    expect(screen.getByText('three')).toHaveClass('text-church-gold');
    fireEvent.click(screen.getByRole('button', { name: 'I knew it' }));
    expect(screen.getByText('Verse 2 of 2 · NASB 1995')).toBeInTheDocument();
  });

  test('first letters can show and hide the whole verse', () => {
    render(<Practice set={SET} initialGame="letters" onClose={vi.fn()} />);
    expect(screen.getByText('o t t f f s s e')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show the words' }));
    expect(screen.getByText('one two three four five six seven eight')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide the words' }));
    expect(screen.getByText('o t t f f s s e')).toBeInTheDocument();
  });

  test('word order with too many wrong taps finishes but is not counted right', async () => {
    render(<Practice set={{ ...SET, verses: [SET.verses[0]] }} initialGame="order" onClose={vi.fn()} />);
    const pool = () => within(screen.getByRole('group', { name: 'Words to place' }));
    expect(screen.getByText('Tap the next word')).toBeInTheDocument();
    fireEvent.click(pool().getByRole('button', { name: 'wept.' }));
    fireEvent.click(pool().getByRole('button', { name: 'wept.' }));
    expect(screen.getByText('2 wrong taps')).toBeInTheDocument();
    expect(pool().getByRole('button', { name: 'wept.' })).toHaveClass('border-red-400');
    fireEvent.click(pool().getByRole('button', { name: 'Jesus' }));
    expect(screen.getByLabelText('Your verse so far')).toHaveTextContent('Jesus …');
    fireEvent.click(pool().getByRole('button', { name: 'wept.' }));
    expect(screen.getByText('Done — keep practising this one.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(calls.map(c => c.body)).toEqual([{ verseId: 1, correct: false }]));
    expect(screen.getByText('0 of 1 right')).toBeInTheDocument();
  });

  test('typing a verse word-perfect passes; Check waits for something typed', async () => {
    const onRecorded = vi.fn();
    render(<Practice set={{ ...SET, verses: [SET.verses[0]] }} initialGame="type" onClose={vi.fn()} onRecorded={onRecorded} />);
    expect(screen.getByRole('button', { name: 'Check' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Type the verse'), { target: { value: 'jesus wept' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByText('100% right — well done!')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(calls.map(c => c.body)).toEqual([{ verseId: 1, correct: true }]));
    expect(calls[0].url).toBe('/api/memory-verses/practice');
    expect(onRecorded).toHaveBeenCalledTimes(1);
  });

  test('the end of a round: practise again starts over, and back closes', () => {
    const onClose = vi.fn();
    render(<Practice set={SET} initialGame="letters" onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'I knew it' }));
    fireEvent.click(screen.getByRole('button', { name: 'Not yet' }));
    expect(screen.getByText('1 of 2 right')).toBeInTheDocument();
    expect(screen.getByText('Finished · NASB 1995')).toBeInTheDocument();
    expect(screen.getByText(/Your progress is saved/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Practise again' }));
    expect(screen.getByText('Verse 1 of 2 · NASB 1995')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Back to the set' })[0]);
    expect(onClose).toHaveBeenCalled();
  });

  test('practice that cannot reach the server still carries on', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    render(<Practice set={SET} initialGame="letters" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'I knew it' }));
    expect(await screen.findByText('Verse 2 of 2 · NASB 1995')).toBeInTheDocument();
  });
});

describe('Present mode', () => {
  test('goes full screen, Escape leaves it, and leaving full screen tidies up', () => {
    const el = { tag: 'stage' };
    HTMLElement.prototype.requestFullscreen = vi.fn(() => Promise.reject(new Error('not allowed')));
    document.exitFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => el });
    render(<Practice set={SET} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    expect(screen.getByRole('dialog', { name: 'Present: Short verses' })).toBeInTheDocument();
    expect(HTMLElement.prototype.requestFullscreen).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Leave Present mode' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.exitFullscreen).toHaveBeenCalled();
  });

  test('answers in Present mode are not recorded; leaving it records again', async () => {
    render(<Practice set={SET} present initialGame="letters" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'I knew it' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave Present mode' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Not yet' }));
    await waitFor(() => expect(calls.map(c => c.body)).toEqual([{ verseId: 1, correct: false }]));
  });
});
