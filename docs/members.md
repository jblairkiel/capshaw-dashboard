# Members and groups

[← Back to the README](../README.md) · [All guides](README.md)

Personal details, contributions, church groups, the member map, Member Match and memory verses.

## Personal Info & Worship Preferences

Every member can keep their own details current instead of asking an admin.
**Settings** (from the profile menu at the top right, or My Church → Settings;
it was called My Household & Preferences) is one page in four parts: Your
details, Household, Notifications and Display. It shows the person's directory entry, everyone else at
the same address, and each person's worship role preferences.

Each person's card is a short list of parts — Contact details, Photo, Work &
school, Birthday & anniversary and Worship role preferences — each one line
saying what is filled in, which opens to its own form with its own Save. A
part's form is kept while it is closed, so closing one loses nothing typed.
An address already on file shows as one line with **Change**; that changes
the one person only, while **Move household** moves everyone. The Edit Member
box in the Member Directory uses the same parts under the contact boxes.

**Who may edit what**

| | Own entry | Own household | Anyone |
|---|---|---|---|
| `pending` | read-only | read-only | — |
| `approved` (Member), a parent | ✅ | ✅ | — |
| `approved` (Member), a child | ✅ | read-only | — |
| Holds `directory` | ✅ | ✅ | ✅ (from **Church Office → Member Directory**) |
| `admin` | ✅ | ✅ | ✅ |

A *household* is everyone sharing a street address — the same grouping the
directory shows as a family. Someone with no address on file is a household of
one, so a blank address never pulls in strangers.

**Parents and children.** Both parents may fully edit their household: every
person's details, photos, Work & School, dates and worship preferences, and
what the household shares (the family photo, and whether it is on the Member
Map). Neither parent is above the other. The directory records no
relationships, so `server/lib/householdRights.js` goes by what it does record:
someone marked as a K-12 student on Work & School, or whose recorded birthday
makes them under 18, is a *child*, and everybody else at the address counts as
a parent. A child sees the whole household but changes only their own entry.

**The directory on your phone.** Any approved member can choose **Add the
directory to my phone** here. `GET /api/profile/directory.vcf`
(`server/lib/directoryVcard.js`) answers with every named directory entry as
one vCard 3.0 file — name (split into given and family name, so phones sort it
properly), cell and home phone, email, address, and the family photo when it is
a JPEG, PNG or GIF of 512 KB or less — each with the church as its organisation
and category, and a `UID` from the directory id. Opening it on an iPhone offers
**Add All Contacts**; Android imports it from Contacts. Every download is
written to the action history under the directory area, with how many contacts
it held, and the terms of service and privacy policy say members may keep the
directory in their own phone but must not pass it on. A `pending` account is
refused.

**Gender** is asked here because this congregation rosters the worship jobs
among its men. It is chosen by the person (or by the directory area on their
behalf), never guessed from a name, and "prefer not to say" is a real answer.

**Worship preferences** are per person, per role — `preferred` ("glad to"),
`willing`, or `unavailable` ("rather not") — with a free-text note for the
person building the schedule. Roles come from `server/lib/people.js` and match
the job names the scraper reads off the church website. The same rows are kept
from **Church Office → Service Roster** by whoever builds the schedule, for the
men who say it in person rather than typing it in; both screens go through
`server/lib/worship.js`, so neither can drift from the other's vocabulary.

**Linking an account to a person.** A login is matched to its directory entry
by email at sign-in, but only when exactly one entry matches — a shared family
email is never guessed at. Admins can set the link by hand from **Church
Office → Members & Access**; an existing link is never re-pointed
automatically. Until an account is linked, Settings explains that and
points the person at the church office.

**Edits survive re-scraping.** The scraper used to wipe the directory and
re-insert it every four hours. It now upserts by name, so row ids stay stable
(accounts and preferences hang off them), and any field edited by hand is
recorded in `directory.edited_fields` and skipped on future syncs. People the
website drops are removed only if they are pure scrape artifacts — never if
they were edited, linked to an account, or carry preferences.

**Moving a household.** **Move household** on Settings (and **Move** on a
family card in **Church Office → Member Directory**, for whoever holds
`directory`) gives everyone who is moving a new address in one step, instead
of editing each person. Like the family photo, it is for a parent in the
household (`server/lib/householdRights.js`), and the directory area for anyone.

- **Who is moving.** Everybody is ticked; untick anyone staying behind, and
  they keep the old address as a household of their own.
- **Finding the address.** Typing in *Find the new address* asks the server for
  suggestions (`GET /api/household-address/lookup`), and picking one fills the
  street, city, state and zip from Google (`GET .../lookup/place/:placeId`).
  Such an address is saved as **confirmed**. The page never holds a Google key;
  the server asks for it.
- **Typed by hand.** When the lookup doesn't have the address, or a picked one is
  then changed (a unit number added, say), it is saved exactly as typed and
  marked **typed in by hand**. A pick with no house number (a street or a town)
  is never counted as confirmed.
- **Moving in with somebody.** A household is everyone at one address, so moving
  to an address where someone else already lives asks first, then makes them
  one household.
- **The map follows.** A confirmed address comes with Google's position, which
  is kept for the Member Map at once; a hand-typed one is looked up by the map
  on its next visit, like any new address.

How each person's address was set is kept in `address_checks`, with the
address as it was then, so the mark only speaks for that address: editing the
address any other way leaves it unmarked again. Every move is in the action
history, with the old and new address and how it was set, and the address
fields are marked edited so the website sync leaves them alone. See
`server/lib/householdMove.js` and `server/lib/addressLookup.js`.

> [!NOTE]
> **Note on trust:** a member can change their own address, and doing so moves
> them into whatever household matches that address. Members are already
> trusted with congregation-wide content, so this is deliberate rather than a
> gap — but it is why the household rule keys on the *stored* address.

## Contributions

One total a week — never a per-giver ledger, nobody's individual giving is
tracked here — the same shape as attendance. **Analytics is the page's main
view**: this year's total so far, this month's, the average per week, how this
year compares with the same weeks of last year, and a chart of the last 12
months. The raw list of weeks sits below it for anyone who wants the numbers
themselves.

The year-on-year figure compares this year with last year *up to the latest
week entered this year*, not with the whole of last year and not up to today —
entries lag the calendar, and setting a year still under way against a
complete one would read as a fall every year until December.

Reading the page is open to anybody signed in, the same as Attendance. Writing
is the `contributions` area's alone (the **Contribution Counter**), and an
admin's:

| | |
|---|---|
| **Record this week** | Enters one week's total, or corrects an earlier one (`/api/records/contributions`, so each change is in the action history) |
| **Import CSV** | Brings in years of weekly totals at once from a spreadsheet — see below |

### Importing a CSV

The old church-management site exports its finances as a CSV: a heading row
or two (`Income / Giving`, `Expenses / Other / Total Expenses`), one row per
Sunday, and a totals row at the bottom. **Import CSV** reads that export and
anything shaped like it (`server/lib/contributions.js`,
`POST /api/contributions/import`):

- **The columns are found, not assumed.** The date column is whichever holds
  dates; the amount is the column headed as what was given — *Giving*,
  *Collection*, *Contribution*, *Offering* — never one headed as an expense, a
  budget, a difference, a year-to-date running total or a percentage. Heading
  rows are read down each column, so *Income* over *Giving* reads as
  "Income Giving". With no headings at all, the first column of dollar amounts
  after the date is taken, so a count is not mistaken for money.
- **Dates and money in the usual shapes**: `10/03/21`, `2021-10-03`,
  `Oct 3, 2021`; `$4,978.00`, `4978`, `(120.00)`. Dates are stored as ISO, the
  same as a week typed in by hand, so the import recognises a week already on
  file however it was written.
- **A week listed once per fund is added up**, unless it carries its own total
  row, which then stands.
- **Checked against the file's own total.** A row with an amount and no date
  is the totals row; if the weeks read do not add up to it, the preview says so.

**Nothing is saved until somebody has seen what the file holds.** Choosing a
file sends it with `dryRun: true`, and the page shows the number of weeks, the
dates they span, their total (and whether it matches the file's), which column
was read, and how many are already on file. **Import** then saves them.

A week already on file is never overwritten — typed in, corrected, or imported
before — so importing the same file twice adds nothing the second time, and
correcting a week is done with **Edit**, not by re-importing. The whole import
is one entry in the action history (*Imported 253 week(s) of contributions
from finances.csv*), rather than one per week.

A file with no column of dates or no column of amounts is refused with which
one it is missing. The finances page on the old site itself cannot be scraped
instead: it holds a breakdown by category for one period (*Type | Category |
Amount | %*), with no week-by-week history on it, so the CSV export is the
way in.

## Church Groups

The smaller circles the congregation meets in through the week — fellowship
groups, care groups, whatever they are called here — with their own meetings,
invitations and conversation.

Two vocabularies meet on this page, and they are deliberately kept apart:

- **The `church-groups` area** is whoever looks after *every* group. They make
  groups, generate a whole set at once, retire one, and appoint leaders. It is
  an area on the account, granted like any other.
- **A part inside one group** — `leader`, `co-leader`, `host` or `member` — is
  a row on that group's roll, and says nothing whatever about any other group.
  Leading Group 3 gets you Group 3's buttons and changes nothing on Group 4.

| Part | Can |
|---|---|
| `leader` | Post, edit and cancel the group's meetings, keep its roll, edit its details |
| `co-leader` | The same — for when two families share a group |
| `host` | Be named on the group's meetings as where it gathers. No buttons |
| `member` | See the meetings, answer the invitation, sign up, and reply |

A leader can bring people onto their roll and name a host. Appointing a leader
is the group manager's alone, so nobody can hand their group to somebody else.

### The group and its mailing list

Every group is tied to a distribution list in `mail_groups`, and the roll is
the record: adding or removing somebody updates the list in the same
transaction, and renaming the group renames the list. So "who is in my group"
and "who gets my group's email" cannot drift apart. If a list is edited by
hand from **Email Groups**, the group manager can put it back in step with
**Sync the mailing list**; plain addresses that were never on the roll are left
alone.

The address people write *to* (`group-1@capshawchurch.org`) still has to exist
at the mail provider — see [Distribution groups](communication.md#distribution-groups). The
group stores it so the page can show it.

### Generating the set

Dividing a congregation into groups by hand means typing a dozen groups and
then dragging two hundred people into them, which is the kind of job nobody
finishes. **Church Groups → Generate the groups** asks for a number, a name to
count from (`Group 1`, `Group 2`, …) and, optionally, an email domain, and
makes them all — each with its own distribution list.

Ticking **spread the directory across them** deals everybody in the directory
out as well, under two rules that make the result usable:

- **A household stays together.** People at one address are dealt as a unit, so
  a group meeting in a living room never gets half a family. Anybody with no
  address on file is their own household rather than being lumped in with every
  other blank.
- **Nobody already in a group is moved.** Running the generator again tops the
  set up — existing keys are reported as skipped, and the rolls already made
  are untouched.

Everybody placed gets a notification saying which group they are in.

### A group's meeting

A leader posts their group's own gatherings from the group's page. A meeting
carries three things an announcement does not:

- **A draft state.** A new meeting is a draft: only the group's leaders can see
  it, and nobody has been told. **Post it to the group** is the moment the
  group hears — in the portal and by email at once — so writing one in two
  sittings never tells the group twice.
- **An invitation.** Members answer yes, no or maybe, and say how many they are
  bringing, so the head count is the answers *plus* their guests. Changing your
  mind corrects your answer instead of counting you twice. The leaders are told
  about a new answer and not about a correction.

  An answer belongs to a **person**, and only sometimes to an account. Much of
  any congregation will never sign in, and they still say whether they are
  coming — to their leader, at church, on the way out. So a leader can write an
  answer down against anybody on the roll, and the meeting shows them who is
  still to be heard from. Such an answer is marked *written down*, so a list of
  names never implies that everybody on it opened the portal. If that person
  later signs in, the answer held for them is theirs to correct, and answering
  for themselves replaces it rather than being counted twice.
- **A sign-up list** (optional). The leader lists what is needed and how many
  of it — "Dessert ×1", "Drinks ×2" — and members take items. What is still
  wanted goes down as people sign up; editing the wording of an item keeps the
  claims under it. A leader can put somebody down the same way they write an
  answer down, and what they wrote is that person's to drop once they sign in.

Cancelling a posted meeting tells the group; cancelling a draft tells nobody,
because nobody ever heard of it.

## Member Map

**Member Directory → Member Map** puts every household with a street address
on a Google map, one pin per address, for any `approved` member, the same
people who already read those addresses on the family cards. Tapping a pin
shows the family, who lives there, the address and a **Directions** link.

**Leaving a household off.** Members cannot take their own home off the map
or remove their address from the directory (Blair, Dec 19, 2026). Only whoever
holds `directory` can leave a household off, for a safety case, say, through
`PUT /api/member-map/household/:personId` (there is no button for it yet);
anybody else gets a 403. It sets `directory.map_hidden` on everybody at that
address, and a household with it set on anybody is left off. The keeper sees
how many households are left off (never which on the map; the data
validation grid's **Left off the map** column shows who). The flag is kept on
the person, so moving house does not quietly put a family back on, and it
marks the entry edited so the website sync never deletes it. Every change is
in the action history. Households that had left themselves off before this
were put back on when the server started (`server/schema.js`, Member Map),
going by the action history: one whose latest Member Map change was a
member's own came back, one the church office left off stayed off.

**Addresses stay in.** `PATCH /api/profile/person/:id` refuses to blank any
part of a home address (street, city, state, zip) that is on file unless the
caller holds `directory`. Members can still correct it, or use Move household.

**Turning addresses into pins.** `server/lib/memberMap.js` asks Google's
Geocoding API where each address is, 25 per request, and the tab asks again
until all have been tried. Positions are kept in the `geocodes` table for 30
days, which is as long as Google's terms allow, then looked up afresh.
Addresses Google cannot place are listed for the directory's keeper to check.

**Why the map is a frame.** Google's map script needs a looser Content
Security Policy than the portal keeps (it evaluates code and loads from many
Google hosts). The map is its own small page, `GET /api/member-map/frame`,
shown in a frame on the tab, with Google's recommended nonce-based policy on
that page alone, so every other page keeps Helmet's strict defaults. Names and
addresses go into that page as JSON data and are written into the map as text.

**Map, grid, or both.** The tab shows the map, a grid of household cards,
or both side by side (the default; stacked on a phone), and remembers the
choice on each device. The grid has a search by name or street, which also
keeps only the matching pins on the map. *Show on map* on a card opens that
home on the map, and clicking a pin picks its card. The tab and the frame talk
with `postMessage`, and each side only listens to the other: the same origin,
and the frame's own window (or its parent).

**The church buildings.** The Harvest building (8941 Wall Triana Hwy, where
the church meets now, a navy pin) and the new building at 15883 Sanderson Road
(a gold pin) have pins of their own with a cross, drawn above the homes and
never hidden by the search. A key above the map names both and opens each one.
They are listed in `CHURCH_BUILDINGS` in `server/lib/memberMap.js`, which is
the one place to change once the church moves (set `current` on the new one).

**Setting it up.** In Google Cloud, on a project with billing turned on
(Google requires it, but each of these APIs has 10,000 free uses a month,
which a congregation this size will not reach):

1. Enable the **Maps JavaScript API** and the **Geocoding API**.
2. Create a browser key. Restrict it to *Websites*, `https://members.capshaw.org/*`
   (plus `http://localhost:5173/*` for development), and to the Maps JavaScript
   API. Set it as `GOOGLE_MAPS_API_KEY`.
3. Create a server key restricted to the Geocoding API (by the server's IP
   address if it has a fixed one). Set it as `GOOGLE_MAPS_GEOCODING_KEY`. A
   key restricted to websites cannot be used for this.
4. Optional: create a Map ID and set `GOOGLE_MAPS_MAP_ID` for Google's newer
   pins. Without it the classic pins are used.
5. For Move household's address search: turn on the **Places API (New)** and
   add it to the server key's allowed APIs (or make a key for it alone and set
   it as `GOOGLE_MAPS_PLACES_KEY`). Without it the search still works, through
   the Geocoding API, but it finds whole addresses better than half-typed ones;
   the server tries Places again once an hour.

Until a browser key is set the tab says the map is not set up and lists every
household with an **Open in Google Maps** link, which needs no key.

## Member Match

**Grow → Member Match** is a game: a photo from the directory, and a name to
put to it. Open to anyone `approved` or above — there is no area for it, since
nothing here is ever written, only read.

`GET /api/member-match/rounds` returns every photo on file with who is in it.
A round's photo is shared by more than one directory row exactly when it is a
family portrait (see [Family photos](scraper.md#family-photos) — a photo is grouped by
the file it actually is, not by household/address, which is a different
grouping kept for a different reason). A photo held by one person is a single
question; held by several, the client asks about the same photo again for
each person in it, one at a time, rather than all at once — nothing on file
says which face in a family portrait belongs to which name, so there is no way
to ask about more than one of them at once.

Multiple-choice options are the correct name plus a few drawn at random from
everybody else with a photo on file. The whole game is built client-side from
one `/rounds` call and played in the browser; nothing about a game in progress
or a score is written anywhere, so there is nothing to keep in step here as
the directory changes — the next `/rounds` call just reflects whatever photos
are on file by then.

## Memory Verses

**Grow → Bible Class → Memory Verses** (`client/src/components/memoryVerses/`,
`server/lib/memoryVerses/`, `server/routes/memoryVerses.js` at
`/api/memory-verses`) is a library of verse sets with memory games, a
member's own practice, and classes whose recitations a teacher scores. Every
approved member can use all of it. Its how-to sits at the top of the app
(`HowTo.jsx`); closing it is remembered on that device.

- **Library** (`memory_sets`, `memory_verses`). Searched by title,
  description, tags, category, and every verse's reference and words, and
  filtered by category, difficulty (beginner / intermediate / advanced), age
  group (children / youth / adults; *everyone* suits every age) and
  translation. Any member adds a set. Whoever made it, or an admin, changes or
  removes it. Changing a set keeps practice and scores on the verses whose
  reference stayed the same.
- **Built-in sets** (`server/lib/memoryVerses/defaults.js`). There are 14,
  written once at start-up by `slug` (`schema.js`), so an admin's corrections
  stick and a set added to the list later appears on the next start. They
  can't be removed; anybody can **Make a copy**. Never change a slug.
- **Practice** (`memory_progress`, `memory_practice_days`). There are five
  games: flash cards, fill in the blanks, first letters, word order and type
  it out. Their rules are in `games.js`. Each verse finished posts to
  `/practice` and moves up a review ladder (due again in 0, 1, 3, 7, 14 or 30
  days); a miss sends it back to the bottom. Rung 3 counts as learned. Streaks
  count days in a row, and aren't broken until a whole day is missed. Practice
  is private, and isn't written to the history of changes. **Present** mode,
  for a TV or projector, records nothing.
- **Classes** (`memory_classes`, `memory_class_teachers`,
  `memory_class_students`, `memory_scores`). Any member starts one and
  teaches it, and can add co-teachers (the last one can't leave). Students
  come from the directory or are a typed name. A recitation gets 1–3 stars,
  and the board counts each student's best stars per verse, for the quarter or
  all time. Only a class's teachers see it. A student sees their own scores
  under **My scores**, and so does anybody in their household (same address,
  `lib/people.js`), so a parent sees a child's. The student's account is told
  on the bell (`memory-score`, `memory-class`); for a child without one, the
  household's accounts are told.

**The translation.** The built-in sets are NASB 1995, under The Lockman
Foundation's permission to quote up to 500 verses without asking, provided
their notice (`NOTICE` in `defaults.js`) is shown. The app shows it on every
screen. The sets come to under 100 verses, and a test keeps them under 150.
Lockman's terms also say the quoted verses must not make up 25% or more of the
work they appear in. A memory-verse app is mostly verses, so confirm with
Lockman (www.lockman.org) before relying on the allowance. Check any change to
the verse text against a printed NASB.

**Sample data** (`seed/generators/memoryVerses.js`) adds two member-made sets
and two classes of directory people with a few weeks of scores. The classes are
given to the site's first admin. No account is ever made up to teach them, and
nobody's own practice is made up.
