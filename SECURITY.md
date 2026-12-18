# Security policy

The portal holds the church directory, so security problems matter here even
though the site is small.

## Reporting a problem

Please **don't open a public issue** for a security problem. Report it
privately instead:

1. Open the [Security tab](https://github.com/jblairkiel/capshaw-dashboard/security) of this repository.
2. Choose **Report a vulnerability** and describe what you found, how to
   reproduce it, and what it could expose.

The report goes only to the maintainer, and stays private until it is fixed.

## What is supported

Only the current `main` branch, which is what the live portal runs. Every push
to `main` is tested, scanned by CodeQL, built into a container and deployed
(see [Deployment](docs/deployment.md)), so fixes reach the site as soon as they
merge.

## What is already in place

- Every page and API route requires sign-in ([Signing in](docs/signing-in.md)).
- Access is checked on the server by role and by area ([Access and roles](docs/access.md)).
- CodeQL scans every push and pull request.
- Dependabot opens pull requests for outdated or vulnerable dependencies.
- In production the app refuses to start without a `SESSION_SECRET`.
