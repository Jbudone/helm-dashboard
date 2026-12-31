# Homelab services and server health: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild Helm's Homelab page around one row per service and the server's health, fed by a read-only reporter script.

**Architecture:** `deploy/homelab-report.py` runs every minute on the server and writes `report.json`. Helm reads that file through a read-only mount, checks it strictly and serves it to admins. Pure functions in `src/shared/homelab.ts` turn the report, Uptime Kuma and Komodo into rows and problems; the API and the page share them.

**Tech stack:** Python 3 standard library, systemd; Bun, Hono, zod, React, inline SVG. No new dependencies, no database migration.

**Spec:** `docs/superpowers/specs/2026-12-31-homelab-services-design.md`

## Global constraints

- View-only: nothing on the page or in the script changes a service.
- Never in the report: process arguments, container environment variables, IP addresses.
- Public repository: no real hostnames, addresses or paths of the owner's in code, tests or docs.
- A report older than 5 minutes is never shown as current.
- Thresholds are exactly those in the spec's table.
- Docker API calls are `GET` on `/v1.44`.

## Review focus

1. Docker can't be read: containers must not silently vanish into a healthy page. Expect a red problem. (Task 1, 2)
2. First minute after installing: no CPU figures or history yet. Expect dashes, not 0% or a crash. (Task 1, 3)
3. The server reboots: systemd forgets the last backup. Expect the remembered time, not an alarm. (Task 1)
4. A service with two addresses, or an address served by a host process in a stack that also has containers. Expect the right row. (Task 1)
5. A disk that is shrinking or flat. Expect no forecast. (Task 2)

## Task 1: Reporter

**Files:** create `deploy/homelab-report.py`, `deploy/homelab-report.example.json`, `tests/homelab_report_test.py`, `tests/homelab-report.test.ts` (runs the Python tests under `bun test`, so CI covers them unchanged).

**Produces:** `report.json`, `schemaVersion` 1, times in ms, sizes in bytes, percentages 0–100:

- `generatedAt`, `bootAt`, `missing` (any of `docker`, `systemd`, `gpu`, `caddy`: sources that failed)
- `cpu` {cores, percent?, avg30?, load[3], tempC?}; `memory` {total, available, swapTotal, swapFree}
- `disks[]` {mount, total, used, free}; `dockerReclaimable?`
- `gpus[]` {index, name, percent?, memUsed, memTotal, tempC?}
- `processes` {cpu[], memory[]} of {name, user, count, cpu?, memory}, grouped by name and user
- `containers[]` {name, stack?, service?, state, health?, exitCode?, restarts, startedAt?, deployedAt, commit?, commitUrl?, version?, builtAt?, cpu?, memory?, parked, finished}
- `outside[]` {name, up}; `links[]` {service, label, url}, where service is a container or outside name
- `failedUnits[]`; `backup?` {lastSuccess?, watchedSince}
- `history` {mounts[], day[], month[]} of {t, cpu?, memory, disks[]}

Decisions:

- CPU figures compare with the previous run, saved in `state.json`. `check` samples twice, a second apart, and saves nothing.
- An address that Caddy sends to a container belongs to that container. One sent to an IP belongs to the stack's host-network container, if it has one, else to a service outside Docker named after the first part of the address. "Up" means something listens on that port (`/proc/net/tcp`), so the script needs no network access.
- Version: image tag unless it is `latest`, `main`, `current` or `local`; else the version label. `builtAt` is only filled when there is neither commit nor version.
- The last successful backup is remembered in `state.json`.

- [ ] Write failing tests: Caddy parsing (two files, nested `handle`, error handler, IP and container upstreams); container mapping, with a secret in `Env` and in process arguments that must not appear in the output; Docker down gives `missing: ["docker"]`; CPU is null on the first run and right on the second; history buckets and their limits (144 and 30); backup memory across a reboot
- [ ] Implement; tests pass
- [ ] Run `check` on this server and read the output
- [ ] Commit

## Task 2: Report API and rules

**Files:** modify `src/shared/types.ts`, `src/shared/homelab.ts`, `src/server/apps/homelab/{routes,service,kuma}.ts`, `src/server/mcp.ts`, `src/server/openapi.ts`; create `src/server/apps/homelab/report.ts`, `tests/homelab-report-api.test.ts`.

**Produces:**

- `readReport(actor: Actor): Promise<LabReportAnswer>` = `{ configured: boolean; report: LabReport | null; error: string | null }`; `GET /homelab/report`
- `STALE_AFTER = 5 * 60_000`; `isStale(r, now): boolean`
- `reportProblems(r: LabReport, now: number): LabProblem[]`, `LabProblem = { level: 'bad' | 'warn'; text: string; on: string | null }` (`on` = container or outside name), red first
- `daysUntilFull(r, mount): number | null`
- `labServices(r, monitors, komodo): { services: LabService[]; unmatched: UptimeMonitor[] }`
- `UptimeMonitor.site: string | null`: the host it checks, only for admins and only when the report already lists it

- [ ] Write failing tests: 403 for a friend and 200 for the admin and their read token; unset, missing, broken, oversized (over 1 MB) and unknown-field files; each threshold just below and at its limit; forecast with 4 points, flat and shrinking; grouping (`app-db` under `app`, no-link stack); monitors matched by address, then name, and left over; `site` hidden otherwise
- [ ] Implement; tests pass; typecheck passes
- [ ] Commit

## Task 3: Page and Overview card

**Files:** create `src/web/apps/homelab/{HealthPanel,ServicesPanel,connections,data}.tsx`; reduce `HomelabPage.tsx` to layout, links and widget; modify `src/web/styles/app.css`, `README.md`.

- [ ] Build it as in the spec's sketch. Stale or failed reads turn grey and drop all green
- [ ] Check in the running app with a sample report: healthy, troubled, stale, not set up, first minute; desktop and 390 px; default and editorial themes
- [ ] `bun test`, `bun run typecheck`, `bun run build` pass; commit

## Task 4: Ship

- [ ] Review the whole diff; fix real problems
- [ ] Push, open a pull request, read the checks and the automatic review, merge, confirm the new commit is live
- [ ] Give the owner the install command, the filled-in config and the compose lines
