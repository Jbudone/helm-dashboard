# Working on Helm

Instructions for every agent in this project. `README.md` covers the code and setup.

## Act without asking

The owner wants agents to finish the job, not wait for permission. For work you were asked to do, go ahead and:

- commit, push your branch, and open or update pull requests
- merge your own pull request once its checks pass
- start, stop and restart this project's services
- manage this project's Docker containers and images
- redeploy Helm, and roll it back if a deploy goes wrong

Say what you did afterwards, in a line or two.

## Still ask first

- Deleting or overwriting data that has no backup, including Docker volumes and the live database
- Force-pushing or rewriting history on `main` or on someone else's branch
- Changes to login, sharing or credential code: open the pull request, but let the owner merge it
- Anything that costs money
- Services, containers or branches that belong to another project or another agent

A tool or permission check that blocks you still counts. Don't work around it; tell the owner what was blocked.

## Shipping

- Work on your own branch, in your own worktree if others are active. Commit only your own files, by name.
- Before merging: `bun test`, `bun run typecheck` and `bun run build` pass, GitHub's checks pass, and the branch is up to
  date with `main`.
- **Merging to `main` deploys.** It publishes a new image, and the live server picks it up within minutes. The updater
  backs up the database first and goes back to the old image if the new one is unhealthy (`deploy/helm-update.sh`).
- Merge one change at a time, and check that it went live before merging the next.
- If two branches add a database migration, keep the one on `main` and regenerate yours with `bun run db:generate`.
- This repository is public. Keep secrets, hostnames, addresses and personal details out of commits and pull requests.
