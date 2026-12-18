import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import App from '../App';
import LoginPage from '../components/LoginPage';
import AnnouncementsView from '../components/AnnouncementsView';
import UsersView from '../components/UsersView';
import { hasWriteAccess, isAdmin, hasRole } from '../lib/roles';

// ─── LoginPage ────────────────────────────────────────────────────────────────

describe('LoginPage', () => {
  test('renders Google sign-in link pointing to /api/auth/google', () => {
    render(<LoginPage providers={['google', 'facebook']} />);
    const link = screen.getByRole('link', { name: /sign in with google/i });
    expect(link).toBeInTheDocument();
    expect(link.getAttribute('href')).toBe('/api/auth/google');
  });

  test('renders Facebook sign-in link pointing to /api/auth/facebook', () => {
    render(<LoginPage providers={['google', 'facebook']} />);
    const link = screen.getByRole('link', { name: /sign in with facebook/i });
    expect(link).toBeInTheDocument();
    expect(link.getAttribute('href')).toBe('/api/auth/facebook');
  });

  test('puts Google and Facebook above the email and password form', () => {
    render(<LoginPage providers={['google', 'facebook']} />);
    const google   = screen.getByRole('link', { name: /sign in with google/i });
    const password = screen.getByLabelText('Password');
    expect(google.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('shows only the providers that are set up', () => {
    render(<LoginPage providers={['google']} />);
    expect(screen.getByRole('link', { name: /sign in with google/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /sign in with facebook/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Signing in with Google is the safer choice: it checks/)).toBeInTheDocument();
  });

  test('offers Yahoo, Microsoft and Apple too, in a fixed order, when they are set up', () => {
    render(<LoginPage providers={['apple', 'google', 'microsoft', 'yahoo', 'facebook']} />);
    const links = screen.getAllByRole('link', { name: /sign in with/i });
    expect(links.map(a => a.getAttribute('href'))).toEqual([
      '/api/auth/google', '/api/auth/facebook', '/api/auth/yahoo', '/api/auth/microsoft', '/api/auth/apple',
    ]);
    expect(screen.getByText(/Signing in with Google, Facebook, Yahoo, Microsoft or Apple is the safer choice: they check/)).toBeInTheDocument();
  });

  test('ignores a provider it has no button for', () => {
    render(<LoginPage providers={['google', 'myspace']} />);
    expect(screen.getAllByRole('link', { name: /sign in with/i })).toHaveLength(1);
  });

  test('with no provider set up, offers just the email and password form', () => {
    render(<LoginPage providers={[]} />);
    expect(screen.queryByRole('link', { name: /sign in with/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/safer choice/)).not.toBeInTheDocument();
    expect(screen.queryByText(/or use an email address/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  test('welcomes the church family rather than staff', () => {
    render(<LoginPage />);
    expect(screen.getByText(/member portal/i)).toBeInTheDocument();
    expect(screen.getByText(/members and friends of Capshaw Church of Christ/i)).toBeInTheDocument();
    expect(screen.queryByText(/staff/i)).not.toBeInTheDocument();
  });

  test('offers no way past the sign-in', () => {
    render(<LoginPage />);
    expect(screen.queryByText(/continue without signing in/i)).not.toBeInTheDocument();
  });
});

// ─── App — the site is signed-in only ─────────────────────────────────────────

function mockApi(user, providers = ['google', 'facebook']) {
  const fetchMock = vi.fn(url => {
    if (url.startsWith('/api/auth/me')) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ user }) });
    }
    if (url.startsWith('/api/auth/providers')) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, providers }) });
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, data: null }) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('App — site-wide sign-in gate', () => {
  const portalFooter = /Capshaw Church of Christ — Member Portal/;

  test('shows the sign-in page, and no portal content, when signed out', async () => {
    mockApi(null);
    render(<App />);
    expect(await screen.findByRole('link', { name: /sign in with google/i })).toBeInTheDocument();
    expect(screen.queryByText(portalFooter)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /refresh/i })).not.toBeInTheDocument();
  });

  test('shows only the providers the server says are set up', async () => {
    mockApi(null, ['facebook']);
    render(<App />);
    expect(await screen.findByRole('link', { name: /sign in with facebook/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /sign in with google/i })).not.toBeInTheDocument();
  });

  test('shows the portal once a member is signed in', async () => {
    mockApi({ id: 1, name: 'Mel', role: 'approved' });
    render(<App />);
    expect(await screen.findByText(portalFooter)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /sign in with google/i })).not.toBeInTheDocument();
  });

  test('signing out drops straight back to the sign-in page', async () => {
    mockApi({ id: 1, name: 'Mel', role: 'approved' });
    render(<App />);
    await screen.findByText(portalFooter);

    fireEvent.click(screen.getByRole('button', { name: /Mel/ }));
    fireEvent.click(screen.getByRole('button', { name: /sign out/i }));

    expect(await screen.findByRole('link', { name: /sign in with google/i })).toBeInTheDocument();
  });
});

// ─── App — deep links from generated emails ───────────────────────────────────
// server/mail/notify.js points a generated email at ?page=&group=&event=&workflow=
// on the root URL. App.jsx reads that once on load to pick the starting tab
// (see deepLinkFromUrl), rather than always opening to "This Sunday".

function mockDeepLinkApi(user) {
  const fetchMock = vi.fn(url => {
    if (url.startsWith('/api/auth/me')) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ user }) });
    }
    if (/\/api\/groups\/\d+$/.test(url)) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({
        success: true,
        group: { id: 3, key: 'group-3', name: 'North Harvest', description: '', meets: '', location: '', email: '', active: true },
        perms: { manages: false, leads: false, belongs: true, myRole: 'member', canSeeRoll: true },
        members: [], events: [], candidates: [],
      }) });
    }
    if (url.startsWith('/api/groups')) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({
        success: true, groups: [], mine: [], upcoming: [], canManage: false, linkedToDirectory: true,
      }) });
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, data: null }) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

// ─── App — which menus each person gets ───────────────────────────────────────

describe('App — the Church Office and Admin menus', () => {
  const portalFooter = /Capshaw Church of Christ — Member Portal/;
  const menu = name => screen.queryAllByRole('button', { name: new RegExp(`^${name}`) });

  test('an admin gets both, with the admin-only pages in Admin alone', async () => {
    mockApi({ id: 1, name: 'Ada', role: 'admin' });
    render(<App />);
    await screen.findByText(portalFooter);
    expect(menu('Church Office').length).toBeGreaterThan(0);
    fireEvent.click(menu('Admin')[0]);
    for (const page of ['Members & Access', 'Church Records', 'Action History', 'Bug Reports', 'Email Delivery']) {
      expect(screen.getAllByRole('button', { name: page }).length).toBeGreaterThan(0);
    }
  });

  test('somebody who looks after an area gets Church Office with that page, and no Admin', async () => {
    mockApi({ id: 2, name: 'Rae', role: 'approved', areas: ['records'] });
    render(<App />);
    await screen.findByText(portalFooter);
    expect(menu('Admin')).toHaveLength(0);
    fireEvent.click(menu('Church Office')[0]);
    expect(screen.getAllByRole('button', { name: 'Reports & Record Keeping' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Members & Access' })).not.toBeInTheDocument();
  });

  test('a member who looks after nothing gets neither', async () => {
    mockApi({ id: 3, name: 'Mel', role: 'approved', areas: [] });
    render(<App />);
    await screen.findByText(portalFooter);
    expect(menu('Church Office')).toHaveLength(0);
    expect(menu('Admin')).toHaveLength(0);
  });
});

describe('App — deep links from generated emails', () => {
  afterEach(() => { window.history.replaceState(null, '', '/'); });

  test('?page=groups&group=3 opens straight to that group instead of the groups landing page', async () => {
    window.history.replaceState(null, '', '/?page=groups&group=3');
    mockDeepLinkApi({ id: 1, name: 'Mel', role: 'approved' });
    render(<App />);

    expect(await screen.findByText('North Harvest')).toBeInTheDocument();
    expect(screen.getByText('← All groups')).toBeInTheDocument();
  });

  test('the query string is stripped once the deep link is read, so a later remount does not repeat it', async () => {
    window.history.replaceState(null, '', '/?page=groups&group=3');
    mockDeepLinkApi({ id: 1, name: 'Mel', role: 'approved' });
    render(<App />);

    await screen.findByText('North Harvest');
    await waitFor(() => expect(window.location.search).toBe(''));
  });

  test('?page=rotations&rotation=5 opens that rotation, under the rotation\'s own address', async () => {
    window.history.replaceState(null, '', '/?page=rotations&rotation=5');
    const rotation = {
      id: 5, name: 'Baby shower hosts', description: '', active: true, canRun: false, canManage: false,
      nextUp: null, members: [], coordinators: [], upcoming: [], history: [],
    };
    vi.stubGlobal('fetch', vi.fn(url => {
      const u = String(url);
      const body = u.startsWith('/api/auth/me') ? { user: { id: 1, name: 'Mel', role: 'approved' } }
        : u === '/api/rotations/5' ? { success: true, rotation }
        : u.startsWith('/api/rotations') ? { success: true, canManage: false, rotations: [] }
        : { success: true, data: null };
      return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
    }));
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Baby shower hosts' })).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/rotations/5'));
    expect(window.location.search).toBe('');
  });

  test('an unknown ?page falls back to the default tab rather than a blank one', async () => {
    window.history.replaceState(null, '', '/?page=not-a-real-page');
    const fetchMock = mockDeepLinkApi({ id: 1, name: 'Mel', role: 'approved' });
    render(<App />);

    await screen.findByText(/Capshaw Church of Christ — Member Portal/);
    expect(fetchMock.mock.calls.some(c => String(c[0]).startsWith('/api/groups'))).toBe(false);
  });
});

// ─── AnnouncementsView — permission gating ────────────────────────────────────

describe('AnnouncementsView — permission gating', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() =>
      Promise.resolve({ json: () => Promise.resolve({ success: true, items: [] }) })
    ));
  });

  test('hides "Add Item" button when user.role=pending', async () => {
    render(<AnnouncementsView user={{ role: 'pending' }} />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /add item/i })).not.toBeInTheDocument();
  });

  test('hides "Add Item" button when user.role=approved — announcements are admin-only', async () => {
    render(<AnnouncementsView user={{ role: 'approved' }} />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /add item/i })).not.toBeInTheDocument();
  });

  test('shows "Add Item" button when user.role=admin', async () => {
    render(<AnnouncementsView user={{ role: 'admin' }} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /add item/i })).toBeInTheDocument());
  });
});

// ─── Role helpers ─────────────────────────────────────────────────────────────

describe('role helpers', () => {
  test('members and admins have write access, pending users do not', () => {
    expect(hasWriteAccess({ role: 'admin' })).toBe(true);
    expect(hasWriteAccess({ role: 'approved' })).toBe(true);
    expect(hasWriteAccess({ role: 'pending' })).toBe(false);
    expect(hasWriteAccess(null)).toBe(false);
  });

  test('only admins carry admin privileges', () => {
    expect(isAdmin({ role: 'admin' })).toBe(true);
    expect(isAdmin({ role: 'approved' })).toBe(false);
    expect(isAdmin(undefined)).toBe(false);
  });

  test('hasRole compares ranks rather than exact roles', () => {
    expect(hasRole({ role: 'admin' }, 'approved')).toBe(true);
    expect(hasRole({ role: 'approved' }, 'admin')).toBe(false);
  });
});

// ─── UsersView — role management ──────────────────────────────────────────────

const USERS = [
  { id: 1, name: 'Ada',  email: 'ada@example.com',  provider: 'google',   role: 'admin',    is_owner: true  },
  { id: 2, name: 'Mel',  email: 'mel@example.com',  provider: 'google',   role: 'approved', is_owner: false },
  { id: 3, name: 'Pat',  email: 'pat@example.com',  provider: 'facebook', role: 'pending',  is_owner: false },
  { id: 4, name: 'Sam',  email: 'sam@example.com',  provider: 'google',   role: 'admin',    is_owner: false },
];

function mockUsersFetch() {
  const fetchMock = vi.fn(() =>
    Promise.resolve({ json: () => Promise.resolve({ success: true, users: USERS }) })
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Opens the detail menu for one user and waits for the drawer to appear. */
async function openDetail(name) {
  fireEvent.click(await screen.findByRole('button', { name: `Manage ${name}` }));
  return screen.findByRole('dialog', { name: `Details for ${name}` });
}

describe('UsersView — role management', () => {
  beforeEach(() => { mockUsersFetch(); });

  test('lists every account in the grid', async () => {
    render(<UsersView currentUser={{ id: 4, role: 'admin' }} />);
    for (const u of USERS) {
      expect(await screen.findByRole('button', { name: `Manage ${u.name}` })).toBeInTheDocument();
    }
  });

  test('the detail menu shows the role options with the current one selected', async () => {
    render(<UsersView currentUser={{ id: 4, role: 'admin' }} />);
    const drawer = await openDetail('Mel');

    expect(within(drawer).getByRole('radio', { name: 'Member role' })).toBeChecked();
    expect(within(drawer).getByRole('radio', { name: 'Admin role' })).not.toBeChecked();
  });

  test('assigning a role from the detail menu PATCHes /api/auth/users/:id/role', async () => {
    const fetchMock = mockUsersFetch();
    render(<UsersView currentUser={{ id: 4, role: 'admin' }} />);
    const drawer = await openDetail('Mel');

    fireEvent.click(within(drawer).getByRole('radio', { name: 'Admin role' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/auth/users/2/role',
        expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ role: 'admin' }) })
      );
    });
  });

  test('approving from the grid asks who the person is rather than approving outright', async () => {
    const fetchMock = mockUsersFetch();
    render(<UsersView currentUser={{ id: 4, role: 'admin' }} />);

    fireEvent.click(await screen.findByRole('button', { name: /^approve$/i }));

    expect(await screen.findByRole('dialog', { name: /approve pat/i })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('/approve'),
      expect.anything(),
    );
  });

  test('picking a role for a waiting account opens the approval dialog too', async () => {
    mockUsersFetch();
    render(<UsersView currentUser={{ id: 4, role: 'admin' }} />);
    const drawer = await openDetail('Pat');

    fireEvent.click(within(drawer).getByRole('radio', { name: 'Member role' }));

    expect(await screen.findByRole('dialog', { name: /approve pat/i })).toBeInTheDocument();
  });

  test('locks the role controls for your own account and for the owner', async () => {
    render(<UsersView currentUser={{ id: 4, role: 'admin' }} />);

    const self = await openDetail('Sam');
    expect(within(self).getByRole('radio', { name: 'Admin role' })).toBeDisabled();
    expect(within(self).getByText(/cannot change your own role/i)).toBeInTheDocument();
    fireEvent.click(within(self).getByRole('button', { name: /close details/i }));

    const owner = await openDetail('Ada');
    expect(within(owner).getByRole('radio', { name: 'Admin role' })).toBeDisabled();
    expect(within(owner).getByText(/owner account is always an admin/i)).toBeInTheDocument();
    fireEvent.click(within(owner).getByRole('button', { name: /close details/i }));

    const other = await openDetail('Mel');
    expect(within(other).getByRole('radio', { name: 'Admin role' })).not.toBeDisabled();
  });

  test('links an account to a directory entry from the detail menu', async () => {
    const fetchMock = mockUsersFetch();
    render(<UsersView currentUser={{ id: 4, role: 'admin' }} />);
    const drawer = await openDetail('Mel');

    fireEvent.change(within(drawer).getByLabelText('Directory entry for Mel'), { target: { value: '' } });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/auth/users/2/directory',
        expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ directory_id: null }) })
      );
    });
  });

  test('explains what each role can do', async () => {
    render(<UsersView currentUser={{ id: 4, role: 'admin' }} />);
    expect(await screen.findByText(/what each role can do/i)).toBeInTheDocument();
    expect(screen.getByText(/editing every database table directly/i)).toBeInTheDocument();
  });
});
