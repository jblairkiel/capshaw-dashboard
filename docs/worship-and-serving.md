# Worship and serving

[← Back to the README](../README.md) · [All guides](README.md)

The serving schedule, Sunday's order of worship, service types, rotations and the monthly worship schedule.

## Serving Schedule

The serving schedule is the one page with two audiences.

**Whoever holds `serving-schedule`** can lay out a month in one go — every
service in it, with a slot for each job that service needs and nobody against
them yet — fill or clear any slot by hand, add a one-off job, and run the
Monthly Worship Schedule workflow. Running the layout twice never doubles a
month up: slots that already exist are left alone.

### The month as a PDF

**Email everyone (PDF)** (schedule keeper only, `POST /api/serving/months/notify`)
emails each man his own jobs for the month and everyone who has not turned off
"Monthly schedule summary" the whole month — and both carry the month attached
as a PDF. The Monthly Worship Schedule workflow attaches the same PDF when it
publishes. **Download PDF** (`GET /api/serving/months/pdf?month=`) gives any
approved member the same file.

`server/lib/rosterPdf.js` draws it with pdfkit, as the newsletter is drawn, on
**landscape** Letter laid out as a duty roster: under the portal's navy banner
and gold rule, a table for each service (Sunday Worship, Sunday Evening,
Wednesday, then anything else; a job for the whole month last), its jobs down
the left on alternating cream rows and its dates across a navy header, so every
Sunday of the month reads side by side. A job a service needs more than once
(Sunday morning's six communion assists) is that many rows; a date that does
not have a job at all is left blank, and an open slot says *Needs someone* in
amber. It is set large (names 13pt bold, jobs and dates 12pt, service titles
18pt), and every job is one line: a name too long for its column is set a
point or so smaller, then shortened to an initial (F. Quarrington), and only
past that cut short. Sunday morning's whole roster fits on the first page, and
a usual month on two. A table goes over to the next page
whole when it fits there; only one too long for any page is split, with a
"(continued)" title and its dates repeated. A run of more than five nights is
split into tables of five, so no column gets too narrow.
It is made synchronously (nothing listens to pdfkit's stream, so the finished
bytes are read straight out of its buffer), which lets the workflow attach it
inside its publish step. One stored copy is attached to every message.

**Every other member** sees the roster, and that is all they can do with it —
there is no self sign-up. A slot gets a name in it two ways, and two ways
only: the Monthly Worship Schedule workflow publishing a generated draft, or
the schedule keeper filling it by hand. The one thing left that is a member's
own to change is stepping down: they may take their own name back off a slot
they are down for, however it got there. Only the schedule keeper may take
somebody else's off. Every clearing is recorded in the action history by name.

### Time away

A preference says what somebody will do; **time away** says when they will not
be here at all — a holiday, a hospital stay, a fortnight with the
grandchildren. It is a range of days, both ends included, and a single day away
is a range whose ends are the same date.

Anybody linked to the directory blocks out their own days from a **Time away**
button on the **Serving Schedule** page, which opens a dialog rather than
sitting permanently on the page — the button itself says how many days are
already blocked out. The schedule keeper can block out anybody's from
**Church Office → Service Roster**, because most people say *"we are at the
beach that fortnight"* in the foyer rather than typing it in — see that page's
**Details** dialog below. Either way the action history records who wrote it
down, so a range taken second-hand is never mistaken for one the member
entered himself.

Once days are blocked out:

| | |
|---|---|
| **The month builder** | Skips that man for the services falling inside the range, and still offers him every other Sunday — one week away never costs the whole month. A job nobody is left for is reported unfilled rather than quietly blank |
| **Signing yourself up** | Is refused for a day you have blocked out, and the answer names the range so you know which days are in the way. Clear the range and the slot is yours again |
| **The schedule keeper** | Can still write somebody into a day they are away — they may know something the range does not — but never silently: saving says so, and the roster marks the slot **away** |
| **A job with no date** | The monthly visual preparation belongs to no particular day, so nobody is ever away for it |

Time away is kept in `job_blackouts` and goes with the member if their
directory entry does. It says nothing about *why* unless somebody writes a
reason, which is shown to the schedule keeper beside the dates.

The schedule keeper can also see all of it laid out as a **calendar**, from the
"Who is away" list on the Serving Schedule page — a month grid with everybody's
name on every day their range covers, not just the day it starts. It pages
independently of the roster's own month and opens on whichever one the roster
is showing.

### Service Roster

**Church Office → Service Roster** is the page for the question that comes
before the schedule: *what will each man volunteer for?*

A man can say so himself on **My Household & Preferences** — and plenty never
will, because they say it in the foyer instead. So the schedule keeper writes
it down for him here, against the same ten roles and the same three answers
(*glad to*, *willing*, *rather not*). It is the same `worship_preferences`
rows either way; the action history records who wrote each one down and what
it changed, so a preference taken second-hand is never mistaken for one the
man typed himself.

The congregation is a grid, a row per man, summarised so the whole roster can
be scanned at once:

| | |
|---|---|
| **Who is behind each job** | Every role, with how many of the men shown are glad to do it and how many are willing. A role with nobody behind it is called out — that is the gap a schedule keeper is looking for |
| **Who to show** | Everyone, only those who have said something, or only those who have not — the last is the list to take round on a Sunday |
| **Each row** | His name, a count of what he is glad to and willing to do (or "rather not"), the days he is away, and his turns on the roster so far |
| **Details** | Opens a dialog with everything about him: the full preference editor, and his time away (block out or clear a range, the same as the Serving Schedule page's own dialog) |

What this page shows is **what somebody wants**. Whether that turns into a
slot with his name on it is the Monthly Worship Schedule workflow's to decide,
or the schedule keeper's own — there is no separate "may sign up for" list to
keep in step with it, because there is no self sign-up any more.

The Monthly Worship Schedule workflow reads these preferences when it fills a
month: it never schedules somebody who said *rather not* or who is away that
day, and among people with equally few turns it takes the one who said *glad
to* first. See [Monthly Worship Schedule](#monthly-worship-schedule).

## Upcoming Service

**Worship → Upcoming Service** is Sunday's worship on one page, a tab each:

| Tab | What it is |
|---|---|
| Order of Worship | The services coming up (every weekly service on its day — see [Service types](#service-types) and Record Keeping's settings), each as it was submitted, and the printed order of service underneath |
| Submit a Service | The song leader lays out a whole service, part by part |
| Song Tracker | What was sung, when, and who led it; analytics; and the song library |
| Song Requests | Anybody asking for a song, for a particular Sunday or any time |
| Service Parts | The worship organizer's list of parts, and the usual order of them (only for `worship-order`) |

The old **This Sunday** and **Songs We Sing** pages are tabs of it now; links
to `?page=order` and `?page=songs` still land on the right tab.

**The song library is the portal's.** Songs and service records imported from
capshawchurch.org's song database keep that site's ids; anything made here is
numbered from 1,000,000 (`PORTAL_IDS_FROM` in `server/lib/songLibrary.js`), so
an import — now one-way, from the Song Tracker's *Import* button — can never
land on top of it. Any approved member can add a song, from the header or from
any song picker, and it can be chosen everywhere at once. Whoever holds `songs`
can correct a song or merge a duplicate into the song it repeats.

**A service goes from submitted to confirmed.**

1. The song leader on the Serving Schedule for that service (or anybody holding
   `songs` or `worship-order`) opens it on *Submit a Service*. It starts in the
   usual order for that service, with the names the Serving Schedule already
   has against the parts that say which job fills them.
2. Submitting saves it and emails the worship organizer (`worship-order`),
   with the whole service in the message and a link straight to it. The
   leader can keep changing it until it is confirmed.
3. The organizer confirms it, from the email's link or the Order of Worship
   tab. Confirming writes its songs into the song tracker (`song_services` /
   `service_songs`, named the way the tracker names that service — the service
   type's *song names*), which is what the history, the analytics and the
   Record Keeping report read. The organizer can still change it afterwards,
   and the tracker follows.

**The song leader is reminded.** Whoever the Serving Schedule has leading
singing at a service is emailed four days (96 hours) before it and again the
day before (24 hours), counted from the service type's start time (church
time; kept on the Service Parts tab, and 9:00 when none is set). The email
says whether the service is submitted, waiting for the organizer, or
confirmed — the last two with the service itself — lists songs members have
asked for, and links straight to that service on *Submit a Service*
(`?page=upcoming&tab=service&date=…&service=…`). The leader's address is the
directory's, or their own account's. Each reminder is claimed in
`worship_reminders` before it is sent, so the timer in `server/index.js` can
tick every 15 minutes and a restart sends nothing twice; a server that was
down past the four-day mark sends only the final one, and a leader with no
address is tried again on the next tick. The code is
`server/mail/worshipReminders.js`.

**Parts** (`worship_parts`) each say what they collect — a song, a person, a
line of detail such as the passage or the sermon title — and, optionally,
which Serving Schedule job already names the person. The usual order
(`worship_outlines`) is one list for every service, and a service that runs
differently (Wednesday) can have its own. A plan copies each part's name, so a
renamed or retired part does not change a service already submitted.

**Requests** (`song_requests`) go *open* → *planned* when a submitted service
has the song (the asker is told in their bell) → *done* when that service is
confirmed. Changing the service so it no longer has the song puts the request
back to open. The asker can withdraw it; `songs` or `worship-order` can
decline it, mark it sung, or reopen it.

The code is `server/lib/worshipPlans.js` and `server/routes/worship.js`
(`/api/worship`), `server/lib/songLibrary.js` and the library routes in
`server/routes/songTracker.js`, and `client/src/components/UpcomingServiceView.jsx`
with its tabs in `client/src/components/upcoming/`.

## Service types

Attendance is recorded against a service, and the service is picked from a list
rather than typed afresh each time — so two records of the same service always
agree on its name, and the filters and the CSV export group the way anybody
would expect.

That list is **an admin's to keep**, not the attendance area's: every record has
to agree on it, so it is not one page's to change. Admins reach it from
**Attendance → Service types** (and, like every other table, from Admin
→ Church Records).

| Action | What it does |
|---|---|
| Add | Offers a new service on the attendance form |
| Rename | Changes what the form offers. Attendance already recorded **keeps the name it was saved under** — nothing is rewritten behind anybody's back |
| Retire | Takes a service off the form without touching the records made under it. A retired service can be brought back |
| Reorder | Sets the order the form offers them in |

Editing a record whose service has since been renamed or retired keeps that
service selected, marked *no longer offered*, so correcting a count never
silently reassigns it to something else.

The list is seeded on first run from the services already present in the
attendance table, so an existing database keeps working with nothing to do. A
database with no attendance yet gets this congregation's usual services, which
an admin can then change.

## Rotations

**Our Church Family → Rotations** is for anything the church takes in turns —
teaching the ladies' class, hosting a baby shower — so nobody has to remember
who went last (`server/lib/rotations.js`, `server/routes/rotations.js`).

Each rotation is an ordered line of people from the member directory
(`rotation_members.position`):

| | |
|---|---|
| **Next up** | The first person in the line who is not sitting out |
| **Give a turn** | Writes it to `rotation_turns` (date and note optional) and sends that person to the back. Usually whoever is next up; when somebody else steps in, *they* go to the back and next up keeps their place |
| **Upcoming / History** | A turn dated after today is upcoming. Cancelling an upcoming turn puts that person back at the front; removing an old one only takes it out of the history |
| **Send to the back** | Passing without a turn — nothing is written down |
| **Sitting out** | Keeps their place, but is passed over until they are back in |
| **Reorder** | Move up / down. Tells nobody |

A turn keeps the name it was given under, so the history still reads properly
after somebody leaves the directory.

**Who does what.** Everybody signed in sees every active rotation. Whoever holds
the `rotations` area starts one, chooses its **coordinators** (directory people,
matched to an account by `users.directory_id`, as group leaders are), and can
retire it (hidden but kept) or delete it with its history. A coordinator runs
only their own: the line, its order, its turns, and its name and description.

**Telling whoever is next.** When a rotation moves on — a turn is given, or
somebody is sent to the back — whoever is next up then is emailed
(`server/mail/rotations.js`, context `rotation:<id>:next-up`) and gets a
notification in the bell. `rotations.notified_directory_id` remembers who was
last told, so one wait is one email however often the rotation is touched.
Setting a rotation up, reordering it and sitting somebody out tell nobody; a
coordinator's **Let them know** tells whoever is next up straight away. The
address is the directory entry's, else a linked account's; somebody with
neither is shown as *No email* to the coordinators.

**Telling somebody about their turn.** Two more messages, each an email and a
bell notification:

- **Given a turn** (`rotation:<id>:turn:<turnId>:given`) — sent when a
  coordinator gives somebody a turn dated today or later: what, when and the
  note. A turn written down after the fact (no date, or a past one) tells
  nobody, and nor does a coordinator giving themselves a turn.
- **Reminder** (`rotation:<id>:turn:<turnId>:reminder`) — a week before a dated
  turn, from the same 15-minute timer as the other reminders
  (`server/mail/rotations.js` → `tick`). Each is claimed on the turn
  (`rotation_turns.reminded_at`) before it is sent, so a restart never sends it
  twice. A turn given less than a week ahead is claimed when it is given, since
  the first message already said when. A cancelled turn, a turn on a retired
  rotation, and a turn whose day has come get none; somebody with no address
  or account is tried again on the next tick.

**Permanent links.** Each rotation has its own address,
`/?page=rotations&rotation=<id>`. The address bar holds it while the rotation
is open (as Sign-Ups does), **Copy link** on the rotation copies it, and every
rotation email links to it. A link to a rotation that has since been deleted
says so and offers the list instead.

The endpoints, under `/api/rotations`: `GET /`, `GET /people`, `GET /:id`;
for the area, `POST /`, `DELETE /:id` and `PUT /:id/coordinators`; for a
coordinator, `PATCH /:id`, `POST /:id/members`, `DELETE /:id/members/:directoryId`,
`PATCH /:id/members/:directoryId` (sitting out), `POST /:id/members/:directoryId/back`,
`PUT /:id/order`, `POST /:id/turns`, `DELETE /:id/turns/:turnId[?requeue=1]` and
`POST /:id/remind`. Every change is in the action history under **Rotations**.

## Monthly Worship Schedule

A workflow that builds a month of worship assignments from the preferences
people set on My Household, owned by the **`serving-schedule`** area. (The
Serving Schedule page can also lay out an empty month directly — see
[Serving Schedule](#serving-schedule). This workflow is the version that fills
the names in for you.)

### How a month is built

`server/workflows/scheduling.js` is pure and deterministic — the same month and
preferences always give the same schedule. Its rules, in order:

1. Never schedule somebody who marked themselves **unavailable** for that role,
   or who has blocked that day out as [time away](#time-away).
2. Never schedule the same person twice in one service.
3. **Spread the load** — whoever has had the fewest turns goes next.
4. On equal turns, someone who said they are *glad to* goes ahead of someone
   merely *willing*.
5. Any remaining tie breaks by name, so the result is stable.

Load deliberately beats keenness. Ordering by keenness first would hand the one
eager song leader every Sunday in the month while a willing volunteer sat idle,
which is not what anybody would do by hand.

A role nobody can cover is **reported as unfilled** rather than left quietly
blank, since an empty slot is the thing the schedule keeper most needs to see
— and, with no self sign-up, filling it by hand is the only way it gets one.

### Running it

Start it from Workflows, choose a month and which services to fill, and a draft
appears as a table on the workflow screen. From there:

- **Try a different draft** regenerates — a different but equally fair split.
- **Publish to the roster** writes it and sends the emails.
- **Abandon** closes it, having written nothing.

Nothing reaches `job_assignments` until publish, so a draft can be regenerated
freely. Publishing replaces only its own month, so publishing June never
disturbs May, and publishing twice does not double it up.

### Who hears about it

- **Everyone given a turn** gets their own assignments — just theirs, not the
  whole month — with a reminder that taking themselves off a slot on the
  Serving Schedule, if they cannot make one, leaves it for the coordinator to
  fill. Addresses come from matching the roster name back to the directory;
  anyone who cannot be matched is recorded on the workflow rather than
  dropped in silence.
- **The whole month** goes to every user who has not opted out. Everyone is
  opted in by default (`users.wants_monthly_report`); the toggle is on **My
  Info → Email**, and turning it off does not stop the emails about jobs you
  are personally given.
