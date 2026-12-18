# Deployment

[← Back to the README](../README.md) · [All guides](README.md)

Running the portal in Docker, how CI builds and deploys it, and the older PM2 setup.

## Running in Docker

The whole portal — API, React build and SQLite database — runs as one
container. This is the easier path onto a new host: nothing to install but
Docker, no Node version to match, and no native module compiled against the
wrong ABI.

```bash
cp .env.example .env          # fill in at least SESSION_SECRET
docker compose up -d --build
```

That is the deployment. `docker compose logs -f` follows it, `docker compose
down` stops it, and `docker compose up -d --build` after a `git pull` is an
upgrade.

### What is in the image

Three build stages, so what ships carries neither a compiler nor a source tree:

| Stage | Does |
|---|---|
| `client` | `npm ci` and `npm run build` for the React app |
| `deps` | Installs the server's production dependencies, with the toolchain `better-sqlite3` needs if it has to compile |
| `runtime` | Copies out `node_modules`, `server/` and the built client. No toolchain, no tests, no source for the client |

Every stage uses the same base image on purpose. `better-sqlite3` is a native
addon, and a binary built against a different Node or a different libc loads
happily and then aborts the process from a statement destructor during garbage
collection — the failure the SSH deploy has to test for by hand. In the image
the addon is built against the same Node that runs it, and the build proves it
survives being used and collected before the image is finished.

The container runs as the unprivileged `node` user, and `docker compose`
passes `--init` so signals reach Node and zombies are reaped. That is all the
process manager was doing here, so there is none inside the container.

### Data

Everything the app writes lives under `/data`, which the compose file mounts a
named volume over:

| | |
|---|---|
| `/data/bible_questions.db` | The database — accounts, records, the action history |
| `/data/photos` | Family photos from the directory sync |
| `/data/members.json` | The cached copy of the last scrape |
| `/data/uploads` | Uploaded orders of service |

**This volume is what has to be backed up.** Nothing else on the host holds
congregation data, and an image never contains any of it. A nightly job backs
it up, keeps two weeks on the droplet and sends an encrypted copy off it, and
one command restores it — installing that, and restoring, are in
[scripts/backup/README.md](../scripts/backup/README.md).

Outside a container the app writes to `server/data` and `server/uploads`
exactly as it always has. `CAPSHAW_DATA_DIR` moves the database, photos and
scrape cache together; `CAPSHAW_UPLOAD_DIR` moves the uploads. See
`server/lib/paths.js`.

### In front of it

The container publishes on `127.0.0.1:3001` and expects something in front of
it terminating TLS — the existing nginx does exactly this. Three things that
proxy must do, or sign-in silently fails or is shared:

- Pass `X-Forwarded-Proto`, since the session cookie is `secure` in production
  and the app trusts the proxy to say whether the request arrived over HTTPS.
- Set `X-Forwarded-For` (and `X-Real-IP`) to `$remote_addr`, or every visitor
  shares one sign-in rate limit. [`deploy/nginx/capshaw.conf`](../deploy/nginx/capshaw.conf)
  has both, plus `server_tokens off`. The app trusts one proxy hop; set
  `TRUST_PROXY` (a hop count, `loopback`, a subnet, or `false`) if yours differs.
- Send an `Origin` (or `Referer`) header on API requests: any mutating request
  from an origin outside the allowed list is refused before it reaches a route.

### CI builds it on every change

The **Container image** job builds the image and then runs it: waits for the
health check, asks for the health endpoint, the React build and an
unauthenticated API call (which must be refused), and checks the database
landed on the volume and the process is not root. A Dockerfile nothing builds
is one that has quietly stopped working.

### And deploys what it built

The image the deploy runs is the one CI exercised — published to
`ghcr.io/jblairkiel/capshaw-dashboard` only **after** it has started, reported
healthy, served a request and been checked for writing to its volume. The
droplet pulls that exact commit tag rather than rebuilding it:

```
CAPSHAW_IMAGE=ghcr.io/jblairkiel/capshaw-dashboard:<sha>
docker compose pull app && docker compose up -d --no-build app
```

Nothing is built on the droplet any more. A deploy is a pull and a restart, so
it takes seconds instead of minutes and cannot fail halfway through an `npm ci`
on a box with less memory than the runner.

**A deploy that does not come up healthy rolls itself back.** The job records
the image that was serving before it started, waits for Docker's own health
check on the new container, and on failure prints the logs, brings the previous
image back up and fails the job. A rolled-back deploy is a red build, not a
quiet one.

### Moving an existing droplet from PM2 to the container

<details>
<summary>Show the one-time move, step by step</summary>

The application is already containerised; what has to move is the data. It
lives under `server/` on the droplet and belongs in the volume.

**First, install Docker** — a droplet set up for the PM2 deployment does not
have it, and the deploy says so rather than failing obscurely:

```bash
# Docker Engine and the compose plugin, from Docker's own repository
curl -fsSL https://get.docker.com | sudo sh

# So the deploy user can run docker without sudo. Log out and back in after.
sudo usermod -aG docker "$USER"

# Check, in a new session
docker run --rm hello-world
docker compose version
```

The deploy connects as `DO_USER`, so it is that account that needs to be in the
`docker` group.

**This is the one step that touches the congregation's records, so it stops the
app first.** Copying a SQLite database while something is writing to it is how
you get a file that opens fine and is subtly wrong.

```bash
cd /var/www/capshaw-dashboard
git pull origin main

# 1. Back up first. This is the only copy of the action history.
tar czf ~/capshaw-backup-$(date +%F).tar.gz server/data server/uploads .env

# 2. Stop the old app, so nothing is mid-write. (A stop lasts until the next
#    reboot or `pm2 resurrect`; the delete at the end of this section is what
#    stops it coming back and taking port 3001 from the container.)
pm2 stop capshaw-dashboard

# 3. Let the droplet pull from the registry (read:packages is enough).
echo "$GHCR_TOKEN" | docker login ghcr.io -u jblairkiel --password-stdin

# 4. Create the volume and copy the four things that outlive a request into it:
#    the database, the photos, the cached scrape, and the uploaded orders of
#    service. Uploads move under /data/uploads — see server/lib/paths.js.
docker volume create capshaw-data
docker run --rm \
  -v capshaw-data:/data \
  -v /var/www/capshaw-dashboard/server:/src:ro \
  node:22-bookworm-slim sh -c '
    cp -a /src/data/. /data/ &&
    mkdir -p /data/uploads &&
    if [ -d /src/uploads ]; then cp -a /src/uploads/. /data/uploads/; fi &&
    chown -R 1000:1000 /data &&
    ls -la /data'

# 5. Start the container on the last image CI published.
export CAPSHAW_IMAGE=ghcr.io/jblairkiel/capshaw-dashboard:main
docker compose pull app
docker compose up -d --no-build app

# 6. Check it came up, and that it is your data and not an empty database.
docker compose ps
curl -fsS http://127.0.0.1:3001/api/health
```

Sign in and confirm the directory, the guests and the action history are all
there. nginx needs no change: the container publishes the same
`127.0.0.1:3001` the PM2 process did.

Once you are satisfied, stop PM2 from coming back on reboot:

```bash
pm2 delete capshaw-dashboard && pm2 save
```

**Going back**, if something about the droplet surprises you:

```bash
docker compose down
pm2 start ecosystem.config.js --env production
```

`ecosystem.config.js` and the PM2 setup are deliberately still in the
repository, and the old data under `server/` is left where it was by the copy
above — the migration reads it, it does not move it. So the way back is two
commands and a revert of the deploy job, for as long as you want to keep that
option.

</details>

### When the deploy stops on the droplet

These failures come from the host rather than from the code, and the deploy
names each one rather than failing part-way through:

| What the log says | What to do on the droplet |
|---|---|
| `Docker is not installed on this host` | The install above, once |
| `the compose plugin is not` installed | `sudo apt-get install docker-compose-plugin` |
| `this user cannot reach it` | `sudo usermod -aG docker "$USER"`, then a new login session |
| `Could not update the checkout` | `sudo chown -R "$USER:$USER" /var/www/capshaw-dashboard` |
| `address already in use` on 3001 | Nothing, usually — the deploy stops PM2 itself. `pm2 delete capshaw-dashboard && pm2 save` retires it for good |

The port one is the other tail of the migration, and the deploy now handles it
rather than reporting it. PM2 does not stay stopped: `pm2 stop` lasts until the
next reboot or `pm2 resurrect`, and the process binds `127.0.0.1:3001` the
moment a container releases it — so a deploy that recreates its container finds
the port taken. Each deploy therefore stops PM2 before it starts the container,
and starts it again if nothing came up, so a failed deploy does not leave the
site dark. It stops PM2, it never deletes it: the way back has to stay open.

That leaves one thing worth doing by hand, once, so a reboot stops resurrecting
a process the deploy will only have to stop again:

```bash
pm2 delete capshaw-dashboard && pm2 save
```

`ss -ltnp | grep 3001` says who holds the port, and the deploy prints that
itself when a container will not start.

The checkout one is the tail of the migration too: running any of the steps above with
`sudo git ...` leaves part of `/var/www/capshaw-dashboard` owned by root, and
git will not read a repository owned by somebody else. The deploy marks the
directory trusted for the deploy user itself, so this only remains a problem if
the files are also unwritable by that user — which the `chown` fixes.

### What the deploy needs from you

| Secret | What it is |
|---|---|
| `DO_HOST` / `DO_USER` / `DO_SSH_KEY` | The droplet, as before |
| `GHCR_USER` | Your GitHub username, for the droplet's `docker login` |
| `GHCR_TOKEN` | A classic personal access token with **`read:packages`** only. The droplet pulls with it; it never pushes |

The publishing side needs nothing set up: the image job signs in with the
`GITHUB_TOKEN` that Actions already provides.

## Production Deployment

### First-time server setup

> [!NOTE]
> These are the PM2 instructions the droplet was first built with. A new
> installation should follow [Running in Docker](#running-in-docker) instead —
> the app is deployed as a container now, and none of the Node toolchain below
> is needed on the host.

<details>
<summary>Show the original PM2 setup</summary>

These steps only need to be done once on the DigitalOcean droplet.

```bash
# On the droplet
sudo apt update && sudo apt install -y nodejs npm nginx certbot python3-certbot-nginx
sudo npm install -g pm2

# Clone repo
sudo mkdir -p /var/www/capshaw-dashboard
sudo chown $USER /var/www/capshaw-dashboard
git clone git@github.com:jblairkiel/capshaw-dashboard.git /var/www/capshaw-dashboard
cd /var/www/capshaw-dashboard

# Install deps + build
npm ci --omit=dev
cd client && npm ci && npm run build && cd ..

# Create .env
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env
echo "NODE_ENV=production" >> .env

# Start with PM2
pm2 start ecosystem.config.js --env production
pm2 save
pm2 startup   # follow the printed command to enable auto-start on reboot
```

**nginx config** (`/etc/nginx/sites-available/capshaw`, kept in the repo as
[`deploy/nginx/capshaw.conf`](../deploy/nginx/capshaw.conf)):

```nginx
server_tokens off;

server {
    server_name capshaw.jblairkiel.com;

    location / {
        proxy_pass http://localhost:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;

        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

The three `X-` headers are not optional. Without `X-Forwarded-For` every
visitor reaches the app as nginx itself, so the sign-in rate limit is one
bucket shared by the whole congregation, and the app logs a
`[rateLimit] ... no X-Forwarded-For header` warning to say so.
`server_tokens off` stops nginx announcing its version on every response.

```bash
sudo cp deploy/nginx/capshaw.conf /etc/nginx/sites-available/capshaw
sudo ln -s /etc/nginx/sites-available/capshaw /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx

# SSL
sudo certbot --nginx -d capshaw.jblairkiel.com
```

</details>

### CI/CD (automatic deploys)

> [!NOTE]
> **The deploy now ships a container.** A push to `main` builds the image,
> exercises it, publishes it and tells the droplet to pull it — see
> [Running in Docker](#running-in-docker). The PM2 setup below is what the
> droplet ran before, and is kept as the way back.

Every push to `main` triggers the GitHub Actions pipeline:

1. **Test job** — runs Jest (server) and Vitest (client) on Node 20
2. **Deploy job** (only on `main` push, only if tests pass) — SSHs into the droplet and runs:
   - `git pull origin main`
   - `npm ci --omit=dev`
   - `cd client && npm ci && npm run build`
   - `pm2 restart ecosystem.config.js --env production`

#### Required GitHub Secrets

| Secret | Value |
|---|---|
| `DO_HOST` | Droplet IP or hostname |
| `DO_USER` | SSH username (e.g. `root`) |
| `DO_SSH_KEY` | Full private key content (ed25519 recommended) |

To generate a deploy key:

```bash
ssh-keygen -t ed25519 -C "github-actions-deploy" -f ~/.ssh/capshaw_deploy
# Add public key to droplet:
cat ~/.ssh/capshaw_deploy.pub >> ~/.ssh/authorized_keys
# Paste contents of ~/.ssh/capshaw_deploy into the DO_SSH_KEY GitHub secret
```

### Manual deploy (emergency)

```bash
ssh user@your-droplet
cd /var/www/capshaw-dashboard
git pull origin main
npm ci --omit=dev
cd client && npm ci && npm run build && cd ..
pm2 restart capshaw-dashboard
```
