#!/usr/bin/env python3
"""Writes what runs on this server, and how the server is doing, to a file that Helm's Homelab page reads.

  sudo python3 homelab-report.py install     install or update it; runs every minute from a systemd timer
  python3 homelab-report.py check            print a report without saving anything
  sudo python3 homelab-report.py uninstall   remove it; keeps the settings and the history

It only reads. It has no network access, and it leaves out process arguments, container environment
variables and IP addresses, which can hold secrets. Settings: /etc/helm-homelab.json. See the README.
"""
import glob
import http.client
import ipaddress
import json
import os
import pathlib
import pwd
import re
import shutil
import socket
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

NAME = "helm-homelab"
CONFIG = pathlib.Path("/etc/helm-homelab.json")
DATA = pathlib.Path(f"/var/lib/{NAME}")
SCRIPT = pathlib.Path(f"/usr/local/lib/{NAME}/homelab-report.py")
UNITS = pathlib.Path("/etc/systemd/system")
TICKS = os.sysconf("SC_CLK_TCK")
TOP = 10

SERVICE = f"""[Unit]
Description=Report services and server health to Helm

[Service]
Type=oneshot
User={NAME}
# Read access to Docker. This group is as powerful as root, hence the limits below.
SupplementaryGroups=docker
ExecStart=/usr/bin/python3 -I {SCRIPT} write
TimeoutStartSec=120
UMask=0022
StateDirectory={NAME}
StateDirectoryMode=0755
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=yes
NoNewPrivileges=yes
CapabilityBoundingSet=
RestrictAddressFamilies=AF_UNIX
IPAddressDeny=any
RestrictSUIDSGID=yes
RestrictNamespaces=yes
RestrictRealtime=yes
LockPersonality=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
"""
TIMER = f"""[Unit]
Description=Report services and server health to Helm every minute

[Timer]
OnCalendar=minutely
AccuracySec=5s

[Install]
WantedBy=timers.target
"""


def clip(value, most=100):
    return str(value).strip()[:most]


def ms(text):
    """Docker's timestamps ("2027-01-15T07:00:00.123456789Z") in milliseconds, or None."""
    m = re.match(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d+)?(Z|[+-]\d\d:\d\d)$", text or "")
    if not m or m[1].startswith("0001"):
        return None
    return int(datetime.fromisoformat(m[1] + m[2].replace("Z", "+00:00")).timestamp() * 1000)


# ---- Docker ----------------------------------------------------------------------


class DockerError(OSError):
    def __init__(self, status, path):
        super().__init__(f"Docker answered {status} to {path}")
        self.status = status


class Docker:
    """Docker's API over its local socket. Only ever sends GET."""

    def __init__(self, path="/var/run/docker.sock"):
        self.path = path

    def get(self, path):
        conn = http.client.HTTPConnection("docker", timeout=60)
        conn.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        conn.sock.settimeout(60)
        try:
            conn.sock.connect(self.path)
            conn.request("GET", "/v1.44" + path)
            res = conn.getresponse()
            body = res.read()
            if res.status != 200:
                raise DockerError(res.status, path)
            return json.loads(body)
        finally:
            conn.close()


MOVING_TAGS = {"latest", "main", "master", "current", "previous", "local", "stable", "edge"}


def image_tag(image):
    if "@" in image or image.startswith("sha256:"):
        return None
    last = image.rsplit("/", 1)[-1]
    return last.split(":", 1)[1] if ":" in last else None


def container(item, detail, usage, config, image_created):
    """One container, as an explicit list of fields. `detail` also holds its environment: copy nothing else."""
    labels = item.get("Labels") or {}
    state = detail.get("State") or {}
    host = detail.get("HostConfig") or {}
    name = item["Names"][0].lstrip("/")
    stack = labels.get("com.docker.compose.project")
    running = item["State"] == "running"
    health = (state.get("Health") or {}).get("Status")
    exit_code = None if running else state.get("ExitCode")

    commit = labels.get("org.opencontainers.image.revision", "")
    commit = commit if re.fullmatch(r"[0-9a-f]{7,64}", commit) else None
    source = re.sub(r"(\.git)?/*$", "", labels.get("org.opencontainers.image.source", ""))
    commit_url = f"{source}/commit/{commit}" if commit and re.fullmatch(r"https://[\w.-]+(/[\w.-]+)+", source) else None
    version = next((clip(v, 60) for v in (image_tag(item["Image"]), labels.get("org.opencontainers.image.version")) if v and v.lower() not in MOVING_TAGS), None)

    parked = {stack, name} & set(config.get("parked", []))
    return {
        "name": clip(name),
        "stack": clip(stack) if stack else None,
        "service": clip(labels.get("com.docker.compose.service", "")) or None,
        "state": clip(item["State"], 20),
        "health": health if health in ("healthy", "unhealthy", "starting") else None,
        "exitCode": exit_code,
        "restarts": detail.get("RestartCount") or 0,
        "startedAt": ms(state.get("StartedAt")),
        "deployedAt": item["Created"] * 1000,
        "commit": commit,
        "commitUrl": commit_url,
        "version": version,
        "builtAt": None if commit or version else ms(image_created(item["ImageID"])),
        "cpu": usage["cpu"] if usage else None,
        "memory": usage["memory"] if usage else None,
        "parked": bool(parked) and not running,
        "finished": item["State"] == "exited" and exit_code == 0 and (host.get("RestartPolicy") or {}).get("Name", "no") in ("no", ""),
        "_aliases": [a for n in ((detail.get("NetworkSettings") or {}).get("Networks") or {}).values() for a in n.get("Aliases") or []],
        "_host_network": host.get("NetworkMode") == "host",
    }


def read_containers(docker, config, state, now, cores):
    items = [i for i in docker.get("/containers/json?all=1") if (i.get("Labels") or {}).get("com.docker.compose.oneoff") != "True"]
    before, after = state.get("containers", {}), {}

    def one(item):
        cid, usage = item["Id"], None
        try:
            detail = docker.get(f"/containers/{cid}/json")
            if item["State"] == "running":
                stats = docker.get(f"/containers/{cid}/stats?stream=false&one-shot=true")
                used = ((stats.get("cpu_stats") or {}).get("cpu_usage") or {}).get("total_usage")
                mem = stats.get("memory_stats") or {}
                usage = {"cpu": None, "memory": max(0, mem["usage"] - (mem.get("stats") or {}).get("inactive_file", 0)) if "usage" in mem else None}
                if used is not None:
                    after[cid] = [used, now]
                    if cid in before and now > before[cid][1] and used >= before[cid][0]:
                        usage["cpu"] = round((used - before[cid][0]) / 1e9 / (now - before[cid][1]) / cores * 100, 1)
        except DockerError as e:
            if e.status == 404:  # removed since the list was made
                return None
            raise
        return container(item, detail, usage, config, lambda image: docker.get(f"/images/{image}/json").get("Created"))

    with ThreadPoolExecutor(8) as pool:
        found = [c for c in pool.map(one, items) if c]
    state["containers"] = after
    return sorted(found, key=lambda c: (c["stack"] or "", c["name"]))


def reclaimable(docker, state, now):
    """Space held by unused images and build cache. Slow to work out, so once an hour."""
    known = state.get("reclaimable")
    if known and now - known[1] < 3600:
        return known[0]
    try:
        df = docker.get("/system/df?type=image&type=build-cache")
    except (OSError, ValueError):
        return known[0] if known else None
    size = sum(max(0, i["Size"] - max(0, i.get("SharedSize", 0))) for i in df.get("Images") or [] if i.get("Containers") == 0)
    size += sum(b["Size"] for b in df.get("BuildCache") or [] if not b.get("InUse") and not b.get("Shared"))
    state["reclaimable"] = [size, now]
    return size


# ---- web addresses ---------------------------------------------------------------


def site_hosts(tokens):
    hosts = [re.sub(r":\d+$", "", re.sub(r"^https?://", "", t.rstrip(","))) for t in tokens]
    return [h for h in hosts if re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+", h)]


def caddy_routes(text):
    """[(host name, [upstream, ...])] from a Caddyfile, in order. Understands `@name host ...` matchers and site blocks."""
    matchers, routes, blocks = {}, {}, []
    for line in text.splitlines():
        tokens = re.sub(r"(^|\s)#.*$", "", line).split()
        if not tokens:
            continue
        if tokens == ["}"]:
            if blocks:
                blocks.pop()
            continue
        opens = tokens[-1] == "{"
        if opens:
            tokens.pop()
        hosts = None
        if tokens and tokens[0].startswith("@") and tokens[1:2] == ["host"]:
            matchers[tokens[0]] = site_hosts(tokens[2:])
        elif tokens and tokens[0] == "reverse_proxy":
            args = tokens[1:]
            within = matchers.get(args.pop(0), []) if args and args[0].startswith("@") else next((b for b in reversed(blocks) if b is not None), [])
            for host in within:
                routes.setdefault(host, []).extend(a for a in args if not a.startswith("/") and a != "*")
        elif opens and len(tokens) > 1 and tokens[1] in matchers:
            hosts = matchers[tokens[1]]
        elif opens and not blocks:
            hosts = site_hosts(tokens) or None
        if opens:
            blocks.append(hosts)
    return [(host, ups) for host, ups in routes.items() if ups]


def split_address(address):
    host, _, port = re.sub(r"^\w+://", "", address).rpartition(":")
    return (host.strip("[]"), int(port)) if port.isdigit() else (address, 0)


def is_ip(host):
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return host == "host.docker.internal"


def listening(proc):
    """Every (address, port) something on this machine accepts connections on."""
    found = set()
    for name in ("tcp", "tcp6"):
        try:
            lines = (proc / "net" / name).read_text().splitlines()[1:]
        except OSError:
            continue
        for line in lines:
            f = line.split()
            if f[3] == "0A":
                raw, port = f[1].split(":")
                words = b"".join(bytes.fromhex(raw[i:i + 8])[::-1] for i in range(0, len(raw), 8))
                ip = ipaddress.ip_address(words)
                found.add((str(getattr(ip, "ipv4_mapped", None) or ip), int(port, 16)))
    return found


def is_up(address, open_ports):
    host, port = split_address(address)
    if host == "host.docker.internal":
        return any(p == port for _, p in open_ports)
    if host == "localhost":
        host = "127.0.0.1"
    if not is_ip(host):
        return False  # a container that is gone; whatever listens on that port here is something else
    return bool({(host, port), ("0.0.0.0", port), ("::", port)} & open_ports)


def build_links(files, containers, config, open_ports):
    """Who answers each web address: a container, or a service outside Docker."""
    checks, parked = config.get("outside", {}), config.get("parked", [])
    links, outside = [], {}

    def named(name, stack=None):
        same = [c for c in containers if name in (c["service"], c["name"], *c.get("_aliases", []))]
        return next((c for c in same if c["stack"] == stack), same[0] if same else None)

    def add_outside(name, address):
        if name not in outside:
            outside[name] = {"name": clip(name), "up": is_up(checks.get(name, address), open_ports), "parked": name in parked}
        return name

    def link(service, label, url):
        if not any(l["service"] == service and l["url"] == url for l in links):
            links.append({"service": clip(service), "label": clip(label, 30), "url": url})

    for stack, label, routes in files:
        for host, upstreams in routes:
            first = host.split(".")[0]
            target = next((c for u in upstreams if not is_ip(split_address(u)[0]) and (c := named(split_address(u)[0], stack))), None)
            if not target and is_ip(split_address(upstreams[0])[0]) and first not in checks:
                target = next((c for c in containers if c["stack"] == stack and c["_host_network"]), None)
            link(target["name"] if target else add_outside(first, upstreams[0]), label, f"https://{host}")

    for name, address in checks.items():
        add_outside(name, address)
    for name, extra in config.get("links", {}).items():
        linked = {l["service"] for l in links}
        in_stack = sorted((c for c in containers if c["stack"] == name), key=lambda c: c["name"] not in linked)
        target = name if name in outside else (named(name, name) or (in_stack or [{"name": None}])[0])["name"]
        for label, url in extra.items():
            if target:
                link(target, label, url)
    return links, list(outside.values())


# ---- the machine -----------------------------------------------------------------


def percent(part, whole):
    return round(max(0.0, min(100.0, part / whole * 100)), 1) if whole > 0 else None


def read_cpu(proc, state, sensors):
    lines = (proc / "stat").read_text().splitlines()
    cores = sum(1 for l in lines if re.match(r"cpu\d", l)) or 1
    boot = next(int(l.split()[1]) for l in lines if l.startswith("btime"))
    n = [int(x) for x in lines[0].split()[1:9]]
    total, idle = sum(n), n[3] + n[4]
    before = state.get("cpu")
    now = percent(total - before[0] - (idle - before[1]), total - before[0]) if before and total > before[0] else None
    state["cpu"] = [total, idle]
    recent = (state.get("cpu30", []) + ([now] if now is not None else []))[-30:]
    state["cpu30"] = recent
    temp = None
    for chip in sorted(sensors.glob("hwmon*")):
        try:
            if (chip / "name").read_text().strip() in ("k10temp", "coretemp", "zenpower"):
                temp = round(int((chip / "temp1_input").read_text()) / 1000)
        except (OSError, ValueError):
            pass
    load = [float(x) for x in (proc / "loadavg").read_text().split()[:3]]
    return {"cores": cores, "percent": now, "avg30": round(sum(recent) / 30, 1) if len(recent) == 30 else None, "load": load, "tempC": temp}, boot


def read_memory(proc):
    kb = {l.split(":")[0]: int(l.split()[1]) * 1024 for l in (proc / "meminfo").read_text().splitlines() if ":" in l}
    return {"total": kb["MemTotal"], "available": kb["MemAvailable"], "swapTotal": kb.get("SwapTotal", 0), "swapFree": kb.get("SwapFree", 0)}


def read_disks(proc):
    mounts = {}
    try:
        lines = (proc / "self" / "mounts").read_text().splitlines()
    except OSError:
        lines = []
    for line in lines:
        device, mount, kind = line.split()[:3]
        mount = re.sub(r"\\(\d{3})", lambda m: chr(int(m[1], 8)), mount)
        if device.startswith("/dev/") and not device.startswith("/dev/loop") and kind not in ("vfat", "squashfs", "iso9660"):
            mounts[device] = min(mounts.get(device, mount), mount, key=len)  # bind mounts repeat a device
    disks = []
    for mount in sorted(mounts.values()):
        try:
            s = os.statvfs(mount)
        except OSError:
            continue
        disks.append({"mount": clip(mount, 200), "total": s.f_blocks * s.f_frsize, "used": (s.f_blocks - s.f_bfree) * s.f_frsize, "free": s.f_bavail * s.f_frsize})
    return disks


def read_gpus():
    if not shutil.which("nvidia-smi"):
        return []
    fields = "index,name,utilization.gpu,memory.used,memory.total,temperature.gpu"
    out = subprocess.run(["nvidia-smi", f"--query-gpu={fields}", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=20, check=True).stdout
    number = lambda s: float(s) if re.fullmatch(r"[\d.]+", s) else None
    gpus = []
    for line in out.strip().splitlines():
        index, name, busy, used, total, temp = [x.strip() for x in line.split(",")]
        gpus.append({"index": int(index), "name": clip(name), "percent": number(busy), "memUsed": int(number(used) or 0) << 20, "memTotal": int(number(total) or 0) << 20, "tempC": number(temp)})
    return gpus


def gpu_use(config, index):
    """Who has a GPU that several services take turns on, by a word another program keeps in a file."""
    try:
        source = config["gpuUse"][str(index)]
        with open(source["file"], errors="replace") as f:
            name = source["means"].get(f.read(100).strip())  # never the file's own text
        return clip(name) or None if isinstance(name, str) else None
    except (OSError, KeyError, TypeError, AttributeError):  # not set, or set wrong: only the label is lost
        return None


def user_name(uid):
    try:
        return pwd.getpwuid(uid).pw_name
    except KeyError:
        return str(uid)


def read_processes(proc, state, now, cores):
    """Processes grouped by name and user. Reads the short name only, never the arguments."""
    before, since = state.get("processes", [None, 0])
    after, groups = {}, {}
    for folder in proc.iterdir():
        if not folder.name.isdigit():
            continue
        try:
            stat, status = (folder / "stat").read_text(errors="replace"), (folder / "status").read_text(errors="replace")
        except OSError:
            continue  # it ended
        memory = re.search(r"^RssAnon:\s+(\d+)", status, re.M)
        if not memory:
            continue  # part of the kernel
        name = stat[stat.index("(") + 1:stat.rindex(")")]
        rest = stat[stat.rindex(")") + 2:].split()
        ticks, key = int(rest[11]) + int(rest[12]), f"{folder.name}:{rest[19]}"
        after[key] = ticks
        g = groups.setdefault((name, int(re.search(r"^Uid:\s+(\d+)", status, re.M)[1])), {"count": 0, "ticks": 0, "memory": 0})
        g["count"] += 1
        g["memory"] += int(memory[1]) * 1024
        g["ticks"] += max(0, ticks - (before or {}).get(key, 0))
    state["processes"] = [after, now]
    measured = before is not None and now > since
    rows = [{"name": clip(name, 40), "user": clip(user_name(uid), 40), "count": g["count"],
             "cpu": percent(g["ticks"] / TICKS, (now - since) * cores) if measured else None, "memory": g["memory"]} for (name, uid), g in groups.items()]
    top = lambda key: sorted(rows, key=lambda r: r[key] or 0, reverse=True)[:TOP]
    return {"cpu": top("cpu"), "memory": top("memory")}


def run_systemctl(*args):
    return subprocess.run(["systemctl", *args], capture_output=True, text=True, timeout=20, check=True).stdout


def read_backup(systemctl, unit, state, now):
    """systemd forgets the last run on reboot, so the last success is kept in our own state."""
    known = state.setdefault("backup", {"lastSuccess": None, "watchedSince": int(now * 1000)})
    shown = dict(l.split("=", 1) for l in systemctl("show", unit, "--timestamp=unix", "-p", "Result,ExecMainExitTimestamp").splitlines() if "=" in l)
    ended = re.fullmatch(r"@(\d+)", shown.get("ExecMainExitTimestamp", ""))
    if shown.get("Result") == "success" and ended and int(ended[1]) > 0:
        known["lastSuccess"] = int(ended[1]) * 1000
    return dict(known)


# ---- history ---------------------------------------------------------------------

SPANS = {"day": (600, 144), "month": (86_400, 30)}


def remember(state, now, cpu, memory, disks):
    """Adds this minute to a 10-minute and a daily point: CPU and memory averaged, disks as they last were."""
    for span, (seconds, keep) in SPANS.items():
        points = state.setdefault("history", {}).setdefault(span, [])
        t = int(now // seconds * seconds)
        if not points or points[-1]["t"] != t:
            points.append({"t": t, "cpu": [0, 0], "memory": [0, 0], "disks": {}})
            del points[:-keep]
        for key, value in (("cpu", cpu), ("memory", memory)):
            if value is not None:
                points[-1][key] = [points[-1][key][0] + value, points[-1][key][1] + 1]
        points[-1]["disks"] = disks


def history(state, mounts):
    mean = lambda pair: round(pair[0] / pair[1], 1) if pair[1] else None
    out = {"mounts": mounts}
    for span in SPANS:
        out[span] = [{"t": p["t"] * 1000, "cpu": mean(p["cpu"]), "memory": mean(p["memory"]), "disks": [p["disks"].get(m) for m in mounts]}
                     for p in state.get("history", {}).get(span, [])]
    return out


# ---- the report ------------------------------------------------------------------


def collect(config, state, now, docker=None, systemctl=run_systemctl, gpus=read_gpus, proc=pathlib.Path("/proc"), sensors=pathlib.Path("/sys/class/hwmon")):
    docker, missing = docker or Docker(), []

    def attempt(source, read, otherwise):
        try:
            return read()
        except Exception as e:  # one broken source must not hide the others
            print(f"{source}: {type(e).__name__}: {e}", file=sys.stderr)
            if source not in missing:
                missing.append(source)
            return otherwise

    cpu, boot = read_cpu(proc, state, sensors)
    memory, disks = read_memory(proc), read_disks(proc)
    containers = attempt("docker", lambda: read_containers(docker, config, state, now, cpu["cores"]), [])

    def caddy_files():
        files = []
        for source in config.get("caddy", []):
            paths = sorted(glob.glob(source["files"]))
            if not paths:
                raise OSError(f"no files match {source['files']}")
            for path in paths:
                files.append((pathlib.Path(path).parent.name, source["label"], caddy_routes(pathlib.Path(path).read_text())))
        return files

    files = attempt("caddy", caddy_files, [])
    # Without Docker, every address would look like a service that is down.
    links, outside = build_links([] if "docker" in missing else files, containers, config, listening(proc))
    used = {d["mount"]: percent(d["used"], d["used"] + d["free"]) for d in disks}
    remember(state, now, cpu["percent"], percent(memory["total"] - memory["available"], memory["total"]), used)
    unit = config.get("backupUnit")
    return {
        "schemaVersion": 1,
        "generatedAt": int(now * 1000),
        "bootAt": boot * 1000,
        "cpu": cpu,
        "memory": memory,
        "disks": disks,
        "dockerReclaimable": None if "docker" in missing else reclaimable(docker, state, now),
        "gpus": [{**g, "use": gpu_use(config, g["index"])} for g in attempt("gpu", gpus, [])],
        "processes": read_processes(proc, state, now, cpu["cores"]),
        "containers": [{k: v for k, v in c.items() if not k.startswith("_")} for c in containers],
        "outside": outside,
        "links": links,
        "failedUnits": attempt("systemd", lambda: [clip(l.split()[0]) for l in systemctl("list-units", "--failed", "--plain", "--no-legend").splitlines() if l.strip()][:50], []),
        "backup": attempt("systemd", lambda: read_backup(systemctl, unit, state, now), None) if unit else None,
        "history": history(state, [d["mount"] for d in disks]),
        "missing": missing,
    }


def save(path, data):
    part = path.with_suffix(".part")
    part.write_text(json.dumps(data, separators=(",", ":")))
    part.replace(path)  # readers see the old file or the new one, never half of one


def load(path):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return {}


def write():
    try:
        state = load(DATA / "state.json")
    except ValueError:
        state = {}  # damaged: start the history again
    report = collect(load(CONFIG), state, time.time())
    save(DATA / "state.json", state)
    save(DATA / "report.json", report)


def check():
    state, config = {}, load(CONFIG)
    collect(config, state, time.time())
    time.sleep(1)
    print(json.dumps(collect(config, state, time.time()), indent=1))


def need_root():
    if os.geteuid() != 0:
        sys.exit("Run this with sudo.")


def install():
    need_root()
    load(CONFIG)  # stop here if the settings have a typo
    source = pathlib.Path(__file__).resolve()
    if subprocess.run(["getent", "passwd", NAME], capture_output=True).returncode != 0:
        subprocess.run(["useradd", "--system", "--no-create-home", "--shell", "/usr/sbin/nologin", NAME], check=True)
    SCRIPT.parent.mkdir(parents=True, exist_ok=True)
    SCRIPT.parent.chmod(0o755)
    if source != SCRIPT:
        shutil.copyfile(source, SCRIPT)
    SCRIPT.chmod(0o755)
    if not CONFIG.exists():
        CONFIG.write_text("{}\n")
    CONFIG.chmod(0o644)
    (UNITS / f"{NAME}.service").write_text(SERVICE)
    (UNITS / f"{NAME}.timer").write_text(TIMER)
    subprocess.run(["systemctl", "daemon-reload"], check=True)
    subprocess.run(["systemctl", "enable", "--now", f"{NAME}.timer"], check=True)
    if subprocess.run(["systemctl", "start", f"{NAME}.service"]).returncode != 0:
        sys.exit(f"The first report failed. See: journalctl -u {NAME}")
    missing = load(DATA / "report.json")["missing"]
    print(f"Reporting every minute to {DATA}/report.json")
    if missing:
        print(f"Could not read: {', '.join(missing)}. See: journalctl -u {NAME}")


def uninstall():
    need_root()
    subprocess.run(["systemctl", "disable", "--now", f"{NAME}.timer"])
    for unit in ("service", "timer"):
        (UNITS / f"{NAME}.{unit}").unlink(missing_ok=True)
    subprocess.run(["systemctl", "daemon-reload"], check=True)
    shutil.rmtree(SCRIPT.parent, ignore_errors=True)
    print(f"Removed. Still there: {CONFIG}, {DATA} and the user {NAME}.")


if __name__ == "__main__":
    commands = {"install": install, "check": check, "uninstall": uninstall, "write": write}
    command = commands.get(sys.argv[1] if len(sys.argv) == 2 else "")
    if not command:
        sys.exit(__doc__)
    command()
