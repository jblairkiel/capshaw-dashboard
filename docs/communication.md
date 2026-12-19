# Communication

[← Back to the README](../README.md) · [All guides](README.md)

Comments and notifications, email, the weekly newsletter, livestreams and bug reports.

## Comments & Notifications

### Comments on any event

Every event in the portal carries a conversation: a group's meeting, and any
dated row on the announcement board (which is what the church calendar shows).
One table, one router and one component serve both — a comment names its
subject with a pair, `subject_type` and `subject_id`, so a third kind of event
later needs none of them written again.

Each kind decides for itself who may take part, in
`server/lib/eventComments.js`:

| Kind | Who reads it | Who replies | Who can remove somebody else's |
|---|---|---|---|
| `group-event` | The group's roll — or, for a draft, its leaders only | The same, unless the meeting is cancelled | The group's leaders, and the group manager |
| `announcement` | Anybody signed in | Any confirmed member | Whoever holds `announcements` or `calendar` |

A draft meeting's thread follows the meeting: the leaders can talk it over
before they post it, and nobody else can read it or reply, exactly as the
meeting itself is served.

You may edit your own words and nobody else's — a leader can take a comment
down, but nobody can change what somebody else said. A removed comment is kept
with `deleted_at` set and shown as a gap that says so, because a thread that
quietly loses a message reads as though it never had one.

### Notifications

The bell in the header is what has happened that somebody has not seen yet.
The site could already send email, and still does — but email is a copy that
leaves. A notification is the thing itself: unread until it is opened, carrying
the page it is about so the bell can go there, and written when the change is
saved rather than when a mail server answers.

| Kind | Who is told |
|---|---|
| `group-event-published` | Everybody on the group's roll |
| `group-event-updated` | Everybody who said they were coming |
| `group-event-cancelled` | Everybody on the roll |
| `group-event-rsvp` | The group's leaders, on a new answer |
| `group-event-signup` | The group's leaders |
| `group-event-comment` | The leaders, the poster, everybody who answered, and everybody who replied before |
| `announcement-comment` | Whoever looks after the board, and everybody already in the thread |
| `group-membership` | The person added to a group, or made its leader |
| `bug-report-new` | Every admin, when somebody files a bug report |
| `bug-report-status` | Whoever filed it, when an admin moves it through triage |
| `serving-changed` | Whoever the schedule keeper puts on a slot, takes off it, or whose slot moves |
| `communion-prep-changed` | Whoever the keeper puts down for a month or takes off it; the keeper, when a member takes their own name off |
| `signup-changed` | Whoever is put on or taken off a sign-up by somebody else, or whose date moves or list goes; whoever made the list, when somebody takes their own name off |
| `group-changed` | Whoever is taken off a group's roll; the whole roll when a group is retired or deleted |
| `rotation-changed` | Whoever is taken off a rotation, or whose turn still to come is cancelled |
| `areas-changed` | A member an admin gives an area to, or takes one from |

### Telling the person a change concerns

Whenever one person does something another is counting on — or now has to count
on — that person is told, on the bell and by email, from `server/mail/notices.js`:

| Page | What | Who is told |
|---|---|---|
| Serving Schedule | The keeper writes a name into a slot, changes it, moves the slot, or removes it | Whoever is put in, and whoever is taken out |
| Communion Preparation | The keeper puts somebody down for a month, or replaces or clears them | That person |
| Communion Preparation | A member takes their own name off | Whoever keeps the list (admins, if nobody does) |
| Sign-Ups | Somebody else puts your name down or takes it off | You |
| Sign-Ups | You take your own name off | Whoever made the list |
| Sign-Ups | A date you are on moves, or the list is deleted | Everybody on it |
| Church Groups | Taken off a roll; a group retired or deleted | The member(s) |
| Church Groups | A posted meeting deleted rather than cancelled | The roll, exactly as a cancellation |
| Church Groups | Somebody drops what they were bringing | The leaders — or the person, if a leader dropped it for them |
| Rotations | Taken off a rotation; a turn still to come cancelled | That person |
| Members & Access | An area given or taken away | The member, with what the area is |

The same rules everywhere: nobody is told about their own doing; a change to
something already past (a Sunday gone, a month over, an old turn) tells nobody;
a page that keeps only a typed name finds the person only when exactly one
directory entry has that name; and a notice never stops a change from saving.
The email goes to the directory address, else a linked account's; somebody with
neither still gets the bell if they have an account. Each page's notices are
their own line on the Emails page (`notice:<page>:…`), so Email Delivery can
switch them separately.

Two things it deliberately does not do: nobody is ever notified about their own
doing, and opening the panel does not mark everything read — reading a list is
not the same as dealing with what is in it. Picking one marks that one and
opens the page it is about.

Everything is scoped to the account asking. The user id comes from the session,
and the ids a request names are matched against it in the `WHERE` clause, so
there is no way to read or clear somebody else's bell.

### Phone notifications

A copy of a bell notification on a member's phone, as standard web push
(`server/lib/push.js`, `client/public/sw.js`). It is free and needs no app: the
portal signs each push with its own key pair (`VAPID_*` in `.env`) and the
phone maker's push service (Apple, Google or Mozilla) delivers it.

- **Off until turned on.** A member turns it on for each device in
  **Settings → Notifications → Phone notifications**. The phone asks for
  permission only after that tap. On an iPhone or iPad it works only from the
  portal's Home Screen icon (iOS 16.4 or later), so in Safari the card shows how
  to add the icon instead.
- **What goes.** Every bell kind is in one of six groups. Serving and turns,
  meetings and groups, and worship planning are on by default; replies, classes
  and site upkeep are off. Each member can change them.
- **Only the title.** A push carries the notification's one-line title and the
  page it opens, never its details, because lock screens are seen by others.
- **Quiet hours.** 9 PM to 7 AM church time by default; a push in them waits in
  `push_outbox` until they end. Members can change the hours or turn them off.
- **Test mode.** Until `PUSH_TEST_MODE=off`, only admins' devices get pushes.
  **Send a test notification** works for anyone, to their own devices.
- **Sending.** `notify()` queues the copies after writing the bell entries; a
  sweep every 30 seconds sends what is due. A device its push service says is
  gone is forgotten. A push not sent within two days is dropped.
- **Badge.** The Home Screen icon shows the bell's unread count where the phone
  supports it, and the bell keeps it in step as notifications are read.

## Email

Workflow notifications, account mail, and distribution groups. **Church Office →
Email Groups** manages who is on each list and shows what the site has recently
tried to send.

`server/mail/notify.js` turns workflow events into messages;
`server/mail/accounts.js` handles the four about accounts themselves — the
confirmation link, the note to somebody who already has an account, the "waiting
for approval" nudge to the admins, and the "your account is ready" to the person.

> [!IMPORTANT]
> **Registration needs working mail.** The confirmation link only reaches people
> once `SMTP_HOST` is set and `MAIL_REDIRECT_TO` is cleared. Until then the
> messages sit in the outbox — nothing is lost, but nobody can finish
> registering, so an admin has to read the link out of `mail_outbox` or invite
> people through Google or Facebook instead.

### Test mode is the default

> [!WARNING]
> Real email is off until `MAIL_REDIRECT_TO` is cleared. Every message goes to that one address instead.

While `MAIL_REDIRECT_TO` is set, **every** message is delivered to that one
address instead of its real recipient, with the intended recipient recorded on
the row and stated at the top of the body. Left unset, it defaults to an
address no mail server delivers to, so real delivery has to be opted into rather than
avoided — a mistake in a workflow, a group, or a test cannot mail the
congregation. Clearing `MAIL_REDIRECT_TO` is the single explicit step that lets
this site write to real people.

| Variable | Effect |
|---|---|
| `MAIL_REDIRECT_TO` | Everything goes here instead of the real recipient. Set it on the server to the inbox that should collect test mail. Unset, mail goes nowhere. **Set it empty to send for real.** |
| `SMTP_HOST` / `SMTP_PORT` | Mail server. With no host, messages queue but are not sent — nothing is lost. |
| `SMTP_USER` / `SMTP_PASS` | Credentials, if the server needs them. |
| `MAIL_FROM` | The From address. |

### The outbox

Messages are queued in `mail_outbox` and sent from there, so a slow or
unreachable mail server never blocks the request that caused it, and there is a
record of what the site tried to send. Queueing happens *inside* the database
transaction that caused it and sending happens *after* it commits — so an
action that fails and rolls back sends nothing at all. Failures are retried up
to three times, then marked failed with the error kept. A sweep every five
minutes picks up anything queued while mail was down.

### Distribution groups

Seeded with **elders, deacons, men, women, announcements** and **groups 1–6**,
each starting empty. A member is either a directory person — so their address
follows the directory, and correcting it there fixes every group they are in —
or a plain address for somebody not in the directory. Anyone with no address on
file is reported rather than silently skipped, so a gap in the directory does
not look like a delivery that worked. Somebody in three groups still receives
one copy.

> [!NOTE]
> **A group is a list this site sends to, not a mailbox.** An address people can
> write *to* — `elders@capshawchurch.org` — has to be created with your mail
> provider (Google Workspace, your host's control panel), which no application
> can do for you. Once such an alias exists you can also just add it to the
> relevant group here as a plain address.

### What gets sent

- **A task lands on you** — the person named, or everyone holding the role the
  task is waiting on. Role mail goes only to people holding *exactly* that role,
  so a member-level task never mails the whole congregation.
- **A workflow finishes** — the person who started it, plus any distribution
  group the outcome names. An outcome copies a list by naming it:
  `notifyGroups: ['announcements']`.
- **A group's meeting is posted** — the group's distribution list, which is its
  roll mirrored. Cancelling tells the same list; changing the details of a
  posted meeting tells only the people who said they were coming, because
  telling a whole group about a meeting they never answered is how a list gets
  muted.
- **A service is submitted** — whoever holds `worship-order` (the admins, if
  nobody does), the first time a song leader submits it. Changes after that
  go to their bell rather than their inbox.
- **You are leading singing** — the song leader on the Serving Schedule, four
  days and one day before the service, linking to it (see
  [Upcoming Service](worship-and-serving.md#upcoming-service)).

## Weekly Newsletter

**Church Office → Weekly Newsletter** builds the congregation's newsletter for
one week and exports it as a `.docx` or a `.pdf`, laid out like the printed
one: a banner, a verse, a column of grey cards beside the prayer panel, then a
two-week duty roster with the leadership and contacts under it.

The page is in two halves, and the split is the whole idea.

**What the portal already knows** is queried live every time the newsletter is
built, so a correction on the page that owns it is a correction in the export:

| Section | Comes from |
|---|---|
| Reminders | Announcements — the dated events in the next 60 days, then the standing notices |
| Last Week's Data | Attendance — last week's Sunday morning worship and Wednesday counts |
| Anniversaries, Birthdays | Birthdays & Anniversaries |
| Duty Roster | Serving Schedule — this Sunday and next, and the Wednesday after each |
| Elders (with telephone numbers), Deacons (with their primary responsibility) | Elders & Deacons |
| Groups, Key Email Contacts | Email Groups |

**What nobody else keeps** is typed on the page and stored per week in
`bulletin_issues`: the prayer lists (Updates, Ongoing, Shut-Ins, Pregnancies,
Evangelists We Support), the verse, the offering and building totals, and who
leads each fellowship group. One entry to a line; a section left empty is left
out of the newsletter rather than printed as a bare heading.

Opening a week that has never been written offers the previous week's words to
edit rather than an empty box, and the page says so — nothing is saved until
somebody saves. Last week's collection is the one field a new week does not
inherit, since repeating it would report a number that was never counted.
Exporting saves first, so what is on the screen is what is in the file.

Reading a week is open to anybody signed in. Writing and exporting need the
`bulletin` area: an export goes out to the congregation under the church's
name, rather than being another view of records the portal already shows.

### Changing the parts that are not records

Both lists are ordered by surname, not by the name as typed — `ORDER BY name`
would open the deacons with Abel Morrow. A deacon may look after several
things and the Elders & Deacons page lists them all; the newsletter has room
for one, so it prints the first, and takes the first of a line that packs
several together ('Treasurer & Finance / New Building'). What is left is
clipped at `deaconDutyMaxLength`.

The masthead, its banner artwork, the service times, the congregation's
evangelist, the website admins, the duty roster's job list, the reminder
window and the newsletter's palette are facts rather than records — nothing in
the portal edits them. They live in `server/lib/bulletinConfig.js`, which is
where to change the phone number or add a job to the roster. The banner itself
is `server/assets/masthead.jpg`, stored already lightened so the navy title
reads over it.

### Notes on the two files

Both renderers walk the same composed object, which is what keeps the two
files saying the same thing. The `.docx` is assembled as OOXML and zipped with
`jszip` (the same library `routes/documents.js` reads an uploaded one back
with); the `.pdf` is drawn with `pdfkit`, which is pure JavaScript and so
needs nothing added to the runtime image.

Three things about the layout are worth knowing before changing it:

- The printed newsletter positions its content in floating text boxes at fixed
  sizes. Word does not reflow between those, so a week with a longer prayer
  list would silently clip off the page. Every panel is a **table cell**
  instead, which looks the same and grows. The banner is the one thing still
  floated, because a masthead is a fixed-size decoration rather than content.

- A card's box is the **cell's** border, not its paragraphs'. Word will draw a
  box around a run of identically-bordered paragraphs, but some readers clip
  the left and right sides of a paragraph border at the cell edge, which left
  cards with a rule above and below and no sides.

- Nesting a table inside a cell makes Word re-fit the outer grid and throws the
  columns across the page, so there is none. **Neither is there a vertical
  merge**: spanning a cell down several rows is the obvious way to put one tall
  panel beside a stack of short ones, and Word renders it differently enough
  from every other reader to drop the merged cell's sides and bottom and to
  push the following page's content a page late — a newsletter with a blank
  second page. Every table is a single row, which is why page one's left column
  is one grey card divided by headings rather than three separate boxes, and
  why page two stacks the leadership across the width above the contacts.

Two quirks of the existing data also matter. The tables disagree about what a
date is — `MM/DD/YY` in the scraped attendance, `June 2025` plus `June 7`
across two columns of the job sheet, a bare month and day for the recurring
anniversaries, ISO from the announcement form — so
`server/lib/bulletinData.js` normalises everything to ISO and drops a row it
cannot read rather than guessing. And birthdays and anniversaries share one
table with no column saying which, while the newsletter prints them under
separate headings, so they are told apart by how the names read: a couple, or
a count of years, is an anniversary. The scraper rebuilds that table on every
sync, so the distinction cannot be stored on it.

## Livestreams

The **Livestreams** tab is the church's YouTube channel, newest first. There is
no API key: `server/lib/youtube.js` asks the channel page for its `UC…` id once,
then reads the public RSS feed YouTube publishes for every channel. The id is
kept for the life of the process and the feed for half an hour, so a page view
normally costs nothing.

If YouTube cannot be reached the page says so and still offers the channel
link — the tab never becomes an error screen. Set `YOUTUBE_CHANNEL` to point at
a different handle, or `YOUTUBE_CHANNEL_ID` to skip the lookup entirely.

## Bug Reports

**Report a problem**, at the bottom of every page, is reachable whatever
somebody is signed in as — a pending account included, since they can already
look around the whole portal and are as likely as anybody to hit something
broken. It opens a form rather than sending an email or leaving a comment
somewhere, so a report always carries the same shape and the same context.

Filing one asks for what a person actually knows — a short title, what
happened, optional steps to reproduce, how much it is in their way (*just a
little something*, *it's getting in my way*, *I can't get this done*), and
an optional screenshot. Everything else is captured from the click itself and
never typed in: which page they were on, the full URL, and their browser.

Triage is admin-only. There is no area for it — it is not one part of the
site to look after, it is the whole site, so it stays with whoever already
holds everything else. **Admin → Bug Reports** lists every report,
filterable by status, each one opening to its full description, context and
screenshot, with a status to move it through:

| Status | Meaning |
|---|---|
| `open` | Filed, not yet looked at |
| `in_progress` | Somebody is working on it |
| `resolved` | Fixed |
| `wont_fix` | Looked at, staying as it is |

A status change tells the reporter through their own bell (see
[Notifications](#notifications) above) — carrying the new status and whatever
note the admin left, but never a link back to the triage page, since only an
admin can open it. Filing a report and changing its status both land in the
action history under `bug-reports`, the same as any other write.

Screenshots are stored content-addressed, the same approach as directory
photos (`server/lib/photoStore.js`) — but in their own directory
(`CAPSHAW_BUG_SCREENSHOT_DIR`, see [Environment Variables](development.md#environment-variables)),
because the photo directory is pruned against the people the directory holds
pictures of, and a screenshot referenced by nothing there would not survive
the next sync.
