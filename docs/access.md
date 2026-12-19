# Access and roles

[← Back to the README](../README.md) · [All guides](README.md)

Who can see and change what, the action history, and viewing the portal as a member.

## Roles & Areas

Access is two separate questions, deliberately kept apart.

**What is this account?** — its `role`, which is a ladder:

| Role | Is |
|---|---|
| `pending` | Waiting on an admin. An account registered with an email address and password cannot sign in at all while it is `pending`; one that came from Google or Facebook can look around the portal but cannot create or edit anything. |
| `approved` (Member) | Bible class questions, the lesson planner, site updates, their own household's details and worship preferences, and signing up for serving jobs. |
| `admin` | Everything, including every area below, the action history, bug report triage, who may sign in, and direct editing of every database table. |

**What does this account look after?** — its *areas*, which are **not** a
ladder. Each area is the Add, Edit and Delete buttons on one part of the site;
holding one says nothing whatever about the others. Admins hold every area
implicitly, and nobody else holds one until an admin grants it.

| Area | The page it unlocks | What the holder can do |
|---|---|---|
| `worship-order` | Upcoming Service | Confirm or change the services song leaders submit, keep the list of service parts and their usual order, and upload the printed order of service — see [Upcoming Service](worship-and-serving.md#upcoming-service) |
| `songs` | Upcoming Service | Submit any service's songs, tidy the song library (correct or merge songs), answer song requests, and import history from capshawchurch.org |
| `announcements` | Announcements | Write, edit and retire announcements and events |
| `serving-schedule` | Serving Schedule, Service Roster | Build a month of worship jobs, fill or clear any slot, and record what each man will volunteer for and the days he is away |
| `attendance` | Attendance | Record attendance counts and correct earlier ones (the list of services they pick from is an admin's — see [Service types](worship-and-serving.md#service-types)) |
| `visitors` | Guests | Add guests, keep their details and comments, record their visits |
| `leadership` | Elders & Deacons | Keep the elders and deacons, and what each looks after, up to date |
| `calendar` | Church Calendar | Add and edit dated events |
| `directory` | Member Directory | Edit anybody's directory entry, and add people who are not in it yet |
| `church-groups` | Church Groups | Create the congregation's small groups (or generate a whole set at once), retire them, and appoint each group's leader |
| `rotations` | Rotations | Start a rotation for anything taken in turns, choose its coordinators, and retire or delete it — see [Rotations](worship-and-serving.md#rotations) |
| `mail-groups` | Email Groups | Decide who is in each distribution group, and send to them |
| `bulletin` | Weekly Newsletter | Write each week's prayer lists and offering, and export the newsletter as Word or PDF |
| `contributions` | Contributions | Record each week's contribution total, correct earlier weeks, and import them from a CSV — see [Contributions](members.md#contributions) |

Everything else stays read-only for everyone signed in: the pages are all
visible to the whole church family, and only the area holder sees the buttons.

This table is the developer's version. The How it works tab of
**My Church → FAQ's/How it works**, inside
the app itself, is the same information written for everyone else — areas,
and the flows that actually drive data (the Monthly Worship Schedule,
Guest Follow-Up, bug reports) as flowcharts anyone signed in can open. See
[Keeping "How It Works" current](workflows.md#keeping-how-it-works-current) below.

The calendar and the announcement board are the same table seen two ways, so
they overlap on purpose: `announcements` may write any row, and `calendar` may
write only rows that carry a date. A calendar editor taking the date off an
event would be posting to the announcement board, so it is refused rather than
quietly allowed.

The old `worship-coordinator` role is gone. It existed only to own the worship
roster, which is now the `serving-schedule` area; `server/schema.js` converts
anybody who held it into a member holding that area, so their access is
unchanged.

### Handing an area out

New sign-ins land on `pending`. An admin lets them in from **Admin →
Members & Access**, with the **Approve** button in the grid or from the
person's detail panel; areas can be ticked in the same step or granted later
from the detail panel.

**Approving is one decision, not two.** Letting somebody in and saying who they
are happen together, so the approval dialog will not submit until the admin has
either paired the account with an existing member directory entry or filled in
a new one. The server enforces the same rule: an approval that carries neither
`directory_id` nor `person` is refused with `code: directory_required`, and so
is any attempt to raise a `pending` account out of `pending` by the plain role
selector. The reason is that an approved account nobody can put a name to can
read the whole congregation's information while its owner cannot keep their own
household up to date.

The dialog suggests a directory entry when exactly one matches the account's
address — always as a suggestion to check, never as an assumption. The approval
records who did it and when (`approved_by`, `approved_at`), and the person is
emailed as soon as it is done.

**The members grid.** Accounts are listed in a sortable, filterable grid. Every
column carries its own filter — free text for names, emails, directory links
and dates, a picker for role, areas and sign-in provider — and the filters
combine. Clicking a row (or its **Manage** button) opens a detail panel holding
everything you can do to that account: set its role, tick the areas it looks
after, link it to a directory entry, or remove it. The **Columns** menu chooses
which columns are shown — including **Confirmed**, which says whether an
email-and-password account has answered its confirmation email — and
remembers the choice in a cookie (`capshaw.users.columns`, a preference only —
no account data), so the grid comes back the way it was left. Columns the build
no longer has are dropped when the cookie is read, and the name column is always
shown. **On a phone the grid becomes a card each** — a nine-column table with a
filter row cannot be made readable at that width — with the same Approve and
Manage actions on every card.

### How it is enforced

`server/middleware/auth.js` carries both vocabularies:

- `requireApproved` / `requireAdmin` guard what a role is for — the member
  routes (Bible class, lesson planner, site update, profile edits), and
  `/api/admin/*`, user management and the action history.
- `requireArea('songs')` and `requireAnyArea(['announcements', 'calendar'])`
  guard a page's writes. `holdsArea(user, area)` is the check behind both;
  `holds(user, key)` answers for either vocabulary, which is what a workflow
  step uses since its `assign` may name either.

Areas live in `server/lib/areas.js` (the catalogue) and the `user_areas` table
(who holds what). Admins are never listed there — their access comes from the
role, so demoting one leaves nothing behind, and promoting a member clears
their grants for the same reason. A pending account holds nothing whatever the
table says.

The client mirrors the same vocabulary in `client/src/lib/roles.js` purely to
decide what to show — the server is always the authority, and re-checks on
every write.

Three guardrails keep an admin from locking everyone out:

- You cannot change or delete your own role.
- The last remaining admin cannot be demoted or removed.
- The account named by `ADMIN_EMAIL` is the owner; it is promoted to admin on
  every login and its role cannot be edited.

## Action History

Every create, edit and delete anybody makes through the portal is recorded in
the `action_log` table by the route that made it, and read back at **Church
Office → Action History** (admins only).

An entry carries who did it, which area they did it under, what kind of thing
changed, a one-line summary, and — where it makes sense — the fields that
changed with their before and after values. Opening an entry spells that out;
the list itself can be filtered by area, by what happened (added, changed,
deleted), by who did it, and by a free-text search.

Recording is a side effect of a change that has already succeeded: a write that
cannot be logged is reported to the console and otherwise ignored, so the
history can never be the reason a save fails. Nothing writes to it from the
client, and a refused change records nothing.

`server/lib/actionLog.js` is the recorder; `server/lib/recordStore.js` routes
every area-gated and admin table edit through it, so a change made from either
screen lands in the history the same way.

## Viewing the portal as a member

An admin cannot see what a member sees: they hold every area, so every page is
full and every button is there. "The Add button is missing for me" and "that
page is empty" are the two hardest reports to answer from an admin account.

So an admin can borrow one member's view of the site, from **Admin →
Members & Access** (the **View as** button on a row, or inside the detail
panel). Every page then renders exactly as it does for that person, because
every request really is answered as them.

Three things make it safe to have:

- **Only an admin can start it, and only on an account that is not an admin.**
  An admin's view is not somebody else's to borrow, so it can never be used to
  take another admin's standing — and since an admin already holds everything,
  it can never grant anything they did not have.
- **The real account is never lost.** It stays in the session, it is what stops
  the impersonation, and stopping answers to it rather than to the borrowed
  account. A banner stays across the top of every page until it is stopped.
- **Everything done is recorded.** A change made while viewing as somebody is
  filed under *them* — it is their record that changed — and carries the admin
  as who was really at the keyboard. The action history shows both
  (`Ada / viewing as Mel`), and can be filtered down to just those changes.

It is not a read-only view: what you change while you are in it is really
changed, which is why the banner says so. The checks are made on every request
rather than trusted from when it started, so promoting that account to admin,
or removing it, ends the impersonation immediately.

| | |
|---|---|
| `POST /api/auth/impersonate` | `{ userId }`, admin only. Refuses another admin, yourself, and starting one from inside another |
| `DELETE /api/auth/impersonate` | Answers as the real admin; always available while one is running |
| `GET /api/auth/me` | Returns the borrowed account as `user`, and the admin as `impersonatedBy` |
