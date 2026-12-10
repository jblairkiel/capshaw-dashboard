// ─── The welcome tour: its steps ──────────────────────────────────────────────
//
// What the tour says, and which page each step opens. The server keeps only
// the step ids (server/lib/memberTour.js); Admin → Welcome Tour reads the
// titles back from here, so renaming a step's title is safe but changing its
// id starts a new line in the report.
//
// `page` is the tab the step opens (App.jsx's ids). `target` is a
// data-tour="…" mark on that page to outline; a step whose mark is not on the
// screen simply shows its card. `when` says who sees the step; most are for
// everybody signed in.

export const TOUR_STEPS = [
  {
    id: 'profile', page: 'profile', target: 'profile-self',
    title: 'Start with your profile',
    body: [
      'This is My Household & Preferences. Check your name, phone numbers, address and email, choose your gender, and add a photo of yourself.',
      'Then fill in Work & School, and say which worship jobs you would be glad or willing to do. Save each part as you go; everyone at your address is listed below you.',
      'Take your time, and choose Next when you are done.',
    ],
  },
  {
    id: 'my-week', page: 'my-week', target: 'nav',
    title: 'My Week, and finding your way',
    body: [
      'The portal opens here: what you are serving, signed up for and going to this week, and anything waiting on your answer.',
      'Every page is in the menus at the top — Worship, Our Church Family, Grow and My Church. On a phone, they open from the menu button.',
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
  {
    id: 'office', page: null, target: 'nav',
    when: ({ office }) => office.length > 0,
    title: 'Church Office',
    body: ({ office }) => [`Because you look after part of the site, the Church Office menu holds your pages: ${office.join(', ')}.`],
  },
  {
    id: 'admin', page: 'tour-report', target: 'nav',
    when: ({ admin }) => admin,
    title: 'Admin',
    body: [
      'The Admin menu has Members & Access, where new accounts wait for you, and the rest of the admin pages.',
      'This one, Admin → Welcome Tour, shows how members are getting on with this tour.',
    ],
  },
  {
    id: 'replay', page: 'how-it-works', target: 'replay-tour',
    title: 'Take the tour again any time',
    body: [
      'That is the tour. You can take it again from Take the tour here on How It Works, or from your name at the top right.',
      'How It Works explains every page in more detail.',
    ],
  },
];

// The steps this person sees, given the menus the portal built for them
// (App.jsx's groups), with any step that depends on them filled in.
export function tourStepsFor(groups = []) {
  const office = groups.find(g => g.id === 'office')?.items.map(i => i.label) ?? [];
  const admin = groups.some(g => g.id === 'admin');
  const ctx = { office, admin };
  return TOUR_STEPS
    .filter(s => !s.when || s.when(ctx))
    .map(s => ({ ...s, body: typeof s.body === 'function' ? s.body(ctx) : s.body }));
}

export function stepTitle(id) {
  return TOUR_STEPS.find(s => s.id === id)?.title ?? id;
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
