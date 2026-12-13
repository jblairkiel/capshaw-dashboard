import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import EventComments from '../components/EventComments';

// Removing, cancelling an edit, refusals on post/edit/remove, the character
// counter and a thread that is not loaded until asked.

const COMMENTS = [
  { id: 1, mine: true,  author: 'Jo Member',  body: 'What time?', deleted: false, edited: true,  createdAt: '2099-01-01 10:00:00' },
  { id: 2, mine: false, author: 'ray Harris', body: 'Five.',      deleted: false, edited: false, createdAt: '2099-01-01 11:00:00' },
  { id: 3, mine: false, author: '',           body: 'Anonymous',  deleted: false, edited: false, createdAt: '' },
];

function mockThread({ thread = {}, fail = {} } = {}) {
  let comments = COMMENTS;
  const fetchMock = vi.fn((url, options = {}) => {
    const method = options.method || 'GET';
    if (fail[method]) return Promise.resolve({ json: () => Promise.resolve({ success: false, error: fail[method] }) });
    if (method === 'DELETE') comments = comments.map(c => (url.endsWith(`/${c.id}`) ? { ...c, deleted: true } : c));
    return Promise.resolve({
      json: () => Promise.resolve({ success: true, canReply: true, canModerate: false, comments, ...thread }),
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.stubGlobal('confirm', vi.fn(() => true));
});

describe('removing a comment', () => {
  test('asks first, then sends the delete and shows the note in its place', async () => {
    const fetchMock = mockThread();
    render(<EventComments subjectType="group-event" subjectId={90} />);
    const mine = (await screen.findByText('What time?')).closest('li');
    fireEvent.click(within(mine).getByRole('button', { name: 'Remove' }));

    expect(confirm).toHaveBeenCalledWith('Remove this comment?');
    expect(await screen.findByText('This comment was removed.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/comments/1', expect.objectContaining({ method: 'DELETE' }));
  });

  test('saying no removes nothing', async () => {
    const fetchMock = mockThread();
    vi.stubGlobal('confirm', vi.fn(() => false));
    render(<EventComments subjectType="group-event" subjectId={90} />);
    const mine = (await screen.findByText('What time?')).closest('li');
    fireEvent.click(within(mine).getByRole('button', { name: 'Remove' }));
    expect(fetchMock.mock.calls.some(c => c[1]?.method === 'DELETE')).toBe(false);
  });

  test('a refused remove says why', async () => {
    mockThread({ fail: { DELETE: 'Not yours to remove' } });
    render(<EventComments subjectType="group-event" subjectId={90} />);
    const mine = (await screen.findByText('What time?')).closest('li');
    fireEvent.click(within(mine).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Not yours to remove')).toBeInTheDocument();
  });
});

describe('editing', () => {
  test('Cancel puts the words back as they were without sending anything', async () => {
    const fetchMock = mockThread();
    render(<EventComments subjectType="group-event" subjectId={90} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByDisplayValue('What time?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('What time?')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(c => c[1]?.method === 'PUT')).toBe(false);
  });

  test('a refused edit keeps the box open with the reason', async () => {
    mockThread({ fail: { PUT: 'Too long' } });
    render(<EventComments subjectType="group-event" subjectId={90} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Too long')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  test('an edited comment is marked as edited', async () => {
    mockThread();
    render(<EventComments subjectType="group-event" subjectId={90} />);
    expect(await screen.findByText('edited')).toBeInTheDocument();
  });
});

describe('writing one', () => {
  test('Post stays off until there is something to say', async () => {
    const fetchMock = mockThread();
    render(<EventComments subjectType="group-event" subjectId={90} />);
    const box = await screen.findByLabelText('Write a comment');
    fireEvent.change(box, { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'Post' })).toBeDisabled();
    fireEvent.submit(box.closest('form'));
    expect(fetchMock.mock.calls.some(c => c[1]?.method === 'POST')).toBe(false);
  });

  test('a refused post keeps the words in the box', async () => {
    mockThread({ fail: { POST: 'Slow down' } });
    render(<EventComments subjectType="group-event" subjectId={90} />);
    const box = await screen.findByLabelText('Write a comment');
    fireEvent.change(box, { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByText('Slow down')).toBeInTheDocument();
    expect(box.value).toBe('Hello');
  });

  test('counts down the characters near the limit, and stops at it', async () => {
    mockThread({ thread: { maxLength: 250 } });
    render(<EventComments subjectType="group-event" subjectId={90} />);
    const box = await screen.findByLabelText('Write a comment');
    fireEvent.change(box, { target: { value: 'a'.repeat(100) } });
    expect(screen.getByText('150 characters left')).toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'a'.repeat(400) } });
    expect(box.value).toHaveLength(250);
    expect(screen.getByText('0 characters left')).toBeInTheDocument();
  });
});

describe('how it is shown', () => {
  test('each comment carries the first letter of its author, or ? for none', async () => {
    mockThread();
    render(<EventComments subjectType="group-event" subjectId={90} />);
    await screen.findByText('Five.');
    expect(screen.getByText('R')).toBeInTheDocument();
    expect(screen.getByText('?')).toBeInTheDocument();
  });

  test('someone who may not reply sees a plain note on an empty thread', async () => {
    mockThread({ thread: { comments: [], canReply: false } });
    render(<EventComments subjectType="group-event" subjectId={90} />);
    expect(await screen.findByText('No comments yet.')).toBeInTheDocument();
  });

  test('with autoLoad off, nothing is fetched', async () => {
    const fetchMock = mockThread();
    render(<EventComments subjectType="group-event" subjectId={90} autoLoad={false} />);
    expect(screen.getByText('No comments yet.')).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).not.toHaveBeenCalled());
  });
});
