# Homelab page: services and server health

Status: approved by the owner on 2026-12-31. Details found while planning were folded in.
Decisions marked **(call)** were made by the designer, not the owner.

## Why

The owner wants one page that answers two questions:

1. What runs on the homelab, which version, since when, and where do I open it?
2. Is the server healthy, or is there something worth looking at?

Today's page repeats Uptime Kuma and Komodo as two lists, plus links typed in by hand. It answers neither.

## Goals

- Every service is listed, including ones outside Docker, with its state, version or commit, and deploy time.
- One click to each service's web addresses, and to its ProdDeck project if it has one.
- Problems come first. A healthy server reads as healthy at a glance.
- Filling disks are noticed early, from the trend and not only the current level.
- The containers and processes using the most CPU and memory are visible.

## Not goals

- Buttons that change anything on the server. The page stays view-only.
- Notifications. Uptime Kuma and Beszel can send those.
- Replacing Beszel for detailed graphs, or covering more than one server.

It would be a failure if the page showed old data as current, stayed amber until nobody reads it, or leaked secrets.

## Approaches considered

| Approach | For | Against |
|---|---|---|
| **A. Reporter script on the server (chosen by the owner)** | Covers everything asked for; no Komodo or Beszel keys | A script to maintain and install once |
| B. Read Beszel's and Komodo's APIs | No new script; Beszel has history | Beszel's docs list no per-process usage; commits and links are patchy; Beszel says its API may change in minor releases |
| C. Beszel plus a smaller reporter | Past trends from day one | Most parts to set up and keep working |

The owner also chose to fold Uptime Kuma and Komodo into the service rows instead of keeping their own panels.

## What it looks like

All values are examples.

```
HEALTH                                             reported 20 s ago
▲ System disk is 79% full
CPU 12%    RAM 7 of 29 GB    GPU 0 4% 41°    GPU 1 0% 38°    CPU temp 52°
/            ███████████████░░░░  79%   20 GB free   steady
/srv         ██████░░░░░░░░░░░░░  31%  207 GB free   full in ~4 months
Using the most   [Containers | Processes]   sort: CPU | Memory
[24 hours | 30 days]  CPU · memory · disk lines

SERVICES                                            22 running · 1 parked
■ Recipes         exited (1)          a1b2c3d   3 d ago    Private
● Helm            99.98% in 30 d      d7ae1de   2 h ago    Private  ProdDeck
● Audiobooks      update available    2.6.0    11 d ago    Private  Public
  ▸ 2 supporting containers
○ Game server     parked

OTHER LINKS   (today's hand-made links, unchanged)
CONNECTIONS   (folded: reporter, Uptime Kuma, Komodo)
```

The Overview card shows "Nothing needs a look" or the list of problems, then the pinned links.

## How it works

### Reporter: `deploy/homelab-report.py`

- Python 3, standard library only. A systemd timer runs it every minute as its own system user, in the `docker` group. That group
  is as powerful as root, so the script stays short, sends Docker only read requests, and its service is locked down: it can write
  only to its own folder and has no network access.
- It writes `report.json` to its own folder, replacing it in one step. Helm's container mounts that folder **read-only**.
  **(call)** This needs no token and opens no port, and a compromised Helm gains no access to the server through it.
- It keeps its own history there: a point every 10 minutes for 24 hours, and a daily point for 30 days. **(call)** Helm needs no
  new table, and history survives Helm being down.
- Commands: `install`, `check` (prints the report without writing it), `uninstall`.

It reads:

| Data | Source |
|---|---|
| Containers: name, compose project and service, state, health, restarts, CPU, memory | Docker API |
| Commit and repository | Image labels `org.opencontainers.image.revision` and `.source` |
| Version | The image tag; for images pinned by digest without a commit, the `org.opencontainers.image.version` label, else the build date |
| Deployed | When the container was created |
| CPU, memory, swap, load, temperatures | `/proc`, `/sys/class/hwmon` |
| Disks | Mounted filesystems; space Docker could free, checked hourly |
| GPUs | `nvidia-smi`, if present |
| Top 10 processes by CPU and by memory | `/proc`: name, user and usage only |
| Failed system services | `systemctl --failed` |
| Last successful backup | The systemd unit named in the config. The reporter remembers it, because systemd forgets it on reboot |
| Web links | Caddy files named in the config: host name to container |

Its config is one file, `/etc/helm-homelab.json`: Caddy file patterns and their labels ("Private", "Public"), services outside
Docker that Caddy doesn't reveal, or whose real port differs, ProdDeck addresses by service, stacks parked on purpose, and the backup unit. The real file
stays on the server. The repository is public, so it gets an example with made-up names.

### Helm

- `HELM_HOMELAB_REPORT` names the report file. When it is unset, the page shows how to set the reporter up.
- `GET /api/homelab/report` reads the file, checks it against a strict schema, works out the problems, and returns both. Unknown
  fields are refused and the file is limited to 1 MB.
- Only admins can read it; everyone else gets 403. **(call)** An admin's API tokens can read it too, so agents can check the server.
- Uptime Kuma and Komodo stay optional. Monitors match a service by address, then by name; Komodo stacks match by compose project.
  Anything unmatched goes in "Also monitored" below the services, so no outage disappears. Komodo's open alerts join the problem list.
- One source failing says so on the page and never hides the others.

### Grouping

One row per container that has a web link. A stack with no links gets one row. A container without a link folds under the row in the
same stack whose name it starts with (`app-db` under `app`), else under the stack's first row. A problem in a folded container shows
on its row.

### What counts as worth a look **(call)**

| Check | Amber | Red |
|---|---|---|
| Disk used | 75%, or on course to fill within 30 days | 90%, or within 7 days |
| Memory available | under 15% | under 5% |
| CPU, averaged over 30 minutes | 90% | |
| GPU temperature | 85° | 90° |
| Container | restarted in the last hour; starting for over 10 minutes | unhealthy, restarting, or stopped and not parked |
| Service outside Docker | | nothing listens on its port |
| System services | | any failed |
| Last successful backup | over 26 hours ago | over 50 hours ago |
| Certificate (Uptime Kuma) | 14 days left | expired |

The disk forecast is a straight line through the last 14 daily points and needs at least 5. CPU temperature is shown but never
flagged: this processor is designed to run at its limit under load.

### Old data

After 5 minutes without a new report the page and the Overview card turn grey and say "No report since TIME". Nothing stays green.

### Privacy

The reporter never reads process arguments, and never copies out container environment variables (Docker includes them in its
answers) or IP addresses, since those can hold secrets or map the network. Helm's schema enforces the same list.

## Known limits

- Commits appear only for images that record one. Images built on the server show a build date until their builds add the label.
- Commit titles are not shown, only the short commit, linked to its repository.
- "Deployed" also moves when a container is recreated for a settings change.
- Services outside Docker show whether something listens on their port, without a commit or deploy time.
- Trends start empty on the day of installation.
- Disk hardware health (SMART) needs root, so it stays in Beszel.

## Setting it up

The owner, once: run the install command with `sudo`, then add the read-only mount and `HELM_HOMELAB_REPORT` to Helm's compose file
and redeploy it. The builder supplies both ready to paste, with the config filled in outside the repository.

## Testing

- Reporter: unit tests with recorded Docker, `/proc` and Caddy samples, including secrets in process arguments and container
  environments, which must not appear in the output.
- Helm: who is refused; unknown fields; oversized, missing and old files; every threshold; grouping; matching; and one source failing
  while the others work.
- The page and card are checked in the running app, at desktop and phone widths, in light and dark themes.

## Left to the builder

Component structure, chart drawing (inline SVG, no new dependency), exact wording, and file layout inside the `homelab` app. Use the
existing theme variables and row styles. Update the README's app table and setup section.
