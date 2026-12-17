// Joining the member portal, start to finish, as a new member sees it:
// signing up, the waiting page, the church office approving them, and the
// welcome tour the first time they come in, filling in their profile on the
// way.
//
// `facts.joiner` is a made-up member from the sample directory who has just
// signed up and is waiting (setup/index.js). Their account has the same email
// address as their directory entry, so the approve dialog suggests it, and
// their Work & School is empty, for the profile scene to fill in.
//
// Staged: the press on "Sign in with Google" is shown, not followed, because a
// recording can't (and shouldn't) sign in to a real Google account. The
// waiting page and the first visit are shown signed in as the joiner, which
// is what a Google or Facebook sign-up lands on. Everything else is real, in
// the run's throwaway copy of the site, and no email is sent.

// What the new member types for their job, and the closest match to pick.
const JOB = 'Electrician';

// Seconds of reading time on a tour step that has no caption of its own.
const STEP_HOLD = 4200;

const PART_CAPTIONS = {
  'Your profile': {
    chip: 'THE TOUR · YOUR PROFILE',
    title: 'It starts with your profile',
    text: 'The tour opens My Household & Preferences. Check your name, phone, address and email, and add a photo of yourself if you like.',
  },
  'Your roles': {
    chip: 'THE TOUR · YOUR ROLES',
    title: 'The parts of the site you help with',
    text: 'If the church office has given you a job on the site, the tour stops on each page you look after.',
  },
  'Around the site': {
    chip: 'THE TOUR · AROUND THE SITE',
    title: 'Then a look around',
    text: 'Next takes you through the pages everybody uses, from My Week and the menus to the bell that shows anything new.',
  },
  'Take it again': {
    chip: 'THE TOUR · TAKE IT AGAIN',
    title: 'Take the tour again any time',
    text: 'The last stop is How It Works, which explains every page. Its Take the tour button starts the tour over.',
  },
};

module.exports = {
  description: 'Signing up, being approved, and the welcome tour',
  pace: 1,
  // Every caption stays up for at least this long, so it can be read.
  stepSeconds: 10,

  cards: {
    title: {
      kicker: 'MEMBER PORTAL · HOW TO',
      heading: 'Join the member portal',
      sub: 'Sign up, get approved, and take the welcome tour',
      note: 'All names and details shown are sample data.',
    },
    end: {
      heading: 'Welcome to the member portal',
      items: [
        'Sign up with Google or Facebook', 'The church office approves you', 'Sign in again to come in',
        'The tour starts with your profile', 'Fill in Work & School', 'Take the tour again any time',
      ],
      note: 'Capshaw Church of Christ · members.capshaw.org',
    },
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
        await d.caption({ chip: 'SIGN UP', title: 'Go to members.capshaw.org', text: 'The member portal is just for our church family. You sign up once, and the church office lets you in.' });
        await d.hold(3400);

        const google = page.getByRole('link', { name: 'Sign in with Google' });
        const facebook = page.getByRole('link', { name: 'Sign in with Facebook' });
        await d.callout([google, facebook], 'Use an account you already have', { where: 'above' });
        await d.caption({ chip: 'SIGN UP', title: 'Sign up with Google or Facebook', text: 'There is no new password to make up or remember, and Google or Facebook keeps your password safe.' });
        await d.hold(3800);
        await d.clear();

        // Shown, not followed: Google's own pages are not part of the portal.
        await d.click(google, { real: false });
        await d.caption({ chip: 'SIGN UP', title: 'That is the whole sign-up', text: 'Pick your Google account, or let Facebook share your email address. You come straight back here to wait for approval.' });
        await d.hold(4000);
      },
    },

    // ─── Waiting for approval ───────────────────────────────────────────────
    {
      name: 'waiting',
      device: 'desktop',
      signInAs: 'joiner',
      start: '/',
      ready: ({ page }) => page.getByRole('heading', { name: /waiting to be approved/ }),
      async run({ d, page }) {
        const heading = page.getByRole('heading', { name: /waiting to be approved/ });
        await d.callout(heading, 'Nothing more for you to do', { where: 'above' });
        await d.caption({ chip: 'WAITING', title: 'Waiting to be approved', text: 'Someone in the church office checks each new account. Until then, this page is all you see.' });
        await d.hold(4000);
        await d.clear();

        const admins = page.getByRole('list', { name: 'Admins you can contact' });
        if (await admins.isVisible().catch(() => false)) {
          await d.callout(admins, 'Call or text to hurry it along', { where: 'below' });
          await d.caption({ chip: 'WAITING', title: 'In a hurry?', text: 'The admins are listed here, so you can call or text one of them.' });
          await d.hold(3800);
          await d.clear();
        }
      },
    },

    // ─── Approval, behind the scenes ────────────────────────────────────────
    {
      name: 'approval',
      device: 'desktop',
      start: '/?page=my-week',
      // The Admin menu, which the first step opens.
      ready: ({ page }) => page.locator('button').filter({ has: page.locator('span', { hasText: /^Admin$/ }) }).first(),
      async run({ d, page, facts }) {
        const name = facts.joiner.name;
        await d.caption({ chip: 'BEHIND THE SCENES', title: 'The church office approves you', text: 'An admin sees that you are waiting, finds you under Members & Access, and lets you in.' });
        await d.nav('Admin', 'Members & Access');
        await page.getByRole('heading', { name: 'Members & Access' }).waitFor({ timeout: 15000 });
        await d.sleep(600);
        await d.click(page.getByRole('button', { name: /waiting to be\s+confirmed/ }));
        await d.sleep(800);

        const row = page.locator('tr', { hasText: name }).first();
        const approve = row.getByRole('button', { name: 'Approve', exact: true });
        await d.click(approve);
        const dialog = page.getByRole('dialog', { name: `Approve ${name}` });
        // If the pointer's press missed (the table can still be settling after
        // the filter), press the button itself.
        if (!(await dialog.waitFor({ timeout: 3000 }).then(() => true, () => false))) await approve.click();
        await dialog.waitFor({ timeout: 10000 });
        await d.sleep(600);

        const entry = dialog.getByRole('combobox', { name: 'Member directory entry' });
        const suggested = await dialog.getByText('Suggested because it matches this account', { exact: false })
          .waitFor({ timeout: 5000 }).then(() => true, () => false);
        await d.callout(suggested ? entry : dialog.locator('fieldset').first(), 'Your entry in the church directory', { where: 'below' });
        await d.caption({ chip: 'BEHIND THE SCENES', title: 'Matched to the directory', text: 'They match your account to your entry in the church directory. That is how the portal knows you and your household.' });
        await d.hold(4000);
        await d.clear();

        await d.click(dialog.getByRole('button', { name: `Approve ${name}` }), { ms: 600 });
        await dialog.waitFor({ state: 'detached', timeout: 15000 });
        await d.sleep(800);
        await d.caption({ chip: 'BEHIND THE SCENES', title: 'Now you are in', text: 'Once you are approved, the whole portal opens the next time you sign in.' });
        await d.hold(3000);
      },
    },

    // ─── The first visit and the welcome tour ───────────────────────────────
    {
      name: 'first-visit',
      device: 'desktop',
      signInAs: 'joiner',
      start: '/?page=my-week',
      ready: ({ page }) => page.getByRole('dialog', { name: 'Welcome to the member portal' }),
      async run({ d, page, facts }) {
        const welcome = page.getByRole('dialog', { name: 'Welcome to the member portal' });
        await d.callout(welcome, 'The first time you come in', { where: 'above' });
        await d.caption({ chip: 'WELCOME', title: 'Sign in again and you are in', text: 'Sign in the same way you signed up. The first time, the portal offers you a short tour. It takes a few minutes.' });
        await d.hold(3600);
        await d.clear();
        await d.click(welcome.getByRole('button', { name: 'Start the tour' }));

        const card = page.getByRole('dialog', { name: 'Welcome tour' });
        await card.waitFor({ timeout: 10000 });
        const timeline = card.getByRole('navigation', { name: 'Tour checkpoints' });
        const where = async () => {
          const line = (await card.locator('p').first().innerText()).trim();
          const m = line.match(/step (\d+) of (\d+) · (.+)$/);
          if (!m) throw new Error(`The tour card's first line was "${line}"`);
          return { n: Number(m[1]), total: Number(m[2]), part: m[3].trim(), title: (await card.locator('h3').innerText()).trim() };
        };

        let part = null;
        for (let guard = 0; guard < 60; guard++) {
          await d.sleep(700);
          const at = await where();
          d.mark(`step-${at.n}`);

          if (at.part !== part) {
            part = at.part;
            if (PART_CAPTIONS[part]) await d.caption(PART_CAPTIONS[part]);
            if (at.n === 1) {
              await d.callout(card, `The tour, step 1 of ${at.total}`, { where: 'above' });
              await d.hold(2400);
              await d.clear();
              await d.callout(timeline, 'Where you are in the tour', { where: 'above' });
              await d.caption({ chip: 'THE TOUR', title: 'Next and Back move you along', text: 'The line at the bottom shows the parts of the tour. Tap any step you have already seen to go back to it.' });
              await d.hold(2400);
              await d.clear();
            } else {
              await d.hold(STEP_HOLD);
            }
          } else {
            await d.hold(STEP_HOLD);
          }

          if (at.part === 'Your profile') await fillWorkAndSchool({ d, page, name: facts.joiner.name });

          const finish = card.getByRole('button', { name: 'Finish', exact: true });
          if (await finish.count()) {
            const replay = page.locator('[data-tour="replay-tour"]');
            await replay.waitFor({ timeout: 10000 });
            await d.callout(replay, 'Take the tour, on How It Works', { where: 'below', alignRight: true });
            await d.hold(2400);
            await d.clear();
            await d.click(finish);
            await card.waitFor({ state: 'detached', timeout: 10000 });
            break;
          }
          await d.click(card.getByRole('button', { name: 'Next', exact: true }));
        }

        // ── Taking it again ──
        const menuButton = page.locator('[data-tour="user-menu"] > button');
        await d.click(menuButton);
        const again = page.locator('[data-tour="user-menu"]').getByRole('button', { name: 'Take the tour', exact: true });
        await again.waitFor({ timeout: 10000 });
        await d.callout(again, 'Under your name, top right', { where: 'below', alignRight: true });
        await d.caption({ chip: 'ANY TIME', title: 'It is always there', text: 'Your name at the top right has Take the tour too, whenever you want a refresher.' });
        await d.hold(2400);
        await d.clear();
        await d.click(menuButton);   // lands on the menu's backdrop, which closes it
        await d.hold(1200);
      },
    },
  ],
};

// On the tour's profile step: type a job into Work & School, pick the closest
// match, show the category it was given, and save.
async function fillWorkAndSchool({ d, page, name }) {
  const form = page.getByRole('form', { name: `Work and school for ${name}` });
  if (!(await form.waitFor({ timeout: 8000 }).then(() => true, () => false))) {
    console.log('  Work & School form not found on the profile step; skipping that scene');
    return;
  }
  const job = form.getByRole('combobox', { name: /^(Prior )?[Oo]ccupation$/ }).first();
  await d.callout(form, 'Work & School', { where: 'above' });
  await d.caption({ chip: 'YOUR PROFILE', title: 'Fill in Work & School', text: 'Type your job in your own words and pick the closest match. Students choose their grade or what they study instead.' });
  await d.hold(2400);
  await d.clear();

  await d.click(job, { ms: 550 });
  // If the pointer's press missed, put the cursor in the box directly.
  if (!(await job.evaluate(el => el === document.activeElement))) await job.focus();
  await d.type(JOB, 90);
  // The suggestions list, not the Category picker's own options.
  const option = form.getByRole('listbox').getByRole('option').first();
  await option.waitFor({ timeout: 8000 });
  await d.hold(1400);
  await d.click(option, { ms: 500 });
  await d.sleep(700);

  // The category comes from the job picked; a member can choose another or
  // make one of their own.
  const category = form.getByRole('combobox', { name: 'Category', exact: true });
  if (await category.isVisible().catch(() => false)) {
    await d.callout(category, 'Filled in from your job', { where: 'above' });
  }
  await d.caption({ chip: 'YOUR PROFILE', title: 'Your line of work', text: 'The category is filled in for you, so people in the same field can find each other. If none fits, you can add your own.' });
  await d.hold(3000);
  await d.clear();

  const preview = form.getByTestId('work-preview');
  await d.callout(preview, 'What members see in the directory', { where: 'above' });
  await d.hold(2200);
  await d.clear();
  await d.click(form.getByRole('button', { name: 'Save work & school' }), { ms: 500 });
  await form.getByText('Saved', { exact: true }).waitFor({ timeout: 10000 }).catch(() => {});
  await d.caption({ chip: 'YOUR PROFILE', title: 'Save as you go', text: 'Each part of your profile has its own Save button. When you are done, choose Next on the tour.' });
  await d.hold(2400);
}
