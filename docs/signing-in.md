# Signing in

[← Back to the README](../README.md) · [All guides](README.md)

How members sign in, register and keep one account each.

## Signing in

Every page and every API route is behind sign-in — there is no signed-out view
of the portal, not even the `/display` announcement board.

- **Client** — `client/src/App.jsx` resolves `/api/auth/me` before it renders
  anything. Without a user it shows `LoginPage` and nothing else; signing out
  drops straight back to it.
- **Server** — `requireSiteAuth` (in `server/middleware/auth.js`) is mounted on
  `/api` ahead of every router. Only `/api/auth/*` (the sign-in flow itself)
  and `/api/health` stay open; everything else answers `401` without a session.

A lobby screen showing `/display` therefore needs to be signed in once as a
member, and stays signed in as long as it keeps loading pages (see below).

**How long a sign-in lasts** (`server/middleware/sessionLifetime.js`). Each
visit renews it: the cookie is sent again with every response (express-session's
`rolling`), and the database row moves forward with it.

- A member is signed out after **30 days without a visit**.
- An admin is signed out after **7 days without a visit**, since an admin
  account sees every record and can view the portal as any member.
- Everybody signs in again **90 days after they last signed in**, however
  active, so a copied cookie cannot be kept alive forever. The cookie never
  reaches past that point.

The limits are constants at the top of that file.

Sessions are kept in the database (the `sessions` table, through
`server/lib/sessionStore.js`), not in the server's memory, so a restart or a
deploy leaves everybody signed in. Signing out deletes the row; an expired
row is never read and is swept out hourly.

The ways in are Google, Facebook, Yahoo, Microsoft, Apple, and an email
address with a password. Yahoo, Microsoft and Apple are set up as described
in [Yahoo, Microsoft and Apple](#yahoo-microsoft-and-apple) below; the
password way in is described after that.

The sign-in page shows the provider buttons first, as the recommended way in,
in that order, but only for a provider whose credentials are set
(`GET /api/auth/providers` lists them). With none configured, the page
offers just the email and password form, and an old link to
`/api/auth/<provider>` goes back to the sign-in page with that provider's
error.

### Yahoo, Microsoft and Apple

These three are OpenID Connect providers, built in `server/lib/oidcProviders.js`
on `passport-oauth2` (already installed underneath the Google strategy), so
there is no new package. Each one is only switched on when **every** one of its
variables is set; until then its button does not appear and nothing else
changes. They land in the same `upsertUser` as Google and Facebook, so a new
account still waits for an admin, and a matching address is still only a
request to join (see [One person, one account](#one-person-one-account)).

- **Who signed in** is read from the `id_token` the provider's token endpoint
  returns, after checking its issuer, audience and expiry.
- **`state`** is kept in a ten-minute cookie of its own (`oauth_state_<provider>`,
  path `/api/auth`) and checked on the way back, so a callback this site did not
  start is refused.
- **Yahoo** also signs in AOL accounts. Its address counts as confirmed when
  Yahoo says so, or when it is a mailbox Yahoo runs (yahoo.*, ymail, rocketmail,
  aol.*, aim.com). AT&T and BellSouth addresses are run on Yahoo's systems too,
  but those people sign in through AT&T, not Yahoo, so they may not be able to
  use this button; they can still use email and password.
- **Microsoft** takes personal accounts (Outlook, Hotmail, MSN, Live) and work
  or school ones. A personal account's address is trusted. A work or school
  account's `email` is whatever that organization typed in, for any domain, so
  it is **not** trusted unless Microsoft says the organization owns the domain
  (the optional `xms_edov` claim, below). Otherwise the account arrives with no
  address and is asked to add and confirm one on the waiting page, like a
  Facebook account without one. This is what stops somebody with their own
  Microsoft tenant from claiming another member's address, or `ADMIN_EMAIL`.
- **Apple** answers with a form POST from `appleid.apple.com`, so
  `/api/auth/apple/callback` is a POST, its state cookie is `SameSite=None`, and
  `app.js` lets that one origin past the origin check for that one path. Apple
  sends the person's name only on their **first** sign-in, so later sign-ins
  keep the name on file. People can hide their address behind an
  `@privaterelay.appleid.com` one: it will not match the directory, so pick their
  entry by hand when approving, and mail reaches it only once the portal's
  sending address is registered with Apple (step 5 below).

An address any provider will not vouch for (Google can say so; Yahoo, Microsoft
and Apple as above) is now dropped rather than kept: the account is asked to add
one it can confirm, and such an address can no longer make anybody the owner.

#### Setting them up

Each provider needs a developer app with the portal's callback address on it.
The callback addresses come from `SERVER_URL` in `server/routes/auth.js`, which
is `https://capshaw.jblairkiel.com` today:

| Provider  | Callback (redirect) URL |
|---|---|
| Yahoo     | `https://capshaw.jblairkiel.com/api/auth/yahoo/callback` |
| Microsoft | `https://capshaw.jblairkiel.com/api/auth/microsoft/callback` |
| Apple     | `https://capshaw.jblairkiel.com/api/auth/apple/callback` |

**If the portal moves to `members.capshaw.org`**, change the address in
`server/routes/auth.js`, `server/app.js`, `server/mail/accounts.js` and
`server/mail/notify.js`, and add the `members.capshaw.org` callback URLs to every
provider's app (Google and Facebook included). All three accept more than one,
so add both while you switch over.

Put the values in the droplet's `.env` (never in the repo), then restart the
container. The button appears once all of a provider's variables are set.

**Yahoo** (free)
1. Sign in at the Yahoo Developer Network and create an app
   (developer.yahoo.com → My Apps → Create an App).
2. Type: web application. Redirect URI: the Yahoo callback above.
3. Under **OpenID Connect Permissions**, tick **Email** and **Profile**.
4. Copy the Client ID and Client Secret into `YAHOO_CLIENT_ID` and
   `YAHOO_CLIENT_SECRET`.

**Microsoft** (free)
1. In the Microsoft Entra admin center (entra.microsoft.com) or the Azure
   portal, open **App registrations → New registration**. Any Microsoft account
   can do this.
2. Supported account types: **Accounts in any organizational directory and
   personal Microsoft accounts**. This is what lets Hotmail, Outlook and MSN in.
3. Redirect URI: platform **Web**, the Microsoft callback above.
4. **Certificates & secrets → New client secret.** Copy its **Value** (not its
   ID) into `MICROSOFT_CLIENT_SECRET`, and the app's **Application (client) ID**
   into `MICROSOFT_CLIENT_ID`. The secret expires (24 months at most), so put a
   reminder on the calendar to make a new one.
5. Optional, for work and school addresses: **Token configuration → Add
   optional claim → ID → `xms_edov`**. Without it those accounts still sign in,
   but are asked to add and confirm an address.
6. Until the app's publisher is verified (which needs a Microsoft partner
   account), Microsoft labels it "unverified" when people sign in, and some
   organizations only allow apps from verified publishers, so a few work or
   school accounts may be turned away. Personal accounts are not affected.

**Apple** (needs a paid Apple Developer Program membership, $99 a year)
1. In Certificates, Identifiers & Profiles → **Identifiers**, create an **App
   ID** with **Sign in with Apple** enabled. Note the **Team ID** (top right of
   the page) for `APPLE_TEAM_ID`.
2. Create a **Services ID** (e.g. `org.capshaw.members`). This is
   `APPLE_CLIENT_ID`. Enable Sign in with Apple on it, choose the App ID from
   step 1 as primary, and add the domain `capshaw.jblairkiel.com` and the Apple
   callback above as a **Return URL**.
3. **Keys → new key** with Sign in with Apple enabled, for that App ID. Download
   the `.p8` file (it can only be downloaded once) and note the **Key ID** for
   `APPLE_KEY_ID`.
4. Put the `.p8` file's contents in `APPLE_PRIVATE_KEY` on one line, with each
   line break written as `\n`:
   ```bash
   awk 'NF {printf "%s\\n", $0}' AuthKey_XXXXXXXXXX.p8
   ```
   If the key will not parse, the server logs it and leaves only the Apple
   button off.
5. So mail reaches people who hide their address: **Services → Sign in with
   Apple for Email Communication**, register the portal's sending address
   (`MAIL_FROM`) or its domain. Apple checks that the domain has SPF set up.

### Registering with an email address and a password

Anyone may create an account from the sign-in page, but a new account is worth
nothing on its own. Two separate things have to happen before it can sign in at
all, and neither one substitutes for the other:

1. **The person confirms their address.** Registering mails them a one-time
   link. Until they open it, `/api/auth/login` answers `403`
   (`code: email_unverified`) even with the right password.
2. **An admin approves them.** Confirming the address puts them in the church
   office's queue; until somebody approves, `/api/auth/login` answers `403`
   (`code: pending_approval`).

Because no session is ever created until both are done, an unapproved
registrant cannot read anything at all — `requireSiteAuth` needs a session
before it will serve any route.

Approving is also where the account gets a member profile; see
[Roles & Permissions](access.md#roles--areas).

### How the credentials are stored

`server/lib/passwords.js` holds all of it, and nothing reversible is ever
written to the database.

- **Passwords** are hashed with **scrypt** (`N=2^15, r=8, p=1`, 64-byte digest),
  a per-account 16-byte random salt, and a constant-time comparison. Roughly
  32 MB and a fraction of a second per guess: unnoticeable once, ruinous for a
  word list. The cost parameters are stored alongside the digest
  (`scrypt$N$r$p$salt$hash`) so they can be raised later without stranding the
  rows already written. scrypt ships with Node, so there is no native module to
  build and no dependency to keep patched.
- **Confirmation tokens** are 32 random bytes. The token goes in the email;
  only its SHA-256 digest is stored, so a stolen copy of the database cannot be
  used to confirm anybody's address. Tokens expire after 48 hours, work once,
  and are replaced whenever a new one is asked for.
- **Password policy** is a 10-character minimum, a 200-character maximum (so a
  stranger cannot choose how much work this server does), and a refusal of the
  obvious guesses and of a password that is only the address or name it
  protects.

Some smaller guardrails around the same routes:

- **No account enumeration.** Registering answers identically whether or not
  the address is already in use — the difference is only in which email goes
  out, which only the mailbox owner sees. A wrong password and an unknown
  address give the same `401`, and the unknown-address path spends the same
  hashing time so it is not visibly faster.
- **Per-account lockout.** Eight consecutive wrong passwords lock an account
  for 15 minutes; a correct password clears the count.
- **Per-caller rate limits** on `/register`, `/login` and
  `/resend-verification` (`server/middleware/rateLimit.js`), so nobody can make
  the server hash passwords in a loop. In-process and dependency-free — a cap
  on nuisance, with the lockout above doing the real work.
- **A fresh session id** is issued at sign-in, so a cookie handed out before
  sign-in cannot be reused after it.

The Google and Facebook paths are untouched: those providers vouch for the
address, so those accounts have nothing to confirm and no password here.

### One person, one account

Whichever way somebody comes in, the same email address is the same account —
but a matching address is only ever a *suggestion* that it is the same person.
An admin confirms every join.

- **Registering with a password** for an address that already has an account —
  made any way, or carried by a Google or Facebook sign-in joined to it (or
  waiting to be) — makes nothing new; the mailbox owner is told how they
  already sign in.
- **Google or Facebook for the first time** with an address an account here
  already has does **not** sign in, and does not make a second account. It is
  recorded in `user_identities` as a request, and:
  - every admin is emailed to confirm it, and
  - the account holder is emailed too, so a sign-in that is not theirs never
    waits quietly for somebody to approve it.

  The person is sent back to the sign-in page, told an admin will confirm it,
  and keeps signing in the way they did before. Trying again changes nothing
  and sends no more email.
- **An admin decides** under *Sign-ins waiting to be joined* on **Admin →
  Members & Access**:
  - **Approve** — that sign-in reaches the account from then on (same
    household, same approval; the account keeps the name and address it was
    made with). The account holder is emailed, and it is kept in the action
    history. **An admin can never approve a join to their own account**;
    another admin has to.
  - **Decline** — that sign-in stays out, and does not get an account of its
    own either. An admin can remove a declined request to let it ask again.
- **The owner address** (`ADMIN_EMAIL`) joins straight away, since it is let in
  on any sign-in anyway and may have nobody else to approve it.
- **An address the provider says is unconfirmed** (Google reports this) is
  never used to find an account — it gets a new, pending one as before.
- **A password account still waiting on its confirmation email** is untouched
  while the request waits. Once approved, it counts as confirmed (the provider
  proved the address) and its password is cleared, because anybody could have
  typed the address into the sign-up form; *Forgot your password?* sets a new
  one.

Admins see every approved way an account signs in as badges in the **Sign-in**
column. Accounts that were already duplicated before this are not merged
automatically — remove the spare one from **Admin → Members & Access**.

The endpoints, all admin-only: `GET /api/auth/link-requests[?status=pending|approved|declined]`,
`PATCH /api/auth/link-requests/:id/approve`, `PATCH /api/auth/link-requests/:id/decline`
and `DELETE /api/auth/link-requests/:id`.

### A Google or Facebook sign-in with no email address

Facebook gives no address for somebody who joined it with a phone number, or
who declines to share it. (Signing in with Facebook asks again for the email
permission each time — `auth_type=rerequest` — in case it was declined.) Such
an account cannot be matched to the directory or emailed, so:

- **The waiting page asks for one.** `POST /api/auth/add-email` mails a
  confirmation link to it (the same 48-hour link, and the same
  `GET /api/auth/verify-email`, as a password account). Until it is opened the
  address sits in `users.pending_email` and is not the account's.
- **Opening the link** makes it the account's confirmed address and, if the
  account is not linked to the directory yet, links it to the one entry with
  that address.
- **An address another account already has** is never added. The answer is the
  same, so the form cannot be used to find out who has an account; the owner of
  that address is emailed instead, and told the church office can join the two
  sign-ins. The same check runs again when the link is opened.
- **An admin viewing the portal as them** cannot add one on their behalf.
- **Admins** see a *No email* badge in **Admin → Members & Access**, with a note
  on the account explaining it. Approving still works; pick their directory
  entry by hand and let them know in person, since there is nowhere to email.
