"""Tests for deploy/homelab-report.py. Run by tests/homelab-report.test.ts, or: python3 tests/homelab_report_test.py"""
import importlib.util
import json
import pathlib
import tempfile
import unittest

path = pathlib.Path(__file__).parent.parent / "deploy" / "homelab-report.py"
spec = importlib.util.spec_from_file_location("homelab_report", path)
hr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hr)

NOW = 1_800_000_000
DAY = 86_400
SHA = "0123456789abcdef0123456789abcdef01234567"


def listed(name, stack=None, service=None, image="example/app:1.2", state="running", status="Up 3 hours", labels=None):
    all_labels = dict(labels or {})
    if stack:
        all_labels.update({"com.docker.compose.project": stack, "com.docker.compose.service": service or name})
    return {"Id": "id-" + name, "Names": ["/" + name], "Image": image, "ImageID": "sha256:x", "Labels": all_labels,
            "State": state, "Status": status, "Created": NOW - 5 * DAY}


def inspected(restarts=0, network="edge", policy="unless-stopped", exit_code=0, health=None):
    state = {"StartedAt": "2027-01-15T07:00:00.123456789Z", "ExitCode": exit_code}
    if health:
        state["Health"] = {"Status": health}
    return {"RestartCount": restarts, "State": state, "HostConfig": {"NetworkMode": network, "RestartPolicy": {"Name": policy}},
            "Config": {"Env": ["PASSWORD=TOP-SECRET"], "Cmd": ["--token=TOP-SECRET"]}}


class Caddy(unittest.TestCase):
    def routes(self, text):
        return hr.caddy_routes(text)

    def test_reads_host_and_upstream(self):
        self.assertEqual(self.routes("@a host a.example.com\nhandle @a {\n\treverse_proxy app:3000\n}\n"), [("a.example.com", ["app:3000"])])

    def test_two_hosts_in_one_file(self):
        text = "@a host a.example.com\nhandle @a {\n reverse_proxy app:1\n}\n@b host b.example.com\nhandle @b {\n reverse_proxy other:2 {\n  flush_interval -1\n }\n}\n"
        self.assertEqual(self.routes(text), [("a.example.com", ["app:1"]), ("b.example.com", ["other:2"])])

    def test_nested_blocks_and_error_handler(self):
        text = """# proxy: ignored.example.com
@a host a.example.com   # the app
handle @a {
	handle /ws* {
		reverse_proxy 192.0.2.4:9000
	}
	handle {
		reverse_proxy app:3000 {
			header_up Host localhost
		}
	}
}
handle_errors 502 {
	@a_down host a.example.com
	handle @a_down {
		reverse_proxy 192.0.2.4:8000
	}
}
"""
        self.assertEqual(self.routes(text), [("a.example.com", ["192.0.2.4:9000", "app:3000", "192.0.2.4:8000"])])

    def test_wildcards_are_skipped(self):
        self.assertEqual(self.routes("@a host *.example.com\nhandle @a {\n reverse_proxy app:1\n}\n"), [])


class Links(unittest.TestCase):
    def build(self, files, containers, config=None, listening=()):
        return hr.build_links(files, containers, config or {}, set(listening))

    def container(self, name, stack, service=None, host=False):
        return {"name": name, "stack": stack, "service": service or name, "_host_network": host}

    def test_same_container_with_private_and_public_address(self):
        links, outside = self.build(
            [("wiki", "Private", [("wiki.lab.example.com", ["wiki:80"])]), ("wiki", "Public", [("wiki.example.com", ["wiki:80"])])],
            [self.container("wiki-wiki-1", "wiki", "wiki")])
        self.assertEqual([(l["service"], l["label"], l["url"]) for l in links],
                         [("wiki-wiki-1", "Private", "https://wiki.lab.example.com"), ("wiki-wiki-1", "Public", "https://wiki.example.com")])
        self.assertEqual(outside, [])

    def test_prefers_the_container_in_the_same_stack(self):
        links, _ = self.build([("b", "Private", [("b.example.com", ["web:80"])])],
                              [self.container("a-web-1", "a", "web"), self.container("b-web-1", "b", "web")])
        self.assertEqual(links[0]["service"], "b-web-1")

    def test_finds_a_container_by_its_network_alias(self):
        detail = inspected()
        detail["NetworkSettings"] = {"Networks": {"edge": {"Aliases": ["tool-core"], "IPAddress": "192.0.2.9"}, "other": {"Aliases": None}}}
        core = hr.container(listed("tool-core-1", stack="tool", service="core"), detail, None, {}, lambda _id: None)
        links, outside = self.build([("tool", "Private", [("tool.example.com", ["tool-core:9120"])])], [core])
        self.assertEqual((links[0]["service"], outside), ("tool-core-1", []))

    def test_a_container_wins_over_an_address_in_the_same_route(self):
        links, outside = self.build([("ide", "Private", [("ide.example.com", ["192.0.2.4:9", "ide:3000"])])], [self.container("ide", "ide")])
        self.assertEqual((links[0]["service"], outside), ("ide", []))

    def test_address_goes_to_the_stacks_host_network_container(self):
        links, outside = self.build([("wake", "Private", [("wake.example.com", ["192.0.2.4:80"])])], [self.container("wake-1", "wake", host=True)])
        self.assertEqual((links[0]["service"], outside), ("wake-1", []))

    def test_host_process_beside_a_normal_container_is_its_own_service(self):
        links, outside = self.build([("bot", "Private", [("bot.example.com", ["bot:1"]), ("stats.example.com", ["192.0.2.4:8790"])])],
                                    [self.container("bot", "bot")], listening={("192.0.2.4", 8790)})
        self.assertEqual([l["service"] for l in links], ["bot", "stats"])
        self.assertEqual(outside, [{"name": "stats", "up": True, "parked": False}])

    def test_outside_service_is_down_when_nothing_listens(self):
        _, outside = self.build([("ide", "Private", [("ide.example.com", ["192.0.2.4:8780"])])], [], listening={("127.0.0.1", 8780)})
        self.assertEqual(outside, [{"name": "ide", "up": False, "parked": False}])
        _, outside = self.build([("ide", "Private", [("ide.example.com", ["192.0.2.4:8780"])])], [], listening={("0.0.0.0", 8780)})
        self.assertEqual(outside, [{"name": "ide", "up": True, "parked": False}])

    def test_config_overrides_the_checked_address_and_adds_services_and_links(self):
        config = {"outside": {"deck": "127.0.0.1:4400", "sync": "127.0.0.1:8384"}, "links": {"deck": {"ProdDeck": "https://deck.example.com/p/deck"}}}
        links, outside = self.build([("deck", "Private", [("deck.example.com", ["192.0.2.1:4400"])])], [], config,
                                    listening={("192.0.2.1", 4400), ("127.0.0.1", 8384)})
        self.assertEqual(outside, [{"name": "deck", "up": False, "parked": False}, {"name": "sync", "up": True, "parked": False}])
        self.assertEqual([l["label"] for l in links], ["Private", "ProdDeck"])

    def test_a_link_for_a_stack_goes_to_its_container(self):
        links, _ = self.build([], [self.container("wiki-wiki-1", "wiki", "wiki")], {"links": {"wiki": {"ProdDeck": "https://deck.example.com/p/wiki"}}})
        self.assertEqual(links[0]["service"], "wiki-wiki-1")

    def test_a_route_to_a_missing_container_is_still_shown(self):
        links, outside = self.build([("wiki", "Private", [("wiki.example.com", ["wiki:80"])])], [], listening={("0.0.0.0", 80)})  # the proxy itself
        self.assertEqual((links[0]["service"], outside), ("wiki", [{"name": "wiki", "up": False, "parked": False}]))


class Containers(unittest.TestCase):
    def one(self, item, detail=None, config=None, image_created=None):
        return hr.container(item, detail or inspected(), None, config or {}, lambda _id: image_created)

    def test_commit_from_labels(self):
        c = self.one(listed("app", image="example/app@sha256:abc", labels={
            "org.opencontainers.image.revision": SHA, "org.opencontainers.image.source": "https://github.com/example/app", "org.opencontainers.image.version": "main"}))
        self.assertEqual((c["commit"], c["commitUrl"], c["version"]), (SHA, f"https://github.com/example/app/commit/{SHA}", None))
        self.assertEqual(c["deployedAt"], (NOW - 5 * DAY) * 1000)

    def test_version_from_tag_then_label_then_build_date(self):
        self.assertEqual(self.one(listed("a", image="registry:5000/x/app:2.6.0"))["version"], "2.6.0")
        self.assertEqual(self.one(listed("a", image="x/app@sha256:1", labels={"org.opencontainers.image.version": "17.2"}))["version"], "17.2")
        c = self.one(listed("a", image="local/app:latest"), image_created="2027-01-01T00:00:00Z")
        self.assertEqual((c["version"], c["builtAt"]), (None, 1_798_761_600_000))

    def test_only_web_sources_become_links(self):
        c = self.one(listed("a", labels={"org.opencontainers.image.revision": SHA, "org.opencontainers.image.source": "javascript:alert(1)"}))
        self.assertEqual((c["commit"], c["commitUrl"]), (SHA, None))
        self.assertIsNone(self.one(listed("a", labels={"org.opencontainers.image.revision": "not a commit"}))["commit"])

    def test_states(self):
        self.assertEqual(self.one(listed("a"), inspected(health="unhealthy", restarts=3))["health"], "unhealthy")
        stopped = listed("ide", stack="ide", state="exited", status="Exited (0) 2 days ago")
        self.assertFalse(self.one(stopped)["parked"])
        self.assertTrue(self.one(stopped, config={"parked": ["ide"]})["parked"])
        self.assertFalse(self.one(listed("ide", stack="ide"), config={"parked": ["ide"]})["parked"])
        self.assertTrue(self.one(stopped, inspected(policy="no"))["finished"])
        self.assertFalse(self.one(stopped, inspected(policy="no", exit_code=1))["finished"])

    def test_secrets_in_docker_answers_stay_out(self):
        self.assertNotIn("TOP-SECRET", json.dumps(self.one(listed("a"))))


class FakeDocker:
    def __init__(self, items):
        self.items, self.cpu = items, 0

    def get(self, path):
        if path.startswith("/containers/json"):
            return self.items
        if path.endswith("/json"):
            return inspected()
        if "/stats" in path:
            return {"read": "x", "cpu_stats": {"cpu_usage": {"total_usage": self.cpu}, "online_cpus": 4},
                    "memory_stats": {"usage": 500, "stats": {"inactive_file": 100}}}
        if path.startswith("/system/df"):
            return {"Images": [{"Containers": 0, "Size": 900, "SharedSize": 100}, {"Containers": 2, "Size": 50, "SharedSize": 0}], "BuildCache": [{"InUse": False, "Size": 7, "Shared": False}]}
        raise AssertionError(path)


class BrokenDocker:
    def get(self, path):
        raise OSError("no socket")


class Report(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.proc = pathlib.Path(self.tmp.name)
        (self.proc / "net").mkdir()
        self.write(100, 900)
        (self.proc / "loadavg").write_text("0.5 0.4 0.3 1/200 99\n")
        (self.proc / "meminfo").write_text("MemTotal: 1000 kB\nMemAvailable: 600 kB\nSwapTotal: 10 kB\nSwapFree: 10 kB\n")
        (self.proc / "mounts").write_text("")
        (self.proc / "net" / "tcp").write_text("  sl  local_address rem_address   st\n   0: 0100007F:1130 00000000:0000 0A 0\n   1: 0100007F:1131 00000000:0000 01 0\n")

    def write(self, busy, idle, ticks=10):
        (self.proc / "stat").write_text(f"cpu  {busy} 0 0 {idle} 0 0 0 0 0 0\ncpu0 1\ncpu1 1\nbtime {NOW - DAY}\n")
        folder = self.proc / "77"
        folder.mkdir(exist_ok=True)
        (folder / "stat").write_text(f"77 (my (odd) app) S 1 1 1 0 -1 0 0 0 0 0 {ticks} 0 0 0 20 0 1 0 500 0 0\n")
        (folder / "status").write_text("Name:\tapp\nUid:\t0\t0\t0\t0\nRssAnon:\t  20 kB\n")
        (folder / "cmdline").write_text("app\0--password=TOP-SECRET\0")

    def collect(self, state, now=NOW, docker=None, units=None, config=None):
        def systemctl(*args):
            if units is None:
                raise OSError("no systemd")
            return units[args[0]]
        return hr.collect(config or {}, state, now, docker=docker or FakeDocker([listed("app")]), systemctl=systemctl, gpus=lambda: [{"index": 0}, {"index": 1}], proc=self.proc, sensors=self.proc / "none")

    def test_first_run_has_no_cpu_figures_and_the_second_does(self):
        state, docker = {}, FakeDocker([listed("app")])
        first = self.collect(state, docker=docker)
        self.assertIsNone(first["cpu"]["percent"])
        self.assertIsNone(first["containers"][0]["cpu"])
        self.assertIsNone(first["processes"]["cpu"][0]["cpu"])
        self.assertEqual(first["containers"][0]["memory"], 400)
        self.assertEqual(first["dockerReclaimable"], 807)
        self.write(150, 950, ticks=10 + 60 * hr.TICKS)  # one of two cores for a whole minute
        docker.cpu = 60 * 10**9
        second = self.collect(state, NOW + 60, docker=docker)
        self.assertEqual(second["cpu"]["percent"], 50.0)
        self.assertEqual(second["containers"][0]["cpu"], 50.0)
        self.assertEqual(second["processes"]["cpu"][0], {"name": "my (odd) app", "user": "root", "count": 1, "cpu": 50.0, "memory": 20 * 1024})

    def test_docker_down_is_reported_and_the_rest_still_works(self):
        r = self.collect({}, docker=BrokenDocker())
        self.assertIn("docker", r["missing"])
        self.assertIn("systemd", r["missing"])
        self.assertEqual(r["containers"], [])
        self.assertEqual(r["memory"]["available"], 600 * 1024)

    def test_only_a_removed_container_may_be_skipped(self):
        class Flaky(FakeDocker):
            status = 404

            def get(self, path):
                if path.startswith("/containers/id-"):
                    raise hr.DockerError(self.status, path)
                return super().get(path)

        docker = Flaky([listed("app404")])
        self.assertEqual((self.collect({}, docker=docker, units={"list-units": ""})["missing"]), [])
        docker.status = 500
        self.assertIn("docker", self.collect({}, docker=docker)["missing"])

    def test_says_who_has_a_shared_gpu(self):
        held = self.proc / "holder"
        config = {"gpuUse": {"1": {"file": str(held), "means": {"ai": "Chat", "game": "Game"}}}}
        uses = lambda: [g["use"] for g in self.collect({}, config=config)["gpus"]]
        self.assertEqual(uses(), [None, None])  # no such file
        held.write_text("ai\n")
        self.assertEqual(uses(), [None, "Chat"])
        held.write_text("SECRET")  # only words from the settings may leave the server
        self.assertEqual(uses(), [None, None])

    def test_a_wrong_gpu_setting_only_costs_its_label(self):
        held = self.proc / "holder"
        held.write_bytes(b"\xff\xfe")
        good = {"file": str(held), "means": {}}
        for wrong in ("text", {}, {"file": str(held)}, good, {**good, "means": "ai"}):
            self.assertEqual([g["use"] for g in self.collect({}, config={"gpuUse": {"1": wrong}})["gpus"]], [None, None])
        held.write_text("ai")
        for name, shown in ((7, None), ("", None), ("x" * 300, "x" * 100)):
            self.assertEqual(hr.gpu_use({"gpuUse": {"1": {"file": str(held), "means": {"ai": name}}}}, 1), shown)
        self.assertIsNone(hr.gpu_use({"gpuUse": ["1"]}, 1))

    def test_process_arguments_stay_out(self):
        self.assertNotIn("TOP-SECRET", json.dumps(self.collect({})))

    def test_listening_ports(self):
        self.assertEqual(hr.listening(self.proc), {("127.0.0.1", 0x1130)})

    def test_backup_is_remembered_across_a_reboot(self):
        state, config = {}, {"backupUnit": "backup.service"}
        units = {"list-units": "", "show": "Result=success\nExecMainExitTimestamp=@1799982000\n"}
        r = self.collect(state, units=units, config=config)
        self.assertEqual(r["backup"], {"lastSuccess": 1_799_982_000_000, "watchedSince": NOW * 1000})
        units["show"] = "Result=success\nExecMainExitTimestamp=\n"
        self.assertEqual(self.collect(state, NOW + 60, units=units, config=config)["backup"]["lastSuccess"], 1_799_982_000_000)
        units["show"] = "Result=exit-code\nExecMainExitTimestamp=@1800068400\n"
        self.assertEqual(self.collect(state, NOW + 120, units=units, config=config)["backup"]["lastSuccess"], 1_799_982_000_000)

    def test_failed_units(self):
        units = {"list-units": "web.service loaded failed failed Web server\nx.mount loaded failed failed X\n"}
        self.assertEqual(self.collect({}, units=units)["failedUnits"], ["web.service", "x.mount"])


class History(unittest.TestCase):
    def test_buckets_and_limits(self):
        state = {}
        for minute in range(0, 32 * 24 * 60, 5):
            hr.remember(state, NOW + minute * 60, 40.0, 50.0, {"/": 10.0})
        h = hr.history(state, ["/"])
        self.assertEqual((len(h["day"]), len(h["month"])), (144, 30))
        self.assertEqual(h["day"][-1]["t"] - h["day"][-2]["t"], 600_000)
        self.assertEqual(h["month"][-1], {"t": h["month"][-1]["t"], "cpu": 40.0, "memory": 50.0, "disks": [10.0]})

    def test_averages_and_a_disk_added_later(self):
        state = {}
        hr.remember(state, NOW, None, 50.0, {"/": 10.0})
        hr.remember(state, NOW + 60, 20.0, 60.0, {"/": 12.0, "/data": 5.0})
        self.assertEqual(hr.history(state, ["/", "/data"])["day"], [{"t": NOW // 600 * 600_000, "cpu": 20.0, "memory": 55.0, "disks": [12.0, 5.0]}])
        hr.remember(state, NOW + 600, 20.0, 60.0, {"/": 12.0})
        self.assertEqual(hr.history(state, ["/", "/data"])["day"][-1]["disks"], [12.0, None])


if __name__ == "__main__":
    unittest.main()
