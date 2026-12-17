// Member Directory → Data validation, for whoever looks after the directory:
// the report tabs, editing many people at once, the review before saving,
// marking somebody "not applicable", undo, and the email asking members to
// update their details. The guide runs with no mail server, so that email
// only reaches the sample site's outbox.
//
// Everything shown is the app's sample data. prepare() blanks a few emails
// and genders first (through the grid itself), so the No email and Gender not
// named tabs have somebody on them; the sample households already leave some
// birthdays and work out.

module.exports = {
  description: 'Member Directory data validation: the grid, its reports, and the update email',
  pace: 0.9,

  cards: {
    title: {
      kicker: 'MEMBER DIRECTORY',
      heading: 'Data validation',
      sub: 'Fill in the gaps for many people at once',
      note: 'All names and details shown are sample data.',
    },
    end: {
      heading: 'Keep the directory complete',
      items: [
        'Everyone in one grid', 'A tab for each kind of gap', 'Change many people at once',
        'Paste from a spreadsheet', 'Review before saving', 'Undo the last save',
        'Mark "not applicable"', 'Download any report', 'Email members to update',
      ],
      note: 'For whoever looks after the Member Directory, and admins.',
    },
  },

  async prepare({ request, facts }) {
    const res = await request.get('/api/directory-grid');
    if (!res.ok()) throw new Error(`Opening the grid failed: ${res.status()}`);
    const { rows } = await res.json();
    const family = rows.filter(r => r.name.endsWith(` ${facts.family}`));
    const others = rows.filter(r => !family.includes(r));
    const women = others.filter(r => r.gender === 'female').slice(0, 2);
    const withEmail = others.filter(r => r.email && !women.includes(r)).slice(0, 3);
    const changes = [
      ...women.map(r => ({ id: r.id, field: 'gender', from: r.gender, to: '' })),
      ...withEmail.map(r => ({ id: r.id, field: 'email', from: r.email, to: '' })),
    ];
    const saved = await request.post('/api/directory-grid/changes', { data: { changes } });
    if (!saved.ok()) throw new Error(`Setting up the gaps failed: ${saved.status()} ${await saved.text()}`);
  },

  segments: [
    {
      name: 'grid',
      device: 'desktop',
      start: '/?page=directory',
      ready: ({ page }) => page.getByRole('tab', { name: 'Data validation' }),
      async run({ d, page, facts }) {
        await d.caption({ chip: 'MEMBER DIRECTORY', title: 'A grid of everyone', text: 'Whoever looks after the directory gets a Data validation tab: every person, one row each, every detail in a column.' });
        // Wait for the directory to finish loading, and press again (without
        // the cursor) if the first press did not open the grid.
        await page.getByText(/\d+ families/).waitFor({ timeout: 15000 });
        await d.hold(2000);
        for (let tries = 1; ; tries++) {
          const tab = page.getByRole('tab', { name: 'Data validation' });
          if (tries === 1) await d.click(tab); else await tab.click();
          try {
            await page.getByRole('tab', { name: /All people/ }).waitFor({ timeout: 5000 });
            break;
          } catch (e) {
            if (tries === 3) throw e;
          }
        }
        await d.sleep(600);

        d.mark('reports');
        await d.callout(page.getByRole('tablist', { name: 'Reports' }), 'Each tab is a report, with how many people it lists', { where: 'below' });
        await d.caption({ chip: 'REPORTS', title: 'Who is missing what', text: 'No birthdate, gender not named, no phone, no email, no photo, no address, no work or school, and men with no worship preferences.' });
        await d.hold(3200);
        await d.clear();

        // ── A family moved: one change for the whole household ─────────────
        d.mark('mass-edit');
        await d.caption({ chip: 'MANY AT ONCE', title: 'A family moved', text: `Search for the ${facts.family} family, select everyone shown, and set their address in one go.` });
        await d.click(page.getByLabel('Search the grid'));
        await d.type(facts.family, 60);
        await d.sleep(500);
        await d.click(page.getByLabel('Select everyone shown'));
        await d.click(page.getByLabel('Column to set'));
        await page.getByLabel('Column to set').selectOption('address');
        await d.click(page.getByLabel('Value to set'));
        await d.type('410 Maple Ridge Dr', 45);
        await d.click(page.getByRole('button', { name: 'Set for selected' }));
        await d.sleep(400);
        await d.callout(page.locator('input.bg-yellow-100').first(), 'Changed cells turn yellow until you save', { where: 'below' });
        await d.hold(2600);
        await d.clear();
        await d.caption({ chip: 'MANY AT ONCE', title: 'Or fill down, or paste', text: 'Fill down copies the first selected person\'s value to the rest. A block copied from a spreadsheet pastes across the cells too.' });
        await d.callout(page.getByRole('button', { name: 'Fill down from the first' }), 'Copies the first person\'s value down', { where: 'below' });
        await d.hold(2600);
        await d.clear();
        await page.getByLabel('Search the grid').fill('');

        // ── Filling gaps from a report ────────────────────────────────────
        d.mark('birthdays');
        await d.click(page.getByRole('tab', { name: /No birthdate/ }));
        await d.caption({ chip: 'NO BIRTHDATE', title: 'Fill in a gap where it shows', text: 'A report tab shows only the people it lists, and only the columns that matter. Type a birthday as month/day/year, or just month/day.' });
        await d.sleep(500);
        const birthday = page.locator('input[aria-label^="Birthday for"]').first();
        await d.click(birthday);
        await d.type('3/14/1962', 70);
        await d.hold(1600);

        d.mark('gender');
        await d.click(page.getByRole('tab', { name: /Gender not named/ }));
        await d.caption({ chip: 'GENDER NOT NAMED', title: 'Pick from the list', text: 'Lists, ticks and dates are checked the same way as on a member\'s own profile.' });
        const gender = page.locator('select[aria-label^="Gender for"]').first();
        await d.click(gender);
        await gender.selectOption('female');
        await d.hold(1600);

        // ── Not applicable ────────────────────────────────────────────────
        d.mark('not-applicable');
        await d.click(page.getByRole('tab', { name: /No email/ }));
        await d.caption({ chip: 'NOT APPLICABLE', title: 'Some gaps are on purpose', text: 'Mark somebody not applicable on one report, with a reason. They leave that tab, and a tick shows them again.' });
        await d.click(page.getByRole('button', { name: 'Not applicable' }).first());
        await d.type('Prefers phone calls', 55);
        await d.click(page.getByRole('button', { name: 'Mark' }));
        await d.sleep(900);
        await d.click(page.getByLabel(/Show people marked not applicable/));
        await d.sleep(500);
        await d.callout(page.getByRole('button', { name: 'Put back' }).first(), 'The reason, and a way to put them back', { where: 'below' });
        await d.hold(2400);
        await d.clear();

        // ── Review and save ───────────────────────────────────────────────
        d.mark('save');
        await d.caption({ chip: 'SAVE', title: 'Review, then save together', text: 'Nothing is saved until you look over every change. If somebody else changed a cell meanwhile, theirs is kept and you are told.' });
        await d.click(page.getByRole('button', { name: /Review and save/ }));
        await d.sleep(500);
        await d.callout(page.getByRole('dialog', { name: 'Review changes' }), 'Each change: who, which column, from and to', { where: 'above' });
        await d.hold(3000);
        await d.clear();
        await d.click(page.getByRole('dialog').getByRole('button', { name: /^Save \d+ change/ }));
        await page.getByText(/^Saved \d+ change/).waitFor({ timeout: 15000 });
        await d.caption({ chip: 'SAVED', title: 'Recorded in the history', text: 'The save shows in the action history with the columns and people it touched. Birth years stay out of it.' });
        await d.hold(2400);

        d.mark('undo');
        await d.callout(page.getByRole('button', { name: 'Undo last save' }), 'Puts the last save back', { where: 'below' });
        await d.caption({ chip: 'UNDO', title: 'Changed your mind?', text: 'Undo puts back what the last save changed. A cell changed again since is left alone.' });
        await d.hold(2400);
        await d.clear();
        await d.click(page.getByRole('button', { name: 'Undo last save' }));
        await page.getByText(/^Put back \d+ change/).waitFor({ timeout: 15000 });
        await d.hold(1600);

        d.mark('download');
        await d.callout(page.getByRole('link', { name: 'Download' }), 'Any tab as a spreadsheet', { where: 'below' });
        await d.caption({ chip: 'DOWNLOAD', title: 'Take a report with you', text: 'Download gives the tab you are on as an Excel file, to work through a list away from the screen.' });
        await d.hold(2800);
        await d.clear();

        // ── Ask members to update ─────────────────────────────────────────
        d.mark('update-email');
        await d.click(page.getByRole('tab', { name: /All people/ }));
        await d.caption({ chip: 'UPDATE EMAIL', title: 'Ask members to check their details', text: 'One email to everyone in the directory, or only the people on the report you are looking at. Each says what is missing for that person and links to their profile.' });
        await d.click(page.getByRole('button', { name: 'Email members to update' }));
        const dialog = page.getByRole('dialog');
        await dialog.getByText(/It goes to \d+ address/).waitFor({ timeout: 15000 });
        await d.callout(dialog.getByText(/It goes to \d+ address/), 'How many addresses, and who has none', { where: 'below' });
        await d.hold(2400);
        await d.clear();
        await d.click(dialog.getByLabel(/A note at the top/));
        await d.type('We are printing a new directory in the spring.', 40);
        await d.click(dialog.getByText('See the email'));
        await d.hold(3000);
        await d.click(dialog.getByRole('button', { name: /^Send to \d+ address/ }));
        await page.getByText(/^Queued the email to \d+ address/).waitFor({ timeout: 15000 });
        await d.callout(page.getByText(/^Last emailed /), 'When the last one went out, and by whom', { where: 'below' });
        await d.caption({ chip: 'TRACKED', title: 'Know when you last asked', text: 'The tab shows when the last update email went out, who sent it and how many it reached.' });
        await d.hold(3000);
        await d.clear();
      },
    },
  ],
};
