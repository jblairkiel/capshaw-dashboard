import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, afterEach } from 'vitest';
import QuestionGenerator from '../components/QuestionGenerator';

const APPROVED = { id: 1, role: 'approved' };

const QUESTIONS = [
  { question: 'Who built the ark?', answer: 'Noah', type: 'comprehension', hint: 'Genesis 6' },
  { question: 'Noah had three sons.', answer: 'True', type: 'true-false' },
  { question: 'What would you have done?', answer: 'Answers vary', type: 'reflection', hint: '' },
  { question: 'Untyped question', answer: 'Something' },
];

function mockFetch({ generate = { success: true, questions: QUESTIONS }, save } = {}) {
  const fetchMock = vi.fn(url => {
    if (url.includes('generate-questions')) return Promise.resolve({ json: () => Promise.resolve(generate) });
    if (save) return save();
    return Promise.resolve({ json: () => Promise.resolve({ success: true }) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function fillAndGenerate(passage = 'Genesis 6') {
  fireEvent.change(screen.getByPlaceholderText(/John 3:16/), { target: { value: passage } });
  fireEvent.click(screen.getByRole('button', { name: /Generate Questions/ }));
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('QuestionGenerator — choices sent', () => {
  test('grade, count and question types go to the server, and the save carries the same passage', async () => {
    const fetchMock = mockFetch();
    render(<QuestionGenerator user={APPROVED} />);
    fireEvent.click(screen.getByRole('button', { name: /^High School/ }));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '5' } });
    expect(screen.getByRole('slider')).toHaveValue('5');
    fireEvent.click(screen.getByRole('button', { name: 'True / False' }));     // on
    fireEvent.click(screen.getByRole('button', { name: 'Discussion' }));       // off
    fillAndGenerate('Genesis 6');

    expect(await screen.findByRole('heading', { name: '4 Questions' })).toBeInTheDocument();
    const gen = fetchMock.mock.calls.find(([u]) => u.includes('generate-questions'));
    expect(JSON.parse(gen[1].body)).toEqual({
      passage: 'Genesis 6', gradeLevel: 'high-school', questionCount: 5,
      questionTypes: ['comprehension', 'application', 'true-false'],
    });
    const saveCall = fetchMock.mock.calls.find(([u]) => u === '/api/bible-class/questions/save');
    expect(JSON.parse(saveCall[1].body)).toEqual({ passage: 'Genesis 6', gradeLevel: 'high-school', questions: QUESTIONS });
  });

  test('a save to the library that fails does not disturb the questions shown', async () => {
    mockFetch({ save: () => Promise.reject(new Error('offline')) });
    render(<QuestionGenerator user={APPROVED} />);
    fillAndGenerate();
    expect(await screen.findByText('Who built the ark?')).toBeInTheDocument();
  });
});

describe('QuestionGenerator — results', () => {
  test('each question shows its type, an unknown type in grey, and none when it has no type', async () => {
    mockFetch();
    render(<QuestionGenerator user={APPROVED} />);
    fillAndGenerate();
    await screen.findByText('Who built the ark?');

    expect(screen.getByText('comprehension')).toHaveClass('bg-blue-100');
    expect(screen.getByText('true​/​false')).toHaveClass('bg-amber-100');
    expect(screen.getByText('reflection')).toHaveClass('bg-gray-100');
    expect(screen.getAllByRole('button', { name: 'Show answer' })).toHaveLength(4);
  });

  test('answers open and close one at a time, with a teacher hint where there is one', async () => {
    mockFetch();
    render(<QuestionGenerator user={APPROVED} />);
    fillAndGenerate();
    await screen.findByText('Who built the ark?');

    fireEvent.click(screen.getAllByRole('button', { name: 'Show answer' })[0]);
    expect(screen.getByText('Noah')).toBeInTheDocument();
    expect(screen.getByText('Teacher hint: Genesis 6')).toBeInTheDocument();
    expect(screen.queryByText('True')).not.toBeInTheDocument();

    // The first is now "Hide answer", so the next "Show answer" is the second question's.
    fireEvent.click(screen.getAllByRole('button', { name: 'Show answer' })[0]);
    expect(screen.getByText('True')).toBeInTheDocument();
    expect(screen.getAllByText(/^Teacher hint:/)).toHaveLength(1);

    fireEvent.click(screen.getAllByRole('button', { name: 'Hide answer' })[0]);
    expect(screen.queryByText('Noah')).not.toBeInTheDocument();
    expect(screen.getByText('True')).toBeInTheDocument();
  });

  test('Copy all puts every question, answer and hint on the clipboard', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    mockFetch({ generate: { success: true, questions: QUESTIONS.slice(0, 2) } });
    render(<QuestionGenerator user={APPROVED} />);
    fillAndGenerate();
    fireEvent.click(await screen.findByRole('button', { name: /Copy all/ }));

    expect(writeText).toHaveBeenCalledWith(
      '1. Who built the ark?\n   Answer: Noah\n   Hint: Genesis 6\n\n2. Noah had three sons.\n   Answer: True',
    );
  });

  test('a clipboard that refuses is ignored quietly', async () => {
    const writeText = vi.fn(() => Promise.reject(new Error('denied')));
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    mockFetch();
    render(<QuestionGenerator user={APPROVED} />);
    fillAndGenerate();
    fireEvent.click(await screen.findByRole('button', { name: /Copy all/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(screen.getByText('Who built the ark?')).toBeInTheDocument();
  });

  test('Print opens the browser\'s print dialog', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    mockFetch();
    render(<QuestionGenerator user={APPROVED} />);
    fillAndGenerate();
    fireEvent.click(await screen.findByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalled();
  });

  test('generating again clears the earlier questions and opened answers', async () => {
    let answer = { success: true, questions: QUESTIONS.slice(0, 1) };
    vi.stubGlobal('fetch', vi.fn(url => Promise.resolve({ json: () => Promise.resolve(url.includes('generate') ? answer : { success: true }) })));
    render(<QuestionGenerator user={APPROVED} />);
    fillAndGenerate();
    fireEvent.click(await screen.findByRole('button', { name: 'Show answer' }));
    expect(screen.getByText('Noah')).toBeInTheDocument();

    answer = { success: true, questions: [QUESTIONS[1]] };
    fireEvent.click(screen.getByRole('button', { name: /Generate Questions/ }));
    expect(await screen.findByText('Noah had three sons.')).toBeInTheDocument();
    expect(screen.queryByText('Who built the ark?')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show answer' })).toBeInTheDocument();
  });
});

describe('QuestionGenerator — failures', () => {
  test('a refusal shows the server\'s reason', async () => {
    mockFetch({ generate: { success: false, error: 'The AI service is not set up' } });
    render(<QuestionGenerator user={APPROVED} />);
    fillAndGenerate();
    expect(await screen.findByText('The AI service is not set up')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Generate Questions/ })).not.toBeDisabled();
  });

  test('a refusal with no reason says generation failed', async () => {
    mockFetch({ generate: { success: false } });
    render(<QuestionGenerator user={APPROVED} />);
    fillAndGenerate();
    expect(await screen.findByText('Generation failed.')).toBeInTheDocument();
  });

  test('while waiting the button says it is generating and cannot be pressed again', async () => {
    let finish;
    vi.stubGlobal('fetch', vi.fn(() => new Promise(r => { finish = r; })));
    render(<QuestionGenerator user={APPROVED} />);
    fillAndGenerate();
    const busy = screen.getByRole('button', { name: /Generating…/ });
    expect(busy).toBeDisabled();
    finish({ json: () => Promise.resolve({ success: false, error: 'stopped' }) });
    expect(await screen.findByText('stopped')).toBeInTheDocument();
  });
});
