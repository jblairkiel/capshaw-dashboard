<div align="center">

<img src="client/public/icons/icon-192.png" alt="" width="96" height="96">

# Capshaw Member Portal

**The members-only website for Capshaw Church of Christ in Harvest, Alabama.**

[![CI / CD](https://github.com/jblairkiel/capshaw-dashboard/actions/workflows/ci-cd.yml/badge.svg?branch=main)](https://github.com/jblairkiel/capshaw-dashboard/actions/workflows/ci-cd.yml)
[![CodeQL](https://github.com/jblairkiel/capshaw-dashboard/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/jblairkiel/capshaw-dashboard/actions/workflows/codeql.yml)
[![Release](https://img.shields.io/github/v/release/jblairkiel/capshaw-dashboard?display_name=tag&sort=semver)](https://github.com/jblairkiel/capshaw-dashboard/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node 22.12+](https://img.shields.io/badge/node-%E2%89%A522.12-339933?logo=node.js&logoColor=white)](docs/development.md#prerequisites)

[Features](#features) · [Screenshots](#screenshots) · [Quick start](#quick-start) · [How it fits together](#how-it-fits-together) · [Guides](docs/README.md)

</div>

Signed-in members see this Sunday's service, the serving schedule, attendance,
our guests, birthdays and anniversaries, our elders and deacons, the church
calendar, recent livestreams and the Bible class tools. Most of it is pulled
from the church website.

> [!IMPORTANT]
> **The whole site is members-only.** Nothing renders and no API answers until
> you have signed in. See [Signing in](docs/signing-in.md).

## Features

| | |
|---|---|
| **My Week** | Each member's own serving jobs for this week and next, emailed on Sunday mornings |
| **Worship and serving** | Sunday's order of worship, the serving schedule, time away, rotations, and a monthly worship schedule built from people's preferences |
| **Church family** | Member directory with family photos, a member map, birthdays and anniversaries, elders and deacons, church groups |
| **Church calendar** | Events with comments and sign-ups, and a bell for what you haven't seen yet |
| **Church office** | Attendance, weekly contribution totals, guests and their follow-ups, the weekly newsletter as `.docx` or `.pdf`, email groups |
| **Workflows** | Requests and approvals that need more than one person, with an inbox and a flowchart of where each one stands |
| **Grow** | Bible class question generator (Claude API), memory verse games, and Member Match |
| **Livestreams** | The church's YouTube channel, newest first, with no API key needed |
| **Access control** | Roles as a ladder, areas handed out one at a time, a full action history, and a "view as member" mode for admins |
| **Bug reports** | "Report a problem" on every page, with an optional screenshot and the page it came from |

## Screenshots

<p align="center">
  <img src="docs/images/phone-screens.png" alt="The portal on a phone: the sign-in page, the menu of every page, the church calendar and the member directory" width="100%">
</p>

<sub>Every name, phone number and address above is made-up sample data from <a href="tools/guides/README.md">the guide tools</a>.</sub>

## Quick start

You need Node.js 22.12 or newer (or Docker), and an Anthropic API key for the
Bible class tools.

```bash
npm run install:all        # root and client dependencies
cp .env.example .env       # then fill in what you need
npm run dev                # API on :3001, site on http://localhost:5173
```

Without the church website's login, the tabs that depend on scraped data stay
empty. **Admin → Database → Sample Data** fills the site with made-up records
instead. The full walkthrough is in [Development](docs/development.md).

**Run the tests**

```bash
npm test                   # server (Jest)
npm run test:client        # client (Vitest)
```

**Run it in Docker**

```bash
cp .env.example .env       # set at least SESSION_SECRET
docker compose up -d --build
```

## How it fits together

```mermaid
flowchart LR
    member([Member's browser]) -->|signed in| web
    subgraph app [One Docker container]
        web[React site<br/>Vite build] --- api[Express API]
        api --- db[(SQLite)]
    end
    api -->|every 4 hours| church[capshawchurch.org<br/>scraper]
    api --> claude[Claude API<br/>Bible class questions]
    api --> mail[Mail server<br/>notifications and groups]
    api --> yt[YouTube RSS<br/>livestreams]
    api --> maps[Google Maps<br/>member map]
    gh[GitHub Actions<br/>test, build, scan] -->|image| ghcr[GitHub Container Registry]
    ghcr -->|pull and restart| droplet[DigitalOcean droplet]
    droplet -.->|runs| app
```

| Layer | Tech |
|---|---|
| Frontend | React 19, Vite 8, Tailwind CSS 3 |
| Backend | Node.js 22, Express 5 |
| Database | SQLite via `better-sqlite3` |
| AI | Anthropic Claude API (Bible class question generator) |
| Container | One image: API, React build and database ([Dockerfile](Dockerfile)) |
| CI/CD | GitHub Actions → GitHub Container Registry → DigitalOcean |
| Security | CodeQL scanning and Dependabot updates |

<details>
<summary><b>Project structure</b></summary>

```
capshaw-dashboard/
├── client/                  # Vite + React frontend
│   └── src/
│       ├── App.jsx          # Tab routing + top-level layout
│       ├── components/      # One file per tab/feature
│       └── index.css        # Tailwind + custom theme utilities
├── server/
│   ├── index.js             # Express entry point
│   ├── schema.js            # The whole schema, plus its migrations
│   ├── middleware/          # Roles, areas, and viewing as a member
│   ├── lib/                 # Parsers, areas, action log, groups, comments, notifications
│   ├── routes/              # One router per feature
│   ├── mail/                # Notifications and distribution groups
│   └── data/                # Runtime data (gitignored)
├── tools/guides/            # Captioned video guides, recorded from sample data
├── scripts/                 # Backups and server setup
├── docs/                    # The detailed guides
├── Dockerfile               # Three-stage build: client, deps, runtime
├── docker-compose.yml       # The app and its data volume
└── .github/workflows/       # CI/CD, CodeQL, backups, server setup
```

The full tree, file by file, is in [Development](docs/development.md#project-structure).

</details>

## Guides

| Guide | What it covers |
|---|---|
| [Development](docs/development.md) | Local setup, sample data, tests, project structure, every environment variable |
| [Signing in](docs/signing-in.md) | Google, Facebook, Yahoo, Microsoft, Apple and email sign-in, and one account per person |
| [Access and roles](docs/access.md) | Roles, areas, the action history, viewing the portal as a member |
| [Worship and serving](docs/worship-and-serving.md) | Serving schedule, Upcoming Service, service types, rotations, monthly worship schedule |
| [Members and groups](docs/members.md) | Personal info, contributions, church groups, member map, Member Match, memory verses |
| [Communication](docs/communication.md) | Comments, notifications, email, the weekly newsletter, livestreams, bug reports |
| [Workflows](docs/workflows.md) | The workflow engine, guest follow-ups, adding a workflow |
| [Scraper](docs/scraper.md) | What comes from the church website, family photos, diagnosing an empty section |
| [Guest WiFi](docs/guest-wifi.md) | The Capshaw_Members welcome page and how it lets a guest's device on |
| [Deployment](docs/deployment.md) | Docker, how CI builds and deploys, rollbacks, the older PM2 setup |

## Contributing

Bug reports from members go through **Report a problem** in the portal itself.
For code changes, see [CONTRIBUTING.md](CONTRIBUTING.md). Please report
security problems privately, as [SECURITY.md](SECURITY.md) describes.

## License

[MIT](LICENSE) © Blair Kiel
