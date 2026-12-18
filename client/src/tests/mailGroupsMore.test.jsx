import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, test, expect, vi } from 'vitest';
import MailGroupsView from '../components/MailGroupsView';

// Removing a member, adding an address by hand, going back, refusals, and the
// banners when mail is set up properly.

const GROUPS = {
  success: true,
  groups: [{ id: 1, key: 'elders', name: 'Elders', description: 'The eldership', memberCount: 2, reachable: 2, missing: [] }],
  mail: { configured: true, redirecting: false },
};

const DETAIL = {
  success: true,
  group: { id: 1, key: 'elders', name: 'Elders', description: 'The eldership' },
  members: [
    { id: 10, directoryId: 5, name: 'Ray Harris', email: 'ray@example.com' },
    { id: 12, directoryId: null, name: '', email: 'outside@example.com' },
  ],
  candidates: [{ id: 5, name: 'Ray Harris', email: 'ray@example.com' }],
};

function mockApi({ detail = DETAIL, fail = {} } = {}) {
  let members = detail.members;
  const fetchMock = vi.fn((url, options = {}) => {
    const method = options.method || 'GET';
    if (fail[method]) return Promise.resolve({ json: () => Promise.resolve({ success: false, error: fail[method] }) });
    let body = GROUPS;
    if (method === 'DELETE') {
      members = members.filter(m => !url.endsWith(`/${m.id}`));
      body = { success: true, members };
    } else if (method === 'POST') {
      const sent = JSON.parse(options.body);
      members = [...members, { id: 99, directoryId: null, name: '', email: sent.email }];
      body = { success: true, members };
    } else if (/\/groups\/[a-z-]+$/.test(url)) body = { ...detail, members };
    return Promise.resolve({ json: () => Promise.resolve(body) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function openElders() {
  render(<MailGroupsView />);
  fireEvent.click(await screen.findByText('Elders'));
  await screen.findByText('Ray Harris');
}

describe('Email Groups, further', () => {
  test('with mail set up and not redirected, neither warning shows', async () => {
    mockApi();
    render(<MailGroupsView />);
    await screen.findByText('Elders');
    expect(screen.queryByText(/test mode/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/no mail server is configured/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/with no address on file/)).not.toBeInTheDocument();
  });

  test('a failure to load the groups says why', async () => {
    mockApi({ fail: { GET: 'Mail admins only' } });
    render(<MailGroupsView />);
    expect(await screen.findByText('Mail admins only')).toBeInTheDocument();
  });

  test('a reply that is not JSON still ends in a message', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.reject(new Error('html')) })));
    render(<MailGroupsView />);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  test('a member with only an address is shown by the address', async () => {
    mockApi();
    await openElders();
    expect(screen.getByText('outside@example.com')).toBeInTheDocument();
  });

  test('everyone in the directory already in the group leaves nobody to choose', async () => {
    mockApi();
    await openElders();
    expect(screen.getByText(/Everyone in the directory with an address is already in this group/)).toBeInTheDocument();
  });

  test('removing a member sends the delete and drops them from the list', async () => {
    const fetchMock = mockApi();
    await openElders();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1]);
    await waitFor(() => expect(screen.queryByText('outside@example.com')).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith('/api/mail/groups/elders/members/12', expect.objectContaining({ method: 'DELETE' }));
  });

  test('a refused removal says why', async () => {
    mockApi({ fail: { DELETE: 'Cannot remove' } });
    await openElders();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    expect(await screen.findByText('Cannot remove')).toBeInTheDocument();
  });

  test('an address can be added directly, and the box is emptied after', async () => {
    const fetchMock = mockApi();
    await openElders();
    const box = screen.getByPlaceholderText('name@example.com');
    const [, addAddress] = screen.getAllByRole('button', { name: 'Add' });
    expect(addAddress).toBeDisabled();
    fireEvent.change(box, { target: { value: 'new@example.com' } });
    fireEvent.click(addAddress);

    expect(await screen.findByText('new@example.com')).toBeInTheDocument();
    await waitFor(() => expect(box.value).toBe(''));
    const post = fetchMock.mock.calls.find(([, o]) => o?.method === 'POST');
    expect(post[0]).toBe('/api/mail/groups/elders/members');
    expect(JSON.parse(post[1].body)).toEqual({ email: 'new@example.com' });
  });

  test('a refused address says why', async () => {
    mockApi({ fail: { POST: 'Not a valid address' } });
    await openElders();
    fireEvent.change(screen.getByPlaceholderText('name@example.com'), { target: { value: 'bad' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[1]);
    expect(await screen.findByText('Not a valid address')).toBeInTheDocument();
  });

  test('an empty group says nobody is in it, and back returns to the list', async () => {
    mockApi({ detail: { ...DETAIL, members: [], candidates: undefined } });
    render(<MailGroupsView />);
    fireEvent.click(await screen.findByText('Elders'));
    expect(await screen.findByText('Nobody in this group yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '← All groups' }));
    expect(await screen.findByText(/The count is how many can actually be reached/)).toBeInTheDocument();
  });

  // Known bug, documented rather than fixed: GroupDetail sets `error` when the
  // group fails to load, but returns "Loading…" whenever `data` is null before
  // it ever renders the error — so the reason is never shown.
  test('a group that fails to load says why and leads back to the list', async () => {
    vi.stubGlobal('fetch', vi.fn(url => Promise.resolve({
      json: () => Promise.resolve(url === '/api/mail/groups' ? GROUPS : { success: false, error: 'No such group' }),
    })));
    render(<MailGroupsView />);
    fireEvent.click(await screen.findByText('Elders'));
    expect(await screen.findByRole('alert')).toHaveTextContent('No such group');
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '← All groups' }));
    expect(await screen.findByText('Elders')).toBeInTheDocument();
  });
});
