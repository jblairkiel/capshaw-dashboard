# Development

[← Back to the README](../README.md) · [All guides](README.md)

Running the portal on your own computer, sample data, tests, the layout of the code and every setting.

## Local Development

### Prerequisites

- Node.js 22.12 or newer (what `package.json` requires, and what the
  toolchain needs) — or Docker, which brings its own
- An Anthropic API key (for Bible class question generation)

### Setup

```bash
# Install all dependencies (root + client)
npm run install:all

# Create your environment file
cp .env.example .env   # or create .env manually (see below)
```

**`.env`** (root of project):

```
ANTHROPIC_API_KEY=sk-ant-...
```

### Run

```bash
npm run dev
```

This starts both servers concurrently:
- **Express API** on `http://localhost:3001`
- **Vite dev server** on `http://localhost:5173` (proxies `/api` → 3001)

Open `http://localhost:5173` in your browser.

### Scraper

On first start the server will attempt to scrape the church website. It re-scrapes automatically every 4 hours. Scraped data is cached to `server/data/members.json` (gitignored). The scraper requires valid church website credentials — without them the portal tabs that depend on scraped data will be empty.

See [Scraper](scraper.md#scraper-1) below for family photos and for diagnosing a section that comes back empty.

## Sample Data

**Admin → Database → Sample Data** fills the site with made-up records so a page
can be looked at with something in it — a directory with households, a month of
serving jobs, what each man will volunteer for, guests with visit histories and
follow-ups in each state, church groups with rolls and a meeting each, the
answers and sign-ups that meeting collects, and the replies under it.

Sample answers, sign-ups and replies are attributed to **directory people**,
never to accounts — a made-up sign-in is not sample data, it is a way in. That
is why an answer belongs to a person rather than to an account (see
[Church Groups](members.md#church-groups)): it is the same shape a leader writes down for
somebody who never signs in. The sign-up lists are deliberately left
part-covered, because a list with something still wanted on it is what the page
has to render well and a full one never shows it.

The hard part is not making it. It is getting it back out.

**Every row is written down as it is made.** A generator has no database of its
own: it is handed an `insert`, and that insert records the table and the id it
just created in the same breath. Removing a batch reads that list back and
deletes exactly those rows. Nothing anywhere recognises made-up data by how it
looks — guessing ("names that look fake", "anything created today") is how
somebody's real record ends up deleted.

So a batch can promise two things, and the tests hold it to both: everything it
made is gone, and nothing else moved.

| | |
|---|---|
| **What it fills** | Tick the parts of the site you want, or nothing to fill all of them |
| **How much** | A little (see each page working), a fair bit, or a lot (find out what gets slow) |
| **What is there now** | Each batch, when it was made, who asked for it, and the rows it put in each table |
| **Removing it** | One button per batch, asked about first, and reported afterwards |

Both making and removing a batch are written to the action history, because
putting a few hundred rows into the congregation's records is a change worth
being able to trace even when it is meant to be temporary.

### Adding sample data for something new

Put a file in `server/seed/generators/`. They are found by reading the
directory, so nothing has to be told about it:

```js
module.exports = {
  id:    'lending-library',
  label: 'Lending Library',
  area:  'library',
  page:  'Library',                  // where it shows up, for the panel
  describe: 'Books on the shelf, and who has borrowed them.',
  tables: ['library_books', 'library_loans'],   // what it claims to fill
  generate({ insert, random, scale, db, helpers }) {
    const id = insert('library_books', { title: 'Sample Title' }, 'Sample Title');
    insert('library_loans', { book_id: id, borrower: 'Wren Ashdown' }, 'on loan');
  },
};
```

`insert(table, values, label)` is the only way to write, and it tracks what it
wrote. `random` is seeded from the batch id, so the same batch makes the same
data twice — useful when a screen renders oddly and the batch that did it has
already been removed. `scale` is 1, 3 or 6 and each generator reads it as it
sees fit.

**The coverage test is what keeps this from falling behind the site.**
`server/tests/seed.test.js` fails when a table in the schema is in neither a
generator's `tables` nor `NOT_FILLED`. A feature that adds a table therefore
cannot arrive without somebody deciding whether sample data should fill it —
and answering "no" is fine, as long as the reason is written down:

```js
const NOT_FILLED = {
  users:      'Accounts. Made-up sign-ins are not sample data, they are a way in.',
  action_log: 'Append-only, and the record of what really happened.',
  // …
};
```

The same test also checks that a generator writes to every table it claims, so
a claim cannot quietly stop being true while still counting as covered.

**Sample data has to speak the site's own vocabulary**, too. A generator that
writes `song-leader` where the site says `Song Leader` fills the table and
leaves the screen looking empty, because every page renders only the roles it
knows — so a generator reads its vocabulary from the module that owns it
(`server/lib/people.js` for worship roles and preference levels,
`server/workflows/scheduling.js` for the services in a month) rather than
keeping a list of its own, and `seed.test.js` checks what came out.

## Tests

```bash
# Server tests (Jest)
npm test

# Client tests (Vitest)
npm run test:client
```

Server tests live in `server/tests/`. Client tests live in `client/src/tests/`.

## Project Structure

```
capshaw-dashboard/
├── client/                  # Vite + React frontend
│   └── src/
│       ├── App.jsx          # Tab routing + top-level layout
│       ├── components/      # One file per tab/feature
│       └── index.css        # Tailwind + custom theme utilities
├── server/
│   ├── index.js             # Express entry point
│   ├── db.js                # SQLite init (question library)
│   ├── schema.js            # The whole schema, plus its migrations
│   ├── middleware/
│   │   ├── auth.js          # Roles (a ladder) and areas (not one)
│   │   └── impersonation.js # An admin borrowing a member's view of the site
│   ├── lib/
│   │   ├── parsers.js       # HTML parser functions (testable)
│   │   ├── areas.js         # The catalogue of areas, and who holds what
│   │   ├── actionLog.js     # The action history recorder
│   │   ├── worship.js       # Worship role preferences: reading, checking, saving
│   │   ├── recordTables.js  # Which table each area looks after
│   │   ├── recordStore.js   # Reading and writing those tables, logged
│   │   ├── churchGroups.js  # The groups, their rolls, and generating a set
│   │   ├── groupEvents.js   # A group's meetings, invitations and sign-ups
│   │   ├── eventComments.js # One thread per event, whatever kind of event
│   │   └── notifications.js # What somebody has not seen yet
│   ├── routes/
│   │   ├── scraper.js       # Church website scraper + data endpoints
│   │   ├── records.js       # Area-gated CRUD for the record tables
│   │   ├── serving.js       # The roster, preferences, and time away — filled by hand or the workflow
│   │   ├── visitors.js      # Guests, their details and their visits
│   │   ├── leadership.js    # Elders and deacons, with their duties
│   │   ├── groups.js        # Church groups, their rolls and their meetings
│   │   ├── comments.js      # Comments on any kind of event
│   │   ├── notifications.js # One account's bell, and only ever its own
│   │   ├── documents.js     # .docx upload + OOXML → HTML conversion
│   │   └── bibleClass.js    # Question generation + library CRUD
│   ├── data/                # Runtime data (gitignored)
│   │   ├── members.json     # Scraped church data cache
│   │   └── bible_questions.db  # SQLite question library
│   └── uploads/             # Temporary uploaded .docx files
├── Dockerfile               # Three-stage build: client, deps, runtime
├── docker-compose.yml       # The app and its data volume
├── .dockerignore            # What never enters the build context
├── .env.example             # What a deployment has to fill in
├── ecosystem.config.js      # PM2 production config
├── .github/workflows/
│   └── ci-cd.yml            # Test + deploy pipeline
└── package.json
```

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `ANTHROPIC_API_KEY` | Yes (for Bible Class tab) | Anthropic API key for question generation |
| `ADMIN_EMAIL` | Recommended | Email of the owner account — promoted to admin on every login |
| `MAIL_REDIRECT_TO` | Recommended | Redirects all outgoing mail to one address. Unset, mail goes to an address that never delivers; set it empty to send for real |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | For email | Mail server. Unset means messages queue but are not sent |
| `MAIL_FROM` | For email | From address on outgoing mail. Set it, or mail goes out from a placeholder address |
| `BULLETIN_EVANGELIST` | No | The evangelist printed on the newsletter, as `Name \| phone` |
| `BULLETIN_WEBSITE_ADMINS` | No | The website contacts printed on the newsletter, as `Name <email>; Name <email>` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | For Google sign-in | Google OAuth credentials. The Google button only appears when both are set |
| `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET` | For Facebook sign-in | Facebook OAuth credentials. The Facebook button only appears when both are set |
| `YAHOO_CLIENT_ID` / `YAHOO_CLIENT_SECRET` | For Yahoo sign-in | Yahoo app credentials. The Yahoo button only appears when both are set |
| `MICROSOFT_CLIENT_ID` / `MICROSOFT_CLIENT_SECRET` | For Microsoft sign-in | Microsoft app registration's client ID and secret value. The Microsoft button only appears when both are set |
| `APPLE_CLIENT_ID` / `APPLE_TEAM_ID` / `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY` | For Apple sign-in | Services ID, Team ID, key ID and the `.p8` key (line breaks as `\n`). The Apple button only appears when all four are set |
| `GOOGLE_MAPS_API_KEY` | For the Member Map | Browser key for the Maps JavaScript API, restricted to the portal's address. Without it the Member Map tab lists households with Google Maps links instead |
| `GOOGLE_MAPS_GEOCODING_KEY` | For the Member Map | Server key for the Geocoding API. Falls back to `GOOGLE_MAPS_API_KEY`, which only works if that key is not restricted to websites |
| `GOOGLE_MAPS_MAP_ID` | No | Map ID for Google's newer pins on the Member Map |
| `GOOGLE_MAPS_PLACES_KEY` | No | Key for Move household's address search (Places API (New)); falls back to the geocoding key |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | For phone notifications | Web push key pair, made once with `npx web-push generate-vapid-keys`. Keep the private key secret |
| `VAPID_SUBJECT` | For phone notifications | Contact address for the push services, as `mailto:someone@example.org`. Phone notifications need all three |
| `PUSH_TEST_MODE` | No | `on` by default: only admins get phone notifications. Set `off` to send to every member who turned them on |
| `YOUTUBE_CHANNEL` | No | Channel handle for the Livestreams tab (default `@CapshawChurch`) |
| `YOUTUBE_CHANNEL_ID` | No | Skips the handle lookup by giving the `UC…` channel id outright |
| `UNIFI_API_BASE` / `UNIFI_API_KEY` | For guest WiFi | Where to reach the UniFi Network Integration API and the key for it. Without both, the Capshaw_Members page says sign-in is not switched on. See [Guest WiFi](guest-wifi.md) |
| `UNIFI_SITE_ID` / `UNIFI_GUEST_MINUTES` | No | The UniFi site (found automatically when there is one) and how long a guest stays on before seeing the page again (default 86400, 60 days) |
| `NODE_ENV` | Production only | Set to `production` to serve the React build |
| `PORT` | No | API port (default `3001`) |
| `SESSION_SECRET` | **Yes in production** | Signs the session cookie. The app refuses to start in production without it rather than using the development fallback |
| `CAPSHAW_DATA_DIR` | No | Moves the database, photos, scrape cache and bug-report screenshots together (default `server/data`). The image sets it to `/data` |
| `CAPSHAW_UPLOAD_DIR` | No | Where uploaded orders of service go (default `server/uploads`) |
| `CAPSHAW_DB_FILE` / `CAPSHAW_PHOTO_DIR` / `CAPSHAW_DATA_FILE` / `CAPSHAW_BUG_SCREENSHOT_DIR` | No | Move one of those on its own, overriding `CAPSHAW_DATA_DIR` |
