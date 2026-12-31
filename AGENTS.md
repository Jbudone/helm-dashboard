# Working on Helm

Instructions for every agent in this project. `README.md` covers the code and setup.

## Act without asking

The owner wants agents to finish the job, not wait for permission. For work you were asked to do, go ahead and:

- commit, push your branch, and open or update pull requests
- merge your own pull request once its checks pass, whatever part of Helm it changes, and put it live
- start, stop and restart this project's services and containers
- manage this project's Docker images and rebuild them
- redeploy Helm, and roll it back if a deploy goes wrong

Don't stop to ask "shall I merge this?" or "shall I deploy?". Do it, check it worked, then say what you did in a line or two.

## Still ask first

- Deleting or overwriting data that has no backup, including Docker volumes and the live database
- Force-pushing or rewriting history on `main` or on someone else's branch
- Anything that costs money
- Services, containers or branches that belong to another project or another agent

A tool or permission check that blocks you still counts. Don't work around it; tell the owner what was blocked.

## Shipping

- Work on your own branch, in your own worktree if others are active. Commit only your own files, by name.
- Before merging: `bun test`, `bun run typecheck` and `bun run build` pass, GitHub's checks pass, and the branch is up to
  date with `main`. Read the automatic reviewer's comments and fix the real problems.
- Take extra care with login, sharing and credential code: test who is refused, not only who is allowed, and mention the
  change when you report.
- **Merging to `main` deploys.** It publishes a new image, and the live server picks it up within minutes. The updater
  backs up the database first and goes back to the old image if the new one is unhealthy (`deploy/helm-update.sh`).
- Merge one change at a time, and check that it went live before merging the next.
- If two branches add a database migration, keep the one on `main` and regenerate yours with `bun run db:generate`.
- This repository is public. Keep secrets, hostnames, addresses and personal details out of commits and pull requests.
