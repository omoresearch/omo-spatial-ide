"""host-lock (Kaviru, 22 Dec 2026): "another Omo spatial runtime host is using this data directory".

The decision table of runtime/host_takeover.py against a fake process table (no process is touched), plus one real
lock: a host that holds spatial-host.lock and was orphaned is stopped with SIGTERM and the lock comes free, while a
host whose Omo still has a window connected is never signalled. The data-dir lock itself is never weakened."""
import fcntl
import json
import os
import signal
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
RUNTIME = os.path.dirname(HERE)
sys.path.insert(0, RUNTIME)
import host_takeover as ht  # noqa: E402

HOST = ["python3", "-I", "-B", "-u", "/app/runtime/omo_spatial_host.py"]
BACKEND = ["node", "/app/browser-app/lib/backend/main.js", "/proj", "--port", "3290"]
START = ["node", "/app/scripts/start.cjs", "--workspace", "/proj"]
LAUNCHD = ["/sbin/launchd"]
HELPER = ["python3", "-I", "-B", "-u", "/home/u/.omo-desk/runtime-ab/omo_helper.py", "serve"]


class FakeProcs:
    """pid -> (argv, ppid); connections per pid; records signals."""

    def __init__(self, table, conns=None, unreadable=()):
        self.table, self.conns, self.unreadable, self.sent = table, conns or {}, set(unreadable), []

    def argv(self, pid):
        if str(pid) in self.unreadable or str(pid) not in self.table:
            return None
        return self.table[str(pid)][0]

    def parent(self, pid):
        return "" if str(pid) not in self.table else self.table[str(pid)][1]

    def token(self, pid):
        return f"t{pid}" if str(pid) in self.table else ""

    def alive(self, pid, token):
        return str(pid) in self.table and token == f"t{pid}"

    def connections(self, pid):
        c = self.conns.get(str(pid), 0)
        return c() if callable(c) else c

    def children(self, pid):
        return [k for k, v in self.table.items() if v[1] == str(pid)]

    def signal(self, pid, token):
        self.sent.append(str(pid))
        return self.alive(pid, token)


def table(**over):
    t = {"1": (LAUNCHD, "0"), "500": (START, "400"), "400": (["node", "/app/scripts/desktop-launch.cjs"], "300"),
         "300": (["/Applications/Omo Spatial IDE.app/Contents/MacOS/Omo Spatial IDE"], "1"),
         "600": (BACKEND, "500"), "700": (HOST, "600")}
    t.update(over)
    return t


class Decisions(unittest.TestCase):
    def test_running_app_with_a_window_is_never_replaced(self):
        procs = FakeProcs(table(), conns={"600": 3})
        self.assertEqual(ht.classify("700", procs, settle=0)["verdict"], "busy")

    def test_window_reloading_counts_as_connected(self):
        seen = iter([0, 2])        # first look: 0 (page reloading), 1.5 s later: connected again
        procs = FakeProcs(table(), conns={"600": lambda: next(seen)})
        self.assertEqual(ht.classify("700", procs, settle=0)["verdict"], "busy")

    def test_kavirus_case_orphaned_server_with_no_window_is_stopped_whole(self):
        # the app and its launcher died hard; backend + host kept running, re-parented to launchd, no window
        procs = FakeProcs(table(**{"600": (BACKEND, "1")}))
        d = ht.classify("700", procs, settle=0)
        self.assertEqual((d["verdict"], d["stop"], d["what"]), ("leftover", "600", "backend"))

    def test_orphaned_host_alone_is_stopped(self):
        procs = FakeProcs(table(**{"700": (HOST, "1")}))
        d = ht.classify("700", procs, settle=0)
        self.assertEqual((d["verdict"], d["stop"], d["what"]), ("leftover", "700", "host"))

    def test_running_server_without_window_gives_up_only_its_host(self):
        procs = FakeProcs(table())                          # a dev server / CLI Omo with no window open
        d = ht.classify("700", procs, settle=0)
        self.assertEqual((d["verdict"], d["stop"], d["what"]), ("leftover", "700", "host"))

    def test_shared_desk_helper_is_never_touched(self):
        procs = FakeProcs(table(**{"650": (HELPER, "1"), "700": (HOST, "650")}))
        self.assertEqual(ht.classify("700", procs, settle=0)["verdict"], "busy")

    def test_holder_that_is_not_an_omo_host_is_never_touched(self):
        procs = FakeProcs(table(**{"700": (["vim"], "1")}))
        self.assertEqual(ht.classify("700", procs, settle=0)["verdict"], "unknown")

    def test_unreadable_facts_fail_closed(self):
        for unreadable in (["700"], ["600"]):
            procs = FakeProcs(table(), unreadable=unreadable)
            self.assertEqual(ht.classify("700", procs, settle=0)["verdict"], "unknown", unreadable)
        procs = FakeProcs(table(), conns={"600": None})
        self.assertEqual(ht.classify("700", procs, settle=0)["verdict"], "unknown")
        self.assertEqual(ht.classify("", FakeProcs(table()), settle=0)["verdict"], "unknown")
        self.assertEqual(ht.classify("999", FakeProcs(table()), settle=0)["verdict"], "unknown")


def _hold_lock(data, label):
    """A real process that holds spatial-host.lock exactly like the host does, and exits on SIGTERM."""
    code = ("import fcntl,os,signal,sys,time\n"
            "fd=os.open(os.path.join(sys.argv[1],'spatial-host.lock'),os.O_RDWR|os.O_CREAT|os.O_CLOEXEC,0o600)\n"
            "fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB);os.ftruncate(fd,0);os.pwrite(fd,str(os.getpid()).encode(),0)\n"
            "signal.signal(signal.SIGTERM,lambda *a:os._exit(0))\nprint('held',flush=True)\nwhile True: time.sleep(1)\n")
    p = subprocess.Popen([sys.executable, "-c", code, data, label], stdout=subprocess.PIPE, text=True)
    assert p.stdout.readline().strip() == "held"
    return p


class Connections(unittest.TestCase):
    def test_only_inbound_connections_to_its_own_server_count_as_windows(self):
        out = "\n".join(["p600", "f22", "n127.0.0.1:3290", "TST=LISTEN",
                          "f24", "n127.0.0.1:3290->127.0.0.1:51000", "TST=ESTABLISHED",     # a window
                          "f25", "n10.0.0.2:52000->140.82.1.1:443", "TST=ESTABLISHED",      # outbound: not a window
                          "f26", "n127.0.0.1:3290->127.0.0.1:51001", "TST=CLOSE_WAIT"])     # closing window
        self.assertEqual(ht.count_inbound(out), 1)
        self.assertEqual(ht.count_inbound("p600\nf22\nn127.0.0.1:3290\nTST=LISTEN"), 0)
        self.assertIsNone(ht.count_inbound(""), "no LISTEN socket seen = lsof could not see it = unknown")
        self.assertEqual(ht.count_inbound("\n".join(["p1", "f3", "n[::1]:3290", "TST=LISTEN", "f4", "n[::1]:3290->[::1]:5000", "TST=ESTABLISHED"])), 1)

    def test_lsof_failure_is_unknown_not_zero(self):
        procs = ht.Procs()
        self.assertIsNone(procs.connections(2 ** 22 + 12345), "a gone pid (lsof exit 1) is unknown, never 'no windows'")

    def test_real_listening_server_with_and_without_a_client(self):
        import socket
        srv = socket.socket(); srv.bind(("127.0.0.1", 0)); srv.listen(1)
        out = socket.socket(); out.bind(("127.0.0.1", 0)); out.listen(1)       # another server we dial OUT to
        dial = socket.create_connection(out.getsockname())
        try:
            self.assertEqual(ht.Procs().connections(os.getpid()), 0, "an outbound connection is not a window")
            # (our own listening sockets make lsof exit 0 here)
            c = socket.create_connection(srv.getsockname()); a, _ = srv.accept()
            try:
                self.assertEqual(ht.Procs().connections(os.getpid()), 1)
            finally:
                c.close(); a.close()
        finally:
            dial.close(); out.close(); srv.close()


class RealLock(unittest.TestCase):
    def setUp(self):
        self.data = tempfile.mkdtemp(prefix="omo-takeover-", dir=os.environ.get("TMPDIR"))
        self.procs = []

    def tearDown(self):
        for p in self.procs:
            if p.poll() is None:
                p.kill()
            p.wait()
            if p.stdout:
                p.stdout.close()

    def fake_for(self, pid, **over):
        """The real holder pid dressed as an orphaned host (or as told), real signal and liveness."""
        real = ht.Procs()
        t = table(**{str(pid): (HOST, "1")}, **over)
        fake = FakeProcs(t)
        fake.token = lambda p: real.token(p) if str(p) == str(pid) else f"t{p}"
        fake.alive = lambda p, tok: real.alive(p, tok)
        fake.signal = real.signal
        return fake

    def test_free_lock_is_reported_free(self):
        self.assertEqual(ht.take_over(self.data, procs=FakeProcs(table()))["result"], "free")

    def test_orphaned_holder_is_stopped_and_the_lock_comes_free(self):
        p = _hold_lock(self.data, "orphan"); self.procs.append(p)
        self.assertEqual(ht.lock_state(self.data), ("held", str(p.pid)))
        out = ht.take_over(self.data, procs=self.fake_for(p.pid), settle=0, wait=5)
        self.assertEqual(out["result"], "stopped", out)
        self.assertEqual(p.wait(5), 0, "the leftover got SIGTERM (a clean stop, not SIGKILL)")
        self.assertEqual(ht.lock_state(self.data)[0], "free")

    def test_holder_with_a_window_is_left_running(self):
        p = _hold_lock(self.data, "busy"); self.procs.append(p)
        fake = self.fake_for(p.pid, **{})
        fake.table[str(p.pid)] = (HOST, "600")
        fake.conns = {"600": 1}
        out = ht.take_over(self.data, procs=fake, settle=0, wait=2)
        self.assertEqual(out["result"], "busy")
        self.assertIsNone(p.poll(), "a host whose Omo has a window is never signalled")
        self.assertEqual(ht.lock_state(self.data), ("held", str(p.pid)))

    def test_check_only_never_signals(self):
        p = _hold_lock(self.data, "check"); self.procs.append(p)
        out = ht.take_over(self.data, procs=self.fake_for(p.pid), check_only=True, settle=0)
        self.assertEqual(out, {"result": "leftover", "what": "host"})
        self.assertIsNone(p.poll())

    def test_recycled_pid_is_never_signalled(self):
        p = _hold_lock(self.data, "recycled"); self.procs.append(p)
        fake = self.fake_for(p.pid)
        fake.token = lambda pid: "a-different-process"      # same pid number, another start time
        out = ht.take_over(self.data, procs=fake, settle=0, wait=1)
        self.assertNotEqual(out["result"], "stopped")
        self.assertIsNone(p.poll())

    def test_reap_kills_only_a_still_orphaned_windowless_backend(self):
        p = subprocess.Popen([sys.executable, "-c", "import signal,time\nsignal.signal(signal.SIGTERM, signal.SIG_IGN)\nwhile True: time.sleep(1)"])
        self.procs.append(p)
        real = ht.Procs(); tok = real.token(p.pid)
        fake = FakeProcs({str(p.pid): (BACKEND, "1"), "1": (LAUNCHD, "0")}, conns={str(p.pid): 0})
        fake.alive, fake.kill, fake.token = real.alive, real.kill, real.token
        # a window connected again meanwhile: left alone
        fake.conns = {str(p.pid): 1}
        self.assertEqual(ht.reap(str(p.pid), tok, procs=fake, grace=0.3), "left")
        self.assertIsNone(p.poll())
        # not re-parented (its app came back?): left alone
        fake.conns = {str(p.pid): 0}; fake.table[str(p.pid)] = (BACKEND, "999"); fake.table["999"] = (START, "1")
        self.assertEqual(ht.reap(str(p.pid), tok, procs=fake, grace=0.3), "left")
        self.assertIsNone(p.poll())
        # a recycled pid (other start time): left alone
        self.assertEqual(ht.reap(str(p.pid), "another-process", procs=fake, grace=0.3), "gone")
        self.assertIsNone(p.poll())
        # still the same orphaned backend with no window after the grace: SIGKILL
        fake.table[str(p.pid)] = (BACKEND, "1")
        self.assertEqual(ht.reap(str(p.pid), tok, procs=fake, grace=0.3), "killed")
        self.assertEqual(p.wait(5), -signal.SIGKILL)

    def test_port_leftover_is_stopped_only_when_everything_is_proven(self):
        import json as _json, time as _time
        me = "/app/browser-app/lib/backend/main.js"
        base = {"1": (LAUNCHD, "0"), "500": (START, "1"), "600": (BACKEND, "500")}
        good = dict(pid=600, port=3290, ago=600)

        def run(tbl=None, conns=0, age=600, backend=me, rec=good, kids=None):
            path = os.path.join(self.data, "app-server-3290.json")
            if os.path.exists(path):
                os.unlink(path)
            if rec:
                with open(path, "w", encoding="utf-8") as stream:
                    _json.dump({"pid": rec["pid"], "port": rec["port"], "started": (_time.time() - rec["ago"]) * 1000}, stream)
            fake = FakeProcs(dict(tbl or base), conns={"600": conns})
            fake.alive = lambda pid, token: str(pid) in fake.table and not fake.sent
            fake.signal = lambda pid, token: (fake.sent.append(str(pid)) or True)
            if kids is not None:
                fake.children = lambda pid: None
            return ht.free_port(self.data, 3290, backend, procs=fake, owner=lambda p: "600", age=lambda p: age, settle=0, grace=0.2), fake.sent
        self.assertEqual(run(), ({"result": "stopped", "what": "port"}, ["600"]))
        spaced = "/Applications/Omo Spatial IDE.app/Contents/Resources/omo/browser-app/lib/backend/main.js"   # macOS: argv is split at spaces
        self.assertEqual(run(tbl={**base, "600": (["node"] + spaced.split() + ["--port", "3290"], "500")}, backend=spaced)[0]["result"], "stopped")
        helpers = {**base, "701": (["node", "/app/browser-app/lib/backend/ipc-bootstrap"], "600"), "702": (["/bin/zsh", "-l"], "600"), "703": (["tmux", "attach"], "600")}
        self.assertEqual(run(tbl=helpers)[0]["result"], "stopped")
        for why, kw in {"a terminal runs a job": dict(tbl={**helpers, "800": (["npm", "test"], "702")}), "a task": dict(tbl={**base, "701": (["sleep", "99"], "600")}),
                        "a window": dict(conns=1), "unknown windows": dict(conns=None), "just started": dict(age=3), "unknown age": dict(age=None),
                        "another app folder": dict(backend="/other/browser-app/lib/backend/main.js"),
                        "its launcher lives": dict(tbl={**base, "500": (START, "400"), "400": (["node", "/app/scripts/desktop-launch.cjs"], "1")}),
                        "no record: another data folder, a background or dev server": dict(rec=None),
                        "the record names another pid": dict(rec=dict(good, pid=601)), "another port": dict(rec=dict(good, port=3291)),
                        "a recycled pid": dict(rec=dict(good, ago=9000)),
                        "it runs a desk host": dict(tbl={**base, "700": (HOST, "600")}), "unknown children": dict(kids="unknown")}.items():
            out, sent = run(**kw)
            self.assertNotEqual(out["result"], "stopped", why)
            self.assertEqual(sent, [], why)
        p = _hold_lock(self.data, "inuse"); self.procs.append(p)
        out, sent = run()
        self.assertEqual((out["result"], sent), ("busy", []))

    def test_cli_prints_one_json_line(self):
        r = subprocess.run([sys.executable, "-I", "-B", os.path.join(RUNTIME, "host_takeover.py"), self.data, "check"],
                           capture_output=True, text=True, timeout=20)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout), {"result": "free"})


if __name__ == "__main__":
    unittest.main()
