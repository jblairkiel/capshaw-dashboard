import { render, screen, waitFor, fireEvent, within, act } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import StadiumGame from '../components/StadiumGame';

const APPROVED = { id: 1, role: 'approved' };

const BANK = {
  success: true, total: 1500,
  sections: [{ id: 'genesis', label: 'Creation & the Patriarchs' }, { id: 'jesus', label: 'The Life of Jesus' }],
};
const MC_Q = { id: 'g-1', section: 'genesis', type: 'mc', difficulty: 'medium', ref: 'Genesis 6:14', question: 'Who built an ark?', options: ['Noah', 'Moses', 'Abraham', 'Jacob'], answer: 'Noah' };

// One teacher-judged library question: a right answer moves 2 + floor(roll * 3)
// squares, so the roll decides exactly where a team lands.
const LIBRARY = { success: true, sets: [
  { id: 1, passage: 'Genesis 6', questions: [{ id: 1, question: 'Who built the ark?', answer: 'Noah', type: 'comprehension', hint: 'Genesis 6' }] },
  { id: 2, passage: 'Jonah 1', questions: [{ id: 2, question: 'Jonah ran from God.', answer: 'True', type: 'true-false' }] },
] };

const reply = body => Promise.resolve({ json: () => Promise.resolve(body) });

function mockApi(overrides = {}) {
  const routes = {
    bank:            BANK,
    bankQuestions:   { success: true, questions: [MC_Q] },
    customQuestions: { success: true, questions: [] },
    librarySets:     LIBRARY,
    generate:        { success: true, questions: [] },
    save:            { success: true, question: { id: 9 } },
    remove:          { success: true },
    ...overrides,
  };
  const fetchMock = vi.fn((url, opts = {}) => {
    const method = opts.method || 'GET';
    const pick = key => (typeof routes[key] === 'function' ? routes[key](url, opts) : reply(routes[key]));
    if (url.includes('/bible-quiz/bank'))              return pick('bank');
    if (url.includes('/bible-quiz/questions'))         return pick('bankQuestions');
    if (url.includes('/game-questions/generate'))      return pick('generate');
    if (url === '/api/game-questions' && method === 'GET') return pick('customQuestions');
    if (method === 'DELETE')                            return pick('remove');
    if (method === 'POST' || method === 'PUT')          return pick('save');
    if (url.includes('/bible-class/questions'))         return pick('librarySets');
    return reply({ success: true });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

let roll = 0;
beforeEach(() => {
  roll = 0;
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.spyOn(Math, 'random').mockImplementation(() => roll);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete HTMLElement.prototype.requestFullscreen;
  delete HTMLElement.prototype.webkitRequestFullscreen;
  delete document.exitFullscreen;
  delete document.fullscreenElement;
});

const startButton = () => screen.getByRole('button', { name: /Start the Game/i });
const ROLL = { 2: 0, 3: 0.4, 4: 0.9 };

async function startLibraryGame(setId) {
  render(<StadiumGame user={APPROVED} />);
  fireEvent.click(screen.getByRole('button', { name: /Library/i }));
  const select = await screen.findByRole('combobox');
  if (setId) fireEvent.change(select, { target: { value: String(setId) } });
  fireEvent.click(startButton());
  await screen.findByText(/Turn!/);
}

// Draws the question, marks it, and waits for the panel that follows.
async function teacherTurn(correct, squares = 2) {
  roll = ROLL[squares];
  fireEvent.click(screen.getByRole('button', { name: /Draw a Bible Question/i }));
  fireEvent.click(screen.getByRole('button', { name: correct ? '✓ Correct' : '✗ Incorrect' }));
  await screen.findByText(correct ? '✓ Correct!' : '✗ Incorrect');
  // The result follows a short pause; skip it where the clock is ours.
  if (vi.isFakeTimers()) act(() => { vi.advanceTimersByTime(400); });
}

const nextButton = () => screen.findByRole('button', { name: /Next Team|Take Another Turn|See Final Standings/ });

describe('StadiumGame — setup choices', () => {
  test('the bank shows how many questions it holds; sections, types and rounds can be changed', async () => {
    const fetchMock = mockApi();
    render(<StadiumGame user={APPROVED} />);
    expect(await screen.findByRole('button', { name: /Question Bank \(1,500\)/ })).toBeInTheDocument();
    expect(screen.getByText('Sections (all)')).toBeInTheDocument();

    const genesis = screen.getByRole('button', { name: 'Creation & the Patriarchs' });
    fireEvent.click(genesis);
    expect(genesis).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Sections (all)')).not.toBeInTheDocument();
    fireEvent.click(genesis);
    expect(genesis).toHaveAttribute('aria-pressed', 'false');

    // Short answers off: the note about reading them aloud goes.
    expect(screen.getByText(/Short answers are read aloud/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Short answer' }));
    expect(screen.queryByText(/Short answers are read aloud/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hard' }));
    fireEvent.click(screen.getByRole('button', { name: '5' }));
    fireEvent.click(startButton());

    expect(await screen.findByText('Round 1/5')).toBeInTheDocument();
    expect(screen.getByText('10 turns left')).toBeInTheDocument();
    const params = new URLSearchParams(fetchMock.mock.calls.find(([u]) => u.includes('/bible-quiz/questions'))[0].split('?')[1]);
    expect(params.get('difficulty')).toBe('hard');
    expect(params.get('sections')).toBe('');
    expect(params.get('types')).toBe('mc,tf');
  });

  test('a bank that cannot be reached just leaves the count off', async () => {
    mockApi({ bank: () => Promise.reject(new Error('offline')) });
    render(<StadiumGame user={APPROVED} />);
    expect(screen.getByRole('button', { name: /^📖 Question Bank$/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/Sections/)).not.toBeInTheDocument());
  });

  test('a refused question request says why and does not start', async () => {
    mockApi({ bankQuestions: { success: false, error: 'The bank is being updated' } });
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(startButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('The bank is being updated');
    expect(startButton()).not.toBeDisabled();
  });

  test('a refusal with no reason gets a plain one', async () => {
    mockApi({ bankQuestions: { success: false } });
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(startButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the questions');
  });

  test('a library that will not load says why', async () => {
    mockApi({ librarySets: { success: false, error: 'Library offline' } });
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /Library/i }));
    expect(await screen.findByText('Library offline')).toBeInTheDocument();
    expect(startButton()).toBeDisabled();
  });

  test('a library refusal with no reason, and a network failure', async () => {
    mockApi({ librarySets: { success: false } });
    const { unmount } = render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /Library/i }));
    expect(await screen.findByText('Load failed')).toBeInTheDocument();
    unmount();

    mockApi({ librarySets: () => Promise.reject(new Error('down')) });
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /Library/i }));
    expect(await screen.findByText('Network error — check server connection.')).toBeInTheDocument();
  });

  test('the library lists every set with a total, and one set can be played alone', async () => {
    mockApi();
    await startLibraryGame(2);
    // Only Jonah's true/false question is in play now.
    fireEvent.click(screen.getByRole('button', { name: /Draw a Bible Question/i }));
    expect(screen.getByText('Jonah ran from God.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'True' })).toBeInTheDocument();
  });

  test('players typed for a team are trimmed and called up, and blank names fall back to the preset', async () => {
    mockApi();
    render(<StadiumGame user={APPROVED} />);
    fireEvent.change(screen.getByLabelText('Team 1 name'), { target: { value: '   ' } });
    fireEvent.change(screen.getByLabelText('Players on Red Eagles'), { target: { value: '  Ann \n\n Ben ' } });
    fireEvent.click(startButton());
    expect(await screen.findByText("Red Eagles's Turn!")).toBeInTheDocument();
    expect(screen.getByText(/Ann, you.re up!/)).toBeInTheDocument();
  });
});

describe('StadiumGame — the special squares', () => {
  test('Star Power, the Prayer Circle bonus, and the Trophy Spot\'s extra turn', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockApi();
    await startLibraryGame(1);

    // Red: 0 → 4.
    await teacherTurn(true, 4);
    expect(await screen.findByText('✅ Correct! +4 spaces!')).toBeInTheDocument();
    fireEvent.click(await nextButton());
    // Blue misses.
    await teacherTurn(false);
    expect(await screen.findByText('❌ Incorrect. See the answer below.')).toBeInTheDocument();
    fireEvent.click(await nextButton());

    // Red: 4 → 8, a star, so on to 11.
    await teacherTurn(true, 4);
    expect(await screen.findByText('✅ Correct! +4 spaces! ⭐ Star Power! +3 more!')).toBeInTheDocument();
    expect(screen.getByText('Sq.11 · 11▲')).toBeInTheDocument();
    fireEvent.click(await nextButton());
    await teacherTurn(false);
    fireEvent.click(await nextButton());

    // Red: 11 → 13.
    await teacherTurn(true, 2);
    fireEvent.click(await nextButton());
    await teacherTurn(false);
    fireEvent.click(await nextButton());

    // Red: 13 → 16, the Prayer Circle: a bonus question for 3 more.
    await teacherTurn(true, 3);
    expect(await screen.findByText('Prayer Circle Bonus!')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Draw Bonus Question!' }));
    expect(screen.getByText('🙏 BONUS — Correct = +3 extra spaces!')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '✓ Correct' }));
    act(() => { vi.advanceTimersByTime(400); });
    expect(await screen.findByText('🙏 Correct! +3 bonus spaces!')).toBeInTheDocument();
    expect(screen.getByText('Sq.19 · 19▲')).toBeInTheDocument();
    fireEvent.click(await nextButton());
    await teacherTurn(false);
    fireEvent.click(await nextButton());

    // Red: 19 → 21 → 24, the Trophy Spot: another turn straight away.
    await teacherTurn(true, 2);
    fireEvent.click(await nextButton());
    await teacherTurn(false);
    fireEvent.click(await nextButton());
    await teacherTurn(true, 3);
    expect(await screen.findByText('✅ Correct! +3 spaces! 🏆 Trophy Spot! Take another turn!')).toBeInTheDocument();
    const again = await screen.findByRole('button', { name: /Take Another Turn/ });
    expect(again).toHaveTextContent('🦅 Take Another Turn →');
    fireEvent.click(again);
    expect(screen.getByText("Red Eagles's Turn!")).toBeInTheDocument();
  });

  test('a teacher-judged question shows its hint, and the model answer once marked', async () => {
    mockApi();
    await startLibraryGame(1);
    fireEvent.click(screen.getByRole('button', { name: /Draw a Bible Question/i }));
    expect(screen.getByText('Hint: Genesis 6')).toBeInTheDocument();
    expect(screen.queryByText('MODEL ANSWER')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '✗ Incorrect' }));
    expect(screen.getByText('MODEL ANSWER')).toBeInTheDocument();
    expect(screen.getByText('Noah')).toBeInTheDocument();
  });

  test('a wrong library answer with no model answer says only that it was wrong', async () => {
    mockApi({ librarySets: { success: true, sets: [{ id: 1, passage: 'Ruth', questions: [{ id: 1, question: 'Discuss loyalty.', answer: '', type: 'discussion' }] }] } });
    await startLibraryGame();
    await teacherTurn(false);
    expect(screen.queryByText('MODEL ANSWER')).not.toBeInTheDocument();
    expect(await screen.findByText(/^❌ Incorrect\.\s*$/)).toBeInTheDocument();
  });
});

describe('StadiumGame — answering', () => {
  test('a wrong multiple-choice answer names the right one; the reference shows after', async () => {
    mockApi();
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(startButton());
    await screen.findByText(/Turn!/);
    fireEvent.click(screen.getByRole('button', { name: /Draw a Bible Question/i }));
    expect(screen.getByText('Medium · 3 squares')).toBeInTheDocument();
    // With the shuffle pinned the options come out as Moses, Abraham, Jacob, Noah.
    fireEvent.click(screen.getByRole('button', { name: /Moses/ }));
    // The card stays a moment, marked, with where the answer is found.
    expect(screen.getByText('📖 Genesis 6:14')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Moses/ })).toBeDisabled();
    expect(await screen.findByText('❌ Not quite! Answer: Noah')).toBeInTheDocument();
  });

  test('a library true/false question: a wrong pick is marked and the answer shown', async () => {
    mockApi();
    await startLibraryGame(2);
    fireEvent.click(screen.getByRole('button', { name: /Draw a Bible Question/i }));
    fireEvent.click(screen.getByRole('button', { name: 'False' }));
    expect(screen.getByText('ANSWER')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'True' })).toBeDisabled();
    expect(await screen.findByText(/❌ Incorrect\. See the answer below\./)).toBeInTheDocument();
  });

  test('custom questions of every kind are played: multiple choice, true/false with a hint, and open', async () => {
    mockApi({ customQuestions: { success: true, questions: [
      { id: 1, type: 'mc', question: 'How many disciples?', options: ['10', '11', '12', '13'], answer: '2', hint: '' },
      { id: 2, type: 'true-false', question: 'Jonah was in a fish.', options: null, answer: 'true', hint: 'Jonah 1:17' },
      { id: 3, type: 'open', question: 'Why did Jonah run?', options: null, answer: 'Fear', hint: null },
    ] } });
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /Custom/i }));
    expect(await screen.findByText('3 questions ready · questions auto-save for future games')).toBeInTheDocument();
    fireEvent.click(startButton());
    await screen.findByText(/Turn!/);

    // roll 0 picks the first question still unused each time.
    fireEvent.click(screen.getByRole('button', { name: /Draw a Bible Question/i }));
    fireEvent.click(screen.getByRole('button', { name: /12/ }));
    expect(await screen.findByText('✅ Correct! +2 spaces!')).toBeInTheDocument();
    fireEvent.click(await nextButton());

    fireEvent.click(screen.getByRole('button', { name: /Draw a Bible Question/i }));
    expect(screen.getByText('Hint: Jonah 1:17')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'True' }));
    expect(await screen.findByText('✅ Correct! +2 spaces!')).toBeInTheDocument();
    fireEvent.click(await nextButton());

    fireEvent.click(screen.getByRole('button', { name: /Draw a Bible Question/i }));
    expect(screen.getByText('Why did Jonah run?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '✓ Correct' })).toBeInTheDocument();
  });

  test('once every question has been asked, they are asked again', async () => {
    mockApi({ customQuestions: { success: true, questions: [
      { id: 1, type: 'open', question: 'Only question', options: null, answer: 'x', hint: '' },
    ] } });
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /Custom/i }));
    await screen.findByText('1 question ready · questions auto-save for future games');
    fireEvent.click(startButton());
    await screen.findByText(/Turn!/);
    await teacherTurn(false);
    fireEvent.click(await nextButton());
    fireEvent.click(screen.getByRole('button', { name: /Draw a Bible Question/i }));
    expect(screen.getByText('Only question')).toBeInTheDocument();
  });
});

describe('StadiumGame — full screen', () => {
  test('entering asks the browser for full screen; leaving exits it', async () => {
    mockApi();
    const request = vi.fn(() => Promise.resolve());
    const exit = vi.fn();
    HTMLElement.prototype.requestFullscreen = request;
    document.exitFullscreen = exit;
    render(<StadiumGame user={APPROVED} />);

    fireEvent.click(screen.getByTitle('Enter fullscreen'));
    expect(request).toHaveBeenCalled();
    expect(screen.getByTitle('Exit fullscreen')).toBeInTheDocument();

    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => document.body });
    fireEvent.click(screen.getByTitle('Exit fullscreen'));
    expect(exit).toHaveBeenCalled();
    expect(screen.getByTitle('Enter fullscreen')).toBeInTheDocument();
  });

  test('leaving full screen with Escape (the browser event) is noticed', async () => {
    mockApi();
    HTMLElement.prototype.requestFullscreen = vi.fn(() => Promise.reject(new Error('denied')));
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByTitle('Enter fullscreen'));
    expect(screen.getByTitle('Exit fullscreen')).toBeInTheDocument();

    // Still in full screen: nothing changes.
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => document.body });
    fireEvent(document, new Event('fullscreenchange'));
    expect(screen.getByTitle('Exit fullscreen')).toBeInTheDocument();

    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => null });
    fireEvent(document, new Event('webkitfullscreenchange'));
    expect(screen.getByTitle('Enter fullscreen')).toBeInTheDocument();
  });

  test('older browsers use the webkit call; leaving when not really full screen exits nothing', async () => {
    mockApi();
    const webkit = vi.fn();
    HTMLElement.prototype.webkitRequestFullscreen = webkit;
    const exit = vi.fn();
    document.exitFullscreen = exit;
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByTitle('Enter fullscreen'));
    expect(webkit).toHaveBeenCalled();
    fireEvent.click(screen.getByTitle('Exit fullscreen'));
    expect(exit).not.toHaveBeenCalled();
  });

  test('with no full-screen support the game still fills the window', async () => {
    mockApi();
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByTitle('Enter fullscreen'));
    expect(screen.getByTitle('Exit fullscreen').closest('.fixed')).not.toBeNull();
  });
});

describe('StadiumGame — writing custom questions', () => {
  async function openEditor(routes) {
    const fetchMock = mockApi(routes);
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /Custom/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Add Manually/ }));
    return fetchMock;
  }

  test('each type asks for what it needs before saving', async () => {
    const fetchMock = await openEditor();
    expect(screen.getByText('New Question')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save Question' }));
    expect(screen.getByText('Question text is required.')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Enter your question…'), { target: { value: 'Q?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Question' }));
    expect(screen.getByText('All 4 answer options are required.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open-Ended' }));
    expect(screen.queryByPlaceholderText('Option A')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save Question' }));
    expect(screen.getByText('An expected answer is required for open-ended questions.')).toBeInTheDocument();

    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false);
  });

  test('a true/false question is saved with the answer picked', async () => {
    const saved = { id: 11, type: 'true-false', question: 'Paul wrote Romans.', options: null, answer: 'false', hint: '' };
    const fetchMock = await openEditor({ save: { success: true, question: saved } });
    fireEvent.click(screen.getByRole('button', { name: 'True / False' }));
    fireEvent.change(screen.getByPlaceholderText('Enter your question…'), { target: { value: '  Paul wrote Romans. ' } });
    fireEvent.click(screen.getByRole('button', { name: 'false' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Question' }));

    await waitFor(() => expect(screen.queryByText('New Question')).not.toBeInTheDocument());
    expect(screen.getByText('Paul wrote Romans.')).toBeInTheDocument();
    expect(screen.getByText('T/F')).toBeInTheDocument();
    const [, opts] = fetchMock.mock.calls.find(([u, o]) => u === '/api/game-questions' && o?.method === 'POST');
    expect(JSON.parse(opts.body)).toEqual({ type: 'true-false', question: 'Paul wrote Romans.', options: null, answer: 'false', hint: '' });
  });

  test('an open question is saved with its answer and hint', async () => {
    const fetchMock = await openEditor({ save: { success: true, question: { id: 12, type: 'open', question: 'Why?', answer: 'Love', hint: 'John 3:16' } } });
    fireEvent.click(screen.getByRole('button', { name: 'Open-Ended' }));
    fireEvent.change(screen.getByPlaceholderText('Enter your question…'), { target: { value: 'Why?' } });
    fireEvent.change(screen.getByPlaceholderText('The answer students should give…'), { target: { value: ' Love ' } });
    fireEvent.change(screen.getByPlaceholderText('Extra context for the teacher…'), { target: { value: 'John 3:16' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Question' }));

    expect(await screen.findByText('Open')).toBeInTheDocument();
    const [, opts] = fetchMock.mock.calls.find(([u, o]) => u === '/api/game-questions' && o?.method === 'POST');
    expect(JSON.parse(opts.body)).toEqual({ type: 'open', question: 'Why?', options: null, answer: 'Love', hint: 'John 3:16' });
  });

  test('the correct option can be picked, and a refused save keeps the editor open', async () => {
    const fetchMock = await openEditor({ save: { success: false, error: 'Too many questions' } });
    fireEvent.change(screen.getByPlaceholderText('Enter your question…'), { target: { value: 'Q?' } });
    ['A', 'B', 'C', 'D'].forEach(l => fireEvent.change(screen.getByPlaceholderText(`Option ${l}`), { target: { value: l.toLowerCase() } }));
    fireEvent.click(screen.getAllByRole('radio')[3]);
    fireEvent.click(screen.getByRole('button', { name: 'Save Question' }));

    expect(await screen.findByText('Too many questions')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Question' })).not.toBeDisabled();
    const [, opts] = fetchMock.mock.calls.find(([, o]) => o?.method === 'POST');
    expect(JSON.parse(opts.body)).toMatchObject({ options: ['a', 'b', 'c', 'd'], answer: '3' });
  });

  test('a refusal with no reason says "Save failed"', async () => {
    await openEditor({ save: { success: false } });
    fireEvent.click(screen.getByRole('button', { name: 'True / False' }));
    fireEvent.change(screen.getByPlaceholderText('Enter your question…'), { target: { value: 'Q?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Question' }));
    expect(await screen.findByText('Save failed')).toBeInTheDocument();
  });

  test('the ✕ and Cancel both close the editor without saving', async () => {
    const fetchMock = await openEditor();
    fireEvent.click(screen.getByRole('button', { name: '✕' }));
    fireEvent.click(await screen.findByRole('button', { name: /Add Manually/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: /Add Manually/ })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false);
  });

  test('editing an open question keeps its id, PUTs the change and updates the list', async () => {
    const fetchMock = mockApi({ customQuestions: { success: true, questions: [
      { id: 4, type: 'open', question: 'Old wording', options: null, answer: 'Yes', hint: 'h' },
      { id: 5, type: 'mc', question: 'Other', options: ['a', 'b', 'c', 'd'], answer: '1', hint: '' },
    ] } });
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /Custom/i }));
    await screen.findByText('Old wording');
    fireEvent.click(screen.getAllByTitle('Edit')[0]);

    expect(screen.getByText('Edit Question')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('The answer students should give…')).toHaveValue('Yes');
    expect(screen.getByPlaceholderText('Extra context for the teacher…')).toHaveValue('h');
    fireEvent.change(screen.getByPlaceholderText('Enter your question…'), { target: { value: 'New wording' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update Question' }));

    await waitFor(() => expect(screen.queryByText('Edit Question')).not.toBeInTheDocument());
    expect(screen.getByText('New wording')).toBeInTheDocument();
    expect(screen.queryByText('Old wording')).not.toBeInTheDocument();
    expect(screen.getByText('Other')).toBeInTheDocument();
    const put = fetchMock.mock.calls.find(([, o]) => o?.method === 'PUT');
    expect(put[0]).toBe('/api/game-questions/4');
  });

  test('editing a multiple-choice question shows its options with the right one picked', async () => {
    mockApi({ customQuestions: { success: true, questions: [
      { id: 5, type: 'mc', question: 'Other', options: ['a', 'b', 'c', 'd'], answer: '1', hint: '' },
    ] } });
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /Custom/i }));
    await screen.findByText('Other');
    fireEvent.click(screen.getByTitle('Edit'));
    expect(screen.getByPlaceholderText('Option D')).toHaveValue('d');
    expect(screen.getAllByRole('radio')[1]).toBeChecked();
  });

  test('saying no to deleting keeps the question', async () => {
    vi.stubGlobal('confirm', vi.fn(() => false));
    const fetchMock = mockApi({ customQuestions: { success: true, questions: [
      { id: 4, type: 'open', question: 'Keep me', options: null, answer: 'Yes', hint: '' },
    ] } });
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /Custom/i }));
    fireEvent.click(await screen.findByTitle('Delete'));
    expect(screen.getByText('Keep me')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'DELETE')).toBe(false);
  });

  test('custom questions that will not load say why', async () => {
    mockApi({ customQuestions: { success: false, error: 'Not signed in' } });
    const { unmount } = render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /Custom/i }));
    expect(await screen.findByText('Not signed in')).toBeInTheDocument();
    expect(screen.queryByText(/No custom questions yet/)).not.toBeInTheDocument();
    unmount();

    mockApi({ customQuestions: () => Promise.reject(new Error('down')) });
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /Custom/i }));
    expect(await screen.findByText('Could not load custom questions.')).toBeInTheDocument();
  });
});

describe('StadiumGame — generating questions', () => {
  async function openGenerator(routes) {
    const fetchMock = mockApi(routes);
    render(<StadiumGame user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /Custom/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Generate with AI/ }));
    return fetchMock;
  }

  test('sends the passage, grade and count, and summarises what came back', async () => {
    const fetchMock = await openGenerator({ generate: { success: true, questions: [
      { id: 1, type: 'mc', question: 'Q1', options: ['a', 'b', 'c', 'd'], answer: '0' },
      { id: 2, type: 'true-false', question: 'Q2', answer: 'true' },
      { id: 3, type: 'open', question: 'Q3', answer: 'x' },
      { id: 4, type: 'open', question: 'Q4', answer: 'y' },
    ] } });
    fireEvent.change(screen.getByPlaceholderText(/John 3:1-21/), { target: { value: '  Ruth 1 ' } });
    fireEvent.click(screen.getByRole('button', { name: /^Adult/ }));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '15' } });
    expect(screen.getByRole('slider')).toHaveValue('15');
    fireEvent.click(screen.getByRole('button', { name: /Generate Game Questions/ }));

    expect(await screen.findByText('4 questions generated & saved!')).toBeInTheDocument();
    expect(screen.getByText('🎯 1 multiple choice')).toBeInTheDocument();
    expect(screen.getByText('✓✗ 1 true/false')).toBeInTheDocument();
    expect(screen.getByText('💬 2 open-ended')).toBeInTheDocument();
    const [, opts] = fetchMock.mock.calls.find(([u]) => u === '/api/game-questions/generate');
    expect(JSON.parse(opts.body)).toEqual({ passage: 'Ruth 1', gradeLevel: 'adult', questionCount: 15 });
    // The new questions are already in the game's pool.
    expect(screen.getByText('4 questions ready · questions auto-save for future games')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Generate More' }));
    expect(screen.getByPlaceholderText(/John 3:1-21/)).toHaveValue('');
  });

  test('only the kinds that came back are counted, and Done returns to the list', async () => {
    await openGenerator({ generate: { success: true, questions: [{ id: 1, type: 'open', question: 'Only one', answer: 'x' }] } });
    fireEvent.change(screen.getByPlaceholderText(/John 3:1-21/), { target: { value: 'Ruth' } });
    fireEvent.click(screen.getByRole('button', { name: /Generate Game Questions/ }));
    expect(await screen.findByText('💬 1 open-ended')).toBeInTheDocument();
    expect(screen.queryByText(/multiple choice/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByText('Only one')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add Manually/ })).toBeInTheDocument();
  });

  test('a failed generation says why; one with no reason gets a plain message', async () => {
    let answer = { success: false, error: 'The AI service is busy' };
    await openGenerator({ generate: () => reply(answer) });
    fireEvent.change(screen.getByPlaceholderText(/John 3:1-21/), { target: { value: 'Ruth' } });
    fireEvent.click(screen.getByRole('button', { name: /Generate Game Questions/ }));
    expect(await screen.findByText('The AI service is busy')).toBeInTheDocument();

    answer = { success: false };
    fireEvent.click(screen.getByRole('button', { name: /Generate Game Questions/ }));
    expect(await screen.findByText('Generation failed. Check the server connection.')).toBeInTheDocument();
  });

  test('the back arrow leaves the generator', async () => {
    await openGenerator();
    const back = within(screen.getByText('Generate Questions with AI').parentElement).getAllByRole('button')[0];
    fireEvent.click(back);
    expect(screen.getByRole('button', { name: /Add Manually/ })).toBeInTheDocument();
  });
});
