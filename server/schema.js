// The complete SQLite schema for the dashboard, in one place.
//
// server/db.js applies it to the real data file; server/tests/helpers/memoryDb.js
// applies it to a throwaway :memory: database. Keeping both on this one module
// means a table added for a feature is present in its tests without anyone
// having to remember to copy it across.

function initSchema(db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS question_sets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    passage    TEXT    NOT NULL,
    grade      TEXT    NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS questions (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    set_id   INTEGER NOT NULL REFERENCES question_sets(id) ON DELETE CASCADE,
    question TEXT    NOT NULL,
    answer   TEXT    NOT NULL,
    type     TEXT    NOT NULL,
    hint     TEXT    NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS announcements (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    type       TEXT    NOT NULL DEFAULT 'announcement',
    title      TEXT    NOT NULL,
    body       TEXT    NOT NULL DEFAULT '',
    event_date TEXT,
    event_time TEXT,
    location   TEXT,
    priority   TEXT    NOT NULL DEFAULT 'normal',
    active     INTEGER NOT NULL DEFAULT 1,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS lesson_plans (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    title      TEXT    NOT NULL,
    passage    TEXT    NOT NULL,
    grade      TEXT    NOT NULL,
    duration   INTEGER NOT NULL,
    focuses    TEXT    NOT NULL DEFAULT '',
    plan_json  TEXT    NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS custom_game_questions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    type       TEXT    NOT NULL,
    question   TEXT    NOT NULL,
    options    TEXT,
    answer     TEXT    NOT NULL,
    hint       TEXT    NOT NULL DEFAULT '',
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- ── Bible quiz, single player ─────────────────────────────────────────────
  -- A game is a set of questions from the bank (lib/bibleQuiz), dealt when it
  -- starts and answered in order; every answer is kept, and the members'
  -- leaderboard is the sum of them. A game left unfinished still counts what
  -- was answered, so quitting a bad run gains nothing.
  CREATE TABLE IF NOT EXISTS bible_quiz_games (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    difficulty   TEXT    NOT NULL DEFAULT 'mixed',
    sections     TEXT    NOT NULL DEFAULT '[]',
    question_ids TEXT    NOT NULL,
    position     INTEGER NOT NULL DEFAULT 0,
    score        INTEGER NOT NULL DEFAULT 0,
    correct      INTEGER NOT NULL DEFAULT 0,
    streak       INTEGER NOT NULL DEFAULT 0,
    best_streak  INTEGER NOT NULL DEFAULT 0,
    started_at   TEXT    NOT NULL DEFAULT (datetime('now')),
    finished_at  TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_bible_quiz_games_user ON bible_quiz_games(user_id);

  CREATE TABLE IF NOT EXISTS bible_quiz_answers (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id     INTEGER NOT NULL REFERENCES bible_quiz_games(id) ON DELETE CASCADE,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    question_id TEXT    NOT NULL,
    given       TEXT    NOT NULL DEFAULT '',
    correct     INTEGER NOT NULL DEFAULT 0,
    points      INTEGER NOT NULL DEFAULT 0,
    answered_on TEXT    NOT NULL,
    answered_at TEXT    NOT NULL DEFAULT (datetime('now')),
    UNIQUE(game_id, question_id)
  );
  CREATE INDEX IF NOT EXISTS idx_bible_quiz_answers_user ON bible_quiz_answers(user_id);

  -- A member saying a question looks wrong: the answer key, their own answer
  -- that should have counted, or the wording. The Bible Quiz Keeper decides:
  -- credit the answer (to everybody who gave it), take the question out of
  -- play, or mark the flag fixed or dismissed (lib/bibleQuiz/review.js).
  CREATE TABLE IF NOT EXISTS bible_quiz_flags (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    question_id     TEXT    NOT NULL,
    user_id         INTEGER REFERENCES users(id) ON DELETE SET NULL,
    user_name       TEXT    NOT NULL DEFAULT '',
    answer_id       INTEGER REFERENCES bible_quiz_answers(id) ON DELETE SET NULL,
    given           TEXT    NOT NULL DEFAULT '',
    source          TEXT    NOT NULL DEFAULT 'solo',
    reason          TEXT    NOT NULL,
    note            TEXT    NOT NULL DEFAULT '',
    status          TEXT    NOT NULL DEFAULT 'open',
    response        TEXT    NOT NULL DEFAULT '',
    credited        INTEGER NOT NULL DEFAULT 0,
    decided_by_name TEXT    NOT NULL DEFAULT '',
    created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
    decided_at      TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_bible_quiz_flags_status ON bible_quiz_flags(status);

  -- More answers that count for a short-answer question, added when the
  -- keeper credits one; and questions taken out of play until they are fixed.
  CREATE TABLE IF NOT EXISTS bible_quiz_accepts (
    question_id   TEXT NOT NULL,
    answer        TEXT NOT NULL,
    normalized    TEXT NOT NULL,
    added_by_name TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (question_id, normalized)
  );

  CREATE TABLE IF NOT EXISTS bible_quiz_retired (
    question_id     TEXT PRIMARY KEY,
    reason          TEXT NOT NULL DEFAULT '',
    retired_by_name TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS users (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    provider    TEXT    NOT NULL,
    provider_id TEXT    NOT NULL,
    email       TEXT,
    name        TEXT    NOT NULL,
    photo       TEXT,
    role        TEXT    NOT NULL DEFAULT 'pending',
    created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    last_login  TEXT,
    UNIQUE(provider, provider_id)
  );

  -- Signed-in sessions (server/lib/sessionStore.js), kept here rather than in
  -- server memory so a restart or a deploy does not sign everybody out.
  -- sess is express-session's JSON; expires_at is milliseconds since the epoch.
  CREATE TABLE IF NOT EXISTS sessions (
    sid        TEXT    PRIMARY KEY,
    sess       TEXT    NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

  CREATE INDEX IF NOT EXISTS idx_questions_set  ON questions(set_id);
  CREATE INDEX IF NOT EXISTS idx_sets_grade     ON question_sets(grade);

  CREATE TABLE IF NOT EXISTS songs (
    id      INTEGER PRIMARY KEY,
    title   TEXT    NOT NULL,
    hymnal  TEXT    NOT NULL DEFAULT '',
    number  TEXT    NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS song_services (
    id      INTEGER PRIMARY KEY,
    date    TEXT    NOT NULL,
    service TEXT    NOT NULL,
    leader  TEXT    NOT NULL
  );

  CREATE TABLE IF NOT EXISTS service_songs (
    service_id INTEGER NOT NULL REFERENCES song_services(id) ON DELETE CASCADE,
    song_id    INTEGER NOT NULL REFERENCES songs(id),
    position   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (service_id, song_id)
  );

  CREATE TABLE IF NOT EXISTS song_of_week (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    song_id    INTEGER NOT NULL REFERENCES songs(id),
    week_start TEXT    NOT NULL UNIQUE,
    notes      TEXT    NOT NULL DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS idx_service_songs_song ON service_songs(song_id);
  CREATE INDEX IF NOT EXISTS idx_song_services_date ON song_services(date);

  -- ── Scraped / editable congregation data ────────────────────────────────────

  CREATE TABLE IF NOT EXISTS attendance (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    date    TEXT    NOT NULL,
    service TEXT    NOT NULL DEFAULT '',
    count   INTEGER NOT NULL DEFAULT 0
  );

  -- One total per week, the same shape as attendance rather than a per-giver
  -- ledger — nobody's individual giving is tracked here. Historical weeks come
  -- from the old church-management site's CSV export (a week already on file
  -- is never overwritten by an import — see routes/contributions.js); each new
  -- week is typed in by whoever holds the contributions area.
  CREATE TABLE IF NOT EXISTS contributions (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    date    TEXT    NOT NULL,
    amount  REAL    NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sermons (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    date    TEXT    NOT NULL,
    title   TEXT    NOT NULL DEFAULT '',
    speaker TEXT    NOT NULL DEFAULT '',
    type    TEXT    NOT NULL DEFAULT '',
    series  TEXT    NOT NULL DEFAULT '',
    service TEXT    NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS job_assignments (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    month   TEXT    NOT NULL DEFAULT '',
    date    TEXT    NOT NULL DEFAULT '',
    service TEXT    NOT NULL DEFAULT '',
    job     TEXT    NOT NULL DEFAULT '',
    name    TEXT    NOT NULL DEFAULT ''
  );

  -- The jobs each service needs on the Serving Schedule, as the schedule keeper
  -- has set them: a regular roster ("Sunday Worship") or a special service by
  -- its own name ("Gospel Meeting"). A service with no row uses the defaults
  -- in server/workflows/scheduling.js. jobs is a JSON list, in order.
  CREATE TABLE IF NOT EXISTS service_jobs (
    service    TEXT    PRIMARY KEY,
    jobs       TEXT    NOT NULL DEFAULT '[]',
    updated_by TEXT    NOT NULL DEFAULT '',
    updated_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS visitors (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT    NOT NULL
  );

  CREATE TABLE IF NOT EXISTS visitor_visits (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    visitor_id INTEGER NOT NULL REFERENCES visitors(id) ON DELETE CASCADE,
    date       TEXT    NOT NULL DEFAULT '',
    service    TEXT    NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS anniversaries (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    month     TEXT    NOT NULL DEFAULT '',
    date      TEXT    NOT NULL DEFAULT '',
    names     TEXT    NOT NULL DEFAULT '',
    month_num INTEGER NOT NULL DEFAULT 0,
    day       INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS deacons (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT    NOT NULL
  );

  CREATE TABLE IF NOT EXISTS deacon_duties (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    deacon_id INTEGER NOT NULL REFERENCES deacons(id) ON DELETE CASCADE,
    duty      TEXT    NOT NULL,
    position  INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS bulletins (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    url   TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS scraped_meta (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    last_updated  TEXT    NOT NULL DEFAULT '',
    last_warnings TEXT    NOT NULL DEFAULT '[]'
  );

  CREATE INDEX IF NOT EXISTS idx_attendance_date        ON attendance(date);
  CREATE INDEX IF NOT EXISTS idx_sermons_date           ON sermons(date);
  CREATE INDEX IF NOT EXISTS idx_job_assignments_month  ON job_assignments(month);
  CREATE INDEX IF NOT EXISTS idx_visitor_visits_visitor ON visitor_visits(visitor_id);

  CREATE TABLE IF NOT EXISTS directory (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL DEFAULT '',
    address       TEXT NOT NULL DEFAULT '',
    city          TEXT NOT NULL DEFAULT '',
    state         TEXT NOT NULL DEFAULT '',
    zip           TEXT NOT NULL DEFAULT '',
    phone         TEXT NOT NULL DEFAULT '',
    cell          TEXT NOT NULL DEFAULT '',
    email         TEXT NOT NULL DEFAULT '',
    notes         TEXT NOT NULL DEFAULT '',
    -- JSON array of field names a person or admin edited by hand. The scraper
    -- refuses to overwrite these, so local corrections survive every re-sync.
    edited_fields TEXT NOT NULL DEFAULT '[]'
  );
  CREATE INDEX IF NOT EXISTS idx_directory_name ON directory(name);

  -- ── Worship role preferences ────────────────────────────────────────────────
  -- One row per person per role they have an opinion about. Absent means
  -- "no preference given".

  CREATE TABLE IF NOT EXISTS worship_preferences (
    directory_id INTEGER NOT NULL REFERENCES directory(id) ON DELETE CASCADE,
    role         TEXT    NOT NULL,
    level        TEXT    NOT NULL DEFAULT 'willing',
    updated_at   TEXT    NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (directory_id, role)
  );

  CREATE TABLE IF NOT EXISTS worship_profile (
    directory_id INTEGER PRIMARY KEY REFERENCES directory(id) ON DELETE CASCADE,
    notes        TEXT    NOT NULL DEFAULT '',
    updated_at   TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  -- ── Workflows ───────────────────────────────────────────────────────────────
  -- Definitions live in code (server/workflows/definitions); only running
  -- instances and their history are stored here.

  CREATE TABLE IF NOT EXISTS workflow_instances (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    definition_id TEXT    NOT NULL,
    title         TEXT    NOT NULL DEFAULT '',
    status        TEXT    NOT NULL DEFAULT 'active',   -- active | completed | cancelled
    step_id       TEXT    NOT NULL DEFAULT '',         -- '' once finished
    outcome       TEXT    NOT NULL DEFAULT '',         -- terminal outcome id
    data          TEXT    NOT NULL DEFAULT '{}',       -- JSON captured at start, plus anything steps add
    created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT    NOT NULL DEFAULT (datetime('now')),
    completed_at  TEXT
  );

  -- One row per thing somebody has to do. A task is aimed either at a named
  -- person or at anyone holding a role.
  CREATE TABLE IF NOT EXISTS workflow_tasks (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    instance_id      INTEGER NOT NULL REFERENCES workflow_instances(id) ON DELETE CASCADE,
    step_id          TEXT    NOT NULL,
    assignee_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    assignee_role    TEXT    NOT NULL DEFAULT '',
    status           TEXT    NOT NULL DEFAULT 'pending', -- pending | done | cancelled
    action           TEXT    NOT NULL DEFAULT '',
    note             TEXT    NOT NULL DEFAULT '',
    created_at       TEXT    NOT NULL DEFAULT (datetime('now')),
    completed_at     TEXT,
    completed_by     INTEGER REFERENCES users(id) ON DELETE SET NULL
  );

  -- Append-only audit trail: who did what, and when.
  CREATE TABLE IF NOT EXISTS workflow_events (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    instance_id   INTEGER NOT NULL REFERENCES workflow_instances(id) ON DELETE CASCADE,
    step_id       TEXT    NOT NULL DEFAULT '',
    action        TEXT    NOT NULL DEFAULT '',
    summary       TEXT    NOT NULL DEFAULT '',
    note          TEXT    NOT NULL DEFAULT '',
    actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- Who may see an instance. Membership is earned by starting it, being
  -- assigned a task on it, or acting on it — and is never revoked, so the
  -- history stays readable to the people who took part.
  CREATE TABLE IF NOT EXISTS workflow_participants (
    instance_id INTEGER NOT NULL REFERENCES workflow_instances(id) ON DELETE CASCADE,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_at    TEXT    NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (instance_id, user_id)
  );

  CREATE INDEX IF NOT EXISTS idx_wf_tasks_instance ON workflow_tasks(instance_id);
  CREATE INDEX IF NOT EXISTS idx_wf_tasks_assignee ON workflow_tasks(assignee_user_id, status);
  CREATE INDEX IF NOT EXISTS idx_wf_tasks_role     ON workflow_tasks(assignee_role, status);
  CREATE INDEX IF NOT EXISTS idx_wf_events_inst    ON workflow_events(instance_id);
  CREATE INDEX IF NOT EXISTS idx_wf_inst_status    ON workflow_instances(status);
  -- ── Mail ────────────────────────────────────────────────────────────────────
  -- Distribution groups are lists this app sends to. They are not mailboxes:
  -- an address people can write *to* (elders@…) has to exist at the mail
  -- provider, which is outside this application.

  CREATE TABLE IF NOT EXISTS mail_groups (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    key         TEXT    NOT NULL UNIQUE,      -- 'elders', 'group-3'
    name        TEXT    NOT NULL,
    description TEXT    NOT NULL DEFAULT '',
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- A member is either a directory person (so the address follows the
  -- directory as it is corrected) or a plain address for somebody not in it.
  CREATE TABLE IF NOT EXISTS mail_group_members (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id     INTEGER NOT NULL REFERENCES mail_groups(id) ON DELETE CASCADE,
    directory_id INTEGER REFERENCES directory(id) ON DELETE CASCADE,
    email        TEXT    NOT NULL DEFAULT '',
    added_at     TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- Every message is queued here first and sent from the queue, so a slow or
  -- unavailable mail server never blocks the request that caused it, and
  -- there is a record of what the site tried to send.
  CREATE TABLE IF NOT EXISTS mail_outbox (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    to_email     TEXT    NOT NULL,
    to_name      TEXT    NOT NULL DEFAULT '',
    intended_for TEXT    NOT NULL DEFAULT '',  -- who it would go to but for the test redirect
    subject      TEXT    NOT NULL,
    body         TEXT    NOT NULL DEFAULT '',
    context      TEXT    NOT NULL DEFAULT '',  -- e.g. 'workflow:12'
    status       TEXT    NOT NULL DEFAULT 'pending',  -- pending | sending | sent | failed
    attempts     INTEGER NOT NULL DEFAULT 0,
    error        TEXT    NOT NULL DEFAULT '',
    created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
    sent_at      TEXT
  );

  -- ── Service types ───────────────────────────────────────────────────────────
  -- The services the congregation meets for, as a list an admin keeps rather
  -- than free text typed afresh on every attendance record. Attendance points
  -- at one of these by name, so renaming one here is a rename everywhere it is
  -- offered; the records already written keep the name they were saved with.

  CREATE TABLE IF NOT EXISTS service_types (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL UNIQUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    -- Retired rather than deleted: a service the church no longer holds should
    -- stop being offered without erasing the attendance recorded under it.
    active     INTEGER NOT NULL DEFAULT 1,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- ── Areas of responsibility ─────────────────────────────────────────────────
  -- One row per area an account looks after. Admins are never listed here:
  -- their access comes from the role, so demoting one leaves nothing behind.
  -- See server/lib/areas.js for the catalogue.

  CREATE TABLE IF NOT EXISTS user_areas (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    area       TEXT    NOT NULL,
    granted_at TEXT    NOT NULL DEFAULT (datetime('now')),
    granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    PRIMARY KEY (user_id, area)
  );

  CREATE INDEX IF NOT EXISTS idx_user_areas_area ON user_areas(area);

  -- ── Sample data ─────────────────────────────────────────────────────────────
  -- Filling the site up to look at it is easy; getting the filling back out
  -- afterwards is the hard part, and guessing at which rows were made up is how
  -- somebody's real record gets deleted. So every row sample data creates is
  -- written down here as it is made: which table, which id, and what it was.
  -- Removing a batch is then reading this back, not recognising anything.

  CREATE TABLE IF NOT EXISTS seed_batches (
    id          TEXT    PRIMARY KEY,           -- 'sample-2026-09-17-4f21'
    created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    created_by  TEXT    NOT NULL DEFAULT '',   -- the admin who asked for it
    note        TEXT    NOT NULL DEFAULT '',   -- what it was made for
    generators  TEXT    NOT NULL DEFAULT '[]', -- which parts of the site it filled
    scale       INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS seed_records (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    batch      TEXT    NOT NULL REFERENCES seed_batches(id) ON DELETE CASCADE,
    table_name TEXT    NOT NULL,
    row_id     INTEGER NOT NULL,
    label      TEXT    NOT NULL DEFAULT '',    -- how the row read when it was made
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_seed_records_batch ON seed_records(batch);
  CREATE INDEX IF NOT EXISTS idx_seed_records_row   ON seed_records(table_name, row_id);

  -- ── Action history ──────────────────────────────────────────────────────────
  -- Append-only: every create, edit and delete anybody makes through the
  -- portal, so an admin can answer "who changed this, and when?" without
  -- guessing. Never written to from the client — only by the routes that
  -- perform the change.

  CREATE TABLE IF NOT EXISTS action_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    user_name  TEXT    NOT NULL DEFAULT '',
    area       TEXT    NOT NULL DEFAULT '',
    action     TEXT    NOT NULL DEFAULT '',   -- create | update | delete | other
    entity     TEXT    NOT NULL DEFAULT '',   -- what kind of thing changed
    entity_id  TEXT    NOT NULL DEFAULT '',
    summary    TEXT    NOT NULL DEFAULT '',
    details    TEXT    NOT NULL DEFAULT '{}', -- JSON: before/after where useful
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_action_log_created ON action_log(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_action_log_area    ON action_log(area, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_action_log_user    ON action_log(user_id, created_at DESC);

  -- ── Elders ──────────────────────────────────────────────────────────────────
  -- Deacons come off the church website; the eldership is kept here by hand,
  -- by whoever holds the Elders & Deacons area.

  CREATE TABLE IF NOT EXISTS elders (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    name  TEXT    NOT NULL,
    phone TEXT    NOT NULL DEFAULT '',
    email TEXT    NOT NULL DEFAULT '',
    notes TEXT    NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS elder_duties (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    elder_id INTEGER NOT NULL REFERENCES elders(id) ON DELETE CASCADE,
    duty     TEXT    NOT NULL,
    position INTEGER NOT NULL DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_elder_duties_elder ON elder_duties(elder_id);

  -- ── Time away from the serving jobs ─────────────────────────────────────────
  -- A range of days somebody has blocked out: holidays, a hospital stay, a
  -- month with the grandchildren. Both ends are inclusive, and a single day is
  -- a range whose ends are the same date. Stored as YYYY-MM-DD so ranges sort
  -- and compare as plain strings.
  --
  -- The schedule reads these rather than the roster reading around them: the
  -- month builder never puts somebody down for a day they are away, and
  -- neither the man himself nor the schedule keeper can sign him up for one by
  -- accident.

  CREATE TABLE IF NOT EXISTS job_blackouts (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    directory_id INTEGER NOT NULL REFERENCES directory(id) ON DELETE CASCADE,
    starts_on    TEXT    NOT NULL,
    ends_on      TEXT    NOT NULL,
    reason       TEXT    NOT NULL DEFAULT '',
    created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at   TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_job_blackouts_person ON job_blackouts(directory_id, starts_on);

  CREATE INDEX IF NOT EXISTS idx_mail_members_group ON mail_group_members(group_id);
  CREATE INDEX IF NOT EXISTS idx_mail_outbox_status ON mail_outbox(status, id);

  -- ── The weekly newsletter ───────────────────────────────────────────────────
  -- One row per Sunday, holding only the half of the newsletter that no other
  -- page keeps: the prayer lists, the offering, the quote and who leads each
  -- fellowship group. Everything else it prints — the reminders, last week's
  -- attendance, the anniversaries, the elders and deacons, the distribution
  -- groups — is read from the tables that already own it at the moment the
  -- newsletter is built, so correcting an announcement corrects the newsletter
  -- too. See server/lib/bulletinData.js.
  --
  -- The prayer lists are stored as typed: one entry per line. They are a
  -- person's words rather than records to query, and a textarea is both what
  -- the screen offers and what reads back correctly a year later.

  CREATE TABLE IF NOT EXISTS bulletin_issues (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    sunday      TEXT    NOT NULL UNIQUE,        -- ISO date of the Sunday it is for
    quote       TEXT    NOT NULL DEFAULT '',
    quote_ref   TEXT    NOT NULL DEFAULT '',
    updates     TEXT    NOT NULL DEFAULT '',
    ongoing     TEXT    NOT NULL DEFAULT '',
    shut_ins    TEXT    NOT NULL DEFAULT '',
    pregnancies TEXT    NOT NULL DEFAULT '',
    evangelists TEXT    NOT NULL DEFAULT '',
    offering    TEXT    NOT NULL DEFAULT '',
    building    TEXT    NOT NULL DEFAULT '',
    -- JSON, keyed by the mail group's key: { "group-1": { leader, note } }.
    -- A map rather than a table because it is written and read whole, always
    -- alongside the rest of the issue.
    group_notes TEXT    NOT NULL DEFAULT '{}',
    created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_bulletin_issues_sunday ON bulletin_issues(sunday DESC);

  -- ── Church groups ───────────────────────────────────────────────────────────
  -- The small groups the congregation is divided into. Two vocabularies meet
  -- here, and they are deliberately kept apart:
  --
  --   · the Church Groups area — whoever looks after *every* group: making
  --     them, generating a whole set at once, and saying who leads each one.
  --     That is a grant on the account, in user_areas.
  --   · a part inside *one* group — leader, co-leader or host — which says
  --     nothing at all about any other group. That is the role column below.
  --
  -- Every group is tied to a distribution list in mail_groups, so "who is in
  -- my group" and "who gets my group's email" cannot drift apart: membership
  -- is kept here and mirrored there whenever it changes.

  CREATE TABLE IF NOT EXISTS church_groups (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    key           TEXT    NOT NULL UNIQUE,   -- 'group-3', and the mail_groups key too
    name          TEXT    NOT NULL,
    description   TEXT    NOT NULL DEFAULT '',
    meets         TEXT    NOT NULL DEFAULT '',  -- 'Second Sunday, 5pm'
    location      TEXT    NOT NULL DEFAULT '',
    -- The address people write *to*. It has to exist at the mail provider,
    -- which is outside this application — it is kept here so the page can show
    -- it and so a message to the group can be copied to the list itself.
    email         TEXT    NOT NULL DEFAULT '',
    mail_group_id INTEGER REFERENCES mail_groups(id) ON DELETE SET NULL,
    -- Retired rather than deleted: a group that stopped meeting should stop
    -- being offered without erasing the events it held.
    active        INTEGER NOT NULL DEFAULT 1,
    sort_order    INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- One row per person in a group, pointing at the directory so an address
  -- corrected there is corrected for the group and its mailing list at once.
  CREATE TABLE IF NOT EXISTS church_group_members (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id     INTEGER NOT NULL REFERENCES church_groups(id) ON DELETE CASCADE,
    directory_id INTEGER NOT NULL REFERENCES directory(id) ON DELETE CASCADE,
    role         TEXT    NOT NULL DEFAULT 'member',  -- leader | co-leader | host | member
    added_at     TEXT    NOT NULL DEFAULT (datetime('now')),
    added_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE(group_id, directory_id)
  );

  CREATE INDEX IF NOT EXISTS idx_church_group_members_group  ON church_group_members(group_id);
  CREATE INDEX IF NOT EXISTS idx_church_group_members_person ON church_group_members(directory_id);

  -- ── Group meetings ──────────────────────────────────────────────────────────
  -- A group's own gathering, written by its leader. Separate from the
  -- announcements table on purpose: that one is the congregation's board and
  -- anybody signed in can read all of it, whereas these belong to one group
  -- and carry replies, an RSVP and a sign-up list with them.

  CREATE TABLE IF NOT EXISTS group_events (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id       INTEGER NOT NULL REFERENCES church_groups(id) ON DELETE CASCADE,
    title          TEXT    NOT NULL,
    description    TEXT    NOT NULL DEFAULT '',
    event_date     TEXT    NOT NULL DEFAULT '',   -- YYYY-MM-DD, as text everywhere
    event_time     TEXT    NOT NULL DEFAULT '',
    end_time       TEXT    NOT NULL DEFAULT '',
    location       TEXT    NOT NULL DEFAULT '',
    host_name      TEXT    NOT NULL DEFAULT '',
    rsvp_enabled   INTEGER NOT NULL DEFAULT 1,
    rsvp_deadline  TEXT    NOT NULL DEFAULT '',
    -- 0 means no limit, which is the usual case — a house with room for twenty
    -- is the exception worth recording.
    capacity       INTEGER NOT NULL DEFAULT 0,
    signup_enabled INTEGER NOT NULL DEFAULT 0,
    signup_title   TEXT    NOT NULL DEFAULT 'What to bring',
    -- draft   — being written, only the leaders see it, nobody is told
    -- published — the group has been told about it
    -- cancelled — it is off, and the group has been told that too
    status         TEXT    NOT NULL DEFAULT 'draft',
    created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
    published_at   TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_group_events_group ON group_events(group_id, event_date);

  -- One answer per account per meeting. Overwritten rather than added to, so
  -- changing your mind corrects your answer instead of counting you twice.
  CREATE TABLE IF NOT EXISTS group_event_rsvps (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id     INTEGER NOT NULL REFERENCES group_events(id) ON DELETE CASCADE,
    -- The account that answered, when the answer came through the portal.
    -- Empty for one a leader wrote down for somebody: plenty of the
    -- congregation will never sign in, and they still say whether they are
    -- coming — to their leader, at church, on the way out.
    user_id      INTEGER REFERENCES users(id) ON DELETE CASCADE,
    -- Who the answer is *about*, which is a directory person either way. The
    -- roll is kept in directory people (see church_group_members), so this is
    -- what ties an answer to somebody on it.
    directory_id INTEGER REFERENCES directory(id) ON DELETE CASCADE,
    person_name  TEXT    NOT NULL DEFAULT '',
    response     TEXT    NOT NULL DEFAULT 'yes',   -- yes | no | maybe
    -- People they are bringing beyond themselves, so a head count is the
    -- answers plus their guests rather than the answers alone.
    guests       INTEGER NOT NULL DEFAULT 0,
    note         TEXT    NOT NULL DEFAULT '',
    responded_at TEXT    NOT NULL DEFAULT (datetime('now')),
    -- One answer per account. Rows a leader wrote down carry no account at
    -- all, and SQLite counts each NULL as distinct, so they are not caught by
    -- this — one answer per *person* is kept by server/lib/groupEvents.js,
    -- which looks for an existing answer before writing one.
    UNIQUE(event_id, user_id)
  );

  CREATE INDEX IF NOT EXISTS idx_group_event_rsvps_event ON group_event_rsvps(event_id);

  -- What a leader is asking the group to cover: one row per thing needed,
  -- with how many of it. The list is optional — a meeting with nothing to
  -- bring simply has none of these.
  CREATE TABLE IF NOT EXISTS group_event_signup_items (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id   INTEGER NOT NULL REFERENCES group_events(id) ON DELETE CASCADE,
    label      TEXT    NOT NULL,
    notes      TEXT    NOT NULL DEFAULT '',
    needed     INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_group_signup_items_event ON group_event_signup_items(event_id);

  -- Who has taken one of those on. A person may take more than one thing, so
  -- there is no unique constraint across the item — only one claim per person
  -- per item, which the route enforces.
  CREATE TABLE IF NOT EXISTS group_event_signups (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id      INTEGER NOT NULL REFERENCES group_event_signup_items(id) ON DELETE CASCADE,
    -- Same pair as an answer above: the account if it came through the portal,
    -- and the directory person it is really about.
    user_id      INTEGER REFERENCES users(id) ON DELETE CASCADE,
    directory_id INTEGER REFERENCES directory(id) ON DELETE CASCADE,
    user_name    TEXT    NOT NULL DEFAULT '',
    detail       TEXT    NOT NULL DEFAULT '',   -- 'a pan of lasagne'
    quantity     INTEGER NOT NULL DEFAULT 1,
    claimed_at   TEXT    NOT NULL DEFAULT (datetime('now')),
    UNIQUE(item_id, user_id)
  );

  CREATE INDEX IF NOT EXISTS idx_group_signups_item ON group_event_signups(item_id);

  -- ── Comments on events ──────────────────────────────────────────────────────
  -- One thread per event, whichever kind of event it is: a group's meeting or
  -- a dated row on the congregation's announcement board. The subject is named
  -- by a pair — what kind of thing, and which one — rather than by a column
  -- per kind, so a third kind of event later needs no new table.
  --
  -- A removed comment is kept with deleted_at set instead of being dropped:
  -- a thread that silently loses a message reads as though it never had one.

  CREATE TABLE IF NOT EXISTS event_comments (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    subject_type TEXT    NOT NULL,            -- group-event | announcement
    subject_id   INTEGER NOT NULL,
    user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
    author_name  TEXT    NOT NULL DEFAULT '',
    body         TEXT    NOT NULL,
    created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
    edited_at    TEXT,
    deleted_at   TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_event_comments_subject
    ON event_comments(subject_type, subject_id, id);

  -- ── Notifications ───────────────────────────────────────────────────────────
  -- What one person has to be told about, in the portal itself rather than only
  -- in their email: a meeting posted for their group, a reply on an event they
  -- are part of, somebody answering their invitation.
  --
  -- A notification is written after the change it describes has already been
  -- saved, and never in the same breath as sending mail — the two go to the
  -- same people for different reasons, and a mail server that is down must not
  -- cost somebody the entry in their bell.

  CREATE TABLE IF NOT EXISTS notifications (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind         TEXT    NOT NULL,            -- see server/lib/notifications.js
    title        TEXT    NOT NULL,
    body         TEXT    NOT NULL DEFAULT '',
    -- Where it happened, so the bell can open the thing it is about.
    subject_type TEXT    NOT NULL DEFAULT '',
    subject_id   INTEGER,
    page         TEXT    NOT NULL DEFAULT '',  -- the tab id to open
    -- Who caused it. Kept as a name as well as an id so an entry still reads
    -- properly after the account behind it is removed.
    actor_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
    actor_name   TEXT    NOT NULL DEFAULT '',
    read_at      TEXT,
    created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_notifications_user
    ON notifications(user_id, read_at, id DESC);

  -- ── Bug reports ─────────────────────────────────────────────────────────────
  -- Reachable from a link at the bottom of every page. Anybody signed in —
  -- pending accounts included, since they can already look around and are as
  -- likely as anybody to hit something broken — can file one; only an admin
  -- can see and triage the list.
  --
  -- page/url/user_agent are captured by the client at the moment somebody
  -- clicks the link, not typed in, so a report says exactly where and on what
  -- browser something went wrong without asking the reporter to remember.
  -- page is the tab id (what a notification's page field opens); page_label
  -- is what that tab is actually called, kept alongside it so the triage
  -- list can read "Serving Schedule" rather than "assignments".
  -- reporter_name is kept alongside reporter_id the way action_log keeps
  -- actor_name: a report still reads properly after the account behind it is
  -- gone.

  CREATE TABLE IF NOT EXISTS bug_reports (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
    reporter_name TEXT    NOT NULL DEFAULT '',
    title         TEXT    NOT NULL,
    description   TEXT    NOT NULL DEFAULT '',
    steps         TEXT    NOT NULL DEFAULT '',
    severity      TEXT    NOT NULL DEFAULT 'annoying',   -- see server/lib/bugReports.js
    status        TEXT    NOT NULL DEFAULT 'open',
    page          TEXT    NOT NULL DEFAULT '',
    page_label    TEXT    NOT NULL DEFAULT '',
    url           TEXT    NOT NULL DEFAULT '',
    user_agent    TEXT    NOT NULL DEFAULT '',
    screenshot    TEXT,                                  -- filename in the screenshot store, or null
    admin_note    TEXT    NOT NULL DEFAULT '',
    created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_bug_reports_status ON bug_reports(status, id DESC);
`);
  // ─── Migrations ───────────────────────────────────────────────────────────────
  // CREATE TABLE IF NOT EXISTS leaves existing installs untouched, so columns
  // added after a table shipped need an explicit ALTER.

  function addColumn(table, column, definition) {
    const exists = db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column);
    if (!exists) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }

  // Files to send with a queued message, as JSON: [{ file, filename, contentType }],
  // where `file` names a file in the mail-attachments directory (server/lib/paths.js).
  addColumn('mail_outbox', 'attachments', "TEXT NOT NULL DEFAULT '[]'");
  // A formatted copy of the body, for the few messages worth laying out —
  // headings, real links. Empty means plain text only; `body` is always kept
  // as the plain version for mail clients that will not show HTML.
  addColumn('mail_outbox', 'html', "TEXT NOT NULL DEFAULT ''");
  // How many came to a group's meeting, written by its leader afterwards. NULL
  // until then — which is what the Record Keeping report looks for — and 0 is
  // a real answer.
  addColumn('group_events', 'head_count', 'INTEGER');
  // The year of a birthday or wedding, when it is known: the church website's
  // list gives the month and day, so the year is either read from the site
  // when it shows one or typed in by whoever looks after the directory. NULL
  // means not known; the page then shows the month and day alone.
  addColumn('anniversaries', 'year', 'INTEGER');
  // 1 keeps the year to admins and whoever looks after the directory: members
  // see the month and day only (lib/recordTables.js forReader).
  addColumn('anniversaries', 'hide_year', 'INTEGER NOT NULL DEFAULT 0');

  // Which directory person this login belongs to. Set automatically when the
  // sign-in email matches a directory entry, or assigned by an admin.
  addColumn('users', 'directory_id', 'INTEGER REFERENCES directory(id) ON DELETE SET NULL');
  addColumn('directory', 'edited_fields', "TEXT NOT NULL DEFAULT '[]'");
  // Filename of this person's photo inside server/data/photos, or '' if none.
  addColumn('directory', 'photo', "TEXT NOT NULL DEFAULT ''");
  // `photo` above is the family photo: everybody at an address shares one file
  // (the site publishes a portrait per family). `own_photo` is this one
  // person's picture, uploaded here, or '' — in which case the family photo
  // stands in for them everywhere a face is shown (lib/people.js photoOf).
  addColumn('directory', 'own_photo', "TEXT NOT NULL DEFAULT ''");
  // Everyone gets the monthly schedule summary unless they turn it off on My
  // Info, so a new account is opted in by default.
  addColumn('users', 'wants_monthly_report', 'INTEGER NOT NULL DEFAULT 1');
  // The same for the Sunday "Your week" email (mail/myWeek.js): on until the
  // member turns it off on My Info, or with the link at the foot of the email.
  addColumn('users', 'wants_weekly_email', 'INTEGER NOT NULL DEFAULT 1');
  // How the portal looks for this member — text size, color theme, motion —
  // as JSON (lib/displayPrefs.js). '{}' is the usual look.
  addColumn('users', 'display_prefs', "TEXT NOT NULL DEFAULT '{}'");

  // ── Email + password accounts (provider = 'local') ───────────────────────────
  // Accounts that came from Google or Facebook leave every column below empty:
  // their address is confirmed by the provider and there is no password here to
  // protect. See server/lib/passwords.js for what is actually stored.

  // scrypt digest of the password, salt and cost parameters included. Never the
  // password itself, and never anything reversible.
  addColumn('users', 'password_hash', "TEXT NOT NULL DEFAULT ''");
  // When the person proved they can read the address they signed up with. Null
  // means the confirmation email has not been answered, and they cannot sign in.
  addColumn('users', 'email_verified_at', 'TEXT');
  // SHA-256 of the outstanding confirmation token — never the token, so a copy
  // of this table cannot be used to confirm anybody's address.
  addColumn('users', 'email_verify_hash', "TEXT NOT NULL DEFAULT ''");
  addColumn('users', 'email_verify_expires_at', 'TEXT');
  // Throttles "send it again" so the button cannot be used to mail somebody
  // repeatedly.
  addColumn('users', 'email_verify_sent_at', 'TEXT');
  // Consecutive failed sign-ins, and the time the account stops accepting
  // attempts for a while. Reset the moment a correct password arrives.
  addColumn('users', 'failed_logins', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('users', 'locked_until', 'TEXT');
  // An outstanding "forgot my password" link: its SHA-256 (never the token),
  // when it stops working, and when it was sent, so the form cannot be used to
  // mail somebody over and over.
  addColumn('users', 'password_reset_hash', "TEXT NOT NULL DEFAULT ''");
  addColumn('users', 'password_reset_expires_at', 'TEXT');
  addColumn('users', 'password_reset_sent_at', 'TEXT');
  // Who let this account in, and when. An approval is the moment an account
  // gains access to the congregation's information, so it is worth a record.
  addColumn('users', 'approved_at', 'TEXT');
  addColumn('users', 'approved_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');

  // An address somebody asked to add to a Google or Facebook account that came
  // without one, kept here until they open the confirmation link (which uses
  // the email_verify_* columns above). Only then does it become their email.
  addColumn('users', 'pending_email', "TEXT NOT NULL DEFAULT ''");

  // Two-step sign-in (authenticator app) was taken out in November 2026. Its
  // secrets and recovery codes would only be a way in that nothing checks any
  // more, so they are removed rather than left lying in the database.
  db.exec(`DROP TABLE IF EXISTS two_step_recovery_codes;`);
  for (const column of ['two_step_secret', 'two_step_enabled_at', 'two_step_last_step']) {
    const exists = db.prepare('PRAGMA table_info(users)').all().some(c => c.name === column);
    if (exists) db.exec(`ALTER TABLE users DROP COLUMN ${column}`);
  }

  // Whether this person may be rostered for the men's worship jobs. Chosen on
  // My Info (or by the directory area on their behalf) — not guessed from a
  // name. '' means nobody has said.
  addColumn('directory', 'gender', "TEXT NOT NULL DEFAULT ''");

  // Who the worship jobs are rostered among (lib/people.js): by default a man
  // who is a baptized member. `membership` is 'member', 'not-member' or ''
  // (nobody has said); `worship_participant` is the schedule keeper's word for
  // one person, 'yes' or 'no', or '' to follow the default. Neither comes from
  // the church website, so a re-scrape never touches them, and both start
  // blank: nobody is assumed baptized.
  addColumn('directory', 'membership', "TEXT NOT NULL DEFAULT ''");
  addColumn('directory', 'worship_participant', "TEXT NOT NULL DEFAULT ''");

  // What the church site's own tracker records about a guest, kept apart from
  // `notes`, which is ours: a re-scrape replaces this and never touches that.
  addColumn('visitors', 'comments', "TEXT NOT NULL DEFAULT ''");

  // ── Guest details ────────────────────────────────────────────────────────────
  // The scraper only ever knew a guest's name and the dates they came. Anything
  // learned since — how to reach them, who invited them, what was said — is
  // typed in here by whoever holds the Guest Tracker area.
  addColumn('visitors', 'phone',       "TEXT NOT NULL DEFAULT ''");
  addColumn('visitors', 'email',       "TEXT NOT NULL DEFAULT ''");
  addColumn('visitors', 'address',     "TEXT NOT NULL DEFAULT ''");
  addColumn('visitors', 'city',        "TEXT NOT NULL DEFAULT ''");
  addColumn('visitors', 'state',       "TEXT NOT NULL DEFAULT ''");
  addColumn('visitors', 'zip',         "TEXT NOT NULL DEFAULT ''");
  addColumn('visitors', 'invited_by',  "TEXT NOT NULL DEFAULT ''");
  addColumn('visitors', 'status',      "TEXT NOT NULL DEFAULT ''");
  addColumn('visitors', 'notes',       "TEXT NOT NULL DEFAULT ''");
  addColumn('visitors', 'created_at',  "TEXT NOT NULL DEFAULT ''");

  // ── Follow-up ────────────────────────────────────────────────────────────────
  // Written by the follow-up workflow when somebody actually reaches the guest,
  // so the guest list can show who has been contacted without anybody opening a
  // workflow to find out. The workflow's own history stays the record of what
  // happened; this is the summary of it.
  addColumn('visitors', 'last_contacted_at',     "TEXT NOT NULL DEFAULT ''");
  addColumn('visitors', 'last_contact_method',   "TEXT NOT NULL DEFAULT ''");   // email | phone
  addColumn('visitors', 'last_contacted_by',     "TEXT NOT NULL DEFAULT ''");

  // Who was really at the keyboard, when that is not who the change is
  // attributed to: an admin viewing the portal as a member. Empty for every
  // ordinary change, which is what makes the ones that are not stand out.
  addColumn('action_log', 'acting_user_id', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
  addColumn('action_log', 'acting_user_name', "TEXT NOT NULL DEFAULT ''");

  // ── An answer belongs to a person, not only to an account ───────────────────
  //
  // group_event_rsvps and group_event_signups first shipped with a NOT NULL
  // user_id, which quietly said that only somebody with a sign-in can be
  // counted as coming or as bringing the pudding. That is not this
  // congregation: plenty of the roll will never sign in, and their leader
  // still needs to write them down.
  //
  // CREATE TABLE IF NOT EXISTS leaves an existing table alone and SQLite
  // cannot relax a NOT NULL in place, so the table is rebuilt: a new one
  // beside it, the rows copied across, then the swap. Rebuilt only when it is
  // still the old shape, so this is a no-op on every start after the first.

  function participantColumnIsRequired(table) {
    const column = db.prepare(`PRAGMA table_info(${table})`).all().find(c => c.name === 'user_id');
    return !!column && column.notnull === 1;
  }

  if (participantColumnIsRequired('group_event_rsvps')) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE group_event_rsvps__rebuilt (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          event_id     INTEGER NOT NULL REFERENCES group_events(id) ON DELETE CASCADE,
          user_id      INTEGER REFERENCES users(id) ON DELETE CASCADE,
          directory_id INTEGER REFERENCES directory(id) ON DELETE CASCADE,
          person_name  TEXT    NOT NULL DEFAULT '',
          response     TEXT    NOT NULL DEFAULT 'yes',
          guests       INTEGER NOT NULL DEFAULT 0,
          note         TEXT    NOT NULL DEFAULT '',
          responded_at TEXT    NOT NULL DEFAULT (datetime('now')),
          UNIQUE(event_id, user_id)
        );

        -- Everybody who has already answered is carried over with the
        -- directory person their account belongs to filled in, so an answer
        -- given before this and one written down after it are the same thing.
        INSERT INTO group_event_rsvps__rebuilt
          (id, event_id, user_id, directory_id, person_name, response, guests, note, responded_at)
        SELECT r.id, r.event_id, r.user_id,
               (SELECT u.directory_id FROM users u WHERE u.id = r.user_id),
               r.person_name, r.response, r.guests, r.note, r.responded_at
          FROM group_event_rsvps r;

        DROP TABLE group_event_rsvps;
        ALTER TABLE group_event_rsvps__rebuilt RENAME TO group_event_rsvps;

        CREATE INDEX IF NOT EXISTS idx_group_event_rsvps_event  ON group_event_rsvps(event_id);
        CREATE INDEX IF NOT EXISTS idx_group_event_rsvps_person ON group_event_rsvps(event_id, directory_id);
      `);
    })();
  }

  if (participantColumnIsRequired('group_event_signups')) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE group_event_signups__rebuilt (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          item_id      INTEGER NOT NULL REFERENCES group_event_signup_items(id) ON DELETE CASCADE,
          user_id      INTEGER REFERENCES users(id) ON DELETE CASCADE,
          directory_id INTEGER REFERENCES directory(id) ON DELETE CASCADE,
          user_name    TEXT    NOT NULL DEFAULT '',
          detail       TEXT    NOT NULL DEFAULT '',
          quantity     INTEGER NOT NULL DEFAULT 1,
          claimed_at   TEXT    NOT NULL DEFAULT (datetime('now')),
          UNIQUE(item_id, user_id)
        );

        INSERT INTO group_event_signups__rebuilt
          (id, item_id, user_id, directory_id, user_name, detail, quantity, claimed_at)
        SELECT s.id, s.item_id, s.user_id,
               (SELECT u.directory_id FROM users u WHERE u.id = s.user_id),
               s.user_name, s.detail, s.quantity, s.claimed_at
          FROM group_event_signups s;

        DROP TABLE group_event_signups;
        ALTER TABLE group_event_signups__rebuilt RENAME TO group_event_signups;

        CREATE INDEX IF NOT EXISTS idx_group_signups_item   ON group_event_signups(item_id);
        CREATE INDEX IF NOT EXISTS idx_group_signups_person ON group_event_signups(item_id, directory_id);
      `);
    })();
  }

  // Only now, below the rebuild, is directory_id certain to exist: on an
  // install still carrying the first shape, an index naming it up in the
  // declarative block above would fail on a column that is not there yet and
  // take the whole start-up with it.
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_group_event_rsvps_person ON group_event_rsvps(event_id, directory_id);
    CREATE INDEX IF NOT EXISTS idx_group_signups_person     ON group_event_signups(item_id, directory_id);
  `);

  // A member could once put their own name against a serving job they had
  // been signed off for; a slot is now only ever filled by the Monthly
  // Worship Schedule workflow or by hand, so which jobs somebody was signed
  // off for is no longer a decision anything reads.
  db.exec(`DROP TABLE IF EXISTS job_eligibility;`);

  db.exec(`CREATE INDEX IF NOT EXISTS idx_users_directory ON users(directory_id);`);
  // Sign-in looks an account up by address, and two accounts must never share
  // one: 'local' rows store the folded address in provider_id, so the existing
  // UNIQUE(provider, provider_id) already enforces that.
  db.exec(`CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);`);

  // ─── One person, several ways in ──────────────────────────────────────────────
  // An account keeps the way it was first made on users.provider/provider_id.
  // Any other sign-in that turns out to be the same person — Google after an
  // email-and-password sign-up, Facebook after Google — is recorded here and,
  // once an admin confirms it, signs in to that same account rather than
  // making a second one the directory then cannot tell apart. See upsertUser
  // in server/routes/auth.js.
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_identities (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider    TEXT    NOT NULL,
      provider_id TEXT    NOT NULL,
      email       TEXT,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
      last_login  TEXT,
      UNIQUE(provider, provider_id)
    );
    CREATE INDEX IF NOT EXISTS idx_user_identities_user  ON user_identities(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_identities_email ON user_identities(email);
  `);
  // Matching addresses are not enough on their own: an admin confirms each
  // join before the new sign-in can reach the account. 'pending' until they
  // decide, then 'approved' or 'declined', with who decided and when. A row
  // made before this existed starts out pending, which is the safe way round.
  addColumn('user_identities', 'status', "TEXT NOT NULL DEFAULT 'pending'");
  addColumn('user_identities', 'decided_at', 'TEXT');
  addColumn('user_identities', 'decided_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');

  // ─── From the old role ladder to areas ────────────────────────────────────────
  // 'worship-coordinator' was a rung above member that existed only to own the
  // worship roster. That is now the Serving Schedule area, so anybody holding
  // the old role becomes a member who holds it — same access, nothing silently
  // widened or lost.
  const coordinators = db.prepare("SELECT id FROM users WHERE role = 'worship-coordinator'").all();
  if (coordinators.length) {
    const grant  = db.prepare("INSERT OR IGNORE INTO user_areas (user_id, area) VALUES (?, 'serving-schedule')");
    const demote = db.prepare("UPDATE users SET role = 'approved' WHERE id = ?");
    db.transaction(() => {
      for (const c of coordinators) { grant.run(c.id); demote.run(c.id); }
    })();
  }

  // ─── Guests the old visitor parser invented ───────────────────────────────────
  // It paired each heading on the tracker with the table after it, so every
  // guest arrived named after the section holding their dates — "Visit
  // History", "Comments" — rather than after themselves. Those rows are pure
  // scrape artifacts: they are removed here, and their visits go with them, so
  // the next scrape can put the real guests in their place. Anything somebody
  // has since typed into (details, comments of our own) is left alone, however
  // it is named.
  const ARTIFACT_NAMES = [
    'Visit History', 'Visits', 'Visit', 'History', 'Comments', 'Comment',
    'Notes', 'Note', 'Visitor Tracker', 'Visitors', 'Visitor', 'Attendance',
  ];
  const removeArtifact = db.prepare(`
    DELETE FROM visitors
     WHERE lower(trim(name)) = lower(?)
       AND trim(coalesce(phone, ''))      = ''
       AND trim(coalesce(email, ''))      = ''
       AND trim(coalesce(address, ''))    = ''
       AND trim(coalesce(invited_by, '')) = ''
       AND trim(coalesce(status, ''))     = ''
       AND trim(coalesce(notes, ''))      = ''
  `);
  db.transaction(() => { for (const name of ARTIFACT_NAMES) removeArtifact.run(name); })();

  // ─── Seed the service types ───────────────────────────────────────────────────
  // From the attendance already on record first, so every existing row still
  // matches something on the list. A database with no attendance in it yet gets
  // the services this congregation actually holds, which an admin can rename,
  // reorder or retire from Church Office.

  const haveServiceTypes = db.prepare('SELECT COUNT(*) AS n FROM service_types').get().n;
  if (!haveServiceTypes) {
    const fromRecords = db.prepare(
      "SELECT DISTINCT trim(service) AS name FROM attendance WHERE trim(coalesce(service, '')) <> '' ORDER BY name"
    ).all().map(r => r.name);

    const DEFAULT_SERVICE_TYPES = [
      'Sunday Bible Study', 'Sunday AM Worship', 'Sunday PM Worship',
      'Wednesday Bible Study', 'Gospel Meeting', 'Monthly Singing',
    ];

    const insertServiceType = db.prepare(
      'INSERT OR IGNORE INTO service_types (name, sort_order) VALUES (?, ?)'
    );
    (fromRecords.length ? fromRecords : DEFAULT_SERVICE_TYPES)
      .forEach((name, i) => insertServiceType.run(name, i));
  }

  // ─── Record keeping ───────────────────────────────────────────────────────────
  // Which services the Record Keeping report expects songs and guests for
  // (server/lib/recordKeeping.js):
  //   tracking    'weekly'    — every week on `weekday`; missing if nothing is on file
  //               'when-held' — only in a week that shows it happened (attendance,
  //                             guests or songs on file for it)
  //               ''          — not checked at all
  //   weekday     0 = Sunday … 6 = Saturday; NULL for a service on no fixed day
  //   song_names  what the song tracker calls the same service ('AM', 'PM', …),
  //               comma-separated, since it names services its own way.
  // A guess from each name is made once, when the columns first appear; after
  // that the settings are the record keeper's to change.
  const hadTracking = db.prepare('PRAGMA table_info(service_types)').all().some(c => c.name === 'tracking');
  addColumn('service_types', 'tracking',   "TEXT NOT NULL DEFAULT ''");
  addColumn('service_types', 'weekday',    'INTEGER');
  addColumn('service_types', 'song_names', "TEXT NOT NULL DEFAULT ''");
  if (!hadTracking) {
    const guess = name => {
      if (/gospel\s+meeting/i.test(name)) return ['when-held', null, ''];
      if (/wednesday/i.test(name) && !/singing/i.test(name)) return ['weekly', 3, 'Wednesday'];
      if (/sunday/i.test(name) && /\b(pm|evening|night)\b/i.test(name)) return ['when-held', 0, 'PM'];
      if (/sunday/i.test(name) && /\b(am|morning)\b/i.test(name) && /worship/i.test(name)) return ['weekly', 0, 'AM'];
      return ['', null, ''];
    };
    const set = db.prepare('UPDATE service_types SET tracking = ?, weekday = ?, song_names = ? WHERE id = ?');
    for (const { id, name } of db.prepare('SELECT id, name FROM service_types').all()) set.run(...guess(name), id);
  }

  // "There was nothing to record" — no guests at a service, no contribution
  // one Sunday — or "this service did not happen", so the report can tell a
  // quiet week from a forgotten one. `service` is '' for the contribution,
  // which belongs to the Sunday rather than to a service.
  db.exec(`
    CREATE TABLE IF NOT EXISTS record_checkoffs (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      date       TEXT    NOT NULL,
      service    TEXT    NOT NULL DEFAULT '',
      check_id   TEXT    NOT NULL,              -- songs | guests | roll | contribution | not-held
      note       TEXT    NOT NULL DEFAULT '',
      user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
      user_name  TEXT    NOT NULL DEFAULT '',
      created_at TEXT    NOT NULL DEFAULT (datetime('now')),
      UNIQUE (date, service, check_id)
    );
  `);

  // When each recurring job last ran, and for which period — so a restart, or
  // two server processes, do not send Monday's records reminder twice.
  db.exec(`
    CREATE TABLE IF NOT EXISTS scheduled_jobs (
      name        TEXT PRIMARY KEY,               -- 'records-reminder'
      last_key    TEXT NOT NULL DEFAULT '',       -- the period it last ran for, e.g. a week's Sunday
      last_run_at TEXT
    );
  `);

  // ─── Upcoming service: the song library, worship plans, song requests ────────
  // The portal owns the song list and the record of what was sung. Rows that
  // came from capshawchurch.org's song database keep that site's ids (a sync is
  // now a one-way import of its history); anything made here is numbered from
  // PORTAL_IDS_FROM in server/lib/songLibrary.js, clear of that site's range, so
  // a later import can never land on top of it.
  addColumn('songs', 'source',        "TEXT NOT NULL DEFAULT 'capshawchurch'");  // capshawchurch | portal
  addColumn('songs', 'added_by',      'INTEGER REFERENCES users(id) ON DELETE SET NULL');
  addColumn('songs', 'added_at',      'TEXT');
  addColumn('song_services', 'source', "TEXT NOT NULL DEFAULT 'capshawchurch'");

  // When each service starts ('HH:MM', church time), so the song leader can be
  // reminded a set number of hours before it. Guessed once from the name and
  // the newsletter's printed times; the worship organizer changes them on the
  // Service Parts tab.
  const hadStartTime = db.prepare('PRAGMA table_info(service_types)').all().some(c => c.name === 'start_time');
  addColumn('service_types', 'start_time', "TEXT NOT NULL DEFAULT ''");
  if (!hadStartTime) {
    const guessTime = name => {
      if (/wednesday/i.test(name)) return '19:00';
      if (/sunday/i.test(name) && /\b(pm|evening|night)\b/i.test(name)) return '17:00';
      if (/sunday/i.test(name) && /worship/i.test(name)) return '09:50';
      if (/sunday/i.test(name) && /(bible|class|study)/i.test(name)) return '09:00';
      return '';
    };
    const setTime = db.prepare('UPDATE service_types SET start_time = ? WHERE id = ?');
    for (const { id, name } of db.prepare('SELECT id, name FROM service_types').all()) setTime.run(guessTime(name), id);
  }

  db.exec(`
    -- The parts a service is made of, kept by whoever looks after the worship
    -- order. Each says what it collects: a song, a person, and/or a line of
    -- detail (the passage, the sermon title). serving_job names the Serving
    -- Schedule job that already says who does it, so the form can fill it in.
    CREATE TABLE IF NOT EXISTS worship_parts (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT    NOT NULL UNIQUE,
      takes_song   INTEGER NOT NULL DEFAULT 0,
      takes_person INTEGER NOT NULL DEFAULT 0,
      detail_label TEXT    NOT NULL DEFAULT '',
      serving_job  TEXT    NOT NULL DEFAULT '',
      active       INTEGER NOT NULL DEFAULT 1,
      sort_order   INTEGER NOT NULL DEFAULT 0
    );

    -- The usual order of a service: the parts, in order, repeats allowed (a
    -- service has several songs). service_type_id NULL is the order used by
    -- any service without one of its own.
    CREATE TABLE IF NOT EXISTS worship_outlines (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      service_type_id INTEGER REFERENCES service_types(id) ON DELETE CASCADE,
      part_id         INTEGER NOT NULL REFERENCES worship_parts(id) ON DELETE CASCADE,
      position        INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_worship_outlines_service ON worship_outlines(service_type_id, position);

    -- One service as its song leader submitted it. Confirming it (the worship
    -- organizer) writes its songs into song_services/service_songs, which is
    -- what the song tracker and the Record Keeping report read.
    CREATE TABLE IF NOT EXISTS worship_plans (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      date              TEXT    NOT NULL,              -- YYYY-MM-DD
      service           TEXT    NOT NULL,              -- a service_types name
      leader            TEXT    NOT NULL DEFAULT '',
      notes             TEXT    NOT NULL DEFAULT '',
      status            TEXT    NOT NULL DEFAULT 'submitted',  -- submitted | confirmed
      submitted_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      submitted_by_name TEXT    NOT NULL DEFAULT '',
      submitted_at      TEXT    NOT NULL DEFAULT (datetime('now')),
      confirmed_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      confirmed_by_name TEXT    NOT NULL DEFAULT '',
      confirmed_at      TEXT,
      updated_at        TEXT    NOT NULL DEFAULT (datetime('now')),
      song_service_id   INTEGER REFERENCES song_services(id) ON DELETE SET NULL,
      UNIQUE (date, service)
    );

    -- Its parts, in order. The part's name is copied so a plan still reads
    -- right after the part is renamed or retired.
    CREATE TABLE IF NOT EXISTS worship_plan_items (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_id   INTEGER NOT NULL REFERENCES worship_plans(id) ON DELETE CASCADE,
      position  INTEGER NOT NULL,
      part_id   INTEGER REFERENCES worship_parts(id) ON DELETE SET NULL,
      part_name TEXT    NOT NULL,
      song_id   INTEGER REFERENCES songs(id),
      person    TEXT    NOT NULL DEFAULT '',
      detail    TEXT    NOT NULL DEFAULT '',
      note      TEXT    NOT NULL DEFAULT ''   -- the leader's own word on the part: verses, a key, who starts it
    );
    CREATE INDEX IF NOT EXISTS idx_worship_plan_items_plan ON worship_plan_items(plan_id, position);

    -- A member asking for a song. open → planned (a submitted service has it)
    -- → done once that service is confirmed; or withdrawn / declined.
    CREATE TABLE IF NOT EXISTS song_requests (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      song_id        INTEGER NOT NULL REFERENCES songs(id),
      requested_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
      requester_name TEXT    NOT NULL DEFAULT '',
      for_date       TEXT    NOT NULL DEFAULT '',     -- YYYY-MM-DD, or '' for any time
      note           TEXT    NOT NULL DEFAULT '',
      status         TEXT    NOT NULL DEFAULT 'open', -- open | planned | done | withdrawn | declined
      plan_id        INTEGER REFERENCES worship_plans(id) ON DELETE SET NULL,
      created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_at     TEXT    NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_song_requests_song ON song_requests(song_id, status);

    -- The song leader's reminders before a service ('first' four days out,
    -- 'final' the day before), claimed before sending so each goes once.
    CREATE TABLE IF NOT EXISTS worship_reminders (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      date     TEXT    NOT NULL,
      service  TEXT    NOT NULL,
      kind     TEXT    NOT NULL,               -- first | final
      leader   TEXT    NOT NULL DEFAULT '',
      email    TEXT    NOT NULL DEFAULT '',     -- '' when the leader has no address on file
      sent_at  TEXT    NOT NULL DEFAULT (datetime('now')),
      UNIQUE (date, service, kind)
    );
  `);

  // The Sunday "Your week" email, claimed per account per week before it is
  // built, so a restart or a second server never sends one twice. `items` is
  // how many things it listed; 0 means there was nothing to say and nothing
  // was sent.
  db.exec(`
    CREATE TABLE IF NOT EXISTS my_week_emails (
      user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      week_of  TEXT    NOT NULL,                 -- the Sunday it was sent for
      items    INTEGER NOT NULL DEFAULT 0,
      sent_at  TEXT    NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, week_of)
    );
  `);
  // A note against any part of a submitted service, whatever the part
  // collects: "vv. 1, 2 and 4", "Romans 12:1-8", "start it slow".
  addColumn('worship_plan_items', 'note', "TEXT NOT NULL DEFAULT ''");

  // A usual Church of Christ service to start from; the organizer changes it
  // from the Service Parts tab.
  if (!db.prepare('SELECT COUNT(*) AS n FROM worship_parts').get().n) {
    const PARTS = [
      // name, song, person, detail label, serving job
      ['Song',              1, 0, '',             ''],
      ['Opening prayer',    0, 1, '',             'Opening Prayer'],
      ['Scripture reading', 0, 1, 'Passage',      'Scripture Reading'],
      ["Lord's Supper",     0, 1, '',             'Communion'],
      ['Sermon',            0, 1, 'Title',        ''],
      ['Invitation song',   1, 0, '',             ''],
      ['Announcements',     0, 1, '',             ''],
      ['Closing prayer',    0, 1, '',             'Closing Prayer'],
    ];
    const addPart = db.prepare('INSERT INTO worship_parts (name, takes_song, takes_person, detail_label, serving_job, sort_order) VALUES (?, ?, ?, ?, ?, ?)');
    const ids = Object.fromEntries(PARTS.map((row, i) => [row[0], addPart.run(...row, i).lastInsertRowid]));

    const addStep = db.prepare('INSERT INTO worship_outlines (service_type_id, part_id, position) VALUES (?, ?, ?)');
    const outline = (serviceTypeId, names) => names.forEach((n, i) => addStep.run(serviceTypeId, ids[n], i));
    outline(null, [
      'Song', 'Song', 'Opening prayer', 'Song', 'Scripture reading', 'Song', "Lord's Supper",
      'Song', 'Sermon', 'Invitation song', 'Announcements', 'Song', 'Closing prayer',
    ]);
    const wednesday = db.prepare("SELECT id FROM service_types WHERE name LIKE '%Wednesday%' ORDER BY sort_order LIMIT 1").get();
    if (wednesday) outline(wednesday.id, ['Song', 'Opening prayer', 'Song', 'Song', 'Invitation song', 'Closing prayer']);
  }

  // ─── Member attendance ────────────────────────────────────────────────────────
  // Who was at each service, one mark per person, as opposed to the head count
  // in `attendance`. What a mark can say is a list the member attendance
  // tracker keeps (Present, Sick, Out of town, Absent to start with); a status
  // that has been used is retired rather than deleted, so no mark is orphaned.
  // `counts_present` says which statuses count as being there for the
  // analytics. `tone` is one of the chart palette's slots (see
  // client/src/components/MemberAttendanceView.jsx).
  db.exec(`
    CREATE TABLE IF NOT EXISTS attendance_statuses (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      label          TEXT    NOT NULL UNIQUE,
      tone           TEXT    NOT NULL DEFAULT 'blue',
      counts_present INTEGER NOT NULL DEFAULT 0,
      sort_order     INTEGER NOT NULL DEFAULT 0,
      active         INTEGER NOT NULL DEFAULT 1,
      created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    -- service is a service_types name, the same as attendance and the song
    -- tracker, so the Record Keeping report can line a roll up with a service.
    CREATE TABLE IF NOT EXISTS member_attendance (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      person_id  INTEGER NOT NULL REFERENCES directory(id) ON DELETE CASCADE,
      date       TEXT    NOT NULL,                -- YYYY-MM-DD
      service    TEXT    NOT NULL,
      status_id  INTEGER NOT NULL REFERENCES attendance_statuses(id),
      user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
      user_name  TEXT    NOT NULL DEFAULT '',
      updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
      UNIQUE (person_id, date, service)
    );
    CREATE INDEX IF NOT EXISTS idx_member_attendance_roll ON member_attendance(date, service);
  `);

  if (!db.prepare('SELECT COUNT(*) AS n FROM attendance_statuses').get().n) {
    const addStatus = db.prepare('INSERT INTO attendance_statuses (label, tone, counts_present, sort_order) VALUES (?, ?, ?, ?)');
    [['Present', 'blue', 1], ['Sick', 'orange', 0], ['Out of town', 'aqua', 0], ['Absent', 'yellow', 0]]
      .forEach((s, i) => addStatus.run(...s, i));
  }

  // ─── Who gets real mail while the site is in test mode ────────────────────────
  // While MAIL_REDIRECT_TO is set, every email goes to that one address — unless
  // an admin has let a role or a person through here. `kind` is 'role' (an
  // account role such as admin, or an area such as songs) or 'person' (keyed by
  // email address, since that is what mail is sent to). `deliver` 1 sends to
  // the real address; a person can also be 0, which keeps them redirected even
  // when a role they hold is let through. One 'all' row lets everybody through
  // bar those kept redirected by name. Nothing here matters once the
  // redirect is cleared: then everybody gets real mail.
  db.exec(`
    CREATE TABLE IF NOT EXISTS mail_redirect_rules (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      kind       TEXT    NOT NULL,                 -- role | person | all
      key        TEXT    NOT NULL,                 -- role or area id, a lowercased email, or '*' for all
      label      TEXT    NOT NULL DEFAULT '',      -- a person's name, for the page
      deliver    INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT    NOT NULL DEFAULT '',
      updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
      UNIQUE (kind, key)
    );
  `);

  // ─── Communion preparation ────────────────────────────────────────────────────
  // Who prepares the Lord's Supper each month: a list for the year, started by
  // whoever holds the communion-prep area, with one sign-up per month. Members
  // put their own name down; the keeper can write anybody in. `reminded_at`
  // marks the reminder email a week before the month (mail/communionPrep.js),
  // and is cleared whenever the name on the month changes.
  db.exec(`
    CREATE TABLE IF NOT EXISTS communion_prep_years (
      year            INTEGER PRIMARY KEY,
      created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_by_name TEXT    NOT NULL DEFAULT '',
      created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS communion_prep_signups (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      year         INTEGER NOT NULL REFERENCES communion_prep_years(year) ON DELETE CASCADE,
      month        INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
      name         TEXT    NOT NULL,
      directory_id INTEGER REFERENCES directory(id) ON DELETE SET NULL,
      signed_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
      signed_at    TEXT    NOT NULL DEFAULT (datetime('now')),
      reminded_at  TEXT,
      UNIQUE (year, month)
    );
  `);

  // ─── Rotations ────────────────────────────────────────────────────────────────
  // Anything the church takes in turns — teaching a class, hosting a baby
  // shower — kept as an ordered queue of directory people (lib/rotations.js).
  // Whoever is first and not sitting out is next up; giving somebody a turn
  // writes it to rotation_turns and sends them to the back. Made by whoever
  // holds the rotations area, and run by the coordinators it appoints (directory
  // people, matched to an account the same way group leaders are).
  // `notified_directory_id` is who was last told they are next, so the same
  // person is not emailed twice for one wait. A turn's `reminded_at` claims its
  // reminder a week before (mail/rotations.js), so it is sent once.
  db.exec(`
    CREATE TABLE IF NOT EXISTS rotations (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      name                  TEXT    NOT NULL,
      description           TEXT    NOT NULL DEFAULT '',
      active                INTEGER NOT NULL DEFAULT 1,
      notified_directory_id INTEGER REFERENCES directory(id) ON DELETE SET NULL,
      created_by            INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at            TEXT    NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS rotation_members (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      rotation_id  INTEGER NOT NULL REFERENCES rotations(id) ON DELETE CASCADE,
      directory_id INTEGER NOT NULL REFERENCES directory(id) ON DELETE CASCADE,
      position     INTEGER NOT NULL,
      sitting_out  INTEGER NOT NULL DEFAULT 0,
      added_at     TEXT    NOT NULL DEFAULT (datetime('now')),
      UNIQUE (rotation_id, directory_id)
    );
    CREATE INDEX IF NOT EXISTS idx_rotation_members_rotation ON rotation_members(rotation_id, position);
    CREATE TABLE IF NOT EXISTS rotation_coordinators (
      rotation_id  INTEGER NOT NULL REFERENCES rotations(id) ON DELETE CASCADE,
      directory_id INTEGER NOT NULL REFERENCES directory(id) ON DELETE CASCADE,
      PRIMARY KEY (rotation_id, directory_id)
    );
    -- A turn keeps the name it was given under, so the history still reads
    -- properly after somebody leaves the directory.
    CREATE TABLE IF NOT EXISTS rotation_turns (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      rotation_id  INTEGER NOT NULL REFERENCES rotations(id) ON DELETE CASCADE,
      directory_id INTEGER REFERENCES directory(id) ON DELETE SET NULL,
      name         TEXT    NOT NULL,
      date         TEXT,                          -- YYYY-MM-DD, when it is or was
      note         TEXT    NOT NULL DEFAULT '',
      recorded_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
      recorded_at  TEXT    NOT NULL DEFAULT (datetime('now')),
      reminded_at  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rotation_turns_rotation ON rotation_turns(rotation_id);
  `);

  // ─── Sign-up lists ────────────────────────────────────────────────────────────
  // When each weekly report is emailed (mail/weeklyReports.js): the day of
  // the week (0 = Sunday) and the time, church time, set by an admin. Each
  // report covers the week ending on the Saturday before it is sent — or that
  // day's own week, when it is sent on a Saturday.
  db.exec(`
    CREATE TABLE IF NOT EXISTS report_settings (
      kind       TEXT    PRIMARY KEY,           -- summary | analytical
      weekday    INTEGER NOT NULL DEFAULT 0,
      send_time  TEXT    NOT NULL DEFAULT '15:00',
      enabled    INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_by TEXT    NOT NULL DEFAULT ''
    );
    INSERT OR IGNORE INTO report_settings (kind) VALUES ('summary'), ('analytical');
  `);

  // How the portal is used (lib/portalUsage.js), for the weekly reports: who
  // used it each day, on a phone or a computer, and how often each page was
  // opened. Nothing about what was read or typed.
  db.exec(`
    CREATE TABLE IF NOT EXISTS portal_visits (
      user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day      TEXT    NOT NULL,                 -- church date, 2026-11-08
      phone    INTEGER NOT NULL DEFAULT 0,
      computer INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, day)
    );
    CREATE INDEX IF NOT EXISTS idx_portal_visits_day ON portal_visits(day);
    CREATE TABLE IF NOT EXISTS portal_page_views (
      day     TEXT    NOT NULL,
      page    TEXT    NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      views   INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (day, page, user_id)
    );
  `);

  // Bible Jeopardy boards (lib/jeopardy.js), built in the Excel template and
  // uploaded by any member. The board is kept whole as JSON — categories, each
  // with its clues, answers, points and Daily Doubles, and an optional Final —
  // because it is only ever read and replaced whole. Playing a game is not
  // stored: teams and scores live in the browser running it.
  db.exec(`
    CREATE TABLE IF NOT EXISTS jeopardy_games (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      title           TEXT    NOT NULL,
      board           TEXT    NOT NULL DEFAULT '{"categories":[]}',
      search_text     TEXT    NOT NULL DEFAULT '',   -- every word on the board, for the search box
      -- Who wrote the game, as they want it credited. Not always whoever
      -- uploaded it (created_by), since one teacher may put up another's.
      author          TEXT    NOT NULL DEFAULT '',
      created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_by_name TEXT    NOT NULL DEFAULT '',
      created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_at      TEXT    NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Anything the congregation needs people for — a meal train, a work day, a
  // nursery rota — made by any member (lib/signupLists.js). A list has one
  // date or several, and either set items with how many are needed of each,
  // or free sign-ups where people write what they will bring, or both. Each
  // entry is one person against one date (and item, unless it is free).
  db.exec(`
    CREATE TABLE IF NOT EXISTS signup_lists (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      title           TEXT    NOT NULL,
      description     TEXT    NOT NULL DEFAULT '',
      kind            TEXT    NOT NULL DEFAULT 'one-date',   -- one-date | multi-date
      allow_free      INTEGER NOT NULL DEFAULT 0,
      free_label      TEXT    NOT NULL DEFAULT '',
      closed          INTEGER NOT NULL DEFAULT 0,
      created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_by_name TEXT    NOT NULL DEFAULT '',
      created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_at      TEXT    NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS signup_dates (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      list_id    INTEGER NOT NULL REFERENCES signup_lists(id) ON DELETE CASCADE,
      date       TEXT    NOT NULL,
      time       TEXT    NOT NULL DEFAULT '',
      note       TEXT    NOT NULL DEFAULT '',
      position   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_signup_dates_list ON signup_dates(list_id);
    CREATE TABLE IF NOT EXISTS signup_items (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      list_id    INTEGER NOT NULL REFERENCES signup_lists(id) ON DELETE CASCADE,
      label      TEXT    NOT NULL,
      needed     INTEGER,                                    -- NULL: as many as like
      position   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_signup_items_list ON signup_items(list_id);
    CREATE TABLE IF NOT EXISTS signup_entries (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      list_id      INTEGER NOT NULL REFERENCES signup_lists(id) ON DELETE CASCADE,
      date_id      INTEGER NOT NULL REFERENCES signup_dates(id) ON DELETE CASCADE,
      item_id      INTEGER REFERENCES signup_items(id) ON DELETE CASCADE,   -- NULL: a free sign-up
      name         TEXT    NOT NULL,
      note         TEXT    NOT NULL DEFAULT '',
      directory_id INTEGER REFERENCES directory(id) ON DELETE SET NULL,
      user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      added_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_signup_entries_list ON signup_entries(list_id);
  `);

  // ─── Seed the distribution groups ─────────────────────────────────────────────
  // Created empty; an admin fills in who is in each from Admin → Email Groups.

  const DEFAULT_MAIL_GROUPS = [
    { key: 'elders',        name: 'Elders',        description: 'The eldership' },
    { key: 'deacons',       name: 'Deacons',       description: 'The deacons' },
    { key: 'men',           name: 'Men',           description: 'Men of the congregation' },
    { key: 'women',         name: 'Women',         description: 'Women of the congregation' },
    { key: 'announcements', name: 'Announcements', description: 'Everyone who wants congregation announcements' },
    ...Array.from({ length: 6 }, (_, i) => ({
      key: `group-${i + 1}`,
      name: `Group ${i + 1}`,
      description: `Fellowship group ${i + 1}`,
    })),
  ];

  const insertGroup = db.prepare(
    'INSERT OR IGNORE INTO mail_groups (key, name, description, sort_order) VALUES (?, ?, ?, ?)'
  );
  DEFAULT_MAIL_GROUPS.forEach((g, i) => insertGroup.run(g.key, g.name, g.description, i));

  // ─── Memory Verses ────────────────────────────────────────────────────────────
  // Bible Class → Memory Verses (lib/memoryVerses). A library of verse sets
  // every member can search, practise and add to; each member's own practice;
  // and classes a teacher scores recitations for.

  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_sets (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      slug            TEXT    UNIQUE,                 -- the built-in sets' own name (lib/memoryVerses/defaults.js)
      title           TEXT    NOT NULL,
      description     TEXT    NOT NULL DEFAULT '',
      category        TEXT    NOT NULL DEFAULT 'Other',
      difficulty      TEXT    NOT NULL DEFAULT 'beginner',   -- beginner | intermediate | advanced
      audience        TEXT    NOT NULL DEFAULT 'everyone',   -- children | youth | adults | everyone
      translation     TEXT    NOT NULL DEFAULT '',
      tags            TEXT    NOT NULL DEFAULT '[]',
      built_in        INTEGER NOT NULL DEFAULT 0,
      created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_by_name TEXT    NOT NULL DEFAULT '',
      created_at      TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_at      TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS memory_verses (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      set_id     INTEGER NOT NULL REFERENCES memory_sets(id) ON DELETE CASCADE,
      position   INTEGER NOT NULL DEFAULT 0,
      reference  TEXT    NOT NULL,
      text       TEXT    NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_memory_verses_set ON memory_verses(set_id, position);

    -- Each member's own practice, verse by verse: which box of the review
    -- ladder it is in and when it is next due. Nobody else sees it.
    CREATE TABLE IF NOT EXISTS memory_progress (
      user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      verse_id       INTEGER NOT NULL REFERENCES memory_verses(id) ON DELETE CASCADE,
      box            INTEGER NOT NULL DEFAULT 0,
      correct        INTEGER NOT NULL DEFAULT 0,
      attempts       INTEGER NOT NULL DEFAULT 0,
      last_practiced TEXT    NOT NULL DEFAULT '',
      due_on         TEXT    NOT NULL DEFAULT '',
      PRIMARY KEY (user_id, verse_id)
    );

    -- The days a member practised, for their streak.
    CREATE TABLE IF NOT EXISTS memory_practice_days (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day     TEXT    NOT NULL,
      PRIMARY KEY (user_id, day)
    );

    CREATE TABLE IF NOT EXISTS memory_classes (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      name            TEXT    NOT NULL,
      description     TEXT    NOT NULL DEFAULT '',
      archived        INTEGER NOT NULL DEFAULT 0,
      created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_by_name TEXT    NOT NULL DEFAULT '',
      created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS memory_class_teachers (
      class_id INTEGER NOT NULL REFERENCES memory_classes(id) ON DELETE CASCADE,
      user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (class_id, user_id)
    );

    -- A student is somebody in the directory, or a name typed in (a child or a
    -- visitor who is not in it).
    CREATE TABLE IF NOT EXISTS memory_class_students (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id     INTEGER NOT NULL REFERENCES memory_classes(id) ON DELETE CASCADE,
      directory_id INTEGER REFERENCES directory(id) ON DELETE SET NULL,
      name         TEXT    NOT NULL,
      added_at     TEXT    NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_memory_class_students ON memory_class_students(class_id);

    -- One recitation, marked by a teacher: 3 stars word-perfect, 2 with one or
    -- two helps, 1 with a lot of help.
    CREATE TABLE IF NOT EXISTS memory_scores (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id       INTEGER NOT NULL REFERENCES memory_classes(id) ON DELETE CASCADE,
      student_id     INTEGER NOT NULL REFERENCES memory_class_students(id) ON DELETE CASCADE,
      set_id         INTEGER REFERENCES memory_sets(id) ON DELETE SET NULL,
      verse_id       INTEGER REFERENCES memory_verses(id) ON DELETE SET NULL,
      reference      TEXT    NOT NULL DEFAULT '',
      stars          INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 3),
      note           TEXT    NOT NULL DEFAULT '',
      scored_on      TEXT    NOT NULL,
      scored_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      scored_by_name TEXT    NOT NULL DEFAULT '',
      created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_memory_scores_class ON memory_scores(class_id, scored_on);
  `);

  // ── Work & School ───────────────────────────────────────────────────────────
  // What a person does, or where they are in school (lib/personWork.js). None
  // of it comes from capshawchurch.org, so a re-scrape never touches it, and a
  // row with any of it is kept by the sync (lib/directorySync.js). Codes point
  // into the reference lists (lib/workReference.js): an O*NET-SOC code for an
  // occupation, a CIP 2020 code for a major; a title typed freely has no code.
  // Retired and Stay at home are never both set.
  db.exec(`
    CREATE TABLE IF NOT EXISTS person_work (
      directory_id     INTEGER PRIMARY KEY REFERENCES directory(id) ON DELETE CASCADE,
      occupation_title TEXT    NOT NULL DEFAULT '',
      occupation_code  TEXT    NOT NULL DEFAULT '',
      employer         TEXT    NOT NULL DEFAULT '',
      second_title     TEXT    NOT NULL DEFAULT '',
      second_code      TEXT    NOT NULL DEFAULT '',
      retired          INTEGER NOT NULL DEFAULT 0,
      stay_at_home     INTEGER NOT NULL DEFAULT 0,
      student_level    TEXT    NOT NULL DEFAULT '',
      grade            TEXT    NOT NULL DEFAULT '',
      major_title      TEXT    NOT NULL DEFAULT '',
      major_code       TEXT    NOT NULL DEFAULT '',
      school           TEXT    NOT NULL DEFAULT '',
      show_school      INTEGER NOT NULL DEFAULT 0,
      updated_at       TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_by       INTEGER,  -- users.id; a plain number, like action_log.user_id
      CHECK (NOT (retired = 1 AND stay_at_home = 1))
    );
    CREATE INDEX IF NOT EXISTS idx_person_work_code ON person_work(occupation_code);

    -- Words this congregation uses for a job that the O*NET list does not
    -- know ("pulpit minister"), added by whoever looks after the directory.
    CREATE TABLE IF NOT EXISTS work_local_terms (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      term       TEXT    NOT NULL,
      code       TEXT    NOT NULL,
      added_by   INTEGER,
      added_at   TEXT    NOT NULL DEFAULT (datetime('now')),
      UNIQUE (term COLLATE NOCASE, code)
    );

    -- Categories members added for their work, beside the 23 fields that come
    -- with the job list (lib/workCategories.js). Referred to as "c" and the id.
    CREATE TABLE IF NOT EXISTS work_categories (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT    NOT NULL,
      created_by INTEGER,  -- users.id
      created_at TEXT    NOT NULL DEFAULT (datetime('now')),
      UNIQUE (name COLLATE NOCASE)
    );
  `);

  // The category each occupation was put in by hand: a field id ("29"), a
  // member-added category ("c4"), or empty to go by the job's code.
  addColumn('person_work', 'occupation_category', "TEXT NOT NULL DEFAULT ''");
  addColumn('person_work', 'second_category',     "TEXT NOT NULL DEFAULT ''");

  // ── Member Map ──────────────────────────────────────────────────────────────
  // The Member Map tab on the directory (lib/memberMap.js) puts each household
  // on a Google map. `map_hidden` leaves a household off: set on everybody at
  // the address, and a household with it on anybody is left off. Kept on the
  // person, not the address, so moving house does not quietly put a family
  // back on. Only whoever looks after the directory can set it (a safety case,
  // say); members cannot take their own home off (Blair, Dec 19, 2026).
  addColumn('directory', 'map_hidden', 'INTEGER NOT NULL DEFAULT 0');

  // Households that left themselves off while members still could go back on.
  // Who did it is in the action history: a member's own change was written
  // under `my-household`, the church office's under `directory`. Only a
  // household whose latest Member Map change was its own "leave us off" is put
  // back, so a household the church office left off stays off. Each one put
  // back gets a `directory` entry of its own, which is newer, so this finds
  // nothing to do the next time the server starts.
  {
    const mapChanges = db.prepare(
      "SELECT id, area, details FROM action_log WHERE entity = 'member map' ORDER BY id DESC"
    ).all();
    const latest = new Map();  // directory id -> the newest change that named it
    for (const change of mapChanges) {
      let details = {};
      try { details = JSON.parse(change.details || '{}'); } catch { /* skip it */ }
      for (const id of Array.isArray(details.household) ? details.household : []) {
        if (!latest.has(id)) latest.set(id, { area: change.area, hidden: details.hidden === true });
      }
    }
    const selfHidden = [...latest].filter(([, c]) => c.area === 'my-household' && c.hidden).map(([id]) => id);
    const person = db.prepare('SELECT id, name, map_hidden FROM directory WHERE id = ?');
    const unhide = db.prepare('UPDATE directory SET map_hidden = 0 WHERE id = ?');
    const note   = db.prepare(`
      INSERT INTO action_log (user_id, user_name, area, action, entity, entity_id, summary, details)
      VALUES (NULL, 'the site', 'directory', 'update', 'member map', ?, ?, ?)
    `);
    const back = selfHidden.map(id => person.get(id)).filter(p => p && p.map_hidden);
    if (back.length) {
      db.transaction(() => {
        for (const p of back) unhide.run(p.id);
        note.run(
          String(back[0].id),
          `Put ${back.map(p => p.name).join(', ')} back on the Member Map: members can no longer leave their own home off`,
          JSON.stringify({ household: back.map(p => p.id), hidden: false }),
        );
      })();
    }
  }

  // Where Google found each address, so the map is not looked up afresh on
  // every visit. Google's terms allow keeping a found position for 30 days,
  // so a row older than that is looked up again. `status` is 'ok' or
  // 'not-found' (an address Google could not place, retried on the same
  // schedule in case it was corrected).
  db.exec(`
    CREATE TABLE IF NOT EXISTS geocodes (
      query       TEXT PRIMARY KEY,
      status      TEXT NOT NULL DEFAULT 'ok',
      lat         REAL,
      lng         REAL,
      geocoded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // ── Address checks ─────────────────────────────────────────────────────────
  // How a household's address was last set by Move household
  // (lib/householdMove.js): picked from Google's address lookup ('lookup') or
  // typed in by hand because the lookup did not have it ('manual'). `query`
  // is the address as it was then (lib/memberMap.js queryOf), so the row only
  // speaks for the address while it is still the one on file: anybody who
  // edits the address another way leaves it unchecked again. A place id is
  // the one thing from Google its terms let a site keep for good.
  db.exec(`
    CREATE TABLE IF NOT EXISTS address_checks (
      directory_id    INTEGER PRIMARY KEY REFERENCES directory(id) ON DELETE CASCADE,
      query           TEXT    NOT NULL,
      source          TEXT    NOT NULL,
      place_id        TEXT    NOT NULL DEFAULT '',
      checked_at      TEXT    NOT NULL DEFAULT (datetime('now')),
      checked_by      INTEGER,  -- users.id; a plain number, like action_log.user_id
      checked_by_name TEXT    NOT NULL DEFAULT ''
    );
  `);

  // ── Birthdays and anniversaries from profiles ──────────────────────────────
  // A person's birthday and wedding anniversary, typed on their profile by
  // their household or whoever looks after the directory (lib/personDates.js).
  // Month and day show on Birthdays & Anniversaries for every member; the
  // years are for the church office only (admins and directory keepers), to
  // help organize groups. None of it comes from capshawchurch.org, so a row
  // here keeps its person through the sync (lib/directorySync.js).
  db.exec(`
    CREATE TABLE IF NOT EXISTS person_dates (
      directory_id      INTEGER PRIMARY KEY REFERENCES directory(id) ON DELETE CASCADE,
      birth_month       INTEGER,
      birth_day         INTEGER,
      birth_year        INTEGER,
      anniversary_month INTEGER,
      anniversary_day   INTEGER,
      anniversary_year  INTEGER,
      updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by        INTEGER  -- users.id; a plain number, like person_work.updated_by
    );
  `);

  // ── Married couples ─────────────────────────────────────────────────────────
  // Who is married to whom, so what a couple shares (their wedding
  // anniversary) is kept once for both of them instead of on two profiles
  // that can disagree (lib/spouses.js). Two rows per couple, one from each
  // side, so each person has at most one spouse and either one's row is a
  // single lookup. Removing either person removes both rows.
  //
  // The first time this table appears, couples the portal already treated as
  // one on Birthdays & Anniversaries are linked from what is on file
  // (lib/spouseLinks.js).
  const spousesExisted = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'spouses'").get();
  db.exec(`
    CREATE TABLE IF NOT EXISTS spouses (
      directory_id INTEGER PRIMARY KEY REFERENCES directory(id) ON DELETE CASCADE,
      spouse_id    INTEGER NOT NULL    REFERENCES directory(id) ON DELETE CASCADE,
      linked_at    TEXT    NOT NULL DEFAULT (datetime('now')),
      linked_by    INTEGER  -- users.id; a plain number, NULL when linked from what was on file
    );
    CREATE INDEX IF NOT EXISTS idx_spouses_spouse ON spouses(spouse_id);
  `);
  if (!spousesExisted) require('./lib/spouseLinks').linkCouplesOnFile(db);

  // ── Welcome tour ────────────────────────────────────────────────────────────
  // The guided tour a member is offered the first time they open the portal
  // after an admin approves them (lib/memberTour.js), and how each run of it
  // went, for Admin → Welcome Tour. Only that the tour was taken and how far
  // and how long — nothing anybody typed on the pages it visits.
  //
  //   member_tour        one row per account: where their first tour stands
  //   member_tour_runs   each time somebody takes the tour, first or again
  //   member_tour_steps  each step of a run: when it was reached, how long it
  //                      was looked at, and how many times it was opened
  const tourExisted = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'member_tour'").get();
  db.exec(`
    CREATE TABLE IF NOT EXISTS member_tour (
      user_id           INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      -- due | postponed | started | completed | ended | declined | not-needed
      status            TEXT    NOT NULL DEFAULT 'due',
      created_at        TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_at        TEXT    NOT NULL DEFAULT (datetime('now')),
      first_prompted_at TEXT,
      last_prompted_at  TEXT,
      prompts           INTEGER NOT NULL DEFAULT 0,
      postponed_at      TEXT,
      postpones         INTEGER NOT NULL DEFAULT 0,
      declined_at       TEXT,
      -- The run their standing follows: their first, or the one started after
      -- an admin offered the tour again.
      run_id            INTEGER,
      -- An admin's "offer it again": who and when, so the report can say why.
      reset_at          TEXT,
      reset_by          INTEGER
    );

    CREATE TABLE IF NOT EXISTS member_tour_runs (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind            TEXT    NOT NULL,             -- first | again
      source          TEXT    NOT NULL,             -- first-sign-in | how-it-works | menu
      device          TEXT    NOT NULL DEFAULT '',  -- phone | tablet | computer
      screen_width    INTEGER,
      steps_total     INTEGER NOT NULL DEFAULT 0,
      started_at      TEXT    NOT NULL DEFAULT (datetime('now')),
      last_seen_at    TEXT    NOT NULL DEFAULT (datetime('now')),
      ended_at        TEXT,
      outcome         TEXT,                         -- completed | ended-early; empty while open
      last_step       TEXT    NOT NULL DEFAULT '',
      last_index      INTEGER NOT NULL DEFAULT 0,
      furthest_index  INTEGER NOT NULL DEFAULT 0,
      active_seconds  INTEGER NOT NULL DEFAULT 0,
      back_presses    INTEGER NOT NULL DEFAULT 0,
      resumes         INTEGER NOT NULL DEFAULT 0,
      -- The profile checklist (lib/memberTour.js) when the run began and ended.
      profile_before  TEXT    NOT NULL DEFAULT '',
      profile_after   TEXT    NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_member_tour_runs_user ON member_tour_runs(user_id);

    CREATE TABLE IF NOT EXISTS member_tour_steps (
      run_id          INTEGER NOT NULL REFERENCES member_tour_runs(id) ON DELETE CASCADE,
      step            TEXT    NOT NULL,
      step_index      INTEGER NOT NULL,
      first_seen_at   TEXT    NOT NULL DEFAULT (datetime('now')),
      active_seconds  INTEGER NOT NULL DEFAULT 0,
      views           INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (run_id, step)
    );
  `);
  // The tour is for people seeing the portal for the first time. Anybody
  // already using it when the tour arrived is not offered it on their own: they
  // have opened a page as a member, or signed in since being approved (or were
  // approved before approvals were dated, and have signed in). An admin can
  // still offer it to any of them from Admin → Welcome Tour.
  if (!tourExisted) {
    db.exec(`
      INSERT OR IGNORE INTO member_tour (user_id, status)
      SELECT u.id, 'not-needed' FROM users u
       WHERE u.role <> 'pending'
         AND (EXISTS (SELECT 1 FROM portal_visits v WHERE v.user_id = u.id)
              OR (u.last_login IS NOT NULL AND (u.approved_at IS NULL OR u.last_login > u.approved_at)))
    `);
  }

  // ── Directory data grid ─────────────────────────────────────────────────────
  // Whoever looks after the directory can change many people at once from the
  // data grid (lib/directoryGrid.js), and clear somebody off one of its
  // validation reports with a reason ("has no email by choice").
  //
  //   directory_grid_saves     each save from the grid: every cell it changed,
  //                            from and to, so it can be undone. Kept here and
  //                            not in the action history, which leaves birth
  //                            years out (lib/personDates.js describe).
  //   directory_report_waivers one row per person per report they are marked
  //                            "not applicable" on, with who said so and why.
  db.exec(`
    CREATE TABLE IF NOT EXISTS directory_grid_saves (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER,  -- users.id; a plain number, like action_log.user_id
      user_name  TEXT    NOT NULL DEFAULT '',
      created_at TEXT    NOT NULL DEFAULT (datetime('now')),
      -- JSON: [{ id, name, field, from, to }]
      changes    TEXT    NOT NULL DEFAULT '[]',
      -- The save this one undid, when it was an undo.
      undo_of    INTEGER,
      undone_by_save INTEGER
    );

    CREATE TABLE IF NOT EXISTS directory_report_waivers (
      directory_id INTEGER NOT NULL REFERENCES directory(id) ON DELETE CASCADE,
      report       TEXT    NOT NULL,
      reason       TEXT    NOT NULL DEFAULT '',
      created_by   INTEGER,  -- users.id
      created_by_name TEXT NOT NULL DEFAULT '',
      created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (directory_id, report)
    );
  `);

  // directory_update_mails: each "please update your profile" email sent from
  // Member Directory → Data validation, so the tab can say when the last one
  // went out, by whom, and to how many. The messages themselves are in
  // mail_outbox with the context 'directory-update:<id>'.
  db.exec(`
    CREATE TABLE IF NOT EXISTS directory_update_mails (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      sent_at      TEXT    NOT NULL DEFAULT (datetime('now')),
      sent_by      INTEGER,  -- users.id; a plain number, like action_log.user_id
      sent_by_name TEXT    NOT NULL DEFAULT '',
      -- The report it was limited to, or '' for everyone in the directory.
      report       TEXT    NOT NULL DEFAULT '',
      note         TEXT    NOT NULL DEFAULT '',
      addresses    INTEGER NOT NULL DEFAULT 0,
      people       INTEGER NOT NULL DEFAULT 0,
      no_email     INTEGER NOT NULL DEFAULT 0,
      test_mode    INTEGER NOT NULL DEFAULT 0
    );
  `);

  // ── Phone notifications (server/lib/push.js) ──────────────────────────────
  // push_subscriptions: each device a member turned phone notifications on
  // for, with the push address and keys its browser gave. One address is one
  // device, so it is unique; a device that a push service says is gone is
  // deleted. push_outbox: copies of bell notifications waiting to be pushed,
  // held until send_after (the end of quiet hours) and claimed by attempts.
  // users.push_prefs: which groups of notifications a member wants on their
  // phone, and their quiet hours, as JSON; '{}' means the defaults.
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint     TEXT    NOT NULL UNIQUE,
      p256dh       TEXT    NOT NULL,
      auth         TEXT    NOT NULL,
      label        TEXT    NOT NULL DEFAULT '',
      failures     INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
      last_sent_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);

    CREATE TABLE IF NOT EXISTS push_outbox (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind       TEXT    NOT NULL DEFAULT '',
      title      TEXT    NOT NULL,
      page       TEXT    NOT NULL DEFAULT '',
      send_after TEXT    NOT NULL DEFAULT (datetime('now')),
      attempts   INTEGER NOT NULL DEFAULT 0,
      sent_at    TEXT,
      created_at TEXT    NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_push_outbox_due ON push_outbox(sent_at, send_after);
  `);
  addColumn('users', 'push_prefs', "TEXT NOT NULL DEFAULT '{}'");

  // The sets every congregation starts with, each put in once by its slug.
  const memoryDefaults = require('./lib/memoryVerses/defaults');
  const hasSet = db.prepare('SELECT 1 FROM memory_sets WHERE slug = ?');
  const addSet = db.prepare(`
    INSERT INTO memory_sets (slug, title, description, category, difficulty, audience, translation, tags, built_in, created_by_name)
    VALUES (@slug, @title, @description, @category, @difficulty, @audience, @translation, @tags, 1, 'Built in')
  `);
  const addVerse = db.prepare('INSERT INTO memory_verses (set_id, position, reference, text) VALUES (?, ?, ?, ?)');
  db.transaction(() => {
    for (const set of memoryDefaults.SETS) {
      if (hasSet.get(set.slug)) continue;
      const id = addSet.run({ ...set, translation: memoryDefaults.TRANSLATION, tags: JSON.stringify(set.tags || []) }).lastInsertRowid;
      set.verses.forEach((verse, i) => addVerse.run(id, i, verse.reference, verse.text));
    }
  })();

}

module.exports = { initSchema };
