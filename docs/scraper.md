# Scraper

[← Back to the README](../README.md) · [All guides](README.md)

How data comes in from the church website, and what to do when a section looks empty.

## Scraper

Data is pulled from capshawchurch.org on start-up and every four hours. Most
sections are replaced wholesale on each run; the directory is upserted (see
above) because accounts and worship preferences are keyed to its rows.

### Family photos

Photos come from the vCard export the directory sync already downloads
(`/members/directory/vcard`), so they cost no extra requests. All the common
vCard shapes are handled — `PHOTO;ENCODING=b`, `ENCODING=BASE64`, and a
vCard 4.0 `data:` URI.

Photos are written to `server/data/photos/` rather than into the database,
named by a hash of their content — so an unchanged photo is not rewritten and a
family sharing one portrait shares one file. Files nothing references are
pruned after each sync. Only JPEG, PNG, GIF and WebP are stored (notably
**not** SVG, which can carry script).

Two routes serve the same files under two different rules, because they answer
two different questions. `GET /api/profile/person/:id/photo` is "whose photo is
this", so it applies the same visibility as the rest of a profile: admins see
anyone, members see their own household. `GET /api/member-match/photo/:filename`
is "here is a photo, guess whose" for the [Member Match](members.md#member-match) game,
so any approved member gets any photo — a matching game limited to your own
household would not be much of one. Neither route trusts the filename it is
given beyond checking it against what is actually on disk.

**Uploaded photos** (a person's own photo, or the family photo, put up from
My Household or the directory) are shrunk in the browser before they are sent.
Picking a file opens a size box (`client/src/components/PhotoResizer.jsx`,
`client/src/lib/photoResize.js`) with sizes measured on the photo's longest
side: Small 640, Medium 1024, Large 1600 and Extra large 2048 pixels, offering
none bigger than the photo already is ("Full size" stands in when it is
smaller). One person's photo starts on Medium and a family photo on Large,
since faces are cropped from it. The box previews the very file that will be
uploaded, with its pixels and size, and can show it at actual pixels. The photo
is drawn afresh as a JPEG (quality 0.88, lowered step by step if it would pass
5 MB), halving on the way down for a clean result, so camera details and
location are not uploaded. Files over 40 MB are not opened. As a safety net
the upload routes refuse any photo over 2048 pixels on its longest side
(`MAX_UPLOAD_SIDE` in `server/routes/profile.js`, read from the file's header
by `photoStore.imageSize`), alongside the 5 MB limit.

A photo given only as a URL is counted but not downloaded — that would mean one
request per member. If the church site turns out to serve photos that way, the
Diagnose button reports how many, and downloading them is a small change.

### Diagnosing a section that looks empty

A parse that silently matches nothing looks exactly like a genuinely empty
page. **Admin → Church Records → Scrape Status** has a **Diagnose** button on every
section: it re-fetches that page and reports the HTTP status, size, every table
it found with a preview of the first rows, and what the parser made of them.
It distinguishes:

- a login page coming back (scraper credentials rejected),
- a 404 (the feature is switched off on the church site),
- tables present but in a shape the parser does not recognise (site layout
  changed — the preview shows the new shape),
- and a page that genuinely has no data.

The same report is available directly at `GET /api/members/debug/:section`
(admin only) for `jobAssignments`, `attendance`, `sermons`, `visitors`,
`anniversaries`, `deacons` and `directory`. Besides every table on the page it
reports the page's **headings** and the **markup immediately above each
table** — the two things a parser keys on that a table dump alone cannot show.
A section whose tables look right while `parsed.count` is 0 is a question about
exactly that, and it was answerable only by guessing until the report carried
it.

### Job assignments

This table is rendered in more than one shape by the church site, so the parser
recognises a date header row, a date in the first column (blank on
continuation rows), and a standalone date row above its assignments. Rows whose
name is still blank are kept, so an unfilled slot is visible rather than
dropped.

### The visitor tracker

The tracker gives each guest a heading and then splits what it knows about them
under headings of its own — **Comments**, **Visit History** — each with a table
beneath it. Pairing every heading with the table after it therefore named each
guest after the section holding their dates, so the page listed guests called
"Visit History" and "Comments" and dropped the real names and the comments
entirely.

The tracker serves each guest as a card:

```
Pat Lane                     ← the name
Last on 09/13/26             ← a summary line
6617 Camilla Drive …         ← an address, beside an icon and no caption
(256) 777-4009               ← a phone number, likewise
Comments                     ← a section label
Just moved from Foley, AL
Visit History                ← a section label
<table of dates>
```

Only the section labels are headings, so the name has to be found some other
way. The parser tries three, taking the first that finds anybody:

1. **The last heading that is not a section label** — the shape the tracker
   documents, and the simpler *name then dates* shape.
2. **The page read in order** — a guest, then their sections — which is what
   the live card needs. Two things about that order matter, and each was a
   separate misreading first: what sits *closest* above a guest's dates is
   their comment, and the name is not the only line above them either. So text
   following a **Comments** label belongs to the guest named before it, and
   every candidate line between one guest's dates and the next's is collected
   and the one that reads like a person's name is chosen — never a line
   carrying a digit, which rules out the summary line, a date and a phone
   number. Section labels are recognised in whatever element the page writes
   them in, text *inside* a table is never a name, and the page's own furniture
   (Home, «, a page number) is ruled out.
3. **One table of everybody**, read by its column names.

The card's other values carry no captions — an icon, then the value — so each
is recognised by its own shape: an address from the map link the site wraps it
in (whose query is already *street, city, state zip*), an email from its
`mailto:`, a phone number by its digits, counting only text and never the path
data inside an icon.

The site's own furniture is ruled out four ways over, because each defence
alone lets another shape through and a menu item reads exactly like a person —
"Our Elders" is two capitalised words, the same shape as "Pat Lane":

- **Where it sits** — `<nav>`, `<footer>`, `<aside>`.
- **What it says** — a named list of the pages a church site has, plus the
  placeholder shown in place of a hidden address.
- **How a title is built** — nobody is called "Our" anything, and no surname is
  "Notes", "History" or "Directory". That rules out a site's sections without
  listing the ones this site happens to have.
- **Whether it is a link** — the menu sits above the first guest's card, so the
  two compete, and a guest's name is written in their card rather than as a
  link off to another page. A demotion rather than a refusal, so a page that
  does link a guest to their own record still reads.

Comments written as paragraphs rather than tables are read either way. Guests
that earlier readings invented are cleared up in two places: the ones named
after a section label ("Visit History", "Comments") on start-up, and on the
next scrape that reads guests properly, any name this parser would never
produce — a card's summary line, a menu link, a section of the site, the
address placeholder. That test is the parser's own, so the two cannot drift
apart.

**Kept means somebody typed something in**, which is the notes, who invited
them, their status, or a follow-up having reached them. The address, phone and
email are no longer part of that test: since the card's details started being
read from the tracker, a row can carry an address nobody ever typed, and a
misread row that picked one up was protected by it — which is how "About Us"
kept its place in the list after the parser had already stopped producing it.
A scrape that read nothing still tidies nothing.

### The tracker shows a slice, so the scrape works its controls

The page defaults to a date span and runs what is left onto further pages, so
fetching it as it arrives collects whichever guests the site felt like showing.
Both controls are read off the page rather than hard-coded, because a query
this site is not obliged to keep is not worth depending on:

- **The date span.** The dropdown's options are weighed — "All Time" beats
  "Last 5 Years" beats "Last 30 Days" — and the page is asked for again with
  the widest one, carrying the rest of the form with it. A dropdown that is not
  about dates is left alone, as is a filter submitted by POST, which cannot be
  asked for as a link and is not worth guessing at.
- **The pager.** Numbered links, a `rel="next"`, a "»". Each page's own pager
  is re-read as it arrives, so a pager that only ever shows a few numbers at a
  time is still followed to the end, and a link back to a page already fetched
  is not followed twice. A guest whose visits run across a page break is joined
  into one guest rather than replaced.

A page that will not load is a warning naming it, not a failed scrape: the
guests already read are kept, and saying some may be missing beats quietly
returning fewer than there are. `/api/members/debug/visitors` reports what the
controls resolved to, since neither is visible in a dump of the markup.

A guest's `comments`, and the address, phone and email on their card, are the
tracker's: they are replaced on every scrape that reads them, and a field the
tracker leaves blank keeps whatever was typed in here — an empty scrape is not
a correction. `notes`, `invited_by`, `status` and the follow-up history are
ours, exist nowhere on the church site, and nothing overwrites them. Comments
and notes are both shown, separately, on the guest's details.

**A page that loads but reads as nothing is now a warning.** A layout change
used to look exactly like a section that is genuinely empty: the previous rows
were kept and the scrape reported success. It now says
`visitors: the page loaded but nothing could be read from it`, which shows up
in Admin → Church Records alongside the other scrape warnings.
