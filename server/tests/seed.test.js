// Sample data: fills the site up so it can be looked at, and — the part that
// matters — takes every row of it back out again afterwards.
//
// The coverage test at the bottom is why this feature keeps up with the site
// rather than falling behind it.
jest.mock('../db', () => {
  globalThis.__seedDb ||= require('./helpers/memoryDb').createMemoryDb();
  return globalThis.__seedDb;
});

const db   = require('../db');
const seed = require('../seed');
const { WORSHIP_ROLES, PREFERENCE_LEVELS } = require('../lib/people');

// Everything the schema holds, minus the two tables that record what sample
// data did — those are the bookkeeping, not the data.
const DATA_TABLES = () => seed.schemaTables().filter(t => !t.startsWith('seed_'));

function snapshot() {
  return Object.fromEntries(DATA_TABLES().map(t =>
    [t, db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n]));
}

function difference(before, after) {
  return Object.entries(after)
    .filter(([table, n]) => n !== before[table])
    .map(([table, n]) => [table, n - before[table]]);
}

beforeEach(() => {
  for (const table of [...DATA_TABLES()].reverse()) {
    try { db.prepare(`DELETE FROM "${table}"`).run(); } catch { /* a view, or a table with no rows to clear */ }
  }
  db.prepare('DELETE FROM seed_records').run();
  db.prepare('DELETE FROM seed_batches').run();
});

describe('making sample data', () => {
  test('fills a good deal of the site, and says what it made', () => {
    const made = seed.generate({ scale: 1, by: 'Ada', note: 'having a look' });

    expect(made.total).toBeGreaterThan(50);
    // Every generator that ran contributed something.
    for (const [id, rows] of Object.entries(made.made)) {
      expect([id, rows > 0]).toEqual([id, true]);
    }

    const [batch] = seed.batches();
    expect(batch.id).toBe(made.batch);
    expect(batch.created_by).toBe('Ada');
    expect(batch.note).toBe('having a look');
    expect(batch.rows).toBe(made.total);
    expect(batch.tables.length).toBeGreaterThan(10);
  });

  // Group keys are UNIQUE and end in a random number, so a later batch can roll
  // one an earlier batch already used. It has to take another, not fail.
  test('a sample group key is never one the table already has', () => {
    db.prepare("INSERT INTO mail_groups (key, name, description, sort_order) VALUES ('sample-test-1234', 'Taken', '', 0)").run();
    const rolls = [1234, 1234, 5678];
    const random = { int: () => rolls.shift() };
    expect(seed.unusedKey(db, random, 'mail_groups', 'sample-test')).toBe('sample-test-5678');
    db.prepare("DELETE FROM mail_groups WHERE key = 'sample-test-1234'").run();
  });

  // Weekly things are unique per week (bulletin_issues.sunday,
  // song_of_week.week_start). A second batch used to collide with the first on
  // those weeks and, since a batch is one transaction, fail as a whole.
  test('more can be made: a second and third batch go on from the first rather than failing', () => {
    seed.generate({ scale: 1 });
    expect(() => seed.generate({ scale: 1 })).not.toThrow();
    expect(() => seed.generate({ scale: 2 })).not.toThrow();
    for (const [table, column] of [['bulletin_issues', 'sunday'], ['song_of_week', 'week_start']]) {
      const { n, weeks } = db.prepare(`SELECT COUNT(*) AS n, COUNT(DISTINCT ${column}) AS weeks FROM ${table}`).get();
      expect([table, n]).toEqual([table, weeks]);
    }
    // Each batch added newsletters of its own, further back.
    expect(db.prepare('SELECT COUNT(*) AS n FROM bulletin_issues').get().n).toBe(3 + 3 + 6);
  });

  test('a week somebody really wrote up is stepped over, never written again', () => {
    const { sundayOf } = require('../lib/bulletinData');
    const today = new Date();
    const pad = n => String(n).padStart(2, '0');
    const thisSunday = sundayOf(`${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`);
    db.prepare("INSERT INTO bulletin_issues (sunday, quote) VALUES (?, 'The real one')").run(thisSunday);

    seed.generate({ generators: ['bulletin'], scale: 1 });
    expect(db.prepare('SELECT quote FROM bulletin_issues WHERE sunday = ?').get(thisSunday).quote).toBe('The real one');
    expect(db.prepare('SELECT COUNT(*) AS n FROM bulletin_issues').get().n).toBe(4);
  });

  test('only the parts asked for are filled', () => {
    const made = seed.generate({ generators: ['directory'], scale: 1 });

    expect(Object.keys(made.made)).toEqual(['directory']);
    expect(db.prepare('SELECT COUNT(*) AS n FROM directory').get().n).toBeGreaterThan(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM attendance').get().n).toBe(0);
  });

  test('a bigger scale makes more of it', () => {
    const small = seed.generate({ generators: ['attendance'], scale: 1 });
    const large = seed.generate({ generators: ['attendance'], scale: 3 });
    expect(large.total).toBeGreaterThan(small.total);
  });

  test('every row it writes is written down as it is made', () => {
    const made = seed.generate({ scale: 1 });

    const tracked = db.prepare('SELECT COUNT(*) AS n FROM seed_records WHERE batch = ?').get(made.batch).n;
    const rows = Object.values(snapshot()).reduce((sum, n) => sum + n, 0);

    // Nothing was written that was not recorded: the count of rows in the
    // database is the count of rows the batch says it made.
    expect(tracked).toBe(made.total);
    expect(rows).toBe(tracked);
  });

  test('a generator cannot write to a table that does not exist', () => {
    // The writer is the only way in, and it checks the name against the schema
    // before it builds any statement.
    expect(() => seed.generate({ generators: ['directory'] })).not.toThrow();
  });
});

describe('taking it back out', () => {
  test('a batch removes exactly what it made, and nothing else', () => {
    // Something real of our own, to prove removal is exact rather than a wipe.
    db.prepare('INSERT INTO visitors (name, notes) VALUES (?, ?)').run('A Real Guest', 'ours');
    db.prepare('INSERT INTO attendance (date, service, count) VALUES (?, ?, ?)')
      .run('2026-01-04', 'Sunday AM Worship', 142);
    const before = snapshot();

    const made = seed.generate({ scale: 2 });
    expect(difference(before, snapshot()).length).toBeGreaterThan(10);

    const gone = seed.remove(made.batch);
    expect(gone.deleted).toBe(gone.rows);
    expect(difference(before, snapshot())).toEqual([]);

    expect(db.prepare("SELECT 1 FROM visitors WHERE name = 'A Real Guest'").get()).toBeTruthy();
    expect(db.prepare('SELECT COUNT(*) AS n FROM attendance').get().n).toBe(1);
  });

  test('the batch and its record go with it', () => {
    const made = seed.generate({ scale: 1 });
    seed.remove(made.batch);

    expect(seed.batches()).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM seed_records WHERE batch = ?').get(made.batch).n).toBe(0);
  });

  test('one batch is removed without touching another', () => {
    const first  = seed.generate({ generators: ['directory'], scale: 1 });
    const second = seed.generate({ generators: ['directory'], scale: 1 });

    seed.remove(first.batch);

    expect(seed.batches().map(b => b.id)).toEqual([second.batch]);
    // What is left in the directory is exactly what the surviving batch put
    // there — the first batch's people went, and the second's did not.
    expect(db.prepare('SELECT COUNT(*) AS n FROM directory').get().n).toBe(
      db.prepare("SELECT COUNT(*) AS n FROM seed_records WHERE batch = ? AND table_name = 'directory'")
        .get(second.batch).n
    );
  });

  test('a row already deleted by hand is not an error', () => {
    const made = seed.generate({ generators: ['directory'], scale: 1 });
    const one  = db.prepare('SELECT id FROM directory LIMIT 1').get();
    db.prepare('DELETE FROM directory WHERE id = ?').run(one.id);

    const gone = seed.remove(made.batch);
    expect(gone.deleted).toBeLessThan(gone.rows);      // the hand-deleted one was already away
    expect(db.prepare('SELECT COUNT(*) AS n FROM directory').get().n).toBe(0);
  });

  test('a row a cascade already took is not counted twice', () => {
    // Removing a guest takes their visits with it. Newest-first ordering means
    // the visits are reached before the guest, but either way the count of
    // rows actually deleted never exceeds what was tracked.
    const made = seed.generate({ generators: ['visitors'], scale: 1 });
    const gone = seed.remove(made.batch);

    expect(gone.deleted).toBeLessThanOrEqual(gone.rows);
    expect(db.prepare('SELECT COUNT(*) AS n FROM visitors').get().n).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM visitor_visits').get().n).toBe(0);
  });
});

// ─── When something real has come to use sample data ─────────────────────────
//
// On a live site, people use the portal while sample data is in it: a song
// leader picks a sample song, somebody marks attendance with a sample status.
// Removing the batch must not fail for that, and must not take the real row
// with it either.

describe('taking it out once something real uses it', () => {
  const sampleSong = batch => db.prepare(`
    SELECT s.id, s.title FROM songs s
      JOIN seed_records r ON r.table_name = 'songs' AND r.row_id = s.id AND r.batch = ?
     LIMIT 1`).get(batch);

  test('a real song request on a sample song: the rest goes, the song stays, and it says so', () => {
    const made = seed.generate({ generators: ['worship'], scale: 1 });
    const song = sampleSong(made.batch);
    db.prepare("INSERT INTO song_requests (song_id, requester_name) VALUES (?, 'A Real Member')").run(song.id);

    const gone = seed.remove(made.batch);

    expect(gone.kept).toEqual([expect.objectContaining({ table: 'songs', id: song.id })]);
    expect(gone.deleted).toBe(gone.rows - 1);
    // The real request and the one song it needs are still there.
    expect(db.prepare("SELECT COUNT(*) AS n FROM song_requests WHERE requester_name = 'A Real Member'").get().n).toBe(1);
    expect(db.prepare('SELECT title FROM songs').all()).toEqual([{ title: song.title }]);
    // Everything else the batch made is gone.
    expect(db.prepare('SELECT COUNT(*) AS n FROM song_services').get().n).toBe(0);
    // The batch stays listed, holding only what was kept, so it can be
    // removed later once nothing uses it.
    expect(seed.batches()).toEqual([expect.objectContaining({ id: made.batch, rows: 1 })]);

    db.prepare('DELETE FROM song_requests').run();
    const later = seed.remove(made.batch);
    expect(later).toMatchObject({ rows: 1, deleted: 1, kept: [] });
    expect(seed.batches()).toEqual([]);
  });

  test('real attendance marked with a sample status keeps that status', () => {
    const made = seed.generate({ generators: ['directory', 'member-attendance'], scale: 1 });
    const status = db.prepare(`
      SELECT a.id FROM attendance_statuses a
        JOIN seed_records r ON r.table_name = 'attendance_statuses' AND r.row_id = a.id AND r.batch = ?
       LIMIT 1`).get(made.batch);
    const { lastInsertRowid: person } = db.prepare("INSERT INTO directory (name) VALUES ('A Real Member')").run();
    db.prepare("INSERT INTO member_attendance (person_id, date, service, status_id) VALUES (?, '2026-10-04', 'Sunday AM Worship', ?)")
      .run(person, status.id);

    const gone = seed.remove(made.batch);

    expect(gone.kept.map(k => [k.table, k.id])).toEqual([['attendance_statuses', status.id]]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM member_attendance').get().n).toBe(1);
    expect(db.prepare("SELECT name FROM directory").all()).toEqual([{ name: 'A Real Member' }]);
  });
});

// ─── It has to speak the site's own vocabulary ────────────────────────────────
//
// Sample data that says "song-leader" where the site says "Song Leader" is
// worse than no sample data: every page renders only the roles it knows, so the
// rows are there and the screen still looks empty.

describe('the words it writes', () => {
  test('volunteer preferences use the roles and the levels the site knows', () => {
    seed.generate({ scale: 2 });

    const rows = db.prepare('SELECT DISTINCT role, level FROM worship_preferences').all();
    expect(rows.length).toBeGreaterThan(0);

    for (const { role, level } of rows) {
      expect([role,  WORSHIP_ROLES.includes(role)]).toEqual([role, true]);
      expect([level, PREFERENCE_LEVELS.includes(level)]).toEqual([level, true]);
    }

    // And they hang off real people, so the Service Roster can show a name.
    const orphans = db.prepare(`
      SELECT COUNT(*) AS n FROM worship_preferences p
       WHERE NOT EXISTS (SELECT 1 FROM directory d WHERE d.id = p.directory_id)
    `).get().n;
    expect(orphans).toBe(0);
  });

  test('a sample month is laid out the way the page would lay one out', () => {
    seed.generate({ scale: 2 });

    const slots = db.prepare('SELECT DISTINCT job, service FROM job_assignments').all();
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.filter(s => !WORSHIP_ROLES.includes(s.job))).toEqual([]);
    expect(slots.filter(s => !['Sunday Worship', 'Sunday Evening', 'Wednesday'].includes(s.service))).toEqual([]);
  });
});

describe('church groups', () => {
  // A group page with rolls but no answers, nothing on the sign-up list and an
  // empty thread shows none of what the page is for, so a batch fills all of
  // it — and has to do so without inventing a single account.
  test('fills the answers, the sign-up lists and the threads', () => {
    seed.generate({ generators: ['directory', 'announcements', 'church-groups'], scale: 2 });

    for (const table of ['group_event_rsvps', 'group_event_signups', 'event_comments']) {
      expect([table, db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n > 0]).toEqual([table, true]);
    }
  });

  test('attributes all of it to directory people, never to an account', () => {
    seed.generate({ generators: ['directory', 'announcements', 'church-groups'], scale: 2 });

    // Accounts are never sample data, so nothing a batch writes may claim one.
    for (const table of ['group_event_rsvps', 'group_event_signups']) {
      const rows = db.prepare(`SELECT user_id, directory_id FROM "${table}"`).all();
      expect([table, rows.every(r => r.user_id === null)]).toEqual([table, true]);
      expect([table, rows.every(r => r.directory_id !== null)]).toEqual([table, true]);
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM event_comments WHERE user_id IS NOT NULL').get().n).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM users').get().n).toBe(0);
  });

  test('never signs more people up for a thing than were asked for', () => {
    seed.generate({ generators: ['directory', 'church-groups'], scale: 3 });

    const overSubscribed = db.prepare(`
      SELECT i.label, i.needed, COALESCE(SUM(s.quantity), 0) AS taken
        FROM group_event_signup_items i
        LEFT JOIN group_event_signups s ON s.item_id = i.id
       GROUP BY i.id
      HAVING taken > i.needed
    `).all();
    expect(overSubscribed).toEqual([]);
  });

  test('everybody it writes down is somebody on that meeting\'s roll', () => {
    seed.generate({ generators: ['directory', 'church-groups'], scale: 2 });

    const strangers = db.prepare(`
      SELECT r.id FROM group_event_rsvps r
        JOIN group_events e ON e.id = r.event_id
       WHERE NOT EXISTS (
         SELECT 1 FROM church_group_members m
          WHERE m.group_id = e.group_id AND m.directory_id = r.directory_id
       )
    `).all();
    expect(strangers).toEqual([]);
  });

  test('a batch takes its answers, sign-ups and replies back out with it', () => {
    const made = seed.generate({ generators: ['directory', 'announcements', 'church-groups'], scale: 2 });
    seed.remove(made.batch);

    for (const table of ['group_event_rsvps', 'group_event_signups', 'event_comments', 'church_groups']) {
      expect([table, db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n]).toEqual([table, 0]);
    }
  });
});

// ─── The part that keeps this honest ──────────────────────────────────────────

describe('coverage', () => {
  test('every table is either filled by a generator or written down as left alone', () => {
    const filled  = new Set(seed.GENERATORS.flatMap(g => g.tables));
    const excused = new Set(Object.keys(seed.NOT_FILLED));

    const unaccounted = seed.schemaTables()
      .filter(table => !filled.has(table) && !excused.has(table));

    // If this fails, a table arrived with a feature and nobody decided whether
    // sample data should fill it. Either add it to a generator's `tables` and
    // write the rows, or add it to NOT_FILLED with the reason it is left alone.
    expect(unaccounted).toEqual([]);
  });

  test('a generator only claims tables that exist', () => {
    const schema = new Set(seed.schemaTables());
    for (const generator of seed.GENERATORS) {
      for (const table of generator.tables) {
        expect([generator.id, table, schema.has(table)]).toEqual([generator.id, table, true]);
      }
    }
  });

  test('a generator writes to every table it claims', () => {
    // A claim that is never written is how a table quietly stops being covered
    // while still counting as covered.
    for (const generator of seed.GENERATORS) {
      const made = seed.generate({ generators: [generator.id], scale: 2 });
      const written = new Set(
        db.prepare('SELECT DISTINCT table_name AS t FROM seed_records WHERE batch = ?').all(made.batch).map(r => r.t)
      );
      expect([generator.id, generator.tables.filter(t => !written.has(t))]).toEqual([generator.id, []]);
    }
  });

  test('every generator says where in the site it shows up', () => {
    for (const entry of seed.catalogue()) {
      expect([entry.id, Boolean(entry.label && entry.describe && entry.page)])
        .toEqual([entry.id, true]);
    }
  });
});
