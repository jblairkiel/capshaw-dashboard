// The welcome tour, as one person sees it: the scenes shared by the three
// welcome tour guides (guides/tour-admin.js, tour-role.js and tour-member.js).
//
// Each guide opens on My Week as its account, where the welcome tour greets
// them, presses Start the tour and walks every step with Next, captioning each
// of the four parts as it starts. Partway through the pages everybody uses, it
// jumps back to the profile on the checkpoint timeline and forward again. It
// ends with Finish, then shows the two places to take the tour again.
//
// The tour itself decides which steps there are (client/src/lib/tour.js), so
// the guide reads each step's heading and part off the tour card rather than
// knowing them in advance. Nothing is staged: every press is real, in the
// run's throwaway copy of the site.

const PART_CAPTIONS = {
  'Your profile': {
    chip: 'PART 1 · YOUR PROFILE',
    title: 'The tour starts with their own profile',
    text: 'It opens My Household & Preferences and asks them to check their details, add a photo, and fill in Work & School and worship jobs.',
  },
  'Your roles': {
    roles: {
      chip: 'PART 2 · YOUR ROLES',
      title: 'Then the parts of the site they look after',
      text: 'One stop for each page they help run, listing what they can do there. A member with no jobs on the site skips this part.',
    },
    admin: {
      chip: 'PART 2 · YOUR ROLES',
      title: 'For an admin, the admin pages',
      text: 'Members & Access and the Welcome Tour report, then one stop that lists every area an admin can work in.',
    },
  },
  'Around the site': {
    chip: 'PART 3 · AROUND THE SITE',
    title: 'Then the pages every member uses',
    text: 'The tour opens each page in turn, from My Week and the menus to the Inbox bell.',
  },
  'Take it again': {
    chip: 'PART 4 · TAKE IT AGAIN',
    title: 'Last, where to take the tour again',
    text: 'The final stop is How It Works, which has a Take the tour button.',
  },
};

// Seconds of reading time on a step that has no caption of its own.
const STEP_HOLD = 4200;

module.exports = function welcomeTourGuide({ who, kicker, heading, sub, signInAs, roleKind, prepare, endItems }) {
  return {
    description: `The welcome tour as ${who} sees it`,
    pace: 1,
    stepSeconds: 10,

    cards: {
      title: { kicker, heading, sub, note: 'All names and details shown are sample data.' },
      end: {
        heading: 'Every tour is built for the person taking it',
        items: endItems,
        note: 'Capshaw Church of Christ · Member Portal',
      },
    },

    prepare,

    segments: [{
      name: 'welcome-tour',
      device: 'desktop',
      start: '/?page=my-week',
      ...(signInAs ? { signInAs } : {}),
      ready: ({ page }) => page.getByRole('dialog', { name: 'Welcome to the member portal' }),
      async run({ d, page }) {
        // ── The welcome ──
        const welcome = page.getByRole('dialog', { name: 'Welcome to the member portal' });
        await d.callout(welcome, 'Shown the first time they open the portal', { where: 'above' });
        await d.caption({
          chip: 'WELCOME',
          title: 'The tour greets them when they first come in',
          text: 'Start the tour, Not now (it asks again next time, up to three times), or No thanks. Either way the tour stays on the menu.',
        });
        await d.hold(2000);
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
        let showedTimeline = false;
        let jumped = false;
        for (let guard = 0; guard < 60; guard++) {
          await d.sleep(700);
          const at = await where();
          d.mark(`step-${at.n}`);

          if (at.part !== part) {
            part = at.part;
            const cap = PART_CAPTIONS[part];
            const words = cap?.roles ? cap[roleKind] : cap;
            if (words) await d.caption(words);
            if (at.n === 1) {
              await d.callout(card, `Step 1 of ${at.total}`, { where: 'above' });
              await d.hold(1600);
              await d.clear();
              await d.callout(timeline, 'The checkpoint timeline: the four parts and every step', { where: 'above' });
              await d.hold(1800);
              await d.clear();
            }
          } else if (jumped) {
            jumped = false;
          } else {
            await d.hold(STEP_HOLD);
          }

          // Once, a few pages into Around the site: back to the profile on the
          // timeline, and forward again to where they were.
          if (!showedTimeline && part === 'Around the site' && at.title !== 'My Week, and finding your way') {
            showedTimeline = true;
            await d.caption({
              chip: 'CHECKPOINTS',
              title: 'Any step they have seen is one tap away',
              text: 'The timeline ticks off each part as it is done. Tapping an earlier step goes back to it, and the furthest step is still there to tap.',
            });
            await d.callout(timeline, 'Tap a step already seen', { where: 'above' });
            await d.hold(1500);
            await d.clear();
            await d.click(timeline.getByRole('button', { name: 'Start with your profile' }));
            await d.hold(2600);
            await d.click(timeline.getByRole('button', { name: at.title, exact: true }));
            await d.hold(1500);
            jumped = true;
            continue;
          }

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
        await d.callout(again, 'Also under their name, top right', { where: 'below', alignRight: true });
        await d.caption({
          chip: 'ANY TIME',
          title: 'They can take the tour again whenever they like',
          text: 'From their name at the top right, or from How It Works. Admins see who took it and for how long under Admin → Welcome Tour.',
        });
        await d.hold(1500);
        await d.clear();
        await d.click(menuButton);   // lands on the menu's backdrop, which closes it
      },
    }],
  };
};
