import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { MeetingCard, MeetingEditor } from '../components/GroupMeeting';

// The meeting card and the meeting editor on their own, outside a group page:
// what a leader can do to a meeting (post, cancel, delete), claiming and
// giving back a sign-up, the head count, and the editor's list of things needed.

const MEMBERS = [
  { id: 11, directoryId: 5, name: 'Lee Leader' },
  { id: 12, directoryId: 6, name: 'Jo Member' },
  { id: 13, directoryId: 7, name: 'Sam Smith' },
];

const EVENT = {
  id: 90, groupId: 1, title: 'Fellowship meal', date: '2099-05-01', time: '17:00', endTime: '19:00',
  location: 'The Harris home', hostName: 'The Harrises', status: 'published', rsvpEnabled: true,
  signupTitle: 'What to bring', comments: 0, summary: { yes: 2, no: 1, maybe: 1, guests: 0, attending: 2 },
};

function eventDetail(overrides = {}) {
  return {
    ...EVENT,
    description: 'Come and eat.',
    rsvp: null,
    summary: { yes: 2, no: 1, maybe: 1, guests: 0, attending: 2 },
    rsvps: [
      { id: 1, directoryId: 5, name: 'Lee Leader', response: 'yes', guests: 0 },
      { id: 2, directoryId: null, name: 'A visitor', response: 'no', guests: 0 },
    ],
    signups: [
      { id: 7, label: 'Dessert', notes: 'Enough for twelve', needed: 2, claimed: 1, remaining: 1,
        claims: [{ id: 30, directoryId: 6, mine: true, name: 'Jo Member', detail: '', recorded: false }] },
      { id: 8, label: 'Drinks', notes: '', needed: 1, claimed: 0, remaining: 1, claims: [] },
    ],
    ...overrides,
  };
}

function mockApi({ event = eventDetail(), fail = {} } = {}) {
  const fetchMock = vi.fn((url, options = {}) => {
    const method = options.method || 'GET';
    for (const [pattern, error] of Object.entries(fail)) {
      const [m, path] = pattern.split(' ');
      if (m === method && String(url).includes(path)) {
        return Promise.resolve({ json: () => Promise.resolve({ success: false, error }) });
      }
    }
    let body = { success: true };
    if (url.startsWith('/api/comments/'))                 body = { success: true, comments: [], canReply: false };
    else if (/\/events\/\d+$/.test(url) && method === 'GET') body = { success: true, event };
    else if (url.endsWith('/events') || /\/events\/\d+$/.test(url)) body = { success: true, event: { id: 91 } };
    return Promise.resolve({ json: () => Promise.resolve(body) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const callsTo = (fetchMock, method, test) =>
  fetchMock.mock.calls.filter(([url, opts]) => (opts?.method || 'GET') === method && test(String(url)));

function renderCard(props = {}) {
  const onChanged = vi.fn();
  const onEdit = vi.fn();
  render(
    <MeetingCard
      groupId={1} event={EVENT} canManage={false} members={MEMBERS}
      onChanged={onChanged} onEdit={onEdit} {...props}
    />,
  );
  return { onChanged, onEdit };
}

beforeEach(() => {
  vi.stubGlobal('confirm', vi.fn(() => true));
});

describe('the card, shut', () => {
  test('shows when, where and who is hosting without fetching anything', () => {
    const fetchMock = mockApi();
    renderCard();
    expect(screen.getByText('Posted')).toBeInTheDocument();
    expect(screen.getByText('🕐 17:00–19:00')).toBeInTheDocument();
    expect(screen.getByText('📍 The Harris home')).toBeInTheDocument();
    expect(screen.getByText('🏠 The Harrises')).toBeInTheDocument();
    expect(screen.getByText('2 expected')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('a cancelled meeting says so and shows no head count', () => {
    mockApi();
    renderCard({ event: { ...EVENT, status: 'cancelled' } });
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.queryByText('2 expected')).not.toBeInTheDocument();
  });

  test('opening it shows Loading… until the detail comes, and Close shuts it', async () => {
    mockApi();
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByText('Come and eat.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Come and eat.')).not.toBeInTheDocument();
  });

  test('a meeting that cannot be loaded says why', async () => {
    mockApi({ fail: { 'GET /events/90': 'This meeting was deleted' } });
    renderCard({ defaultOpen: true });
    expect(await screen.findByText('This meeting was deleted')).toBeInTheDocument();
  });
});

describe('answering', () => {
  test('a refused answer is shown under the buttons', async () => {
    mockApi({ fail: { 'POST /rsvp': 'The meeting is full' } });
    renderCard({ defaultOpen: true });
    await screen.findByText('Can you come?');
    fireEvent.click(screen.getByRole('button', { name: 'Maybe' }));
    expect(await screen.findByText('The meeting is full')).toBeInTheDocument();
  });

  test('a guest count below nothing is taken as nothing', async () => {
    mockApi();
    renderCard({ defaultOpen: true });
    const box = await screen.findByLabelText('People you are bringing');
    fireEvent.change(box, { target: { value: '-3' } });
    expect(box.value).toBe('0');
  });

  test('a meeting not asking for answers shows no buttons', async () => {
    mockApi({ event: eventDetail({ rsvpEnabled: false }) });
    renderCard({ defaultOpen: true, event: { ...EVENT, rsvpEnabled: false } });
    await screen.findByText('Come and eat.');
    expect(screen.queryByText('Can you come?')).not.toBeInTheDocument();
  });

  test('a leader writing somebody down clears the picker, and a refusal shows', async () => {
    const fetchMock = mockApi();
    const { onChanged } = renderCard({ defaultOpen: true, canManage: true });
    const picker = await screen.findByLabelText('Who told you');
    // Lee has answered, so only Jo and Sam are waited on.
    expect(screen.getByText(/2 still to hear from/)).toBeInTheDocument();

    fireEvent.change(picker, { target: { value: '7' } });
    fireEvent.click(within(picker.closest('div')).getByRole('button', { name: "Can't make it" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const [[, options]] = callsTo(fetchMock, 'POST', u => u.endsWith('/rsvp'));
    expect(JSON.parse(options.body)).toEqual({ directoryId: 7, response: 'no' });
    await waitFor(() => expect(picker.value).toBe(''));
  });

  test('a refused written-down answer says why', async () => {
    mockApi({ fail: { 'POST /rsvp': 'Not on the roll' } });
    renderCard({ defaultOpen: true, canManage: true });
    const picker = await screen.findByLabelText('Who told you');
    fireEvent.change(picker, { target: { value: '6' } });
    fireEvent.click(within(picker.closest('div')).getByRole('button', { name: 'Coming' }));
    expect(await screen.findByText('Not on the roll')).toBeInTheDocument();
  });

  test('once everyone has answered, nobody is left to write down', async () => {
    mockApi({
      event: eventDetail({ rsvps: MEMBERS.map((m, i) => ({ id: i, directoryId: m.directoryId, name: m.name, response: 'yes' })) }),
    });
    renderCard({ defaultOpen: true, canManage: true });
    await screen.findByText('Come and eat.');
    expect(screen.queryByLabelText('Who told you')).not.toBeInTheDocument();
  });
});

describe('who is coming', () => {
  test('counts the maybes and the can\'ts, and marks written-down answers', async () => {
    mockApi({
      event: eventDetail({
        rsvps: [
          { id: 1, directoryId: 5, name: 'Lee Leader', response: 'yes', guests: 2 },
          { id: 2, directoryId: 6, name: 'Jo Member', response: 'maybe', guests: 0, recorded: true },
        ],
      }),
    });
    renderCard({ defaultOpen: true });
    await screen.findByText('Who is coming');
    expect(screen.getByText(/· 1 maybe/)).toBeInTheDocument();
    expect(screen.getByText(/· 1 can.t/)).toBeInTheDocument();
    expect(screen.getByText('Lee Leader +2')).toBeInTheDocument();
    expect(screen.getByText('(written down)')).toBeInTheDocument();
  });

  test('without a summary there is no "who is coming"', async () => {
    mockApi({ event: eventDetail({ summary: null }) });
    renderCard({ defaultOpen: true });
    await screen.findByText('Come and eat.');
    expect(screen.queryByText('Who is coming')).not.toBeInTheDocument();
  });
});

describe('the sign-up list', () => {
  test('somebody who has claimed something can give it back', async () => {
    const fetchMock = mockApi();
    renderCard({ defaultOpen: true });
    expect(await screen.findByText('Enough for twelve')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /I can.t after all/ }));
    await waitFor(() => expect(callsTo(fetchMock, 'DELETE', u => u === '/api/groups/1/events/90/signups/30')).toHaveLength(1));
  });

  test('a refused claim says why', async () => {
    mockApi({ fail: { 'POST /signups': 'Somebody beat you to it' } });
    renderCard({ defaultOpen: true });
    await screen.findByText('Drinks');
    fireEvent.click(screen.getByRole('button', { name: /I.ll bring it/ }));
    expect(await screen.findByText('Somebody beat you to it')).toBeInTheDocument();
  });

  test('a refused release says why', async () => {
    mockApi({ fail: { 'DELETE /signups/30': 'Too late to change' } });
    renderCard({ defaultOpen: true });
    fireEvent.click(await screen.findByRole('button', { name: /I can.t after all/ }));
    expect(await screen.findByText('Too late to change')).toBeInTheDocument();
  });

  test('a leader\'s "put somebody down" leaves out who is already down for it', async () => {
    mockApi();
    renderCard({ defaultOpen: true, canManage: true });
    const picker = await screen.findByLabelText('Put somebody down for Dessert');
    expect(within(picker).queryByRole('option', { name: 'Jo Member' })).not.toBeInTheDocument();
    expect(within(picker).getByRole('option', { name: 'Sam Smith' })).toBeInTheDocument();
  });

  test('a refused put-down says why', async () => {
    mockApi({ fail: { 'POST /signups': 'Already covered' } });
    renderCard({ defaultOpen: true, canManage: true });
    fireEvent.change(await screen.findByLabelText('Put somebody down for Drinks'), { target: { value: '7' } });
    expect(await screen.findByText('Already covered')).toBeInTheDocument();
  });

  test('choosing the blank entry puts nobody down', async () => {
    const fetchMock = mockApi();
    renderCard({ defaultOpen: true, canManage: true });
    fireEvent.change(await screen.findByLabelText('Put somebody down for Drinks'), { target: { value: '' } });
    expect(callsTo(fetchMock, 'POST', u => u.endsWith('/signups'))).toHaveLength(0);
  });
});

describe('a leader\'s controls', () => {
  test('Edit hands the meeting back to the page', async () => {
    mockApi();
    const { onEdit } = renderCard({ defaultOpen: true, canManage: true });
    await screen.findByText('Come and eat.');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 90, description: 'Come and eat.' }));
  });

  test('cancelling a posted meeting asks, then tells the server', async () => {
    const fetchMock = mockApi();
    const { onChanged } = renderCard({ defaultOpen: true, canManage: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel it' }));
    expect(confirm).toHaveBeenCalledWith('Cancel this meeting? The group is told.');
    await waitFor(() => expect(callsTo(fetchMock, 'POST', u => u === '/api/groups/1/events/90/cancel')).toHaveLength(1));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  test('saying no to the question sends nothing', async () => {
    const fetchMock = mockApi();
    vi.stubGlobal('confirm', vi.fn(() => false));
    renderCard({ defaultOpen: true, canManage: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel it' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(callsTo(fetchMock, 'POST', u => u.endsWith('/cancel'))).toHaveLength(0);
    expect(callsTo(fetchMock, 'DELETE', () => true)).toHaveLength(0);
  });

  test('a refused cancel says why', async () => {
    mockApi({ fail: { 'POST /cancel': 'Already over' } });
    renderCard({ defaultOpen: true, canManage: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel it' }));
    expect(await screen.findByText('Already over')).toBeInTheDocument();
  });

  test('deleting asks, then deletes and tells the page', async () => {
    const fetchMock = mockApi();
    const { onChanged } = renderCard({ defaultOpen: true, canManage: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(confirm).toHaveBeenCalledWith('Delete this meeting? Everything said about it goes too.');
    await waitFor(() => expect(callsTo(fetchMock, 'DELETE', u => u === '/api/groups/1/events/90')).toHaveLength(1));
    expect(onChanged).toHaveBeenCalled();
  });

  test('a refused delete says why and leaves the buttons usable', async () => {
    mockApi({ fail: { 'DELETE /events/90': 'Not yours to delete' } });
    renderCard({ defaultOpen: true, canManage: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Not yours to delete')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).not.toBeDisabled();
  });
});

describe('how many came', () => {
  const PAST = { ...EVENT, date: '2026-01-04', headCount: 12 };

  test('a member sees the number once a leader has written it', async () => {
    mockApi({ event: eventDetail({ date: PAST.date, headCount: 12 }) });
    renderCard({ defaultOpen: true, event: PAST });
    expect(await screen.findByText('came')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  test('a member sees nothing when no number was written', async () => {
    mockApi({ event: eventDetail({ date: PAST.date, headCount: null }) });
    renderCard({ defaultOpen: true, event: { ...PAST, headCount: null } });
    await screen.findByText('Come and eat.');
    expect(screen.queryByText('came')).not.toBeInTheDocument();
  });

  test('a meeting still to come asks for no head count', async () => {
    mockApi();
    renderCard({ defaultOpen: true, canManage: true });
    await screen.findByText('Come and eat.');
    expect(screen.queryByLabelText('How many came')).not.toBeInTheDocument();
  });

  test('a leader can clear a number written by mistake', async () => {
    const fetchMock = mockApi({ event: eventDetail({ date: PAST.date, headCount: 12 }) });
    renderCard({ defaultOpen: true, canManage: true, event: PAST });
    const box = await screen.findByLabelText('How many came');
    expect(box.value).toBe('12');
    // Save stays off until the number changes.
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'clear' }));
    await waitFor(() => expect(callsTo(fetchMock, 'PUT', u => u.endsWith('/head-count'))).toHaveLength(1));
    const [[url, options]] = callsTo(fetchMock, 'PUT', u => u.endsWith('/head-count'));
    expect(url).toBe('/api/groups/1/events/90/head-count');
    expect(JSON.parse(options.body)).toEqual({ count: null });
  });

  test('a refused head count says why', async () => {
    mockApi({ event: eventDetail({ date: PAST.date, headCount: null }), fail: { 'PUT /head-count': 'Count must be a number' } });
    renderCard({ defaultOpen: true, canManage: true, event: { ...PAST, headCount: null } });
    fireEvent.change(await screen.findByLabelText('How many came'), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Count must be a number')).toBeInTheDocument();
  });
});

describe('the comments under it', () => {
  test('a changed comment count is passed up to the page', async () => {
    let comments = [];
    const fetchMock = vi.fn((url, options = {}) => {
      let body = { success: true, event: eventDetail({ signups: [] }) };
      if (url.startsWith('/api/comments/')) {
        if (options.method === 'POST') comments = [{ id: 1, author: 'Jo', body: 'Hi', mine: true }];
        body = { success: true, comments, canReply: true };
      }
      return Promise.resolve({ json: () => Promise.resolve(body) });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { onChanged } = renderCard({ defaultOpen: true });

    fireEvent.change(await screen.findByLabelText('Write a comment'), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });
});

describe('the editor', () => {
  test('a new meeting sends every field, with an empty list turning sign-ups off', async () => {
    const fetchMock = mockApi();
    const onSaved = vi.fn();
    const { container } = render(<MeetingEditor groupId={1} event={null} onSaved={onSaved} onCancel={() => {}} />);

    expect(screen.getByText('A new meeting')).toBeInTheDocument();
    expect(screen.getByText(/Nothing on the list/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('What is it'), { target: { value: 'Game night' } });
    fireEvent.change(screen.getByLabelText('Details'), { target: { value: 'Bring a game.' } });
    fireEvent.change(container.querySelector('input[type="date"]'), { target: { value: '2099-06-01' } });
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '18:00' } });
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '20:30' } });
    fireEvent.change(screen.getByLabelText(/Room for/), { target: { value: '-4' } });
    fireEvent.change(screen.getByLabelText('Where'), { target: { value: 'The hall' } });
    fireEvent.change(screen.getByLabelText('Hosted by'), { target: { value: 'The Lees' } });
    fireEvent.click(screen.getByLabelText(/Ask the group to say/));
    fireEvent.change(screen.getByLabelText('What the sign-up list is called'), { target: { value: 'Snacks' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as a draft' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ id: 91 }));
    const [[url, options]] = callsTo(fetchMock, 'POST', () => true);
    expect(url).toBe('/api/groups/1/events');
    expect(JSON.parse(options.body)).toEqual({
      title: 'Game night', description: 'Bring a game.', date: '2099-06-01', time: '18:00', endTime: '20:30',
      location: 'The hall', hostName: 'The Lees', rsvpEnabled: false, capacity: 0, signupTitle: 'Snacks',
      signupEnabled: false, signupItems: [],
    });
  });

  test('editing keeps the list it was given, and items can be changed and removed', async () => {
    const fetchMock = mockApi();
    const onSaved = vi.fn();
    const existing = {
      ...EVENT, description: '', capacity: 10,
      signups: [
        { id: 7, label: 'Dessert', notes: '', needed: 2 },
        { id: 8, label: 'Drinks',  notes: '', needed: 1 },
      ],
    };
    render(<MeetingEditor groupId={1} event={existing} onSaved={onSaved} onCancel={() => {}} />);

    expect(screen.getByText('Editing "Fellowship meal"')).toBeInTheDocument();
    expect(screen.queryByText(/Nobody is told until you post it/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Item 1').value).toBe('Dessert');

    fireEvent.change(screen.getByLabelText('Item 1'), { target: { value: 'Pie' } });
    fireEvent.change(screen.getByLabelText('How many of item 1'), { target: { value: '0' } });
    fireEvent.click(within(screen.getByLabelText('Item 2').closest('li')).getByRole('button', { name: 'Remove' }));
    expect(screen.queryByLabelText('Item 2')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const [[url, options]] = callsTo(fetchMock, 'PUT', () => true);
    expect(url).toBe('/api/groups/1/events/90');
    const sent = JSON.parse(options.body);
    expect(sent.signupEnabled).toBe(true);
    // A count below one is held at one.
    expect(sent.signupItems).toEqual([{ id: 7, label: 'Pie', notes: '', needed: 1 }]);
  });

  test('a refused save keeps the editor open with the reason', async () => {
    mockApi({ fail: { 'POST /events': 'Date is in the past' } });
    const onSaved = vi.fn();
    render(<MeetingEditor groupId={1} event={null} onSaved={onSaved} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText('What is it'), { target: { value: 'Game night' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as a draft' }));
    expect(await screen.findByText('Date is in the past')).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
  });

  test('Cancel hands control back', () => {
    mockApi();
    const onCancel = vi.fn();
    render(<MeetingEditor groupId={1} event={null} onSaved={() => {}} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });
});
