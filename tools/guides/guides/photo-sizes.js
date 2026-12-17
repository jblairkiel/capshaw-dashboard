// Picking a photo's final size before it uploads: the family photo first, then
// a person's own photo, on My Household & Preferences.
//
// The photos are made up for the guide (setup/big-photo.py): cartoon people at
// a phone camera's size, 4032 × 3024 for the family and 3024 × 4032 for one
// person. Staged: the press on Add/Replace is shown without clicking, and the
// photo is handed straight to the page's own file input, so the system's file
// picker (which a recording cannot drive) is not shown.

const path = require('path');

module.exports = {
  description: 'Choosing how big a directory photo is kept before it uploads',
  pace: 0.9,

  cards: {
    title: {
      kicker: 'MY HOUSEHOLD',
      heading: 'Photo sizes',
      sub: 'Choose how big a photo is kept before it uploads',
      note: 'All names and photos shown are sample data.',
    },
    end: {
      heading: 'Big photos, made right-sized',
      items: [
        'Shrunk on your own phone or computer', 'Small, Medium, Large or Extra large',
        'Never bigger than the photo', 'A preview at the size you pick',
        'Camera details and location left out', 'The same for family and own photos',
      ],
      note: 'The largest size kept is 2048 pixels on the longest side.',
    },
  },

  async prepare({ work, facts, python }) {
    const assets = path.join(work, 'assets');
    require('fs').mkdirSync(assets, { recursive: true });
    const family = path.join(assets, 'IMG_2041.jpg');
    const own = path.join(assets, 'IMG_2077.jpg');
    await python('setup/big-photo.py', [family, '4032', '3024', '3', 'family']);
    await python('setup/big-photo.py', [own, '3024', '4032', '1', 'own']);
    // Handed to the scenes through facts, which they share with prepare.
    facts.bigPhotos = { family, own };
  },

  segments: [
    {
      name: 'sizes',
      device: 'desktop',
      start: '/?page=profile',
      ready: ({ page }) => page.getByRole('region', { name: 'Family photo' }),
      async run({ d, page, facts }) {
        // The hidden file input beside each button is labelled as the button is.
        const pick = async (scope, name, file) => {
          const button = scope.getByRole('button', { name });
          await d.click(button, { real: false });
          await scope.getByLabel(name).setInputFiles(file);
        };
        const sizeBox = name => page.getByRole('dialog', { name });
        const ready = box => box.getByText(/^Will upload at/).waitFor({ timeout: 15000 });

        // ── The family photo ─────────────────────────────────────────────
        d.mark('family');
        const family = page.getByRole('region', { name: 'Family photo' });
        await d.caption({ chip: 'FAMILY PHOTO', title: 'Straight from a phone', text: 'Phone photos are often 4000 pixels across. Pick one as usual, and the portal asks how big to keep it first.' });
        await d.hold(1500);
        await pick(family, /^(Add a|Replace) family photo$/, facts.bigPhotos.family);
        const box = sizeBox('Family photo');
        await ready(box);
        await d.sleep(400);

        d.mark('choices');
        await d.callout(box.getByRole('group', { name: 'Final size' }), 'Measured on the longest side', { where: 'above' });
        await d.caption({ chip: 'FINAL SIZE', title: 'Four sizes to choose from', text: 'Small, Medium, Large or Extra large, up to 2048 pixels. A family photo starts on Large, so faces can be cropped from it later.' });
        await d.hold(3600);
        await d.clear();

        d.mark('preview');
        await d.click(box.getByRole('radio', { name: /^Small/ }));
        await d.sleep(500);
        await d.callout(box.getByText(/^Will upload at/), 'The upload, before it is sent', { where: 'above' });
        await d.caption({ chip: 'PREVIEW', title: 'See it at that size', text: 'The preview is the very file that will upload, with its pixels and how big it is.' });
        await d.hold(3000);
        await d.clear();
        await d.click(box.getByLabel('Show actual pixels'));
        await d.caption({ chip: 'PREVIEW', title: 'Check the detail', text: 'Show actual pixels shows it one to one, to judge whether a size is sharp enough.' });
        await d.hold(2800);
        await d.click(box.getByLabel('Show actual pixels'));
        await d.click(box.getByRole('radio', { name: /^Large/ }));
        await ready(box);
        await d.sleep(400);

        d.mark('upload-family');
        await d.click(box.getByRole('button', { name: 'Upload photo' }));
        await box.waitFor({ state: 'detached', timeout: 15000 });
        await d.caption({ chip: 'SAVED', title: 'Quick to upload', text: 'It is shrunk on your own phone or computer, so it goes up quickly, without the camera details or location.' });
        await d.callout(family.locator('img').first(), 'The new family photo', { where: 'below' });
        await d.hold(3000);
        await d.clear();

        // ── One person's own photo ───────────────────────────────────────
        d.mark('own');
        const card = page.getByRole('button', { name: new RegExp(facts.me.name) }).first();
        await d.click(card);
        await d.sleep(600);
        const own = page.getByRole('group', { name: `Photo of ${facts.me.name}` });
        await d.caption({ chip: 'YOUR OWN PHOTO', title: 'The same for one person', text: 'A photo of just you starts on Medium, plenty for the small faces in the directory.' });
        await pick(own, /^(Add a photo of|Replace photo)/, facts.bigPhotos.own);
        const first = facts.me.name.split(/\s+/)[0];
        const ownBox = sizeBox(`Photo of ${first}`);
        await ready(ownBox);
        await d.sleep(400);
        await d.callout(ownBox.getByText('· Suggested'), 'Suggested for one person', { where: 'below' });
        await d.hold(2800);
        await d.clear();
        await d.click(ownBox.getByRole('button', { name: 'Upload photo' }));
        await ownBox.waitFor({ state: 'detached', timeout: 15000 });
        await d.sleep(500);
        await d.caption({ chip: 'SAVED', title: 'Shown everywhere faces are', text: 'The directory, contacts and Member Match all use it. Photos over 2048 pixels are never kept.' });
        await d.hold(3000);
      },
    },
  ],
};
