// A few weeks of the weekly newsletter — the half of it that is typed rather
// than queried, which is what bulletin_issues holds. Everything else the
// newsletter prints is read live from the pages that own it, so the other
// generators (announcements, attendance, leadership, serving) are what fill
// the rest of the page out.
//
// One issue per week going back from this Sunday. The dates have to be real
// Sundays and distinct, because bulletin_issues.sunday is unique — hence
// reusing the newsletter's own week arithmetic rather than a second copy of it.
// A Sunday that already has an issue (a real one, or an earlier batch's) is
// stepped over rather than written again, so generating more goes further back
// instead of failing on the first week it already has.
const { MARK } = require('../people');
const { sundayOf, addDays } = require('../../lib/bulletinData');

// Every name here is made up. These lists fill a sample newsletter, so none of
// them may come from a real prayer list.
const ONGOING = [
  'Corwin and Maisie Fenwright',
  'Dorian Coldwell',
  'Tobias Quillon',
  'Rosamund Rendle',
  'Osgood Merriweather',
  'Verity Haverly',
];

const SHUT_INS = [
  'Sabine Bairstow, Amos Penhallow, Hester Lowry',
  'Ezra & Nell Foxworth, Maisie Fenwright',
];

const PREGNANCIES = [
  'Lark Hollins – June (boy)',
  'Juniper Ashby – October (boy)',
  'Marigold Thane – October (girl)',
];

const EVANGELISTS = [
  'Silas Moreno – Oaxaca, Mexico',
  'Tomas Arce – Chiapas, Mexico',
  'Gideon Hale – Castries, St. Lucia',
  'Peter Njoroge Kamau – Nakuru, Kenya',
  'Wade Ellery – Ocala, Florida',
];

const UPDATES = [
  'Elodie Morrow is home and doing well',
  'The Ardleys are back from their trip and send their thanks',
  'Brother Ormsby is feeling much better',
];

const VERSES = [
  ['Let us not become weary in doing good, for at the proper time we will reap a harvest if we do not give up.', 'Gal. 6:9'],
  ['Bear one another’s burdens, and so fulfil the law of Christ.', 'Gal. 6:2'],
  ['Let us consider how to stir up one another to love and good works.', 'Heb. 10:24'],
];

const LEADERS = ['Hollis Rook', 'Brent Ashcombe', 'Basil Barnaby', 'Lowell Ainsley', 'Abel Morrow', 'Hal Whitcombe'];

module.exports = {
  id:    'bulletin',
  label: 'Weekly Newsletter',
  area:  'bulletin',
  page:  'Weekly Newsletter',
  order: 75,
  describe: 'A few weeks of prayer lists, giving figures and group leaders for the newsletter.',
  tables: ['bulletin_issues'],

  generate({ insert, random, scale, helpers, db }) {
    const thisSunday = sundayOf(helpers.asIsoDate(new Date()));
    const taken = new Set(db.prepare('SELECT sunday FROM bulletin_issues').all().map(r => r.sunday));

    // Three issues per unit of scale, from this Sunday backwards over the weeks
    // that are free, so the page opens on an issue and has earlier ones to
    // carry forward from. Ten years back is plenty to look through.
    let made = 0;
    for (let week = 0; made < scale * 3 && week < 520; week++) {
      const sunday = addDays(thisSunday, -7 * week);
      if (taken.has(sunday)) continue;
      made++;
      const [quote, ref] = random.pick(VERSES);

      const groupNotes = {};
      LEADERS.forEach((leader, i) => {
        groupNotes[`group-${i + 1}`] = {
          leader,
          // Most weeks a group has nothing coming up.
          note: random.chance(0.2) ? `Meeting at the ${random.pick(['Rook', 'Ardley', 'Morrow'])} home` : '',
        };
      });

      insert('bulletin_issues', {
        sunday,
        quote,
        quote_ref: ref,
        updates:     random.some(UPDATES, random.int(1, 2)).join('\n'),
        ongoing:     random.some(ONGOING, random.int(3, ONGOING.length)).join('\n'),
        shut_ins:    SHUT_INS.join('\n'),
        pregnancies: PREGNANCIES.join('\n'),
        evangelists: EVANGELISTS.join('\n'),
        offering:    `$${random.int(5, 9)},${String(random.int(0, 999)).padStart(3, '0')}`,
        building:    `$${random.int(80, 95)},${String(random.int(0, 999)).padStart(3, '0')} (${random.int(30, 45)}%)`,
        group_notes: JSON.stringify(groupNotes),
        // The mark goes where it will be seen if a batch is ever left behind:
        // the newsletter prints this line under Updates.
        created_at:  new Date().toISOString(),
        updated_at:  new Date().toISOString(),
      }, `${MARK}: newsletter for ${sunday}`);
    }
  },
};
