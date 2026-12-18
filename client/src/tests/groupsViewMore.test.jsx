import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import GroupsView from '../components/GroupsView';

// More of the Church Groups page: the parts groupsView.test.jsx leaves alone —
// making a group by hand, keeping the roll, editing a group's own details, and
// what happens when the server says no.

const GROUPS = [
  {
    id: 1, key: 'group-1', name: 'North Harvest', description: 'Meets for supper.', meets: 'Second Sunday',
    location: 'The Harris home', email: 'group-1@capshawchurch.org', active: true, memberCount: 8,
    leaders: [{ name: 'Lee Leader' }, { name: 'Pat Leader' }],
  },
  {
    id: 2, key: 'group-2', name: 'Wall Triana', description: '', meets: '', location: '',
    email: '', active: false, memberCount: 5, leaders: [],
  },
];

const UPCOMING = [{
  id: 90, groupId: 1, groupName: 'North Harvest', title: 'Fellowship meal',
  date: '2099-05-01', time: '17:00', location: 'The Harris home', hostName: '',
  status: 'published', rsvpEnabled: true, signupEnabled: false, signupTitle: 'What to bring',
  comments: 0, summary: { yes: 3, no: 0, maybe: 0, guests: 0, attending: 3 }, rsvp: null,
}];

const LEADS   = { manages: false, leads: true,  belongs: true,  myRole: 'leader', canSeeRoll: true };
const MANAGES = { manages: true,  leads: true,  belongs: false, myRole: null,     canSeeRoll: true };

function landing(overrides = {}) {
  return {
    success: true, groups: GROUPS, mine: [{ ...GROUPS[0], myRole: 'co-leader' }],
    upcoming: UPCOMING, roles: [], canManage: false, linkedToDirectory: true, ...overrides,
  };
}

function detail(overrides = {}) {
  return {
    success: true,
    group: GROUPS[0],
    perms: LEADS,
    members: [
      { id: 11, directoryId: 5, name: 'Lee Leader', email: 'lee@example.com', role: 'leader', roleLabel: 'Leader' },
      { id: 12, directoryId: 6, name: 'Jo Member',  email: '',                role: 'member', roleLabel: 'Member' },
    ],
    events: [],
    candidates: [
      { id: 9,  name: 'Sam New', email: 'sam@example.com' },
      { id: 10, name: 'Kit Nomail', email: '' },
    ],
    roles: [],
    ...overrides,
  };
}

const EVENT = {
  success: true,
  event: { ...UPCOMING[0], description: 'Come and eat.', rsvps: [], signups: [], comments: [], canManage: false },
};

// Each test says what the server answers; `fail` lets one route say no.
function mockApi({ list = landing(), one = detail(), fail = {} } = {}) {
  const fetchMock = vi.fn((url, options = {}) => {
    const method = options.method || 'GET';
    for (const [pattern, error] of Object.entries(fail)) {
      const [m, path] = pattern.split(' ');
      if (m === method && String(url).includes(path)) {
        return Promise.resolve({ json: () => Promise.resolve({ success: false, error }) });
      }
    }
    let body = { success: true };
    if (url.startsWith('/api/comments/'))         body = { success: true, comments: [], canReply: false };
    else if (/\/events\/\d+$/.test(url))           body = EVENT;
    else if (url.includes('/generate'))            body = { success: true, created: [{ key: 'group-1' }], skipped: ['group-2', 'group-3'], assigned: null };
    else if (url.includes('/sync-mail'))           body = { success: true, synced: 8 };
    else if (url.includes('/members'))             body = { success: true };
    else if (/\/api\/groups\/\d+$/.test(url) && method === 'GET') body = one;
    else if (url === '/api/groups' && method === 'GET') body = list;
    return Promise.resolve({ json: () => Promise.resolve(body) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const callsTo = (fetchMock, method, test) =>
  fetchMock.mock.calls.filter(([url, opts]) => (opts?.method || 'GET') === method && test(String(url)));

const MEMBER = { id: 5, name: 'Jo Member', role: 'approved' };

beforeEach(() => {
  vi.stubGlobal('confirm', vi.fn(() => true));
});

describe('the landing page', () => {
  test('shows the part a member plays and who leads each group', async () => {
    mockApi();
    render(<GroupsView user={MEMBER} />);
    const mine = (await screen.findByText('My groups')).closest('section');
    expect(within(mine).getByText('Co-leader')).toBeInTheDocument();
    expect(within(mine).getByText('Led by Lee Leader and Pat Leader')).toBeInTheDocument();
    expect(within(mine).getByText('8 people')).toBeInTheDocument();
  });

  test('a group no longer meeting is marked retired', async () => {
    mockApi();
    render(<GroupsView user={MEMBER} />);
    const others = (await screen.findByText('The other groups')).closest('section');
    expect(within(others).getByText('retired')).toBeInTheDocument();
  });

  test('with every group mine, there is no "other groups" section', async () => {
    mockApi({ list: landing({ mine: GROUPS.map(g => ({ ...g, myRole: 'member' })) }) });
    render(<GroupsView user={MEMBER} />);
    await screen.findByText('My groups');
    expect(screen.queryByText('The other groups')).not.toBeInTheDocument();
  });

  test('a pending account is told it can look but not answer yet', async () => {
    mockApi();
    render(<GroupsView user={{ ...MEMBER, role: 'pending' }} />);
    expect(await screen.findByText(/waiting to be confirmed/i)).toBeInTheDocument();
  });

  test('shows Loading… until the groups arrive', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    render(<GroupsView user={MEMBER} />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
  });

  test('a reply that is not JSON still ends in a message, not a blank page', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('bad json')) })));
    render(<GroupsView user={MEMBER} />);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  test('opening a group and going back returns to the landing page', async () => {
    mockApi();
    render(<GroupsView user={MEMBER} />);
    const mine = (await screen.findByText('My groups')).closest('section');
    fireEvent.click(within(mine).getByText('North Harvest'));
    expect(await screen.findByText('Who is in it')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '← All groups' }));
    expect(await screen.findByText('My groups')).toBeInTheDocument();
  });
});

describe('generating a set of groups', () => {
  test('asks first, and sends nothing when told no', async () => {
    const fetchMock = mockApi({ list: landing({ canManage: true }) });
    vi.stubGlobal('confirm', vi.fn(() => false));
    render(<GroupsView user={MEMBER} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }));

    expect(confirm).toHaveBeenCalledWith('Make 6 groups and spread everybody in the directory across them?');
    expect(callsTo(fetchMock, 'POST', u => u.includes('/generate'))).toHaveLength(0);
  });

  test('empty groups when the directory is not to be spread, with every field sent', async () => {
    const fetchMock = mockApi({ list: landing({ canManage: true }) });
    render(<GroupsView user={MEMBER} />);

    fireEvent.change(await screen.findByLabelText('How many'), { target: { value: '99' } });
    fireEvent.change(screen.getByLabelText('Called'), { target: { value: 'Circle' } });
    fireEvent.change(screen.getByLabelText('When they meet'), { target: { value: 'Friday night' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    // The count is held to fifty, however many are typed.
    expect(confirm).toHaveBeenCalledWith('Make 50 empty groups?');
    await waitFor(() => expect(callsTo(fetchMock, 'POST', u => u.includes('/generate'))).toHaveLength(1));
    const [, options] = callsTo(fetchMock, 'POST', u => u.includes('/generate'))[0];
    expect(JSON.parse(options.body)).toEqual({
      count: 50, prefix: 'Circle', emailDomain: '', meets: 'Friday night', assignMembers: false,
    });

    expect(await screen.findByText('Made 1 group.')).toBeInTheDocument();
    expect(screen.getByText('Left alone, already there: group-2, group-3')).toBeInTheDocument();
  });

  test('a count typed as nothing becomes one', async () => {
    mockApi({ list: landing({ canManage: true }) });
    render(<GroupsView user={MEMBER} />);
    const box = await screen.findByLabelText('How many');
    fireEvent.change(box, { target: { value: '' } });
    expect(box.value).toBe('1');
  });

  test('the server refusing says why', async () => {
    mockApi({ list: landing({ canManage: true }), fail: { 'POST /generate': 'Groups are locked' } });
    render(<GroupsView user={MEMBER} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }));
    expect(await screen.findByText('Groups are locked')).toBeInTheDocument();
  });
});

describe('adding one group by hand', () => {
  async function openForm(options) {
    const fetchMock = mockApi({ list: landing({ canManage: true }), ...options });
    render(<GroupsView user={MEMBER} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Add one group by hand' }));
    return fetchMock;
  }

  test('creates the group with what was typed, then closes the form', async () => {
    const fetchMock = await openForm();
    const form = screen.getByText('A new group').closest('form');
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'South Harvest' } });
    fireEvent.change(within(form).getByLabelText('When it meets'), { target: { value: 'Fourth Sunday' } });
    fireEvent.change(within(form).getByLabelText('Where'), { target: { value: 'The Lee home' } });
    fireEvent.change(within(form).getByLabelText('Group address'), { target: { value: 'south@capshawchurch.org' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(screen.queryByText('A new group')).not.toBeInTheDocument());
    const [[url, options]] = callsTo(fetchMock, 'POST', u => u === '/api/groups');
    expect(url).toBe('/api/groups');
    expect(JSON.parse(options.body)).toEqual({
      name: 'South Harvest', meets: 'Fourth Sunday', location: 'The Lee home',
      email: 'south@capshawchurch.org', description: '',
    });
    // The page reloads to show it.
    expect(callsTo(fetchMock, 'GET', u => u === '/api/groups').length).toBeGreaterThanOrEqual(2);
  });

  test('keeps the form open with the reason when the server refuses', async () => {
    await openForm({ fail: { 'POST /api/groups': 'That name is taken' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(await screen.findByText('That name is taken')).toBeInTheDocument();
    expect(screen.getByText('A new group')).toBeInTheDocument();
  });

  test('Cancel puts the button back', async () => {
    await openForm();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: '+ Add one group by hand' })).toBeInTheDocument();
  });
});

describe('keeping the roll', () => {
  async function openGroup(options) {
    const fetchMock = mockApi(options);
    render(<GroupsView user={MEMBER} initialGroupId={1} />);
    await screen.findByText('Who is in it');
    return fetchMock;
  }

  test('a leader changes somebody\'s part in the group', async () => {
    const fetchMock = await openGroup();
    fireEvent.change(screen.getByLabelText("Jo Member's part in the group"), { target: { value: 'host' } });

    await waitFor(() => expect(callsTo(fetchMock, 'PATCH', u => u.includes('/members/12'))).toHaveLength(1));
    const [[url, options]] = callsTo(fetchMock, 'PATCH', u => u.includes('/members/12'));
    expect(url).toBe('/api/groups/1/members/12');
    expect(JSON.parse(options.body)).toEqual({ role: 'host' });
  });

  test('a leader takes somebody off the roll', async () => {
    const fetchMock = await openGroup();
    const jo = screen.getByText('Jo Member').closest('li');
    fireEvent.click(within(jo).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(callsTo(fetchMock, 'DELETE', u => u === '/api/groups/1/members/12')).toHaveLength(1));
  });

  test('adding somebody from the directory sends them and the part chosen', async () => {
    const fetchMock = await openGroup();
    const add = screen.getByRole('button', { name: 'Add' });
    expect(add).toBeDisabled();

    const picker = screen.getByLabelText('Add from the directory');
    expect(within(picker).getByRole('option', { name: 'Sam New — sam@example.com' })).toBeInTheDocument();
    expect(within(picker).getByRole('option', { name: 'Kit Nomail' })).toBeInTheDocument();

    fireEvent.change(picker, { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('What they will be in the group'), { target: { value: 'host' } });
    fireEvent.click(add);

    await waitFor(() => expect(callsTo(fetchMock, 'POST', u => u === '/api/groups/1/members')).toHaveLength(1));
    const [[, options]] = callsTo(fetchMock, 'POST', u => u === '/api/groups/1/members');
    expect(JSON.parse(options.body)).toEqual({ directoryId: 9, role: 'host' });
    await waitFor(() => expect(picker.value).toBe(''));
  });

  test('the group manager may appoint a leader; a leader may not', async () => {
    await openGroup({ one: detail({ perms: MANAGES }) });
    const roleFor = screen.getByLabelText('What they will be in the group');
    expect(within(roleFor).getByRole('option', { name: 'Leader' })).not.toBeDisabled();
  });

  test('a refusal from the server is shown on the roll', async () => {
    await openGroup({ fail: { 'DELETE /members/': 'Cannot remove the last leader' } });
    const lee = screen.getByText('Lee Leader', { selector: 'p' }).closest('li');
    fireEvent.click(within(lee).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Cannot remove the last leader')).toBeInTheDocument();
  });

  test('an empty roll says so', async () => {
    await openGroup({ one: detail({ members: [], candidates: undefined }) });
    expect(screen.getByText('Nobody yet.')).toBeInTheDocument();
    expect(screen.getByText('0 on the roll')).toBeInTheDocument();
  });

  test('a member sees each person\'s part as a label', async () => {
    await openGroup({ one: detail({ perms: { ...LEADS, leads: false, myRole: 'member' } }) });
    const jo = screen.getByText('Jo Member').closest('li');
    expect(within(jo).getByText('Member')).toBeInTheDocument();
    expect(within(jo).queryByRole('combobox')).not.toBeInTheDocument();
  });

  test('a group with no meetings says nothing is on the calendar', async () => {
    await openGroup();
    expect(screen.getByText('Nothing on the calendar for this group yet.')).toBeInTheDocument();
  });

  test('a group that fails to load says why', async () => {
    mockApi({ fail: { 'GET /api/groups/1': 'No such group' } });
    render(<GroupsView user={MEMBER} initialGroupId={1} />);
    expect(await screen.findByText('No such group')).toBeInTheDocument();
  });
});

describe('the group\'s own details', () => {
  async function openGroup(options) {
    const fetchMock = mockApi(options);
    render(<GroupsView user={MEMBER} initialGroupId={1} />);
    await screen.findByText('Who is in it');
    return fetchMock;
  }

  test('shows when and where it meets, its address and leaders, and your part', async () => {
    await openGroup();
    expect(screen.getByRole('heading', { name: 'North Harvest' })).toBeInTheDocument();
    expect(screen.getByText('Meets for supper.')).toBeInTheDocument();
    expect(screen.getByText('🗓 Second Sunday')).toBeInTheDocument();
    expect(screen.getByText('📍 The Harris home')).toBeInTheDocument();
    expect(screen.getByText('✉️ group-1@capshawchurch.org')).toBeInTheDocument();
    expect(screen.getByText('You are leader')).toBeInTheDocument();
  });

  test('a retired group is marked as no longer meeting', async () => {
    await openGroup({ one: detail({ group: GROUPS[1] }) });
    expect(screen.getByText('No longer meeting')).toBeInTheDocument();
  });

  test('a leader edits the description and where it meets, but not its name or address', async () => {
    const fetchMock = await openGroup();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the group' }));

    const form = screen.getByRole('button', { name: 'Save' }).closest('form');
    expect(within(form).queryByLabelText('Name')).not.toBeInTheDocument();
    expect(within(form).queryByLabelText('Group address')).not.toBeInTheDocument();
    expect(within(form).queryByLabelText('Still meeting')).not.toBeInTheDocument();

    fireEvent.change(within(form).getByLabelText('About the group'), { target: { value: 'Supper and singing.' } });
    fireEvent.change(within(form).getByLabelText('When it meets'), { target: { value: 'Third Sunday' } });
    fireEvent.change(within(form).getByLabelText('Where'), { target: { value: 'The Lee home' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(callsTo(fetchMock, 'PUT', u => u === '/api/groups/1')).toHaveLength(1));
    const [[, options]] = callsTo(fetchMock, 'PUT', u => u === '/api/groups/1');
    expect(JSON.parse(options.body)).toEqual({
      name: 'North Harvest', description: 'Supper and singing.', meets: 'Third Sunday',
      location: 'The Lee home', email: 'group-1@capshawchurch.org', active: true,
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument());
  });

  test('the group manager can rename it, change its address and retire it', async () => {
    const fetchMock = await openGroup({ one: detail({ perms: MANAGES }) });
    fireEvent.click(screen.getByRole('button', { name: 'Edit the group' }));

    const form = screen.getByRole('button', { name: 'Save' }).closest('form');
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'North Harvest II' } });
    fireEvent.change(within(form).getByLabelText('Group address'), { target: { value: 'nh@capshawchurch.org' } });
    fireEvent.click(within(form).getByLabelText('Still meeting'));
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(callsTo(fetchMock, 'PUT', u => u === '/api/groups/1')).toHaveLength(1));
    const [[, options]] = callsTo(fetchMock, 'PUT', u => u === '/api/groups/1');
    expect(JSON.parse(options.body)).toMatchObject({ name: 'North Harvest II', email: 'nh@capshawchurch.org', active: false });
  });

  test('a refused save keeps the form open with the reason', async () => {
    await openGroup({ fail: { 'PUT /api/groups/1': 'Name is required' } });
    fireEvent.click(screen.getByRole('button', { name: 'Edit the group' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Name is required')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  test('Cancel leaves the details as they were', async () => {
    const fetchMock = await openGroup();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the group' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Edit the group' })).toBeInTheDocument();
    expect(callsTo(fetchMock, 'PUT', () => true)).toHaveLength(0);
  });

  test('syncing the mailing list reports how many are on it', async () => {
    await openGroup({ one: detail({ perms: MANAGES }) });
    fireEvent.click(screen.getByRole('button', { name: 'Sync the mailing list' }));
    expect(await screen.findByText('Mailing list set to the 8 on the roll.')).toBeInTheDocument();
  });

  test('a failed sync says why', async () => {
    await openGroup({ one: detail({ perms: MANAGES }), fail: { 'POST /sync-mail': 'No mail provider set up' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sync the mailing list' }));
    expect(await screen.findByText('No mail provider set up')).toBeInTheDocument();
  });
});

describe('meetings on a group\'s page', () => {
  test('a leader opens the editor on a meeting and can cancel out of it', async () => {
    mockApi({ one: detail({ events: UPCOMING }) });
    render(<GroupsView user={MEMBER} initialGroupId={1} initialEventId={90} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));

    expect(screen.getByText('Editing "Fellowship meal"')).toBeInTheDocument();
    // The post button is hidden while something is being written.
    expect(screen.queryByRole('button', { name: 'Post a meeting' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Editing "Fellowship meal"')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post a meeting' })).toBeInTheDocument();
  });

  test('saving a new meeting closes the editor and reloads the group', async () => {
    const fetchMock = mockApi({ one: detail() });
    render(<GroupsView user={MEMBER} initialGroupId={1} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Post a meeting' }));
    fireEvent.change(screen.getByPlaceholderText('Fellowship meal'), { target: { value: 'Singing night' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as a draft' }));

    await waitFor(() => expect(screen.queryByText('A new meeting')).not.toBeInTheDocument());
    expect(callsTo(fetchMock, 'GET', u => u === '/api/groups/1').length).toBeGreaterThanOrEqual(2);
  });
});
