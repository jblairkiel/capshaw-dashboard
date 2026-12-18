# Contributing

Thanks for helping with the Capshaw Member Portal.

**Members:** to report something broken on the site, use **Report a problem**
at the bottom of any page. It sends the page you were on along with your note,
which makes it much quicker to fix than an issue here.

## Getting set up

Follow [Development](docs/development.md): Node.js 22.12 or newer,
`npm run install:all`, a `.env` copied from `.env.example`, then `npm run dev`.
**Admin → Database → Sample Data** fills the site with made-up records, so you
never need real member data to work on a page.

## Making a change

1. Branch from `main`.
2. Keep each pull request to one change, so it's easy to review and easy to
   roll back.
3. Add or update tests next to what you changed. Server tests live in
   `server/tests/` (Jest) and client tests in `client/src/tests/` (Vitest).
4. Run both suites before you push:

   ```bash
   npm test
   npm run test:client
   ```

5. Open a pull request. The template asks for a short **Before** and **After**
   in plain words, then **How** it works. CI runs the tests, builds the
   container and runs CodeQL on every pull request.

If the change alters how a feature works, update its guide in [`docs/`](docs/README.md)
in the same pull request.

## Never commit

- Real member data, photos or scraped pages. Use the sample data instead.
- `.env` or any key, password or token.

## Security problems

Please report them privately, as [SECURITY.md](SECURITY.md) describes, rather
than in an issue or a pull request.
