# Helm

A self-hosted personal dashboard for a few people. Each account has its own apps, theme, layout and data; projects and pads can be shared between accounts; agents reach the same data with a token over REST or MCP.

## Run it

```sh
docker compose up -d --build     # http://localhost:3000
```

The first account you create becomes the admin. Friends join through one-time invite links from **Settings → Invites**. All data lives in one SQLite file in the `helm-data` volume (`/data/helm.db`); back that up.

Put it behind HTTPS (a reverse proxy that sets `X-Forwarded-Proto` and `X-Forwarded-For`) if it is reachable from outside your network. The login throttle is per client IP, so it relies on that proxy header.

### Docker image

Every push to `main` publishes a prebuilt image to GHCR (`latest` and `sha-<short>` tags; `v*` git tags also publish `1.2.3` / `1.2` tags):

```sh
docker pull ghcr.io/jbudone/helm-dashboard:latest
```

To run it with compose without building locally, swap `build: .` for `image:` in `docker-compose.yml`:

```yaml
services:
  helm:
    image: ghcr.io/jbudone/helm-dashboard:latest
```

Then `docker compose pull && docker compose up -d`.

### Automatic updates

`deploy/helm-update.sh` keeps a compose-run Helm on the newest `latest` image. Install it once, as the user who runs the containers:

```sh
curl -fsSLo /tmp/helm-update.sh https://raw.githubusercontent.com/Jbudone/helm-dashboard/main/deploy/helm-update.sh
bash /tmp/helm-update.sh install      # add HELM_CONTAINER=name in front if the container isn't called "helm"
```

From then on a push to `main` runs the tests, publishes the image, and reaches the server within about two minutes. Before each update the database is copied to `/data/backups` (the last five are kept). If the new version isn't healthy within a minute, the previous image is started again; the database is not rolled back, so migrations must keep working with the previous version. The server's current version is in `/var/tmp/helm-update/<container>`, and the log is in `~/.local/share/helm-update/<container>/update.log`.

The installed script does not update itself; rerun the install to change it. To stop automatic updates, delete the `helm-update` line with `crontab -e`.

## Develop

```sh
bun install
bun run dev        # API on :3000 (uses ./data/helm.db)
bun run dev:web    # UI on :5173, proxies /api to :3000
bun test           # API tests against an in-memory database
bun run typecheck
```

Run `pre-commit install` once to scan staged changes for secrets with gitleaks before each commit (CI runs the same scan).

After changing `src/server/db/schema.ts`, run `bun run db:generate` and commit the new file in `drizzle/`. Migrations apply on startup.

## Apps

| App | State |
| --- | --- |
| Tasks: projects, todos with priority, due date and footnotes | built |
| Scratchpad: markdown pads with autosave and preview | built |
| Notes: short tips and reminders by topic and priority, editable in place or as one markdown text | built |
| Code burn: AI coding spend from CodeBurn, pushed by each machine | built |
| Secrets vault: secret names and age from Infisical, never values | built |
| API costs: Anthropic, OpenAI, OpenRouter and manual entries | built |
| Feeds: RSS/Atom reader · Changelogs: GitHub releases and release feeds | built |
| Homelab: every service with its version, deploy time and links, and the server's health. Uptime Kuma and Komodo can add to it | built; needs a script on the server |
| IT & security: what needs attention on your PC, and whether its protections run. Admins only | built; needs a script on the PC |
| Terminal: SSH in the browser, signed in with a passkey | built |

To add an app:

1. Server: put its router and service in `src/server/apps/<id>/` and mount the router in `src/server/app.ts`. Add tables to `src/server/db/schema.ts`.
2. Web: put its page and Overview widgets in `src/web/apps/<id>/` and add an entry to `src/web/apps/registry.tsx` (replace the `planned` block with `routes` and `widgets`).
3. Agents: add tools to `src/server/mcp.ts` and paths to `src/server/openapi.ts`.

Themes are the four directions from the design canvas, expressed as CSS variables in `src/web/styles/app.css`.

## Setup checklist

`scripts/seed-checklist.mjs` creates a "Dashboard" project in the Tasks app with the setup steps (deploy, HTTPS, backups, CodeBurn, Hermes, Infisical, cost providers, feeds). It only adds steps that are missing, so it is safe to run again.

```sh
HELM_URL=https://helm.example.com HELM_TOKEN=helm_pat_… node scripts/seed-checklist.mjs
```

## Stored credentials and outbound requests

- Provider keys (API costs) and Infisical client secrets are encrypted with AES-256-GCM. Set `HELM_SECRET_KEY` so the key lives outside the data volume; without it Helm generates `/data/helm.key` next to the database, which protects nothing if both are copied together. Changing the key makes stored credentials unreadable; re-enter them.
- Feeds and Infisical addresses are chosen by users, so the server refuses private, loopback and link-local addresses for non-admin users (checked on every redirect). Admins may use them, e.g. for a self-hosted Infisical. `HELM_ALLOW_PRIVATE_FETCH=1` lifts the limit for everyone.
- Secrets vault asks Infisical for names and dates only (`viewSecretValue=false`) and copies named fields, so values are neither requested nor passed on. Give the machine identity read-only access.
- API costs: Anthropic and OpenAI need admin keys; OpenRouter needs a management key. Figures refresh hourly and when you open the page.

## Homelab

One row per service (state, version or commit, deploy time, links), and the server's health: disks and when they will be full, memory, CPU, GPUs, busiest containers and processes, failed system services and the last backup. View-only, for admins.

`deploy/homelab-report.py` gathers this on the server Helm runs on and writes it to a file every minute. Helm reads the file through a read-only mount, so there is no key and no open port.

1. Install it. Run the same two lines again to update it:

   ```sh
   curl -fsSLo ~/homelab-report.py https://raw.githubusercontent.com/Jbudone/helm-dashboard/main/deploy/homelab-report.py
   sudo python3 ~/homelab-report.py install
   ```

2. Describe your server in `/etc/helm-homelab.json` (example: `deploy/homelab-report.example.json`). Every setting is optional:

   | Setting | What it does |
   | --- | --- |
   | `caddy` | Caddyfiles to read web addresses from, each with a label for the links. Understands `@name host …` matchers and plain site blocks. A file's folder name should match its compose project |
   | `outside` | Services outside Docker and the local address each listens on. Only needed when Caddy doesn't point straight at them |
   | `links` | Extra links by service or compose project, such as a ProdDeck project |
   | `parked` | Compose projects that may be stopped without counting as a problem |
   | `gpuUse` | For a GPU that services take turns on: a file holding one word, and the name to show for each word |
   | `backupUnit` | The systemd service that makes your backups. Flagged when its last success is over 26 hours old |

3. Give Helm the file in its compose file, then redeploy it:

   ```yaml
       environment:
         HELM_HOMELAB_REPORT: /homelab/report.json
       volumes:
         - /var/lib/helm-homelab:/homelab:ro
   ```

- The Overview card and the Homelab page list every service. The card is the short version; hover a row for the rest. Drag the ones you care less about under the dots, or use a row's arrow button. Each user has their own lists.
- `python3 ~/homelab-report.py check` prints a report; `uninstall` removes it. Problems are in `journalctl -u helm-homelab`.
- The script runs as its own user with read access to Docker, which is as powerful as root. It only sends Docker read requests, has no network access and can write only to its own folder.
- Process arguments, container environment variables and IP addresses are left out. Helm refuses a report with fields it doesn't know.
- A commit shows when the image carries the `org.opencontainers.image.revision` label, as images built by `docker/metadata-action` do.
- After 5 minutes without a new report, everything turns grey.
- Admins' API tokens and MCP can read the report. Links under **Other links** are private to each account; pinned ones also appear on the Overview.

### Uptime Kuma and Komodo

Both are optional, under **Homelab → Connections**. Their findings appear on the matching service.

**Uptime Kuma** takes its address and an API key (Uptime Kuma: **Settings → API Keys**). Helm reads `/metrics` with it, at most every 30 seconds while someone is looking.

- The Helm server connects, not your browser, so it must be able to reach Uptime Kuma. A login page in front of `/metrics` blocks it.
- Uptime percentages need Uptime Kuma 2. With version 1 you see status, response time and certificates.
- The key is encrypted like other stored credentials and never shown again.

**Komodo** takes its address, an API key and its secret. Helm only sends read requests, but the key can do whatever its Komodo user may, so give it a user that can only look:

1. In Komodo, create a **service user** and add it to a user group.
2. Give the group **Read** on all servers, stacks and deployments. Read alone does not include logs or terminals.
3. Create an API key for that service user and paste both halves into Helm.

Helm shows names, states, available updates and open alerts. Addresses, paths and error text from Komodo are left out.

## IT & security

Your PC pushes a full report to `POST /api/security/report` with a write token from an admin account; the fields are in `/api/openapi.json`. Each report replaces the last one.

- Only the admin who owns the token's account sees the report, in a signed-in browser. API tokens and MCP cannot read it.
- A report older than 45 minutes shows as unknown, and so does a protection that nothing has confirmed for that long.
- Send generic names, statuses and counts. Helm refuses unknown fields and text that looks like an IP address, file path or email, but that check is a safety net: the sender must leave out hostnames, usernames, secret names and logs itself.
- Don't rely on it as your only alert for something urgent.

## Terminal

SSH in the browser, where **your passkey is the SSH key**. The private key stays in your authenticator (for example Bitwarden); Helm stores only the public half and relays each login for you to approve.

How a connection works: Helm runs the system `ssh` client in a pseudo-terminal with a private ssh-agent. When sshd asks for proof, the agent forwards the login data to your browser, the passkey signs it (`navigator.credentials.get`), and Helm packs that into OpenSSH's `webauthn-sk-ecdsa-sha2-nistp256@openssh.com` signature format.

Setup, once per server:

1. Open Helm at its final HTTPS address. The passkey is bound to that host name; if the address changes, create a new passkey and replace the key line on the server.
2. **Terminal → Create SSH passkey**, then copy the key line into `~/.ssh/authorized_keys` on the server.
3. Add `PubkeyAcceptedAlgorithms +webauthn-sk-ecdsa-sha2-nistp256@openssh.com` to the server's `sshd_config` (OpenSSH 8.4+) and reload sshd.
4. Add the server in Helm and connect. The first connection pins the server's host key; a different key later is refused until you choose "Forget host key".

Things to know:

- The Helm container's own `ssh` must be OpenSSH 10.3 or newer (the page shows the version it found).
- `HELM_TERMINAL` controls who gets the terminal: `admin` (default), `all` or `off`. A terminal lets a user reach hosts from the Helm server's network, so think before opening it to everyone. API tokens can never open one.
- Helm sits in the middle of the session, so a compromised Helm server could watch or interfere with a session while it is open. It cannot open new ones: that needs your passkey.
- Browser shortcuts such as Ctrl+W stay with the browser. In full screen, Chromium-based browsers hand them to the terminal.
- Powerline and icon glyphs need a Nerd Font installed on the machine you browse from ("JetBrainsMono Nerd Font" is tried first).

## Code burn

CodeBurn reads usage from files on the machine where you code, so each machine pushes its totals to Helm. The script is `public/collectors/codeburn-push.mjs`, also served by Helm at `/collectors/codeburn-push.mjs`. It needs Node 18+ and the `codeburn` CLI.

```sh
mkdir -p ~/.local/bin ~/.config/helm
curl -fsS -o ~/.local/bin/codeburn-push.mjs https://helm.example.com/collectors/codeburn-push.mjs
echo '{ "url": "https://helm.example.com", "token": "helm_pat_…" }' > ~/.config/helm/codeburn.json
chmod 600 ~/.config/helm/codeburn.json
node ~/.local/bin/codeburn-push.mjs            # add --dry-run to print the payload instead of sending
```

Schedule it, for example every 15 minutes with cron. Cron has a minimal PATH, so include the folder that holds `codeburn`:

```
*/15 * * * * PATH="$HOME/.npm-global/bin:/usr/local/bin:/usr/bin:/bin" node ~/.local/bin/codeburn-push.mjs >/dev/null
```

- The token must be read & write. The same Code burn page shows these steps with your server's address filled in.
- Sent: totals, per-day, per-model and per-project figures for today, 7 days, 30 days and this month. Project names are sent; folder paths, sessions and prompts are not.
- Several machines per account are added together. A machine that hasn't pushed today is left out of the Today figures.
- The monthly budget ring uses the budget from `codeburn budget --monthly <amount>` on your machine.
- Helm keeps only each machine's latest snapshot, so history is whatever CodeBurn can still see (30 days in the UI).

## Sharing

Projects and pads are private to their owner. The owner can add other users as **editor** or **viewer**; members can leave. Only the owner can rename, archive, delete or change sharing.

## Agents

Create a token under **Settings → API tokens** (read & write, or read-only). A token acts as the user who created it. Tokens cannot create tokens, change passwords or manage invites.

REST, described at `/api/openapi.json`:

```sh
curl -H "Authorization: Bearer helm_pat_…" http://localhost:3000/api/todos?done=false
curl -H "Authorization: Bearer helm_pat_…" -H 'content-type: application/json' \
  -d '{"title":"Renew domains","priority":2,"dueDate":"2026-12-01"}' \
  http://localhost:3000/api/projects/<projectId>/todos
```

MCP (Streamable HTTP) at `POST /api/mcp`, with tools for projects, todos and pads:

```json
{ "mcpServers": { "helm": { "type": "http", "url": "http://localhost:3000/api/mcp",
  "headers": { "Authorization": "Bearer helm_pat_…" } } } }
```
