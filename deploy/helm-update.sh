#!/usr/bin/env bash
# Keeps a docker compose Helm on the newest published image.
#
#   helm-update.sh install   check the setup, copy this script to ~/.local/bin, run it every 2 minutes from cron
#   helm-update.sh check     check the setup without changing anything
#   helm-update.sh           update now if a newer image exists
#
# Each update backs up the database, restarts Helm on the new image, and goes back to the
# previous image if the new one is not healthy. Run it as the user who runs Helm's containers.
# Settings: HELM_CONTAINER (default "helm"), HELM_IMAGE.
set -euo pipefail
export PATH="$PATH:/usr/local/bin:/usr/bin:/bin"

CONTAINER="${HELM_CONTAINER:-helm}"
IMAGE="${HELM_IMAGE:-ghcr.io/jbudone/helm-dashboard:latest}"
STATE="$HOME/.local/share/helm-update/$CONTAINER"
OVERRIDE="$STATE/override.yml"
STATUS="${HELM_STATUS_DIR:-/var/tmp/helm-update}/$CONTAINER"
LIVE="helm-live/$CONTAINER"

log() { echo "$(date '+%F %T') $*"; }
die() { log "error: $*" >&2; status "error: $*"; exit 1; }
# World-readable and free of secrets, so other accounts can see which version is live.
status() { { mkdir -p "$(dirname "$STATUS")" && printf '%s\n%s\n' "$(date -Is)" "$*" > "$STATUS"; } 2>/dev/null || true; }
label() { docker inspect -f "{{ index .Config.Labels \"$1\" }}" "$CONTAINER"; }
image_of() { docker inspect -f '{{ .Image }}' "$CONTAINER"; }
revision() { docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$1"; }

compose() {
  local args=(-p "$PROJECT" --project-directory "$WORKDIR") f
  while IFS= read -r f; do
    [ -z "$f" ] || [ "$f" = "$OVERRIDE" ] || args+=(-f "$f")
  done < <(tr ',' '\n' <<< "$FILES")
  while IFS= read -r f; do
    [ -z "$f" ] || args+=(--env-file "$f")
  done < <(tr ',' '\n' <<< "$ENV_FILES")
  [ "${WITH_OVERRIDE:-}" != 1 ] || args+=(-f "$OVERRIDE")
  # Only .env counts, never this shell's variables: cron would not have them.
  env -i HOME="$HOME" PATH="$PATH" ${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} docker compose "${args[@]}" "$@"
}

# Reads how Helm was started, and refuses if restarting it would change its settings.
preflight() {
  docker inspect "$CONTAINER" >/dev/null 2>&1 || die "no container called $CONTAINER (set HELM_CONTAINER)"
  PROJECT=$(label com.docker.compose.project)
  SERVICE=$(label com.docker.compose.service)
  WORKDIR=$(label com.docker.compose.project.working_dir)
  FILES=$(label com.docker.compose.project.config_files)
  ENV_FILES=$(label com.docker.compose.project.environment_file)
  [ -n "$PROJECT" ] && [ -n "$SERVICE" ] && [ -d "$WORKDIR" ] || die "$CONTAINER was not started by docker compose on this machine"
  # A HELM_SECRET_KEY exported in a shell but missing from .env would silently be lost here.
  local problem
  problem=$(CONFIG=$(compose config --format json) RUNNING=$(docker inspect "$CONTAINER") SERVICE="$SERVICE" python3 - <<'PY'
import json, os
want = json.loads(os.environ["CONFIG"])["services"][os.environ["SERVICE"]]
have = json.loads(os.environ["RUNNING"])[0]
env = dict(e.split("=", 1) for e in have["Config"]["Env"])
bad = [k for k, v in (want.get("environment") or {}).items() if env.get(k, "") != (v or "")]
ports = {b["HostPort"] for bs in (have["HostConfig"]["PortBindings"] or {}).values() for b in bs or []}
if ports != {str(p["published"]) for p in want.get("ports") or [] if p.get("published")}:
    bad.append("published port")
print(", ".join(bad))
PY
  ) || die "could not read the compose configuration in $WORKDIR"
  [ -z "$problem" ] || die "the compose files in $WORKDIR no longer match the running container ($problem); put the running values in $WORKDIR/.env, or restart Helm yourself"
}

start() { # start <image tag>
  printf 'services:\n  %s:\n    image: %s\n' "$SERVICE" "$1" > "$OVERRIDE"
  WITH_OVERRIDE=1 compose up -d --no-deps --no-build --pull never "$SERVICE"
}

healthy() {
  local i
  for i in $(seq 30); do
    if docker exec "$CONTAINER" wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  return 1
}

backup() {
  docker exec "$CONTAINER" bun -e '
    const { Database } = require("bun:sqlite");
    const { mkdirSync, readdirSync, rmSync } = require("node:fs");
    const { dirname } = require("node:path");
    const file = process.env.DATABASE_PATH;
    const dir = dirname(file) + "/backups";
    mkdirSync(dir, { recursive: true });
    const name = "before-update-" + new Date().toISOString().replace(/[:.]/g, "-") + ".db";
    new Database(file).query("VACUUM INTO ?").run(dir + "/" + name);
    const ours = readdirSync(dir).filter((f) => /^before-update-.*\.db$/.test(f)).sort();
    for (const f of ours.slice(0, -5)) rmSync(dir + "/" + f);
  '
}

update() {
  local old new older
  docker pull -q "$IMAGE" >/dev/null || die "could not pull $IMAGE"
  new=$(docker image inspect -f '{{ .Id }}' "$IMAGE")
  preflight
  old=$(image_of)
  if [ "$new" = "$old" ]; then
    status "up to date: $(revision "$new")"
    return
  fi
  if [ "$new" = "$(cat "$STATE/bad" 2>/dev/null || true)" ]; then
    status "rolled back: $(revision "$new") was unhealthy; waiting for a newer image"
    return
  fi

  log "updating $CONTAINER to $(revision "$new")"
  backup || die "database backup failed; not updating"
  older=$(docker image inspect -f '{{ .Id }}' "$LIVE:previous" 2>/dev/null || true)
  docker tag "$old" "$LIVE:previous"
  docker tag "$new" "$LIVE:current"
  if start "$LIVE:current" && healthy; then
    log "updated"
    status "updated: $(revision "$new")"
    if [ -n "$older" ] && [ "$older" != "$old" ] && [ "$older" != "$new" ]; then docker image rm "$older" >/dev/null 2>&1 || true; fi
  else
    log "new image is not healthy; going back"
    docker logs --tail 30 "$CONTAINER" 2>&1 || true
    echo "$new" > "$STATE/bad"
    start "$LIVE:previous" && healthy || die "rollback failed; Helm needs attention"
    log "rolled back"
    status "rolled back: $(revision "$new") was unhealthy; waiting for a newer image"
  fi
}

install_cron() {
  preflight
  local bin="$HOME/.local/bin/helm-update" line
  mkdir -p "$HOME/.local/bin"
  [ "$(realpath "$0")" = "$(realpath -m "$bin")" ] || install -m 755 "$0" "$bin"
  line="*/2 * * * * HELM_CONTAINER='$CONTAINER' HELM_IMAGE='$IMAGE' '$bin' >> '$STATE/update.log' 2>&1 # helm-update:$CONTAINER"
  { crontab -l 2>/dev/null | grep -vF "# helm-update:$CONTAINER" || true; echo "$line"; } | crontab -
  log "installed: checking every 2 minutes, log in $STATE/update.log"
}

mkdir -p "$STATE"
exec 9> "$STATE/lock"
case "${1:-update}" in
  check) preflight; log "ok: $CONTAINER can be updated automatically" ;;
  install) flock 9; install_cron; update ;;
  update) flock -n 9 || exit 0; update ;;
  *) sed -n '2,10p' "$0"; exit 2 ;;
esac
