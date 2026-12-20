import { AREAS, areasOf, isAdmin } from './roles';

// ─── The welcome tour: its steps ──────────────────────────────────────────────
//
// What the tour says, and which page each step opens. Every tour is built for
// the person taking it, in four parts, which the checkpoint timeline along the
// bottom of the tour shows:
//
//   profile  their own profile, to fill in
//   roles    a stop for each part of the site they look after (their areas,
//            and the admin pages for an admin), grouped by page
//   common   the pages everybody uses
//   end      where to take the tour again
//
// The server keeps only the step ids (server/lib/memberTour.js); Admin →
// Welcome Tour reads the titles back from here, so renaming a step's title is
// safe but changing its id starts a new line in the report.
//
// `page` is the tab the step opens (App.jsx's ids). `target` is a
// data-tour="…" mark on that page to outline; a step whose mark is not on the
// screen simply shows its card.

export const TOUR_SECTIONS = [
  { id: 'profile', label: 'Your profile' },
  { id: 'roles',   label: 'Your roles' },
  { id: 'common',  label: 'Around the site' },
  { id: 'end',     label: 'Take it again' },
];

const PROFILE_STEP = {
  id: 'profile', section: 'profile', page: 'profile', target: 'profile-self',
  title: 'Start with your profile',
  body: [
    'This is Settings, which is also under your name at the top right. Your card is a short list: tap Contact details to check your name, phone numbers, address and email and choose your gender, and Photo to add a photo of yourself.',
    'Then open Work & school, and Worship role preferences to say which jobs you would be glad or willing to do. Each part has its own Save; everyone at your address is listed below you.',
    'If the words are hard to read, Display on this page makes the text larger everywhere on the site, or darker with High contrast.',
    'Take your time, and choose Next when you are done.',
  ],
};

export const COMMON_STEPS = [
  {
    id: 'my-week', page: 'my-week', target: 'nav',
    title: 'My Week, and finding your way',
    body: [
      'The portal opens here: what you are serving, signed up for and going to this week, and anything waiting on your answer.',
      'Every page is in the menus at the top: Worship, Our Church Family, Grow and My Church. On a phone, they open from the menu button.',
    ],
  },
  {
    id: 'upcoming', page: 'upcoming',
    title: 'Upcoming Service',
    body: ['Sunday\'s worship on one page: the order of worship, the songs we sing, and song requests. If you lead singing, this is where you submit your service.'],
  },
  {
    id: 'service-roster', page: 'service-roster',
    title: 'Service Roster',
    body: ['Who leads singing, prays, reads scripture and serves at each service. It is filled from the worship preferences on your profile and the days you are away.'],
  },
  {
    id: 'announcements', page: 'announcements',
    title: 'Announcements',
    body: ['What is going on in the church family, newest first.'],
  },
  {
    id: 'calendar', page: 'calendar',
    title: 'Church Calendar',
    body: ['Every dated event by month, with the sign-ups that still need people.'],
  },
  {
    id: 'directory', page: 'directory',
    title: 'Member Directory',
    body: ['Everybody in the congregation by family, with photos and contact details. On a phone, tap a number to call it. Find by work finds people in a field.'],
  },
  {
    id: 'groups', page: 'groups',
    title: 'Church Groups',
    body: ['Your small groups are at the top: who is in each one, who leads it, and its meetings.'],
  },
  {
    id: 'signups', page: 'signups',
    title: 'Sign-Ups',
    body: ['Meals, work days and anything else the church needs people for. Sign up, take your name off, or start a sign-up of your own.'],
  },
  {
    id: 'bible-class', page: 'bible-class',
    title: 'Bible Class',
    body: ['Class questions, lesson planning, the Bible Quiz, Bible Jeopardy and Memory Verses.'],
  },
  {
    id: 'inbox', page: 'inbox', target: 'bell',
    title: 'My Inbox and the bell',
    body: [
      'My Inbox lists anything waiting on you, such as a guest to follow up with.',
      'The bell at the top tells you what has happened that you have not seen yet. Choosing one takes you to it.',
    ],
  },
].map(s => ({ ...s, section: 'common' }));

const REPLAY_STEP = {
  id: 'replay', section: 'end', page: 'how-it-works', target: 'replay-tour',
  title: 'Take the tour again any time',
  body: [
    'That is the tour. You can take it again from Take the tour here on FAQ\'s/How it works, or from your name at the top right.',
    'The FAQ\'s answer the questions members ask most, and the How it works tab explains every page in more detail.',
  ],
};

// The page each area's work is done on, by the tab id App.jsx uses, and the
// name of that page for the step's title. Areas that share a page share a step.
const ROLE_PAGES = [
  { id: 'role-upcoming',          page: 'upcoming',          title: 'Upcoming Service',         areas: ['worship-order', 'songs'] },
  { id: 'role-announcements',     page: 'announcements',     title: 'Announcements',            areas: ['announcements'] },
  { id: 'role-calendar',          page: 'calendar',          title: 'Church Calendar',          areas: ['calendar'] },
  { id: 'role-service-roster',    page: 'service-roster',    title: 'Service Roster',           areas: ['serving-schedule'] },
  { id: 'role-communion-prep',    page: 'communion-prep',    title: 'Communion Preparation',    areas: ['communion-prep'] },
  { id: 'role-signups',           page: 'signups',           title: 'Sign-Ups',                 areas: ['signups'] },
  { id: 'role-bible-class',       page: 'bible-class',       title: 'Bible Class',              areas: ['bible-quiz'] },
  { id: 'role-attendance',        page: 'attendance',        title: 'Attendance',               areas: ['attendance'] },
  { id: 'role-member-attendance', page: 'member-attendance', title: 'Member Attendance',        areas: ['member-attendance'] },
  { id: 'role-visitors',          page: 'visitors',          title: 'Guests',                   areas: ['visitors'] },
  { id: 'role-leadership',        page: 'leadership',        title: 'Elders & Deacons',         areas: ['leadership'] },
  { id: 'role-directory',         page: 'directory',         title: 'Member Directory',         areas: ['directory'] },
  { id: 'role-groups',            page: 'groups',            title: 'Church Groups',            areas: ['church-groups'] },
  { id: 'role-rotations',         page: 'rotations',         title: 'Rotations',                areas: ['rotations'] },
  { id: 'role-mail-groups',       page: 'mail-groups',       title: 'Email Groups and Emails',  areas: ['mail-groups'] },
  { id: 'role-bulletin',          page: 'bulletin',          title: 'Weekly Newsletter',        areas: ['bulletin'] },
  { id: 'role-contributions',     page: 'contributions',     title: 'Contributions',            areas: ['contributions'] },
  { id: 'role-record-keeping',    page: 'record-keeping',    title: 'Reports & Record Keeping', areas: ['records', 'summary-report', 'analytical-report'] },
];

const areaById = id => AREAS.find(a => a.id === id);

// An admin holds every area, so rather than a stop on every page they get the
// admin pages and one step naming everything they can change.
const ADMIN_STEPS = [
  {
    id: 'role-admin-access', page: 'users', target: 'nav',
    title: 'Admin: Members & Access',
    body: [
      'New accounts wait here for you to approve them. This is also where you give somebody a part of the site to look after, or make them an admin.',
      'The rest of the Admin menu has Email Delivery, Church Records, Action History and Bug Reports.',
    ],
  },
  {
    id: 'role-admin-tour', page: 'tour-report',
    title: 'Admin: Welcome Tour',
    body: ['How members are getting on with this tour: who took it, how long it took, and where people stopped. Offer again shows it to somebody the next time they open the portal.'],
  },
  {
    id: 'role-admin-areas', page: null,
    title: 'Everything else you can change',
    body: [
      'As an admin you can also do the work of every area: ' + AREAS.map(a => a.label).join(', ') + '.',
      'Each page shows its extra buttons to you. The How it works tab of FAQ\'s/How it works explains each one.',
    ],
  },
].map(s => ({ ...s, section: 'roles' }));

function roleStepsFor(user) {
  if (isAdmin(user)) return ADMIN_STEPS;
  const held = new Set(areasOf(user));
  return ROLE_PAGES
    .map(p => ({ ...p, held: p.areas.filter(a => held.has(a)).map(areaById).filter(Boolean) }))
    .filter(p => p.held.length > 0)
    .map(p => ({
      id: p.id,
      section: 'roles',
      page: p.page,
      title: `You look after: ${p.title}`,
      body: [
        ...p.held.map(a => `${a.label}: ${a.description}`),
        ...(p.page === 'mail-groups' ? ['Emails, in the Church Office menu, is where you write to a group.'] : []),
      ],
    }));
}

// The steps this person sees: their profile, their roles, the pages everybody
// uses, and where to take it again.
export function tourStepsFor(user) {
  return [PROFILE_STEP, ...roleStepsFor(user), ...COMMON_STEPS, REPLAY_STEP];
}

// The title the report shows for a step id, from any version of the tour.
const ALL_TITLES = new Map([
  [PROFILE_STEP.id, PROFILE_STEP.title],
  ...COMMON_STEPS.map(s => [s.id, s.title]),
  [REPLAY_STEP.id, REPLAY_STEP.title],
  ...ADMIN_STEPS.map(s => [s.id, s.title]),
  ...ROLE_PAGES.map(p => [p.id, `Role: ${p.title}`]),
]);

export function stepTitle(id) {
  return ALL_TITLES.get(id) ?? id;
}

// Phone, tablet or computer, from the width of the screen it was taken on.
export function deviceFor(width) {
  if (!Number.isFinite(width)) return '';
  if (width < 640) return 'phone';
  if (width < 1024) return 'tablet';
  return 'computer';
}

// Every call about the tour is fire-and-forget: the tour never waits on the
// server, and a failure only means a gap in the report.
export function tourPost(path, body) {
  return fetch(`/api/tour${path}`, {
    method: 'POST', credentials: 'include', keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  }).then(r => r.json()).catch(() => null);
}

export function tourState() {
  return fetch('/api/tour/state', { credentials: 'include' })
    .then(r => (r?.ok ? r.json() : null))
    .then(j => (j?.success ? j.tour : null))
    .catch(() => null);
}
