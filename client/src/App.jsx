import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { BrowserRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import Header from './components/Header';
import LoginPage from './components/LoginPage';
import WaitingForApproval from './components/WaitingForApproval';
import { applyDisplay } from './lib/displayPrefs';
import MobileNav from './components/MobileNav';
import ImpersonationBanner from './components/ImpersonationBanner';
import MyWeekView from './components/MyWeekView';
import WelcomeTour from './components/WelcomeTour';
import BugReportDialog from './components/BugReportDialog';
import { isAdmin, hasArea } from './lib/roles';
import { dismiss as dismissConnection } from './lib/connection';
import { lazyPage, PageLoadBoundary, PageLoading } from './lib/lazyPage';

// Every page but My Week arrives in its own file, fetched the first time
// somebody opens it, so a phone downloads only what the sign-in page, the
// menu and My Week need before anything shows. See lib/lazyPage.js.
const CalendarView         = lazyPage(() => import('./components/CalendarView'));
const AttendanceView       = lazyPage(() => import('./components/AttendanceView'));
const LivestreamsView      = lazyPage(() => import('./components/LivestreamsView'));
const VisitorTracker       = lazyPage(() => import('./components/VisitorTracker'));
const AnniversariesView    = lazyPage(() => import('./components/AnniversariesView'));
const LeadershipView       = lazyPage(() => import('./components/LeadershipView'));
const BibleClassView       = lazyPage(() => import('./components/BibleClassView'));
const AnnouncementsView    = lazyPage(() => import('./components/AnnouncementsView'));
const AnnouncementsDisplay = lazyPage(() => import('./components/AnnouncementsDisplay'));
const UsersView            = lazyPage(() => import('./components/UsersView'));
const UpcomingServiceView  = lazyPage(() => import('./components/UpcomingServiceView'));
const DatabaseAdminView    = lazyPage(() => import('./components/DatabaseAdminView'));
const DirectoryView        = lazyPage(() => import('./components/DirectoryView'));
const MyProfileView        = lazyPage(() => import('./components/MyProfileView'));
const InboxView            = lazyPage(() => import('./components/InboxView'));
const MailGroupsView       = lazyPage(() => import('./components/MailGroupsView'));
const EmailsView           = lazyPage(() => import('./components/EmailsView'));
const ReportsPage          = lazyPage(() => import('./components/reports/ReportsPage'));
const ServiceRosterView    = lazyPage(() => import('./components/ServiceRosterView'));
const ActionHistoryView    = lazyPage(() => import('./components/ActionHistoryView'));
const WeeklyBulletinView   = lazyPage(() => import('./components/WeeklyBulletinView'));
const GroupsView           = lazyPage(() => import('./components/GroupsView'));
const BugReportsView       = lazyPage(() => import('./components/BugReportsView'));
const HelpView             = lazyPage(() => import('./components/HelpView'));
const MemberMatchView      = lazyPage(() => import('./components/MemberMatchView'));
const ContributionsView    = lazyPage(() => import('./components/ContributionsView'));
const MemberAttendanceView = lazyPage(() => import('./components/MemberAttendanceView'));
const MailDeliveryView     = lazyPage(() => import('./components/MailDeliveryView'));
const CommunionPrepView    = lazyPage(() => import('./components/CommunionPrepView'));
const RotationsView        = lazyPage(() => import('./components/RotationsView'));
const SignupsView          = lazyPage(() => import('./components/SignupsView'));
const TourReportView       = lazyPage(() => import('./components/TourReportView'));

const API = '/api/members';

// The wording is for the whole church family rather than an internal staff
// tool. "This Sunday" and "Songs We Sing" are now tabs of Upcoming Service
// (see PAGE_ALIASES below, which keeps their old ids working).
//
//   Worship            — the services themselves: what is planned, who is
//                        serving, and watching them
//   Our Church Family  — what is going on and who is who
//   Grow               — learning together, and how the congregation is
//                        growing: attendance, giving, getting to know names
const BASE_GROUPS = [
  {
    id: 'worship',
    label: 'Worship',
    items: [
      { id: 'upcoming',       label: 'Upcoming Service' },
      { id: 'service-roster', label: 'Service Roster' },
      { id: 'communion-prep', label: 'Communion Preparation' },
      { id: 'livestreams',    label: 'Livestreams' },
    ],
  },
  {
    id: 'congregation',
    label: 'Our Church Family',
    items: [
      { id: 'announcements', label: 'Announcements' },
      { id: 'calendar',      label: 'Church Calendar' },
      { id: 'directory',     label: 'Member Directory' },
      { id: 'groups',        label: 'Church Groups' },
      { id: 'signups',       label: 'Sign-Ups' },
      { id: 'rotations',     label: 'Rotations' },
      { id: 'visitors',      label: 'Guests' },
      { id: 'anniversaries', label: 'Birthdays & Anniversaries' },
      { id: 'leadership',    label: 'Elders & Deacons' },
    ],
  },
  {
    id: 'resources',
    label: 'Grow',
    items: [
      { id: 'bible-class',   label: 'Bible Class' },
      { id: 'member-match',  label: 'Member Match' },
      { id: 'attendance',    label: 'Attendance' },
      { id: 'contributions', label: 'Contributions' },
    ],
  },
];

// Shown to anyone signed in: their own details and worship preferences.
const PROFILE_GROUP = {
  id: 'me',
  label: 'My Church',
  items: [
    { id: 'my-week',       label: 'My Week' },
    { id: 'profile',       label: 'Settings' },
    { id: 'inbox',         label: 'My Inbox' },
    { id: 'how-it-works',  label: "FAQ's/How it works" },
  ],
};

// Everything somebody looks after on the congregation's behalf. Each item is
// shown only to the people who hold its area: an admin sees all of it, and a
// member sees the pages for the areas they hold and nothing else. The server
// checks the same thing on every request — this only decides what is worth
// showing.
// Reports & Record Keeping is for whoever keeps the records or receives a weekly report.
const REPORT_AREAS = ['records', 'summary-report', 'analytical-report'];

const OFFICE_ITEMS = [
  { id: 'member-attendance', label: 'Member Attendance', when: user => hasArea(user, 'member-attendance') },
  { id: 'record-keeping',    label: 'Reports & Record Keeping', when: user => REPORT_AREAS.some(a => hasArea(user, a)) },
  { id: 'bulletin',          label: 'Weekly Newsletter', when: user => hasArea(user, 'bulletin') },
  { id: 'mail-groups',       label: 'Email Groups',      when: user => hasArea(user, 'mail-groups') },
  { id: 'emails',            label: 'Emails',            when: user => hasArea(user, 'mail-groups') },
];

// The pages only an admin can ever reach — who may sign in, every table, the
// history of every change, and the bug reports. Kept in a menu of their own
// so they are never mixed in with work that can be handed to a member.
const ADMIN_ITEMS = [
  { id: 'users',          label: 'Members & Access' },
  { id: 'mail-delivery',  label: 'Email Delivery' },
  { id: 'database',       label: 'Church Records' },
  { id: 'action-history', label: 'Action History' },
  { id: 'bug-reports',    label: 'Bug Reports' },
  { id: 'tour-report',    label: 'Welcome Tour' },
];

function officeGroupsFor(user) {
  const items = OFFICE_ITEMS.filter(item => item.when(user)).map(({ id, label }) => ({ id, label }));
  return [
    ...(items.length ? [{ id: 'office', label: 'Church Office', items }] : []),
    ...(isAdmin(user) ? [{ id: 'admin', label: 'Admin', items: ADMIN_ITEMS }] : []),
  ];
}

// Every tab id that could ever be the active one — whether or not this user
// can currently see it in the nav. A deep link is checked against this
// rather than against what officeGroupsFor(user) happens to return, since an
// office item a link points at but this user cannot use should fall back to
// the default tab, not silently render nothing.
// Pages that became tabs of Upcoming Service. Old links, the bell, and any
// page that still sends people to "songs" land on the right tab.
const PAGE_ALIASES = {
  order: { page: 'upcoming', tab: 'order' },
  songs: { page: 'upcoming', tab: 'tracker' },
  // Worship Participation is now two tabs of the Service Roster.
  participation: { page: 'service-roster', tab: 'analysis' },
  // The Serving Schedule is the Service Roster's Scheduled tab; emails and
  // the inbox still link to it by its old name.
  assignments:   { page: 'service-roster', tab: 'scheduled' },
  // Settings (your details, household, notifications, display) lives at
  // /profile, which older links and the welcome tour still use.
  settings:      { page: 'profile', tab: null },
  // FAQ's/How it works keeps the address /how-it-works; /faq opens it too, on
  // its FAQ's tab (the one it opens on anyway).
  faq:           { page: 'how-it-works', tab: 'faq' },
};

const ALL_TAB_IDS = new Set([
  ...BASE_GROUPS.flatMap(g => g.items).map(i => i.id),
  ...Object.keys(PAGE_ALIASES),
  ...PROFILE_GROUP.items.map(i => i.id),
  ...OFFICE_ITEMS.map(i => i.id),
  ...ADMIN_ITEMS.map(i => i.id),
]);

// Whether this person may open a page: an office page needs its area, an
// admin page needs an admin, and everything else is open to anyone signed in.
function canOpenPage(user, page) {
  const office = OFFICE_ITEMS.find(i => i.id === page);
  if (office) return office.when(user);
  if (ADMIN_ITEMS.some(i => i.id === page)) return isAdmin(user);
  return true;
}

// A generated email points here with ?page=&group=&event=&workflow=&plan=&guest=&game=&tab=&date=&service= (see
// server/mail/notify.js). Read once on load and then swapped for the page's
// own address (see pathFor), so a later remount — impersonation starting or
// stopping, say — does not jump the person back to the same link a second
// time.
function deepLinkFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const asked = params.get('page');
  if (!asked || !ALL_TAB_IDS.has(asked)) return null;
  const alias = PAGE_ALIASES[asked];
  const page = alias ? alias.page : asked;

  const toId = value => {
    const n = Number(value);
    return value != null && Number.isInteger(n) && n > 0 ? n : null;
  };

  return {
    page,
    groupId:    toId(params.get('group')),
    eventId:    toId(params.get('event')),
    workflowId: toId(params.get('workflow')),
    planId:     toId(params.get('plan')),
    // A sign-up list's permanent link.
    list:       toId(params.get('list')),
    // A Bible Jeopardy game's permanent link.
    gameId:     toId(params.get('game')),
    // A guest's permanent link (the guests email links to each one).
    guestId:    toId(params.get('guest')),
    // A rotation (the "you are next up" email links here).
    rotation:   toId(params.get('rotation')),
    // A service by its day and name (the song leader's reminder links here).
    // Only a real date and a short name are kept; the page looks the service
    // up, so anything else simply finds nothing.
    service:    /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '') && /^[\w .,&'()/-]{1,80}$/.test(params.get('service') || '')
      ? { date: params.get('date'), service: params.get('service') }
      : null,
    // A year, for the communion preparation list (its reminder links here).
    year:       /^\d{4}$/.test(params.get('year') || '') ? Number(params.get('year')) : null,
    // Only a known tab name is kept; anything else opens the page's first.
    tab:        alias ? alias.tab : (/^[a-z-]{1,20}$/.test(params.get('tab') || '') ? params.get('tab') : null),
  };
}

// Every page has its own address — /directory, /calendar, /signups/12 — so the
// browser's Back button moves between pages instead of leaving the portal,
// and a page can be refreshed, bookmarked or shared. My Week is the front
// page, at /. Sign-ups and rotations carry the one they are showing.
const PAGES_WITH_ID = new Set(['signups', 'rotations']);

function pathFor(page, id = null) {
  if (page === 'my-week') return '/';
  return id && PAGES_WITH_ID.has(page) ? `/${page}/${id}` : `/${page}`;
}

// The page an address points at, or null for one the portal does not know.
// An old page name that became a tab ("songs") still arrives on its tab.
function routeFromPath(pathname) {
  const [first = '', second] = pathname.split('/').filter(Boolean);
  if (!first) return { page: 'my-week', tab: null, id: null };
  if (!ALL_TAB_IDS.has(first)) return null;
  const alias = PAGE_ALIASES[first];
  const n = Number(second);
  return {
    page: alias ? alias.page : first,
    tab:  alias ? alias.tab : null,
    id:   Number.isInteger(n) && n > 0 ? n : null,
  };
}

// Pages that fetch what they need themselves, rather than waiting on the
// scraped payload the app holds.
const STANDALONE_TABS = new Set([
  'bible-class', 'announcements', 'upcoming', 'calendar', 'users', 'database',
  'directory', 'profile', 'inbox', 'mail-groups', 'emails', 'record-keeping', 'livestreams',
  'visitors', 'leadership', 'action-history','service-roster', 'bulletin',
  'groups', 'bug-reports', 'how-it-works', 'member-match', 'contributions', 'member-attendance', 'mail-delivery',
  'communion-prep', 'signups', 'rotations', 'my-week', 'tour-report',
]);

// ─── Nav dropdown ──────────────────────────────────────────────────────────────

function NavDropdown({ group, activeTab, onSelect }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  const isActive   = group.items.some(i => i.id === activeTab);
  const activeItem = group.items.find(i => i.id === activeTab);

  useEffect(() => {
    const close = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(o => !o)}
        className={`flex items-center gap-1.5 px-4 py-3 text-sm font-medium transition-colors border-b-2 whitespace-nowrap ${
          isActive
            ? 'border-church-gold text-church-gold'
            : 'border-transparent text-gray-300 hover:text-white'
        }`}
      >
        <span>{group.label}</span>
        {isActive && activeItem && (
          <span className="text-xs opacity-60 hidden lg:inline">· {activeItem.label}</span>
        )}
        <svg
          className={`w-3 h-3 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
          fill="none" viewBox="0 0 24 24" stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div className="absolute top-full left-0 bg-white rounded-b-lg shadow-xl border border-gray-200 min-w-52 z-50 py-1">
          {group.items.map(item => (
            <button
              key={item.id}
              onClick={() => { onSelect(item.id); setOpen(false); }}
              className={`w-full text-left px-4 py-2.5 text-sm transition-colors ${
                activeTab === item.id
                  ? 'bg-church-cream text-church-navy font-semibold'
                  : 'text-gray-700 hover:bg-gray-50 hover:text-church-navy'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}


function MainApp({ user, impersonatedBy, onStoppedImpersonating, onLogout }) {
  const location = useLocation();
  const navigate = useNavigate();
  // Read once, on the very first render, and only ever consumed from here on —
  // clicking anywhere else in the nav after landing must behave exactly like
  // it always has.
  const [deepLink] = useState(deepLinkFromUrl);
  // Until the email's ?page= address has been swapped for the page's own
  // address, the email link decides which page shows, so the page it points
  // at is the first thing drawn.
  const firstKey = useRef(location.key);
  const fromLink = deepLink && location.key === firstKey.current ? deepLink : null;
  const route = fromLink
    ? { page: fromLink.page, tab: null, id: fromLink.page === 'signups' ? fromLink.list : fromLink.page === 'rotations' ? fromLink.rotation : null }
    : routeFromPath(location.pathname);
  // Everyone lands on their own week; a link from an email or a page's
  // address still lands where it points, unless it points at a page this
  // person cannot use.
  const activeTab = route && canOpenPage(user, route.page) ? route.page : 'my-week';
  const focusId   = activeTab === route?.page ? route.id : null;
  // An old page name in the address ("/songs") opens on its tab from the first
  // render, so the page never draws its default tab first and then switches.
  const firstTab = page => (deepLink?.page === page && deepLink.tab) || (route?.page === page && route.tab) || null;
  const [upcomingTab, setUpcomingTab] = useState(() => firstTab('upcoming') || 'order');
  const [rosterTab,   setRosterTab]   = useState(() => firstTab('service-roster') || 'scheduled');
  // Which sign-up the Sign-Ups page opens on, and likewise which rotation the
  // Rotations page opens on: the one in the address.
  const signupFocus   = activeTab === 'signups' ? focusId : null;
  const rotationFocus = activeTab === 'rotations' ? focusId : null;

  // Moving to a page adds it to the browser's history, so Back returns to the
  // page before. Choosing the page already showing adds nothing.
  const go = useCallback((page, id = null) => {
    const path = pathFor(page, id);
    navigate(path, { replace: path === location.pathname });
  }, [navigate, location.pathname]);
  // Every way of moving between pages goes through here, so a page that became
  // a tab ("songs", "order") still arrives where it should.
  const goTo = useCallback(id => {
    const alias = PAGE_ALIASES[id];
    if (alias?.page === 'upcoming') setUpcomingTab(alias.tab);
    if (alias?.page === 'service-roster') setRosterTab(alias.tab);
    go(alias ? alias.page : id);
  }, [go]);
  const openSignup = useCallback(id => go('signups', id), [go]);
  // Going back to their own view starts the admin over on their own week, as
  // it always has, rather than on a page they opened as somebody else.
  const stopViewingAs = useCallback(admin => {
    navigate('/');
    onStoppedImpersonating(admin);
  }, [navigate, onStoppedImpersonating]);
  // My Week opens the page a row came from, on that sign-up or rotation when it has one.
  const openFromWeek = useCallback(({ page, list, rotation }) => {
    if (page === 'signups' && list) go('signups', list);
    else if (page === 'rotations' && rotation) go('rotations', rotation);
    else goTo(page);
  }, [go, goTo]);

  // The address always names the page showing: an email's ?page= link, an
  // old page name, or a page this person cannot open is swapped, without a
  // new history entry, for the address of the page they actually see.
  useEffect(() => {
    if (!fromLink && route?.tab) {
      if (route.page === 'upcoming') setUpcomingTab(route.tab);
      if (route.page === 'service-roster') setRosterTab(route.tab);
    }
    const want = pathFor(activeTab, focusId);
    if (fromLink || location.pathname !== want) navigate(want, { replace: true });
  }, [fromLink, route?.tab, route?.page, activeTab, focusId, location.pathname, navigate]);
  const [siteData,    setSiteData]    = useState(null);
  // The welcome tour, when somebody asks to take it from the menu or FAQ's/How it works.
  const [tourRequest, setTourRequest] = useState(null);
  const takeTour = useCallback(source => setTourRequest({ source, at: Date.now() }), []);

  // Which pages members open, counted for the weekly reports. Never waited
  // on, and an admin viewing as somebody else is not counted as them.
  useEffect(() => {
    if (!user || user.role === 'pending' || impersonatedBy) return;
    fetch('/api/usage/page', {
      method: 'POST', credentials: 'include', keepalive: true,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: activeTab }),
    }).catch(() => {});
  }, [activeTab, user, impersonatedBy]);

  const [updating,    setUpdating]    = useState(false);
  const [updateError,    setUpdateError]    = useState('');
  const [updateWarnings, setUpdateWarnings] = useState([]);
  const [reportingBug,   setReportingBug]   = useState(false);

  // Load scraped data. Everyone here is signed in — the app root sees to that.
  useEffect(() => {
    fetch(`${API}/data`, { credentials: 'include' })
      .then(r => r.json())
      .then(j => { if (j.success && j.data) setSiteData(j.data); })
      .catch(() => {});
  }, [user]);

  const handleUpdate = useCallback(async () => {
    setUpdating(true);
    setUpdateError('');
    setUpdateWarnings([]);
    try {
      const res  = await fetch(`${API}/update`, { method: 'POST', credentials: 'include' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Update failed');
      if (json.warnings?.length) setUpdateWarnings(json.warnings);
      const dataRes  = await fetch(`${API}/data`, { credentials: 'include' });
      const dataJson = await dataRes.json();
      if (dataJson.success && dataJson.data) setSiteData(dataJson.data);
    } catch (e) {
      setUpdateError(e.message);
    } finally {
      setUpdating(false);
    }
  }, []);

  const admin    = isAdmin(user);
  const GROUPS = [
    ...BASE_GROUPS,
    PROFILE_GROUP,
    ...officeGroupsFor(user),
  ];

  const lastUpdated = siteData?.lastUpdated
    ? new Date(siteData.lastUpdated).toLocaleString()
    : null;

  // What a bug report should say it was filed from — read off the same list
  // the nav is built from, so it always matches what the person actually sees.
  const activeLabel = GROUPS.flatMap(g => g.items).find(i => i.id === activeTab)?.label || '';

  return (
    <div className="min-h-screen bg-church-cream flex flex-col">
      {impersonatedBy && (
        <ImpersonationBanner user={user} impersonatedBy={impersonatedBy} onStopped={stopViewingAs} />
      )}
      {/* The bell opens whatever it mentions, which is why the header needs
          to be able to change the tab. */}
      <Header user={user} onLogout={onLogout} onGoToPage={goTo} onTakeTour={() => takeTour('menu')} />

      {/* Nav */}
      <div className="bg-church-navy shadow-md sticky top-0 z-10">
        <div className="max-w-6xl mx-auto flex items-center" data-tour="nav">
          {/* Phones and upright tablets: one folder menu. From 1024px, with room for every menu beside Refresh: the full dropdown row. */}
          <div className="flex lg:hidden flex-1 min-w-0">
            <MobileNav groups={GROUPS} activeTab={activeTab} onSelect={goTo} />
          </div>
          <div className="hidden lg:flex flex-1 min-w-0">
            {GROUPS.map(group => (
              <NavDropdown
                key={group.id}
                group={group}
                activeTab={activeTab}
                onSelect={goTo}
              />
            ))}
          </div>

          {/* Update button */}
          <div className="flex items-center gap-2 px-3 border-l border-white/10 shrink-0">
            {lastUpdated && (
              <span className="text-xs text-gray-400 hidden lg:block">
                Updated {lastUpdated}
              </span>
            )}
            {admin && (
              <button
                onClick={handleUpdate}
                disabled={updating}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors border ${
                  updating
                    ? 'border-gray-600 text-gray-500 cursor-not-allowed'
                    : 'border-church-gold text-church-gold hover:bg-church-gold hover:text-church-navy'
                }`}
              >
                {updating ? (
                  <span className="animate-spin inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full" />
                ) : (
                  <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                )}
                <span className="hidden sm:inline">{updating ? 'Refreshing…' : 'Refresh'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Error banner */}
      {updateError && (
        <div className="bg-red-50 border-b border-red-200 px-4 py-2 text-sm text-red-700 text-center">
          Refresh failed: {updateError}
          <button onClick={() => setUpdateError('')} className="ml-3 underline">dismiss</button>
        </div>
      )}

      {/* Warnings banner */}
      {updateWarnings.length > 0 && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-sm text-amber-800">
          <div className="max-w-6xl mx-auto flex items-start gap-2">
            <span className="font-medium shrink-0">Refresh warnings:</span>
            <ul className="list-disc list-inside space-y-0.5 flex-1">
              {updateWarnings.map((w, i) => <li key={i}>{w}</li>)}
            </ul>
            <button onClick={() => setUpdateWarnings([])} className="ml-3 underline shrink-0">dismiss</button>
          </div>
        </div>
      )}

      {/* No data yet (only for data-dependent tabs) */}
      {!siteData && !updating && !STANDALONE_TABS.has(activeTab) && (
        <div className="max-w-6xl mx-auto px-4 py-16 text-center">
          <div className="inline-block bg-white rounded-xl shadow p-8 border border-gray-100">
            <svg className="w-12 h-12 text-church-gold mx-auto mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            <h2 className="text-lg font-semibold text-church-navy mb-2">Nothing here yet</h2>
            <p className="text-gray-500 text-sm mb-4">
              {admin
                ? <>Choose <strong>Refresh</strong> to pull the latest from capshawchurch.org.</>
                : <>This page fills in once the church office refreshes it from capshawchurch.org.</>}
            </p>
            {admin && (
              <button onClick={handleUpdate} className="btn-primary">Refresh from capshawchurch.org</button>
            )}
          </div>
        </div>
      )}

      {/* Loading overlay */}
      {updating && (
        <div className="max-w-6xl mx-auto px-4 py-16 text-center">
          <div className="inline-block bg-white rounded-xl shadow p-8 border border-gray-100">
            <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-church-gold mx-auto mb-4" />
            <p className="text-church-navy font-medium">Refreshing from capshawchurch.org…</p>
            <p className="text-gray-400 text-sm mt-1">Gathering the latest from every section</p>
          </div>
        </div>
      )}

      {/* Each page's file is fetched the first time it is opened; the spinner
          shows meanwhile, and a file that cannot be fetched gets a Try again
          message instead of a blank screen. */}
      <PageLoadBoundary key={activeTab}>
      <Suspense fallback={<PageLoading />}>
      {/* Standalone tabs (no scraped data needed) */}
      {!updating && activeTab === 'my-week' && (
        <main className="w-full max-w-3xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <MyWeekView onOpen={openFromWeek} />
        </main>
      )}
      {!updating && activeTab === 'upcoming' && (
        <main className="w-full max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <UpcomingServiceView user={user} tab={upcomingTab} onTabChange={setUpcomingTab} initialPlanId={deepLink?.planId} initialSelection={deepLink?.service} />
        </main>
      )}
      {!updating && activeTab === 'bible-class' && (
        <main className="w-full max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <BibleClassView user={user} initialGameId={deepLink?.page === 'bible-class' ? deepLink.gameId : null} />
        </main>
      )}
      {!updating && activeTab === 'announcements' && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <AnnouncementsView user={user} />
        </main>
      )}
      {!updating && activeTab === 'calendar' && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <CalendarView user={user} onOpenSignup={openSignup} />
        </main>
      )}
      {!updating && activeTab === 'member-match' && user && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <MemberMatchView />
        </main>
      )}
      {!updating && activeTab === 'groups' && (
        <main className="max-w-5xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1 w-full">
          <GroupsView user={user} initialGroupId={deepLink?.groupId} initialEventId={deepLink?.eventId} />
        </main>
      )}
      {!updating && activeTab === 'communion-prep' && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <CommunionPrepView initialYear={deepLink?.page === 'communion-prep' ? deepLink.year : null} />
        </main>
      )}
      {!updating && activeTab === 'rotations' && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1 w-full">
          <RotationsView key={rotationFocus || 'index'} initialRotationId={rotationFocus} />
        </main>
      )}

      {!updating && activeTab === 'signups' && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <SignupsView key={signupFocus || 'index'} initialListId={signupFocus} />
        </main>
      )}
      {!updating && activeTab === 'livestreams' && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <LivestreamsView />
        </main>
      )}
      {!updating && activeTab === 'visitors' && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <VisitorTracker user={user} initialGuestId={deepLink?.page === 'visitors' ? deepLink.guestId : null} />
        </main>
      )}
      {!updating && activeTab === 'leadership' && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <LeadershipView bulletins={siteData?.bulletins} />
        </main>
      )}
      {!updating && activeTab === 'contributions' && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <ContributionsView user={user} />
        </main>
      )}
      {!updating && activeTab === 'service-roster' && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1 w-full">
          <ServiceRosterView canManage={hasArea(user, 'serving-schedule')} tab={rosterTab} onTabChange={setRosterTab}
            focus={deepLink?.page === 'service-roster' ? deepLink.service : null} />
        </main>
      )}
      {!updating && activeTab === 'action-history' && admin && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <ActionHistoryView />
        </main>
      )}
      {!updating && activeTab === 'bug-reports' && admin && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <BugReportsView />
        </main>
      )}
      {!updating && activeTab === 'inbox' && user && (
        <main className="max-w-3xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1 w-full">
          <InboxView onGoToPage={goTo} initialInstanceId={deepLink?.workflowId} />
        </main>
      )}
      {!updating && activeTab === 'profile' && user && (
        <main className="max-w-3xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1 w-full">
          <MyProfileView user={user} initialSection={firstTab('profile')} />
        </main>
      )}
      {!updating && activeTab === 'how-it-works' && user && (
        <main className="max-w-3xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1 w-full">
          <HelpView onTakeTour={() => takeTour('how-it-works')} initialTab={firstTab('how-it-works')} />
        </main>
      )}
      {!updating && activeTab === 'tour-report' && admin && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1 w-full">
          <TourReportView />
        </main>
      )}
      {!updating && activeTab === 'mail-delivery' && admin && (
        <main className="max-w-3xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1 w-full">
          <MailDeliveryView />
        </main>
      )}
      {!updating && activeTab === 'users' && admin && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <UsersView currentUser={user} />
        </main>
      )}
      {!updating && activeTab === 'database' && admin && (
        <main className="w-full px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <DatabaseAdminView />
        </main>
      )}
      {!updating && activeTab === 'mail-groups' && hasArea(user, 'mail-groups') && (
        <main className="max-w-4xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1 w-full">
          <MailGroupsView />
        </main>
      )}
      {!updating && activeTab === 'emails' && hasArea(user, 'mail-groups') && (
        <main className="max-w-5xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1 w-full">
          <EmailsView />
        </main>
      )}
      {!updating && activeTab === 'record-keeping' && REPORT_AREAS.some(a => hasArea(user, a)) && (
        <main className="max-w-5xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1 w-full">
          <ReportsPage user={user} onGoToPage={goTo} initialTab={deepLink?.page === 'record-keeping' ? deepLink.tab : null} />
        </main>
      )}
      {!updating && activeTab === 'member-attendance' && hasArea(user, 'member-attendance') && (
        <main className="max-w-4xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1 w-full">
          <MemberAttendanceView />
        </main>
      )}
      {/* Every member may look people up; whoever holds the Member Directory
          area (and admins) may also add, edit and remove them. */}
      {/* The Member Map marks itself data-wide-page, so it gets more of a wide
          window than the rest of the directory does. */}
      {!updating && activeTab === 'directory' && (
        <main className="w-full max-w-7xl has-[[data-wide-page]]:max-w-[112rem] mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <DirectoryView canEdit={hasArea(user, 'directory')} canSync={admin} />
        </main>
      )}
      {!updating && activeTab === 'bulletin' && hasArea(user, 'bulletin') && (
        <main className="max-w-7xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          <WeeklyBulletinView canWrite={hasArea(user, 'bulletin')} />
        </main>
      )}

      {/* Data-dependent tabs */}
      {siteData && !updating && !STANDALONE_TABS.has(activeTab) && (
        <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-6 flex-1">
          {activeTab === 'attendance'    && <AttendanceView data={siteData.attendance} user={user} />}
          {activeTab === 'anniversaries' && <AnniversariesView data={siteData.anniversaries} canEdit={hasArea(user, 'directory')} />}
        </main>
      )}
      </Suspense>
      </PageLoadBoundary>

      <footer className="py-6 text-center text-sm text-gray-500 border-t border-gray-200 mt-auto">
        <p>Capshaw Church of Christ &mdash; Member Portal</p>
        <p className="text-xs text-gray-400 mt-1">
          8941 Wall Triana Hwy &bull; Harvest, AL &mdash; for our church family
        </p>
        <p className="text-xs text-gray-400 mt-2">
          <a href="/privacy.html" className="underline hover:text-church-navy">Privacy policy</a>
          {' '}&bull;{' '}
          <a href="/terms.html" className="underline hover:text-church-navy">Terms of service</a>
        </p>
        <button
          onClick={() => setReportingBug(true)}
          className="text-xs text-gray-400 underline hover:text-church-navy mt-2"
        >
          Report a problem
        </button>
      </footer>

      <WelcomeTour user={user} impersonatedBy={impersonatedBy} goTo={goTo} request={tourRequest} />

      {reportingBug && (
        <BugReportDialog
          pageId={activeTab}
          pageLabel={activeLabel}
          onClose={() => setReportingBug(false)}
        />
      )}
    </div>
  );
}

// The whole portal — every page, including the announcement board — is for
// signed-in members only. Nothing renders until we know who is here.
export default function App() {
  const [user, setUser] = useState(undefined); // undefined=checking, null=signed out
  // Set only while an admin is viewing the portal as a member: `user` is then
  // the member, and this is the admin behind them.
  const [impersonatedBy, setImpersonatedBy] = useState(null);
  // The single sign-on buttons the sign-in page may show. The spinner stays up
  // until they are known, so the page appears whole rather than the buttons
  // arriving late.
  const [providers, setProviders] = useState(undefined);

  // Set by the OAuth callbacks and by the confirmation link in the registration
  // email, which the API answers with a redirect back to here.
  const params      = new URLSearchParams(window.location.search);
  const authError   = params.get('auth_error');
  const verified    = params.get('verified');
  const verifyError = params.get('verify_error');
  // The link in a "choose a new password" email.
  const resetToken  = params.get('reset');

  // When the sign-in check gets no answer at all (weak or no signal), that is
  // said plainly. Treating it as signed out would put a member who is signed
  // in in front of the sign-in page.
  const [unreachable, setUnreachable] = useState(false);
  const [authCheck, setAuthCheck] = useState(0);

  useEffect(() => {
    fetch('/api/auth/me', { credentials: 'include' })
      .then(r => r.ok ? r.json() : null)
      .then(j => { setUser(j?.user ?? null); setImpersonatedBy(j?.impersonatedBy ?? null); })
      .catch(() => setUnreachable(true));
  }, [authCheck]);

  // This screen already says what the bottom banner would.
  useEffect(() => { if (unreachable) dismissConnection(); }, [unreachable]);

  // The member's text size, theme and motion settings follow their account to
  // any device. While an admin is viewing as someone, their own screen keeps
  // the admin's look.
  useEffect(() => {
    if (user?.display_prefs && !impersonatedBy) applyDisplay(user.display_prefs);
  }, [user, impersonatedBy]);

  // Only the sign-in page needs the providers, so they are asked for once we
  // know nobody is signed in (on load, or after signing out).
  useEffect(() => {
    if (user !== null || providers !== undefined) return;
    fetch('/api/auth/providers')
      .then(r => r.ok ? r.json() : null)
      .then(j => setProviders(Array.isArray(j?.providers) ? j.providers : []))
      .catch(() => setProviders([]));
  }, [user, providers]);

  if (unreachable) {
    return (
      <div className="min-h-screen bg-church-cream flex items-center justify-center p-6">
        <div role="alert" className="max-w-sm text-center">
          <h1 className="text-xl font-serif text-church-navy mb-2">Couldn’t reach the members site</h1>
          <p className="text-base text-gray-700 mb-5">Your signal may be weak or off. Nothing is lost; try again once you have a better signal.</p>
          <button
            type="button"
            onClick={() => { setUnreachable(false); setAuthCheck(n => n + 1); }}
            className="min-h-[44px] px-6 rounded-md bg-church-navy text-white font-semibold text-base"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (user === undefined || (user === null && providers === undefined)) {
    return (
      <div className="min-h-screen bg-church-cream flex items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-church-gold" />
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        authError={authError}
        verified={verified}
        verifyError={verifyError}
        resetToken={resetToken}
        providers={providers}
        onSignedIn={setUser}
      />
    );
  }

  // Not yet approved: nothing of the portal, only who to contact. An admin
  // viewing the portal as such an account sees the same, under their banner.
  if (user.role === 'pending') {
    return (
      <>
        {impersonatedBy && (
          <ImpersonationBanner user={user} impersonatedBy={impersonatedBy}
            onStopped={admin => { setUser(admin); setImpersonatedBy(null); }} />
        )}
        <WaitingForApproval
          key={`${user.id}:${impersonatedBy?.id ?? ''}`}
          user={user}
          verified={verified}
          verifyError={verifyError}
          onApproved={setUser}
          onLogout={() => { setUser(null); setImpersonatedBy(null); }}
        />
      </>
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/display" element={
          <PageLoadBoundary><Suspense fallback={<PageLoading />}><AnnouncementsDisplay /></Suspense></PageLoadBoundary>
        } />
        <Route
          path="/*"
          element={
            <MainApp
              // Remounts the whole portal when the view changes hands, so no
              // page is left holding what it loaded as somebody else.
              key={`${user.id}:${impersonatedBy?.id ?? ''}`}
              user={user}
              impersonatedBy={impersonatedBy}
              onStoppedImpersonating={admin => { setUser(admin); setImpersonatedBy(null); }}
              onLogout={() => { setUser(null); setImpersonatedBy(null); }}
            />
          }
        />
      </Routes>
    </BrowserRouter>
  );
}
