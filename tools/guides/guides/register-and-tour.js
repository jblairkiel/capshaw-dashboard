// Joining the member portal, the short version: signing up, then the first
// visit, where the welcome tour opens on the member's profile. After the
// profile the video leaves the rest of the tour to the member, says there is
// much more to find, and outlines the toolbar: each menu and what is in it,
// the bell, and the name menu.
//
// `facts.joiner` is a made-up member from the sample directory who has just
// signed up and is waiting (setup/index.js). Their Work & School is empty,
// for the profile scene to fill in.
//
// Staged:
// - The press on "Sign in with Google" is shown, not followed, because a
//   recording can't (and shouldn't) sign in to a real Google account.
// - The church office's approval happens off camera, in `prepare`, through
//   the same request the Approve button sends. The first visit is shown signed
//   in as the joiner, which is what a Google or Facebook sign-in lands on.
// Everything else is real, in the run's throwaway copy of the site, and no
// email is sent.

// What the new member types for their job, and the closest match to pick.
const JOB = 'Electrician';

// The menus a member sees along the top, and what is in each (App.jsx's
// BASE_GROUPS and PROFILE_GROUP). An admin or a member who looks after part of
// the site sees more menus; a new member does not.
const MENUS = [
  { label: 'Worship',           says: 'Sunday\'s service, the roster and livestreams' },
  { label: 'Our Church Family', says: 'announcements, the calendar, the directory and sign-ups' },
  { label: 'Grow',              says: 'Bible class, Member Match, attendance and giving' },
  { label: 'My Church',         says: 'My Week, your profile, your inbox and How It Works' },
];

module.exports = {
  description: 'Signing up, the tour\'s profile step, and the menus',
  pace: 1,
  // Every caption stays up for at least this long, so it can be read.
  stepSeconds: 4,

  cards: {
    title: {
      kicker: 'MEMBER PORTAL · HOW TO',
      heading: 'Join the member portal',
      sub: 'Sign up, fill in your profile, and find your way around',
      note: 'All names and details shown are sample data.',
    },
    end: {
      heading: 'Welcome to the member portal',
      items: [
        'Sign up with Google or Facebook', 'The church office approves you', 'The tour starts with your profile',
        'Everything else is in the menus', 'The bell shows what is new', 'Take the tour again any time',
      ],
      note: 'Capshaw Church of Christ · members.capshaw.org',
    },
  },

  // The church office approves the new member off camera, matched to their
  // own directory entry, the way the Approve dialog does it.
  async prepare({ request, facts }) {
    const list = await request.get('/api/auth/users');
    if (!list.ok()) throw new Error(`Listing accounts failed: ${list.status()}`);
    const { users } = await list.json();
    const joiner = users.find(u => u.email === facts.joiner.email && u.role === 'pending');
    if (!joiner) throw new Error('The new member is not waiting for approval in the sample data.');
    const res = await request.patch(`/api/auth/users/${joiner.id}/approve`, { data: { directory_id: facts.joiner.directoryId } });
    const json = await res.json().catch(() => ({}));
    if (!json.success) throw new Error(`Approving the new member failed: ${json.error || res.status()}`);
  },

  segments: [
    // ─── Signing up ─────────────────────────────────────────────────────────
    {
      name: 'sign-up',
      device: 'desktop',
      signedIn: false,
      start: '/',
      ready: ({ page }) => page.locator('#signin-email'),
      async run({ d, page }) {
        const google = page.getByRole('link', { name: 'Sign in with Google' });
        const facebook = page.getByRole('link', { name: 'Sign in with Facebook' });
        await d.callout([google, facebook], 'Use an account you already have', { where: 'above' });
        await d.caption({ chip: 'SIGN UP', title: 'Sign up with Google or Facebook', text: 'Go to members.capshaw.org and choose one. There is no new password to make up.' });
        await d.hold(3800);
        await d.clear();

        // Shown, not followed: Google's own pages are not part of the portal.
        await d.click(google, { real: false });
        await d.caption({ chip: 'SIGN UP', title: 'The church office lets you in', text: 'Someone in the church office checks each new account. Once you are approved, sign in the same way.' });
        await d.hold(3800);
      },
    },

    // ─── The first visit: the tour's profile step, then the menus ──────────
    {
      name: 'first-visit',
      device: 'desktop',
      signInAs: 'joiner',
      start: '/?page=my-week',
      ready: ({ page }) => page.getByRole('dialog', { name: 'Welcome to the member portal' }),
      async run({ d, page, facts }) {
        const welcome = page.getByRole('dialog', { name: 'Welcome to the member portal' });
        await d.callout(welcome, 'The first time you come in', { where: 'above' });
        await d.caption({ chip: 'WELCOME', title: 'A short tour to start', text: 'The first time you sign in, the portal offers you a welcome tour.' });
        await d.hold(3000);
        await d.clear();
        await d.click(welcome.getByRole('button', { name: 'Start the tour' }));

        const card = page.getByRole('dialog', { name: 'Welcome tour' });
        await card.waitFor({ timeout: 10000 });
        await d.sleep(700);
        const line = (await card.locator('p').first().innerText()).trim();
        if (!/· Your profile$/.test(line)) throw new Error(`The tour did not open on the profile: "${line}"`);
        d.mark('profile');

        await d.callout(card, 'The tour', { where: 'above' });
        await d.caption({ chip: 'YOUR PROFILE', title: 'It starts with your profile', text: 'Check your name, phone, address and email, and add a photo of yourself if you like.' });
        await d.hold(3400);
        await d.clear();

        await fillWorkAndSchool({ d, page, name: facts.joiner.name });

        // On from the profile. The next stop outlines the menus, which is
        // where the rest of the video goes.
        await d.click(card.getByRole('button', { name: 'Next', exact: true }));
        await d.sleep(900);
        d.mark('menus');
        await outlineToolbar({ d, page });
      },
    },
  ],
};

// On the tour's profile step: type a job into Work & School, pick the closest
// match, and save.
async function fillWorkAndSchool({ d, page, name }) {
  const form = page.getByRole('form', { name: `Work and school for ${name}` });
  if (!(await form.waitFor({ timeout: 8000 }).then(() => true, () => false))) {
    console.log('  Work & School form not found on the profile step; skipping that scene');
    return;
  }
  const job = form.getByRole('combobox', { name: /^(Prior )?[Oo]ccupation$/ }).first();
  await d.callout(form, 'Work & School', { where: 'above' });
  await d.caption({ chip: 'YOUR PROFILE', title: 'Fill in Work & School', text: 'Type your job in your own words and pick the closest match. Students choose their grade instead.' });
  await d.hold(1800);
  await d.clear();

  await d.click(job, { ms: 550 });
  // If the pointer's press missed, put the cursor in the box directly.
  if (!(await job.evaluate(el => el === document.activeElement))) await job.focus();
  await d.type(JOB, 80);
  // The suggestions list, not the Category picker's own options.
  const option = form.getByRole('listbox').getByRole('option').first();
  await option.waitFor({ timeout: 8000 });
  await d.hold(900);
  await d.click(option, { ms: 500 });
  await d.sleep(700);

  await d.click(form.getByRole('button', { name: 'Save work & school' }), { ms: 500 });
  await form.getByText('Saved', { exact: true }).waitFor({ timeout: 10000 }).catch(() => {});
  await d.caption({ chip: 'YOUR PROFILE', title: 'Save as you go', text: 'Each part of your profile has its own Save button. Choose Next on the tour when you are done.' });
  await d.hold(2400);
}

// The rest is the member's to find: an outline of the toolbar, one menu at a
// time, then the bell and the name menu.
async function outlineToolbar({ d, page }) {
  const nav = page.locator('[data-tour="nav"]');
  await d.callout(nav, 'Every page is in these menus', { where: 'below' });
  await d.caption({ chip: 'FIND YOUR WAY', title: 'There is much more to discover', text: 'The tour goes on from here, but the best way to learn the portal is to look around. Every page is in the menus along the top.' });
  await d.hold(3800);
  await d.clear();

  for (const menu of MENUS) {
    const button = nav.locator('button').filter({ has: page.locator('span', { hasText: new RegExp(`^${menu.label}$`) }) }).first();
    if (!(await button.isVisible().catch(() => false))) {
      console.log(`  The ${menu.label} menu is not on screen; skipping it`);
      continue;
    }
    await d.click(button, { ms: 550 });
    await d.sleep(350);
    const panel = page.locator('div.absolute.top-full').first();
    const opened = await panel.isVisible().catch(() => false);
    await d.callout(opened ? [button, panel] : button, `${menu.label}: ${menu.says}`, { where: 'above' });
    await d.hold(2600);
    await d.clear();
    // Pressing the menu again closes it.
    if (opened) await d.click(button, { ms: 350 });
    await d.sleep(300);
  }

  const bell = page.locator('[data-tour="bell"]');
  const me = page.locator('[data-tour="user-menu"]');
  await d.callout(bell, 'The bell: anything new for you', { where: 'below', alignRight: true });
  await d.hold(2400);
  await d.clear();
  await d.callout(me, 'Your name: take the tour again, or sign out', { where: 'below', alignRight: true });
  await d.caption({ chip: 'ANY TIME', title: 'Take the tour again whenever you like', text: 'Your name at the top right has Take the tour, and How It Works explains every page. On a phone, the menus open from the menu button.' });
  await d.hold(4200);
  await d.clear();
}
