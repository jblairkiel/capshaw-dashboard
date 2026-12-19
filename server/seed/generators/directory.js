// The member directory: households of people, with the anniversaries that hang
// off them. Runs first, because everything that names a member — the serving
// schedule, who invited a guest, who leads the singing — picks from what this
// leaves behind.
const { household, person, MARK } = require('../people');

// Work & School for some of them (lib/personWork.js), with real O*NET codes so
// Find by work has something to find.
const JOBS = [
  ['Registered Nurse', '29-1141.00', 'Huntsville Hospital'],
  ['Electrical Engineer', '17-2071.00', 'Redstone Arsenal'],
  ['Elementary School Teacher', '25-2021.00', 'Madison City Schools'],
  ['Electrician', '47-2111.00', ''],
  ['Accountant', '13-2011.00', ''],
  ['Software Developer', '15-1252.00', ''],
  ['Pharmacist', '29-1051.00', ''],
  ['Truck Driver', '53-3032.00', ''],
  ['Farmer', '11-9013.00', ''],
];
const MAJORS = [['Nursing', '51.3801'], ['Mechanical Engineering', '14.1901'], ['Bible/Biblical Studies', '39.0201']];

module.exports = {
  id:    'directory',
  label: 'Member Directory',
  area:  'directory',
  page:  'Church Directory',
  order: 10,
  describe: 'Households with addresses, phone numbers and email, their anniversaries, and work and school for most of them.',
  tables: ['directory', 'anniversaries', 'person_work', 'person_dates', 'spouses'],

  generate({ insert, random, scale, helpers }) {
    const households = 4 * scale;
    const months = ['January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'];

    for (let h = 0; h < households; h++) {
      const home  = household(random);
      const size  = random.int(1, 4);
      const names = [];
      const ids   = [];

      for (let m = 0; m < size; m++) {
        const who = person(random, home);
        names.push(who.name);
        const id = insert('directory', {
          name:    who.name,
          address: who.address, city: who.city, state: who.state, zip: who.zip,
          phone:   who.phone,
          cell:    random.chance(0.6) ? who.phone : '',
          email:   who.email,
          gender:  m === 0 ? 'male' : who.gender,
          // Sample people are all recorded as baptized members, so the sample
          // men are rostered for the worship jobs (lib/people.js).
          membership: 'member',
          notes:   MARK,
        }, who.name);
        ids.push(id);

        // The first two in a household are adults; anyone after is a child.
        if (m >= 2) {
          insert('person_work', { directory_id: id, student_level: 'k12', grade: String(random.int(1, 12)) }, who.name);
        } else if (random.chance(0.75)) {
          const [title, code, employer] = random.pick(JOBS);
          const status = random.next();
          insert('person_work', {
            directory_id: id, occupation_title: title, occupation_code: code,
            employer: status < 0.7 ? employer : '',
            retired: status >= 0.7 && status < 0.85 ? 1 : 0,
            stay_at_home: status >= 0.85 ? 1 : 0,
          }, who.name);
        } else if (random.chance(0.3)) {
          const [title, code] = random.pick(MAJORS);
          insert('person_work', { directory_id: id, student_level: 'college', major_title: title, major_code: code }, who.name);
        }
      }

      // Every other household gave the adults' birthdays and, for a couple,
      // their anniversary on the profile (lib/personDates.js). Worked out from
      // the household rather than drawn, so the rest of the sample data comes
      // out the same as before these were added.
      if (h % 2 === 0) {
        const adults = ids.slice(0, 2);
        const wedding = { month: (h % 12) + 1, day: (h % 27) + 1, year: 1975 + (h % 40) };
        adults.forEach((id, i) => {
          insert('person_dates', {
            directory_id: id,
            birth_month: ((h + i * 5) % 12) + 1,
            birth_day:   ((h * 3 + i * 11) % 28) + 1,
            birth_year:  wedding.year - 22 - i * 2,
            ...(adults.length === 2
              ? { anniversary_month: wedding.month, anniversary_day: wedding.day, anniversary_year: wedding.year }
              : {}),
          }, names[i]);
        });
        // The couple is linked, so they keep the one anniversary (lib/spouses.js).
        if (adults.length === 2) {
          insert('spouses', { directory_id: adults[0], spouse_id: adults[1] }, names[0]);
          insert('spouses', { directory_id: adults[1], spouse_id: adults[0] }, names[1]);
        }
      }

      // A couple gets an anniversary; everybody gets a birthday.
      if (size >= 2 && random.chance(0.7)) {
        const monthNum = random.int(1, 12);
        const day      = random.int(1, 28);
        insert('anniversaries', {
          month: months[monthNum - 1],
          date:  `${monthNum}/${day}`,
          names: `${names[0]} & ${names[1]}`,
          month_num: monthNum,
          day,
          // Worked out from the date rather than drawn, so the rest of the
          // sample data comes out the same as before the year was added.
          year: 1972 + ((monthNum * 7 + day * 3) % 46),
        }, `${names[0]} & ${names[1]}`);
      }
    }
  },
};
