import { render, screen, waitFor, fireEvent, within, act } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement } from 'react';
import App from '../App';

// App's own job: who is signed in, which page they land on, which pages their
// role and areas open, deep links from emails, the admin's Refresh, and the
// footer's bug report. Every page is replaced by a stub that shows the props
// App hands it (and a button for each callback), so these tests pin App's
// routing without depending on what each page fetches. The pages themselves
// have their own tests; auth.test.jsx covers App with the real pages.

// Arguments a stub's callback buttons pass, by "Stub.prop".
const stubArgs = {};
globalThis.__appStub = (name, props) => createElement(
  'section', { 'data-testid': name },
  createElement('pre', null, JSON.stringify(props, (k, v) => (typeof v === 'function' ? undefined : v))),
  ...Object.entries(props)
    .filter(([, v]) => typeof v === 'function')
    .map(([k, fn]) => createElement('button', { key: k, type: 'button', onClick: () => fn(...(stubArgs[`${name}.${k}`] ?? [])) }, `${name}.${k}`)),
);

const { stubbed } = vi.hoisted(() => ({
  stubbed: name => ({ default: props => globalThis.__appStub(name, props) }),
}));
vi.mock('../components/CalendarView',             () => stubbed('CalendarView'));
vi.mock('../components/AttendanceView',           () => stubbed('AttendanceView'));
vi.mock('../components/LivestreamsView',          () => stubbed('LivestreamsView'));
vi.mock('../components/VisitorTracker',           () => stubbed('VisitorTracker'));
vi.mock('../components/AnniversariesView',        () => stubbed('AnniversariesView'));
vi.mock('../components/LeadershipView',           () => stubbed('LeadershipView'));
vi.mock('../components/BibleClassView',           () => stubbed('BibleClassView'));
vi.mock('../components/AnnouncementsView',        () => stubbed('AnnouncementsView'));
vi.mock('../components/AnnouncementsDisplay',     () => stubbed('AnnouncementsDisplay'));
vi.mock('../components/LoginPage',                () => stubbed('LoginPage'));
vi.mock('../components/WaitingForApproval',       () => stubbed('WaitingForApproval'));
vi.mock('../components/UsersView',                () => stubbed('UsersView'));
vi.mock('../components/UpcomingServiceView',      () => stubbed('UpcomingServiceView'));
vi.mock('../components/DatabaseAdminView',        () => stubbed('DatabaseAdminView'));
vi.mock('../components/DirectoryView',            () => stubbed('DirectoryView'));
vi.mock('../components/MyProfileView',            () => stubbed('MyProfileView'));
vi.mock('../components/MobileNav',                () => ({ default: () => null }));
vi.mock('../components/InboxView',                () => stubbed('InboxView'));
vi.mock('../components/MailGroupsView',           () => stubbed('MailGroupsView'));
vi.mock('../components/EmailsView',               () => stubbed('EmailsView'));
vi.mock('../components/reports/ReportsPage',      () => stubbed('ReportsPage'));
vi.mock('../components/ServiceRosterView',        () => stubbed('ServiceRosterView'));
vi.mock('../components/ActionHistoryView',        () => stubbed('ActionHistoryView'));
vi.mock('../components/WeeklyBulletinView',       () => stubbed('WeeklyBulletinView'));
vi.mock('../components/ImpersonationBanner',      () => stubbed('ImpersonationBanner'));
vi.mock('../components/GroupsView',               () => stubbed('GroupsView'));
vi.mock('../components/BugReportDialog',          () => stubbed('BugReportDialog'));
vi.mock('../components/BugReportsView',           () => stubbed('BugReportsView'));
vi.mock('../components/HelpView',                 () => stubbed('HelpView'));
vi.mock('../components/MemberMatchView',          () => stubbed('MemberMatchView'));
vi.mock('../components/ContributionsView',        () => stubbed('ContributionsView'));
vi.mock('../components/MemberAttendanceView',     () => stubbed('MemberAttendanceView'));
vi.mock('../components/MailDeliveryView',         () => stubbed('MailDeliveryView'));
vi.mock('../components/CommunionPrepView',        () => stubbed('CommunionPrepView'));
vi.mock('../components/RotationsView',            () => stubbed('RotationsView'));
vi.mock('../components/SignupsView',              () => stubbed('SignupsView'));
vi.mock('../components/MyWeekView',               () => stubbed('MyWeekView'));
vi.mock('../components/WelcomeTour',              () => stubbed('WelcomeTour'));
vi.mock('../components/TourReportView',           () => stubbed('TourReportView'));
vi.mock('../components/NotificationsBell',        () => stubbed('NotificationsBell'));
// App fetches each page's file the first time it is opened (lib/lazyPage.js).
// Here every page is a stub that is already loaded, so each one is handed to
// React as soon as it has arrived and a page shows on the same render that
// opens it, as these tests expect. lazyPage.test.jsx covers the real loading,
// and auth.test.jsx covers App with it.
vi.mock('../lib/lazyPage', async importOriginal => {
  const real = await importOriginal();
  const { lazy } = await import('react');
  return {
    ...real,
    lazyPage: loader => {
      let loaded = null;
      const arriving = loader().then(mod => { loaded = mod; return mod; });
      return lazy(() => (loaded ? { then: done => done(loaded) } : arriving));
    },
  };
});

const propsOf = name => JSON.parse(within(screen.getByTestId(name)).getByText(/^\{/).textContent);
const press = (name, prop, ...args) => {
  stubArgs[`${name}.${prop}`] = args;
  fireEvent.click(screen.getByRole('button', { name: `${name}.${prop}` }));
};

const MEMBER = { id: 2, name: 'Mel Harris', role: 'approved', areas: [] };
const ADMIN  = { id: 1, name: 'Ada Lee', role: 'admin' };

const json = body => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

// me: the /api/auth/me reply (null = signed out), or a function for full control.
function mockApi({ me = { user: MEMBER }, providers = ['google'], data = null, routes = {} } = {}) {
  const fetchMock = vi.fn((url, opts = {}) => {
    const key = `${opts.method || 'GET'} ${url}`;
    if (key in routes) return routes[key](opts);
    if (url === '/api/auth/me') {
      if (typeof me === 'function') return me();
      return me ? json(me) : Promise.resolve({ ok: false, json: () => Promise.resolve({}) });
    }
    if (url === '/api/auth/providers') {
      return typeof providers === 'function' ? providers() : json({ providers });
    }
    if (url === '/api/members/data') return json({ success: true, data });
    if (url === '/api/usage/page')   return json({ success: true });
    return json({ success: false });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const usagePages = fetchMock => fetchMock.mock.calls
  .filter(([u]) => u === '/api/usage/page')
  .map(([, o]) => JSON.parse(o.body).page);

const menu = name => screen.getByRole('button', { name: new RegExp(`^${name}`) });
function goToPage(group, page) {
  fireEvent.click(menu(group));
  fireEvent.click(screen.getByRole('button', { name: page }));
}

const at = url => window.history.replaceState(null, '', url);

beforeEach(() => {
  for (const k of Object.keys(stubArgs)) delete stubArgs[k];
  at('/');
});
afterEach(() => {
  vi.unstubAllGlobals();
  at('/');
  for (const attr of ['data-text-size', 'data-theme', 'data-motion']) document.documentElement.removeAttribute(attr);
});

// ─── Signing in ──────────────────────────────────────────────────────────────

describe('App — before anybody is known', () => {
  test('shows only a spinner while it asks who is signed in', () => {
    mockApi({ me: () => new Promise(() => {}) });
    const { container } = render(<App />);
    expect(container.querySelector('.animate-spin')).toBeInTheDocument();
    expect(screen.queryByTestId('LoginPage')).not.toBeInTheDocument();
  });

  test('signed out: the sign-in page, with the providers the server offers', async () => {
    mockApi({ me: null, providers: ['google', 'apple'] });
    render(<App />);
    await screen.findByTestId('LoginPage');
    expect(propsOf('LoginPage').providers).toEqual(['google', 'apple']);
  });

  test('a check with no answer says the site could not be reached, not signed out', async () => {
    mockApi({ me: () => Promise.reject(new Error('offline')) });
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t reach the members site');
    expect(screen.queryByTestId('LoginPage')).not.toBeInTheDocument();
  });

  test('a bad providers reply counts as none', async () => {
    mockApi({ me: null, providers: () => json({ providers: 'google' }) });
    const { unmount } = render(<App />);
    await screen.findByTestId('LoginPage');
    expect(propsOf('LoginPage').providers).toEqual([]);
    unmount();

    mockApi({ me: null, providers: () => Promise.resolve({ ok: false }) });
    render(<App />);
    await screen.findByTestId('LoginPage');
    expect(propsOf('LoginPage').providers).toEqual([]);
  });

  test('providers that cannot be fetched at all still show the sign-in page', async () => {
    mockApi({ me: null, providers: () => Promise.reject(new Error('offline')) });
    render(<App />);
    await screen.findByTestId('LoginPage');
    expect(propsOf('LoginPage').providers).toEqual([]);
  });

  test('passes on what the sign-in and email links put in the address', async () => {
    at('/?auth_error=denied&verified=1&verify_error=expired&reset=tok123');
    mockApi({ me: null });
    render(<App />);
    await screen.findByTestId('LoginPage');
    expect(propsOf('LoginPage')).toMatchObject({ authError: 'denied', verified: '1', verifyError: 'expired', resetToken: 'tok123' });
  });

  test('signing in on the page opens the portal', async () => {
    mockApi({ me: null });
    render(<App />);
    await screen.findByTestId('LoginPage');
    press('LoginPage', 'onSignedIn', MEMBER);
    expect(await screen.findByTestId('MyWeekView')).toBeInTheDocument();
  });
});

describe('App — an account still waiting for approval', () => {
  test('sees only the waiting page, and goes in once approved', async () => {
    mockApi({ me: { user: { ...MEMBER, role: 'pending' } } });
    render(<App />);
    await screen.findByTestId('WaitingForApproval');
    expect(screen.queryByText(/Capshaw Church of Christ — Member Portal/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('ImpersonationBanner')).not.toBeInTheDocument();
    press('WaitingForApproval', 'onApproved', MEMBER);
    expect(await screen.findByTestId('MyWeekView')).toBeInTheDocument();
  });

  test('signing out from there goes to the sign-in page', async () => {
    mockApi({ me: { user: { ...MEMBER, role: 'pending' } } });
    render(<App />);
    await screen.findByTestId('WaitingForApproval');
    press('WaitingForApproval', 'onLogout');
    expect(await screen.findByTestId('LoginPage')).toBeInTheDocument();
  });

  test('an admin viewing as a waiting account gets the banner, and can go back', async () => {
    mockApi({ me: { user: { ...MEMBER, role: 'pending' }, impersonatedBy: ADMIN } });
    render(<App />);
    await screen.findByTestId('WaitingForApproval');
    expect(propsOf('ImpersonationBanner').impersonatedBy).toEqual(ADMIN);
    press('ImpersonationBanner', 'onStopped', ADMIN);
    await screen.findByTestId('MyWeekView');
    expect(screen.queryByTestId('ImpersonationBanner')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Admin/ })).toBeInTheDocument();
  });
});

// ─── The portal ──────────────────────────────────────────────────────────────

describe('App — landing and moving around', () => {
  test('a member lands on My Week, and the visit is counted', async () => {
    const fetchMock = mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    await waitFor(() => expect(usagePages(fetchMock)).toEqual(['my-week']));
    const usage = fetchMock.mock.calls.find(([u]) => u === '/api/usage/page')[1];
    expect(usage).toMatchObject({ method: 'POST', keepalive: true, credentials: 'include' });
  });

  test('picking a page from a menu opens it, marks the menu and counts it', async () => {
    const fetchMock = mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Our Church Family', 'Announcements');
    expect(screen.getByTestId('AnnouncementsView')).toBeInTheDocument();
    expect(screen.queryByTestId('MyWeekView')).not.toBeInTheDocument();
    expect(menu('Our Church Family')).toHaveTextContent('· Announcements');
    // The menu closes after a pick.
    expect(screen.queryByRole('button', { name: 'Church Calendar' })).not.toBeInTheDocument();
    await waitFor(() => expect(usagePages(fetchMock)).toContain('announcements'));
  });

  test('a menu closes when tapping elsewhere, and toggles', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    fireEvent.click(menu('Worship'));
    expect(screen.getByRole('button', { name: 'Livestreams' })).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByTestId('MyWeekView'));
    expect(screen.queryByRole('button', { name: 'Livestreams' })).not.toBeInTheDocument();
    fireEvent.click(menu('Worship'));
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Livestreams' }));
    expect(screen.getByRole('button', { name: 'Livestreams' })).toBeInTheDocument();
    fireEvent.click(menu('Worship'));
    expect(screen.queryByRole('button', { name: 'Livestreams' })).not.toBeInTheDocument();
  });

  test.each([
    ['Worship', 'Upcoming Service', 'UpcomingServiceView'],
    ['Worship', 'Service Roster', 'ServiceRosterView'],
    ['Worship', 'Communion Preparation', 'CommunionPrepView'],
    ['Worship', 'Livestreams', 'LivestreamsView'],
    ['Our Church Family', 'Church Calendar', 'CalendarView'],
    ['Our Church Family', 'Member Directory', 'DirectoryView'],
    ['Our Church Family', 'Church Groups', 'GroupsView'],
    ['Our Church Family', 'Sign-Ups', 'SignupsView'],
    ['Our Church Family', 'Rotations', 'RotationsView'],
    ['Our Church Family', 'Guests', 'VisitorTracker'],
    ['Our Church Family', 'Elders & Deacons', 'LeadershipView'],
    ['Grow', 'Bible Class', 'BibleClassView'],
    ['Grow', 'Member Match', 'MemberMatchView'],
    ['Grow', 'Contributions', 'ContributionsView'],
    ['My Church', 'Settings', 'MyProfileView'],
    ['My Church', 'My Inbox', 'InboxView'],
    ['My Church', "FAQ's/How it works", 'HelpView'],
  ])('%s → %s opens its page for any member', async (group, page, view) => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage(group, page);
    expect(screen.getByTestId(view)).toBeInTheDocument();
  });

  test('a member\'s directory is look-up only and cannot be synced; the keeper can edit it', async () => {
    mockApi();
    const { unmount } = render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Our Church Family', 'Member Directory');
    expect(propsOf('DirectoryView')).toEqual({ canEdit: false, canSync: false });
    unmount();
    at('/');

    mockApi({ me: { user: { ...MEMBER, areas: ['directory'] } } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Our Church Family', 'Member Directory');
    expect(propsOf('DirectoryView')).toEqual({ canEdit: true, canSync: false });
  });

  test('the Service Roster can be managed only by whoever holds that area', async () => {
    mockApi({ me: { user: { ...MEMBER, areas: ['serving-schedule'] } } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Worship', 'Service Roster');
    expect(propsOf('ServiceRosterView')).toMatchObject({ canManage: true, tab: 'scheduled', focus: null });
    press('ServiceRosterView', 'onTabChange', 'analysis');
    expect(propsOf('ServiceRosterView').tab).toBe('analysis');
  });

  test('Upcoming Service opens on the order of service, and remembers its tab', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Worship', 'Upcoming Service');
    expect(propsOf('UpcomingServiceView')).toMatchObject({ tab: 'order' });
    press('UpcomingServiceView', 'onTabChange', 'tracker');
    expect(propsOf('UpcomingServiceView').tab).toBe('tracker');
  });

  test('the bell can open an old page name, which lands on the right tab', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    press('NotificationsBell', 'onGoToPage', 'songs');
    expect(propsOf('UpcomingServiceView').tab).toBe('tracker');
    press('NotificationsBell', 'onGoToPage', 'assignments');
    expect(propsOf('ServiceRosterView').tab).toBe('scheduled');
    press('NotificationsBell', 'onGoToPage', 'participation');
    expect(propsOf('ServiceRosterView').tab).toBe('analysis');
    press('NotificationsBell', 'onGoToPage', 'groups');
    expect(screen.getByTestId('GroupsView')).toBeInTheDocument();
  });

  test('a sign-up on the calendar opens the Sign-Ups page on it', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Our Church Family', 'Church Calendar');
    press('CalendarView', 'onOpenSignup', 7);
    expect(propsOf('SignupsView').initialListId).toBe(7);
    // Opening Sign-Ups from the menu afterwards starts at the list of them.
    goToPage('Our Church Family', 'Sign-Ups');
    expect(propsOf('SignupsView').initialListId).toBe(null);
  });

  test('a row on My Week opens its page, on that sign-up or rotation', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    press('MyWeekView', 'onOpen', { page: 'rotations', rotation: 4 });
    expect(propsOf('RotationsView').initialRotationId).toBe(4);

    goToPage('My Church', 'My Week');
    press('MyWeekView', 'onOpen', { page: 'signups', list: 9 });
    expect(propsOf('SignupsView').initialListId).toBe(9);

    goToPage('My Church', 'My Week');
    press('MyWeekView', 'onOpen', { page: 'calendar' });
    expect(screen.getByTestId('CalendarView')).toBeInTheDocument();
  });

  test('the inbox and reports can send people to other pages', async () => {
    mockApi({ me: { user: { ...MEMBER, areas: ['records'] } } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('My Church', 'My Inbox');
    press('InboxView', 'onGoToPage', 'directory');
    expect(screen.getByTestId('DirectoryView')).toBeInTheDocument();
    goToPage('Church Office', 'Reports & Record Keeping');
    expect(propsOf('ReportsPage')).toMatchObject({ initialTab: null });
    press('ReportsPage', 'onGoToPage', 'calendar');
    expect(screen.getByTestId('CalendarView')).toBeInTheDocument();
  });
});

describe('App — pages that hang on the site\'s scraped data', () => {
  test('a member is told it fills in once the office refreshes', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Grow', 'Attendance');
    expect(screen.getByRole('heading', { name: 'Nothing here yet' })).toBeInTheDocument();
    expect(screen.getByText(/once the church office refreshes it/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Refresh/ })).not.toBeInTheDocument();
  });

  test('with data, Attendance and Birthdays & Anniversaries get their part of it', async () => {
    const data = { lastUpdated: '2026-12-01T12:00:00Z', attendance: [{ week: 1 }], anniversaries: [{ name: 'Ray' }] };
    mockApi({ data, me: { user: { ...MEMBER, areas: ['directory'] } } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    await waitFor(() => expect(screen.getByText(/^Updated /)).toBeInTheDocument());
    goToPage('Grow', 'Attendance');
    expect(propsOf('AttendanceView')).toMatchObject({ data: [{ week: 1 }] });
    goToPage('Our Church Family', 'Birthdays & Anniversaries');
    expect(propsOf('AnniversariesView')).toEqual({ data: [{ name: 'Ray' }], canEdit: true });
    goToPage('Our Church Family', 'Elders & Deacons');
    expect(propsOf('LeadershipView')).toEqual({});
  });

  test('a data reply that fails leaves the page empty, not broken', async () => {
    mockApi({ routes: { 'GET /api/members/data': () => Promise.reject(new Error('offline')) } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Grow', 'Attendance');
    expect(screen.getByRole('heading', { name: 'Nothing here yet' })).toBeInTheDocument();
  });
});

describe('App — the admin\'s Refresh', () => {
  test('pulls the site again, shows its warnings and the new data', async () => {
    let dataCalls = 0;
    let finish;
    const fetchMock = mockApi({ me: { user: ADMIN }, routes: {
      'POST /api/members/update': () => new Promise(r => { finish = r; }),
      'GET /api/members/data': () => json({ success: true, data: dataCalls++ ? { lastUpdated: '2026-12-01T12:00:00Z', attendance: [] } : null }),
    } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Grow', 'Attendance');
    expect(screen.getByText(/Choose/)).toHaveTextContent('Choose Refresh to pull the latest from capshawchurch.org.');

    fireEvent.click(screen.getByRole('button', { name: 'Refresh from capshawchurch.org' }));
    expect(await screen.findByText('Refreshing from capshawchurch.org…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Refreshing…/ })).toBeDisabled();

    await act(async () => { finish({ json: () => Promise.resolve({ success: true, warnings: ['Bulletins page moved'] }) }); });
    expect(await screen.findByText('Bulletins page moved')).toBeInTheDocument();
    expect(await screen.findByTestId('AttendanceView')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/members/update', { method: 'POST', credentials: 'include' });

    fireEvent.click(within(screen.getByText('Refresh warnings:').parentElement).getByRole('button', { name: 'dismiss' }));
    expect(screen.queryByText('Bulletins page moved')).not.toBeInTheDocument();
  });

  test('a refresh with no warnings and no new data changes nothing else', async () => {
    mockApi({ me: { user: ADMIN }, routes: {
      'POST /api/members/update': () => json({ success: true }),
    } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Refresh$/ })).toBeEnabled());
    expect(screen.queryByText('Refresh warnings:')).not.toBeInTheDocument();
    expect(screen.getByTestId('MyWeekView')).toBeInTheDocument();
  });

  test('says why a refresh failed, and can be dismissed', async () => {
    mockApi({ me: { user: ADMIN }, routes: { 'POST /api/members/update': () => json({ success: false, error: 'Site timed out' }) } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/ }));
    expect(await screen.findByText('Refresh failed: Site timed out')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'dismiss' }));
    expect(screen.queryByText(/Refresh failed/)).not.toBeInTheDocument();
  });

  test('a failure with no reason says "Update failed"', async () => {
    mockApi({ me: { user: ADMIN }, routes: { 'POST /api/members/update': () => json({ success: false }) } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/ }));
    expect(await screen.findByText('Refresh failed: Update failed')).toBeInTheDocument();
  });

  test('members get no Refresh button', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    expect(screen.queryByRole('button', { name: /^Refresh$/ })).not.toBeInTheDocument();
  });
});

describe('App — pages that depend on role or area', () => {
  test.each([
    ['Members & Access', 'UsersView'],
    ['Email Delivery', 'MailDeliveryView'],
    ['Church Records', 'DatabaseAdminView'],
    ['Action History', 'ActionHistoryView'],
    ['Bug Reports', 'BugReportsView'],
    ['Welcome Tour', 'TourReportView'],
  ])('an admin can open %s', async (page, view) => {
    mockApi({ me: { user: ADMIN } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Admin', page);
    expect(screen.getByTestId(view)).toBeInTheDocument();
  });

  test.each([
    ['member-attendance', 'Member Attendance', 'MemberAttendanceView'],
    ['bulletin', 'Weekly Newsletter', 'WeeklyBulletinView'],
    ['mail-groups', 'Email Groups', 'MailGroupsView'],
    ['mail-groups', 'Emails', 'EmailsView'],
    ['summary-report', 'Reports & Record Keeping', 'ReportsPage'],
  ])('holding %s opens Church Office → %s', async (area, page, view) => {
    mockApi({ me: { user: { ...MEMBER, areas: [area] } } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Church Office', page);
    expect(screen.getByTestId(view)).toBeInTheDocument();
  });

  test.each([
    ['users', 'UsersView'], ['database', 'DatabaseAdminView'], ['action-history', 'ActionHistoryView'],
    ['bug-reports', 'BugReportsView'], ['tour-report', 'TourReportView'], ['mail-delivery', 'MailDeliveryView'],
    ['mail-groups', 'MailGroupsView'], ['emails', 'EmailsView'], ['record-keeping', 'ReportsPage'],
    ['member-attendance', 'MemberAttendanceView'], ['bulletin', 'WeeklyBulletinView'],
  ])('a link to %s lands a member without access on My Week', async (page, view) => {
    at(`/?page=${page}`);
    mockApi();
    render(<App />);
    expect(await screen.findByTestId('MyWeekView')).toBeInTheDocument();
    expect(screen.queryByTestId(view)).not.toBeInTheDocument();
  });
});

describe('App — links from emails', () => {
  test.each([
    ['/?page=songs', 'UpcomingServiceView', { tab: 'tracker' }],
    ['/?page=order&tab=ignored', 'UpcomingServiceView', { tab: 'order' }],
    ['/?page=upcoming&tab=songs&plan=12&date=2026-12-20&service=Sunday%20AM', 'UpcomingServiceView',
      { tab: 'songs', initialPlanId: 12, initialSelection: { date: '2026-12-20', service: 'Sunday AM' } }],
    ['/?page=upcoming&tab=BAD_TAB!&plan=-1&date=20-12-2026&service=x', 'UpcomingServiceView', { tab: 'order', initialPlanId: null, initialSelection: null }],
    ['/?page=participation', 'ServiceRosterView', { tab: 'analysis' }],
    ['/?page=service-roster&date=2026-12-20&service=Sunday%20PM', 'ServiceRosterView', { tab: 'scheduled', focus: { date: '2026-12-20', service: 'Sunday PM' } }],
    ['/?page=bible-class&game=3', 'BibleClassView', { initialGameId: 3 }],
    ['/?page=visitors&guest=8', 'VisitorTracker', { initialGuestId: 8 }],
    ['/?page=communion-prep&year=2027', 'CommunionPrepView', { initialYear: 2027 }],
    ['/?page=communion-prep&year=27', 'CommunionPrepView', { initialYear: null }],
    ['/?page=groups&group=3&event=1.5', 'GroupsView', { initialGroupId: 3, initialEventId: null }],
    ['/?page=inbox&workflow=44', 'InboxView', { initialInstanceId: 44 }],
  ])('%s opens %s with the right starting point', async (url, view, expected) => {
    at(url);
    mockApi();
    render(<App />);
    await screen.findByTestId(view);
    expect(propsOf(view)).toMatchObject(expected);
    // The address is rewritten in an effect, which React 19 can run a moment later.
    await waitFor(() => expect(window.location.search).toBe(''));
  });

  test('an admin following a link to an admin page lands on it', async () => {
    at('/?page=users');
    mockApi({ me: { user: ADMIN } });
    render(<App />);
    expect(await screen.findByTestId('UsersView')).toBeInTheDocument();
    expect(screen.queryByTestId('MyWeekView')).not.toBeInTheDocument();
  });

  test('a reports link keeps its tab', async () => {
    at('/?page=record-keeping&tab=summary');
    mockApi({ me: { user: { ...MEMBER, areas: ['analytical-report'] } } });
    render(<App />);
    await screen.findByTestId('ReportsPage');
    expect(propsOf('ReportsPage').initialTab).toBe('summary');
  });

  test('a sign-up link opens that list, under the list\'s own address', async () => {
    at('/?page=signups&list=6');
    mockApi();
    render(<App />);
    await screen.findByTestId('SignupsView');
    expect(propsOf('SignupsView').initialListId).toBe(6);
    await waitFor(() => expect(window.location.pathname).toBe('/signups/6'));
    expect(window.location.search).toBe('');
  });

  test('an unknown page is ignored and left in the address bar', async () => {
    at('/?page=secret-admin');
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    expect(window.location.search).toBe('?page=secret-admin');
  });

  test('the starting page is not reused for other pages', async () => {
    at('/?page=bible-class&game=3');
    mockApi();
    render(<App />);
    await screen.findByTestId('BibleClassView');
    goToPage('Our Church Family', 'Guests');
    expect(propsOf('VisitorTracker').initialGuestId).toBe(null);
    goToPage('Worship', 'Communion Preparation');
    expect(propsOf('CommunionPrepView').initialYear).toBe(null);
  });
});

describe('App — each page has its own address', () => {
  test('choosing a page puts its address in the address bar, and Back returns to the page before', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    expect(window.location.pathname).toBe('/');

    goToPage('Our Church Family', 'Member Directory');
    expect(await screen.findByTestId('DirectoryView')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/directory');
    goToPage('Our Church Family', 'Church Calendar');
    expect(await screen.findByTestId('CalendarView')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/calendar');

    // The phone's Back button walks back through the portal's own pages.
    act(() => window.history.back());
    expect(await screen.findByTestId('DirectoryView')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/directory');
    act(() => window.history.back());
    expect(await screen.findByTestId('MyWeekView')).toBeInTheDocument();
    // And Forward goes the other way.
    act(() => window.history.forward());
    expect(await screen.findByTestId('DirectoryView')).toBeInTheDocument();
  });

  test('choosing the page already showing adds nothing to the history', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Our Church Family', 'Member Directory');
    await screen.findByTestId('DirectoryView');
    const length = window.history.length;
    goToPage('Our Church Family', 'Member Directory');
    expect(window.history.length).toBe(length);
    expect(window.location.pathname).toBe('/directory');
  });

  test('a page\'s address opens that page, so a refresh or a bookmark lands back on it', async () => {
    at('/directory');
    const fetchMock = mockApi();
    render(<App />);
    expect(await screen.findByTestId('DirectoryView')).toBeInTheDocument();
    expect(screen.queryByTestId('MyWeekView')).not.toBeInTheDocument();
    await waitFor(() => expect(usagePages(fetchMock)).toEqual(['directory']));
  });

  test('a sign-up\'s or a rotation\'s address opens on that one', async () => {
    at('/signups/12');
    mockApi();
    const { unmount } = render(<App />);
    await screen.findByTestId('SignupsView');
    expect(propsOf('SignupsView').initialListId).toBe(12);
    unmount();

    at('/rotations/4');
    render(<App />);
    await screen.findByTestId('RotationsView');
    expect(propsOf('RotationsView').initialRotationId).toBe(4);
  });

  test('a sign-up chosen on the calendar or My Week gets its own address', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    press('MyWeekView', 'onOpen', { page: 'rotations', rotation: 3 });
    expect(propsOf('RotationsView').initialRotationId).toBe(3);
    expect(window.location.pathname).toBe('/rotations/3');
    goToPage('Our Church Family', 'Church Calendar');
    press('CalendarView', 'onOpenSignup', 8);
    expect(propsOf('SignupsView').initialListId).toBe(8);
    expect(window.location.pathname).toBe('/signups/8');
  });

  test('a page this person cannot open, or one the portal does not know, falls back to My Week at /', async () => {
    at('/users');
    mockApi();
    const { unmount } = render(<App />);
    expect(await screen.findByTestId('MyWeekView')).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    unmount();

    at('/no-such-page');
    render(<App />);
    expect(await screen.findByTestId('MyWeekView')).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });

  test('an admin page\'s address opens it for an admin', async () => {
    at('/users');
    mockApi({ me: { user: ADMIN } });
    render(<App />);
    expect(await screen.findByTestId('UsersView')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/users');
  });

  test('an old page name lands on the page it became, on the right tab', async () => {
    at('/songs');
    mockApi();
    render(<App />);
    expect(await screen.findByTestId('UpcomingServiceView')).toBeInTheDocument();
    expect(propsOf('UpcomingServiceView').tab).toBe('tracker');
    await waitFor(() => expect(window.location.pathname).toBe('/upcoming'));
  });

  test('an email link shows the page it points at straight away, under that page\'s address, and counts it once', async () => {
    at('/?page=calendar');
    const fetchMock = mockApi();
    render(<App />);
    expect(await screen.findByTestId('CalendarView')).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe('/calendar'));
    expect(window.location.search).toBe('');
    expect(usagePages(fetchMock)).toEqual(['calendar']);
  });

  test('going back to the admin\'s own view starts them on their own week', async () => {
    mockApi({ me: { user: MEMBER, impersonatedBy: ADMIN } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Our Church Family', 'Guests');
    expect(window.location.pathname).toBe('/visitors');
    press('ImpersonationBanner', 'onStopped', ADMIN);
    expect(await screen.findByTestId('MyWeekView')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
  });
});

describe('App — viewing as a member', () => {
  test('shows the banner, does not count the visit, and keeps the admin\'s own look', async () => {
    const fetchMock = mockApi({ me: { user: { ...MEMBER, display_prefs: { theme: 'dark' } }, impersonatedBy: ADMIN } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    expect(propsOf('ImpersonationBanner')).toMatchObject({ user: { name: 'Mel Harris' }, impersonatedBy: ADMIN });
    expect(propsOf('WelcomeTour').impersonatedBy).toEqual(ADMIN);
    expect(usagePages(fetchMock)).toEqual([]);
    expect(document.documentElement.getAttribute('data-theme')).toBeNull();
  });

  test('going back hands the portal to the admin', async () => {
    mockApi({ me: { user: MEMBER, impersonatedBy: ADMIN } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Our Church Family', 'Guests');
    press('ImpersonationBanner', 'onStopped', ADMIN);
    // The portal starts over as the admin.
    expect(await screen.findByTestId('MyWeekView')).toBeInTheDocument();
    expect(screen.queryByTestId('ImpersonationBanner')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Admin/ })).toBeInTheDocument();
  });

  test('a member\'s own display settings follow them', async () => {
    mockApi({ me: { user: { ...MEMBER, display_prefs: { theme: 'dark', textSize: 'large' } } } });
    render(<App />);
    await screen.findByTestId('MyWeekView');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-text-size')).toBe('large');
  });
});

describe('App — the header, tour, footer and display board', () => {
  test('the menu\'s Take the tour asks the tour to start', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    expect(propsOf('WelcomeTour').request).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Mel Harris/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Take the tour' }));
    expect(propsOf('WelcomeTour').request).toMatchObject({ source: 'menu' });
    press('WelcomeTour', 'goTo', 'calendar');
    expect(screen.getByTestId('CalendarView')).toBeInTheDocument();
  });

  test('FAQ\'s/How it works can start the tour too', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('My Church', "FAQ's/How it works");
    press('HelpView', 'onTakeTour');
    expect(propsOf('WelcomeTour').request).toMatchObject({ source: 'how-it-works' });
  });

  test('FAQ\'s/How it works opens on the FAQ\'s unless a link names the other tab', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('My Church', "FAQ's/How it works");
    expect(propsOf('HelpView').initialTab).toBeNull();
    await waitFor(() => expect(window.location.pathname).toBe('/how-it-works'));
  });

  test('an email link to the How it works tab opens the page on it', async () => {
    at('/?page=how-it-works&tab=how-it-works');
    mockApi();
    render(<App />);
    expect(await screen.findByTestId('HelpView')).toBeInTheDocument();
    expect(propsOf('HelpView').initialTab).toBe('how-it-works');
    await waitFor(() => expect(window.location.pathname).toBe('/how-it-works'));
  });

  test('/faq is another address for FAQ\'s/How it works', async () => {
    at('/faq');
    mockApi();
    render(<App />);
    expect(await screen.findByTestId('HelpView')).toBeInTheDocument();
    expect(propsOf('HelpView').initialTab).toBe('faq');
    await waitFor(() => expect(window.location.pathname).toBe('/how-it-works'));
  });

  test('Report a problem says which page it was filed from', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    goToPage('Our Church Family', 'Church Groups');
    fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
    expect(propsOf('BugReportDialog')).toEqual({ pageId: 'groups', pageLabel: 'Church Groups' });
    press('BugReportDialog', 'onClose');
    expect(screen.queryByTestId('BugReportDialog')).not.toBeInTheDocument();
  });

  test('a report filed after a link to a page this member cannot see is labelled My Week', async () => {
    at('/?page=users');
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    fireEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
    expect(propsOf('BugReportDialog')).toEqual({ pageId: 'my-week', pageLabel: 'My Week' });
  });

  test('signing out from the header goes to the sign-in page', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    fireEvent.click(screen.getByRole('button', { name: /Mel Harris/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByTestId('LoginPage')).toBeInTheDocument();
  });

  test('the footer links the privacy policy and terms', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('MyWeekView');
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/privacy.html');
    expect(screen.getByRole('link', { name: 'Terms of service' })).toHaveAttribute('href', '/terms.html');
  });

  test('/display shows the announcement board alone', async () => {
    at('/display');
    mockApi();
    render(<App />);
    expect(await screen.findByTestId('AnnouncementsDisplay')).toBeInTheDocument();
    expect(screen.queryByText(/Capshaw Church of Christ — Member Portal/)).not.toBeInTheDocument();
  });
});
