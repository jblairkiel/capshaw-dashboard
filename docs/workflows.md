# Workflows

[← Back to the README](../README.md) · [All guides](README.md)

Requests and approvals that need more than one person.

## Workflows

Requests and approvals that need more than one person, tracked as a small state
machine per workflow. **My Church → My Inbox** shows an inbox of what is
waiting on you, the workflows you are involved in, and a flowchart of where
each one has got to.

### The engine

Definitions live in code (`server/workflows/definitions/`); only running
instances live in the database. A definition is steps, the actions each step
offers, and where each action leads:

```js
steps: {
  approve: {
    title: 'Approve',
    assign: { role: 'admin' },
    actions: [
      { id: 'apply',  label: 'Approve', to: 'done' },
      { id: 'reject', label: 'Send back', to: 'draft', requiresNote: true },
    ],
  },
}
```

`to` names the next step, or a terminal outcome, or is a function of the
instance data for conditional routing (an approval threshold, say) — declare
`possibleTo` alongside it so the flowchart can still draw both branches.

**Who gets asked.** A step's `assign` is one of `{ role }` — an area id such as
`serving-schedule`, or a rung on the role ladder, whichever the step names —
or `{ creator: true }` (whoever started it), `{ userField }`, or `{ personField }`
(a directory person, reached through their linked login). If a person has no
linked login the task falls back to the definition's `fallbackRole` rather than
stalling silently.

**Reaching the rest of the site.** An action may carry an `effect` that reads or
writes the site database — publishing the Monthly Worship Schedule writes the
draft to `job_assignments`. An effect that returns an error refuses the action
and rolls back, so a failed write never leaves the workflow half-advanced. A
workflow that touches nothing but its own data is equally fine.

**Dynamic form options.** A start field can declare `optionsFrom` and be filled
from live data, scoped to the person opening the form —
`linkedPeople` offers only directory people who actually have a login to reach.

### Who sees what

| | Inbox | Workflows they took part in | Everything |
|---|---|---|---|
| `pending` | — | read | — |
| `approved` (Member) | ✅ | ✅ | — |
| `admin` | ✅ | ✅ | ✅ |

Participation is earned by starting a workflow, being assigned a task on it, or
acting on it — and is never revoked, so the history stays readable to the people
who took part. A pending task aimed at a *role* is visible to everyone who could
pick it up, so shared queues are discoverable before anyone claims them. A
definition marked `visibility: 'restricted'` is limited to its participants even
for other roles, which is what a benevolence request would want.

### The flowchart

`client/src/lib/flowLayout.js` is a pure, dependency-free layered layout: rows
by longest path (so a step is never drawn above something that leads to it),
nodes ordered within a row to reduce crossings, and genuine loops routed through
the gap below their row and out to a lane on the right. Nodes are shaded for
where the instance is now, where it has already been, and which outcome it
reached.

### The seeded workflows

| Workflow | Shape it exercises |
|---|---|
| **Guest Follow-Up** | Started from the guest it is about, aimed at a named person, loops on "no answer", and closes the moment somebody reaches them. |
| **Monthly Worship Schedule** | Owned by the `serving-schedule` area; builds a draft from everyone's preferences and publishes it to the roster. |

Guest Follow-Up is reached from the Visitors page, behind a **Follow-ups**
button, so the guest list itself stays the guest list. The Monthly Worship
Schedule is reached from the Serving Schedule page the same way, behind a
**Generate** button — and it is the only way a slot on the roster is filled:
preferences and time away are the only input, there is no separate request to
swap or claim a duty.

### Guest follow-ups

The guest follow-up is also started **from the guest it is about**: every guest
on the Guests page carries a **Follow up** button, which opens the same workflow
with that guest already chosen. The guest's own row then shows where it has got
to — *Follow-up in progress*, *Phoned by Ray Harris*, *Never reached* — so the
list answers "has anybody been in touch with them?" without opening anything.

The shape follows what actually happens:

1. Somebody is asked to reach out. The task carries the guest's **phone number
   and email address**, so whoever picks it up can act on it there and then;
   the guest's details panel offers the same two as `tel:` and `mailto:` links.
2. **Emailing or phoning them closes it.** There is no step afterwards asking
   whether the contact happened — pressing the button is saying that it did.
   The outcome is *Contacted*.
3. **No answer** brings it round for another try; **I cannot do this** hands it
   to whoever looks after the guests, who can reach out themselves or close it
   out as *Never reached*.

Reaching a guest writes back to their record — who, how and when — which is
what the badge on the list reads. The workflow's own history stays the record of
what happened, step by step, with who did what.

**The Guests page reads that history two ways.** The *Guests* tab is the list,
ordered by who was with us most recently — the question the page gets asked is
"who was here on Sunday", not "is Pat on here" — with a guest who has no visits
on record at the end rather than the top.

The *Follow-ups* tab is the same guests arranged by where their follow-up has
got to: **nobody has reached out**, **someone is on it**, **never reached**,
**reached**. Each card names the person — who is being waited on, or who
actually made contact and when — and opens its own follow-ups on record: every
round, what was pressed, and by whom. A count per state sits above them, so the
shape of the work is legible before any card is read, and the tab itself carries
the number nobody has reached out to yet, because that is work waiting rather
than work done.

Neither view is a lesser one. A card carries the same contact details as a list
row, the same **Follow up** button, and the same `tel:`/`mailto:` links, and
clicking it opens the same guest — details, comments, notes, visit history and
the follow-ups on record. A status colour never carries the meaning alone:
every badge says in words what it is.

A task aimed at an **area** (the guests, the serving schedule) emails the people
who hold that area. Admins hold every area implicitly but are deliberately not
mailed for each one, so an area task reaches the person who actually looks after
it; if nobody holds it yet, the admins are told rather than it waiting in a
queue nobody is watching.

### Adding a workflow

Drop a definition in `server/workflows/definitions/` and list it in that
folder's `index.js`. The inbox, the visibility rules, the API and the flowchart
all work off the definition alone. `validateDefinitions()` runs at start-up and
logs any action pointing at a step or outcome that does not exist.

### Keeping "How It Works" current

**My Church → FAQ's/How it works** is one page with two tabs: **FAQ's**
(the default) and **How it works**. The How it works tab is the
plain-language version of this document —
what each part of the site does, where to find it, what drives data around it,
and who is allowed to drive it. Its words live in `server/lib/howItWorks.js`
as a list of sections, each for `everyone` or for `admins`:

- `GET /api/how-it-works` sends a reader the sections they may read. The admin
  sections (accounts and View as, Record Keeping, running Upcoming Service,
  email and test mode, what runs on its own, Action History / Church Records /
  Bug Reports) are only ever sent to an admin — holding areas is not enough.
- `GET /api/how-it-works/pdf` is the same sections as a PDF
  (`server/lib/howItWorksPdf.js`, pdfkit): a cover, a table of contents whose
  every line links to its section, page numbers, and bookmarks. An admin's copy
  includes the admin part and is named `capshaw-how-it-works-admin.pdf`.
- `client/src/components/HowItWorksView.jsx` lays out whatever it is sent, with
  contents that jump to each section and a **Download PDF** button.
- `client/src/components/HelpView.jsx` is the page around it: the title, Take
  the tour, and the two tabs. The tab is in the address:
  `/how-it-works` opens the FAQ's, `/how-it-works?tab=how-it-works` opens How
  it works, `/faq` is another name for the page, and an email can link to a
  tab with `?page=how-it-works&tab=how-it-works`.

The **FAQ's** tab's questions live in `server/lib/faq.js`, each under a topic
and each for `everyone` or for `admins`, built from the same plain blocks
(paragraph, list, steps, note). `GET /api/how-it-works/faq` sends a reader the
questions they may read, and `client/src/components/FaqView.jsx` shows them
grouped by topic, each opening to its answer, with a search of its own. Keep
the answers true to the code the same way: a PR that changes how signing in,
households, notifications or who-sees-what works changes the answer in the
same PR, and keeps it in step with the privacy policy
(`client/public/privacy.html`).

A section is a list of blocks: a paragraph (`**bold**` works), a list,
numbered steps, a note, a table, or a flowchart. Three things fill themselves
in and need nothing: the **areas** (from `server/lib/areas.js`), the **emails
the portal sends** (from `server/mail/catalog.js`), and the **Monthly Worship
Schedule** and **Guest Follow-Up** flowcharts (from the live workflow
definitions). The PDF lays flowcharts out with `server/lib/flowLayout.js`, a
copy of `client/src/lib/flowLayout.js`; `server/tests/flowLayout.test.js` fails
if the two drift.

Everything else is written by hand, so:

- **Add a page, or a flow that writes data or sends mail** → add or update its
  section: a short plain-language paragraph and, if it has more than one step,
  a `chart` (a straight chain can use the `flow()` helper). Admin-only
  machinery goes in an `admins` section.
- **Change what an area does** → the area table fills itself in, but re-read
  the prose that mentions it.
- A chart label has to fit two lines of about 22 characters;
  `server/tests/howItWorks.test.js` fails on one that would not.

Treat this the same as updating a test: if a PR changes one of the things
above, updating this page is part of that PR, not a follow-up.
