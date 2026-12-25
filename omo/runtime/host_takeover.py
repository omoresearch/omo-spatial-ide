#!/usr/bin/env python3
"""Leftover runtime hosts (host-lock, Kaviru 22 Dec 2026).

One host per data directory is a hard rule (omo_spatial_host.py `_lock_data_dir`): two hosts on one folder would
erase each other's workspaces. This module never weakens that lock. It only answers one question when the lock is
taken: "is the host holding it a LEFTOVER nobody can use any more?", and if so stops that host cleanly, so the
next Omo can start. Desks are tmux sessions on their own server: stopping a host closes its screens only, every
desk keeps running.

    python3 -I -B host_takeover.py <data dir> [check]   ->  one JSON line, exit 0   (check: only look)

The holder is the pid written in spatial-host.lock while the lock is held. It is replaced only when it is an Omo
runtime host (argv names omo_spatial_host.py) of this user AND one of:

  * the host itself was re-parented (pid 1, launchd, init, systemd): its Omo is gone;
  * its owner is an Omo IDE backend (argv names backend/main.js) with NO window connected (no ESTABLISHED TCP
    connection, checked twice 1.5 s apart). If that backend was re-parented too (its app and launcher died), the
    whole leftover server is stopped; otherwise only its idle host is.

A host owned by the shared desk helper (omo_helper.py), by anything else, or by an Omo with a window connected is
"busy" and never touched. Anything not provable is "unknown" and never touched.

Anything else is "busy" (another Omo window really uses it: a running app, a dev server, the shared desk helper)
or "unknown" (cannot be proven). Both are left alone. Fail closed: every unreadable fact is "unknown".

A leftover backend gets SIGTERM: Theia's own graceful shutdown stops the host through its pipe (views close, lock
released). A leftover host without a backend gets SIGTERM directly (its handler closes views and exits). The host is
never SIGKILLed and the tmux server is never touched. Only a leftover BACKEND that is still running 5 s after its host
has exited (macOS: it spins on a dead stdout pipe) gets SIGKILL, after the same checks again (reap). Before each
signal the pid + start time is checked again (a recycled pid is never hit).
"""
import fcntl
import importlib.util
import json
import os
import shutil
import signal
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
LOCK_NAME = "spatial-host.lock"
REPARENT_NAMES = {"launchd", "init", "systemd"}
WAIT_SECONDS = 12.0
REAP_GRACE = 5.0


def _identity():
    spec = importlib.util.spec_from_file_location("process_identity", os.path.join(HERE, "process_identity.py"))
    if spec is None or spec.loader is None:
        raise ImportError("process_identity.py is missing")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class Procs:
    """The facts this module needs about processes. Tests pass a fake table with the same methods."""

    def __init__(self):
        self.ident = _identity()

    def argv(self, pid):
        return self.ident.argv(pid)

    def parent(self, pid):
        return self.ident.parent_pid(pid)

    def children(self, pid):
        return _identity().children(pid)

    def token(self, pid):
        return self.ident.start_time(pid)

    def alive(self, pid, token):
        return self.ident.alive(pid, token)

    def connections(self, pid):
        """Windows connected to pid's own server: ESTABLISHED TCP connections whose LOCAL port is one pid listens on.
        Outbound connections (the backend fetching something) do not count. A count, or None when unknown."""
        lsof = shutil.which("lsof", path="/usr/sbin:/usr/bin:/sbin:/bin")
        if not lsof:
            return None
        try:
            r = subprocess.run([lsof, "-nP", "-a", "-p", str(int(pid)), "-iTCP", "-FnT"],
                               capture_output=True, text=True, timeout=5, stdin=subprocess.DEVNULL,
                               env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"})
        except (OSError, subprocess.SubprocessError, ValueError):
            return None
        if r.returncode != 0:
            return None          # lsof exits 1 on errors and for a gone pid too: never read that as "no windows"
        return count_inbound(r.stdout)

    def kill(self, pid, token):
        if not self.alive(pid, token):
            return False
        try:
            os.kill(int(pid), signal.SIGKILL)
            return True
        except OSError:
            return False

    def reap_later(self, pid, token):
        """Run reap() in a detached process, so the new Omo does not wait for it."""
        try:
            subprocess.Popen([sys.executable, "-I", "-B", os.path.abspath(__file__), "/", "reap", str(int(pid)), token],
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             start_new_session=True, close_fds=True)
        except (OSError, ValueError):
            pass

    def signal(self, pid, token):
        if not self.alive(pid, token):
            return False
        try:
            os.kill(int(pid), signal.SIGTERM)
            return True
        except OSError:
            return False


def count_inbound(lsof_fields):
    """Parse `lsof -FnT` output: n<local>[-><remote>] then TST=<state> per socket. Count ESTABLISHED sockets whose
    local port is a LISTEN port of the same process (a browser window connected to this server). None = unknown."""
    sockets, name = [], None
    for line in lsof_fields.splitlines():
        if line.startswith("n"):
            name = line[1:]
            sockets.append([name, ""])
        elif line.startswith("TST=") and sockets:
            sockets[-1][1] = line[4:]
    port = lambda addr: addr.rsplit(":", 1)[-1]
    listening = {port(n) for n, st in sockets if st == "LISTEN" and "->" not in n}
    if not listening:
        return None          # an Omo backend always listens: no LISTEN socket means lsof could not see its sockets
    return sum(1 for n, st in sockets if st == "ESTABLISHED" and "->" in n and port(n.split("->")[0]) in listening)


def _has(argv, needle):
    return bool(argv) and any(needle in part for part in argv)


def _reparented(procs, pid):
    """True when pid's parent is the system's orphan reaper (pid 1, launchd, init, systemd --user), None if unknown."""
    ppid = procs.parent(pid)
    if not ppid:
        return None
    if ppid == "1":
        return True
    argv = procs.argv(ppid)
    if argv is None:
        return None
    return bool(argv) and os.path.basename(argv[0]) in REPARENT_NAMES


def classify(holder, procs, settle=1.5):
    """Decide what to do about the host holding the lock. Returns a dict:
        {"verdict": "leftover", "stop": pid, "token": tok, "what": "backend"|"host"}
        {"verdict": "busy", "why": ...}        a window of another Omo is connected: never stopped
        {"verdict": "unknown", "why": ...}     not provable: left alone
    The window check runs twice, `settle` seconds apart, so a window that is just reloading counts as connected.
    """
    if not holder or not str(holder).isdigit():
        return {"verdict": "unknown", "why": "no holder pid"}
    holder = str(holder)
    argv = procs.argv(holder)
    if argv is None:
        return {"verdict": "unknown", "why": "holder not readable"}
    if not _has(argv, "omo_spatial_host.py"):
        return {"verdict": "unknown", "why": "holder is not an Omo runtime host"}
    tok = procs.token(holder)
    if not tok:
        return {"verdict": "unknown", "why": "holder identity not provable"}
    host_orphan = _reparented(procs, holder)
    if host_orphan is None:
        return {"verdict": "unknown", "why": "holder parent not readable"}
    if host_orphan:
        return {"verdict": "leftover", "stop": holder, "token": tok, "what": "host"}
    owner = procs.parent(holder)
    owner_argv = procs.argv(owner)
    if owner_argv is None:
        return {"verdict": "unknown", "why": "owner not readable"}
    if _has(owner_argv, "omo_helper.py"):
        return {"verdict": "busy", "why": "the shared desk helper owns it"}
    if not _has(owner_argv, "backend/main.js"):
        return {"verdict": "busy", "why": "owned by another program"}
    for attempt in range(2):
        conns = procs.connections(owner)
        if conns is None:
            return {"verdict": "unknown", "why": "owner connections not readable"}
        if conns > 0:
            return {"verdict": "busy", "why": "a window is connected to the other Omo"}
        if attempt == 0 and settle > 0:
            time.sleep(settle)
    owner_orphan = _reparented(procs, owner)
    if owner_orphan:
        owner_tok = procs.token(owner)
        if owner_tok:
            # its app and launcher are gone: stop the whole leftover server (it stops its host through its pipe)
            return {"verdict": "leftover", "stop": owner, "token": owner_tok, "what": "backend"}
    # an Omo server that is running but has no window: stop only its idle host (its screens close, desks keep running)
    return {"verdict": "leftover", "stop": holder, "token": tok, "what": "host"}


def lock_state(data):
    """('free', '') | ('held', '<pid written in the lock>')"""
    path = os.path.join(data, LOCK_NAME)
    try:
        fd = os.open(path, os.O_RDWR | os.O_CLOEXEC)
    except FileNotFoundError:
        return "free", ""
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            try:
                owner = os.pread(fd, 32, 0).decode("ascii", "replace").strip()
            except OSError:
                owner = ""
            return "held", owner
        fcntl.flock(fd, fcntl.LOCK_UN)
        return "free", ""
    finally:
        os.close(fd)


def take_over(data, procs=None, check_only=False, settle=1.5, wait=WAIT_SECONDS):
    procs = procs or Procs()
    state, holder = lock_state(data)
    if state == "free":
        return {"result": "free"}
    decision = classify(holder, procs, settle)
    if decision["verdict"] != "leftover":
        return {"result": decision["verdict"], "why": decision["why"]}
    if check_only:
        return {"result": "leftover", "what": decision["what"]}
    host_tok = procs.token(holder)
    if not procs.signal(decision["stop"], decision["token"]):
        return {"result": "unknown", "why": "the leftover could not be signalled"}
    # Wait for the signalled process and the lock holder to exit; probe the lock itself only then (never in a tight
    # loop: a probe briefly takes the lock, which would refuse a host that happens to start at that moment).
    end = time.time() + wait
    while time.time() < end:
        if not procs.alive(decision["stop"], decision["token"]) and not (host_tok and procs.alive(holder, host_tok)):
            break
        time.sleep(0.1)
    for _ in range(20):
        if lock_state(data)[0] == "free":
            if decision["what"] == "backend" and procs.alive(decision["stop"], decision["token"]):
                procs.reap_later(decision["stop"], decision["token"])
            return {"result": "stopped", "what": decision["what"]}
        time.sleep(0.1)
    return {"result": "unknown", "why": "the leftover did not stop in time"}


def reap(pid, token, procs=None, grace=REAP_GRACE):
    """A leftover backend whose host is already gone but which does not finish exiting (seen on macOS: its stdout is a
    pipe to a dead launcher, so it spins at 100% CPU and its graceful stop never completes). After `grace` seconds,
    if it is STILL the same process, still re-parented and still has no window, end it with SIGKILL. It owns no desk
    state any more: its host has exited and released the data folder; tmux keeps every desk."""
    procs = procs or Procs()
    end = time.time() + grace
    while time.time() < end:
        if not procs.alive(pid, token):
            return "gone"
        time.sleep(0.25)
    argv = procs.argv(pid)
    if not procs.alive(pid, token) or not _has(argv, "backend/main.js") or _reparented(procs, pid) is not True:
        return "left"
    if procs.connections(pid) != 0:
        return "left"
    return "killed" if procs.kill(pid, token) else "left"


def port_owner(port):
    """The one pid of this user listening on 127.0.0.1:port, or None (nobody, several, or unknown)."""
    lsof = shutil.which("lsof", path="/usr/sbin:/usr/bin:/sbin:/bin")
    if not lsof:
        return None
    try:
        r = subprocess.run([lsof, "-nP", "-a", "-u", str(os.getuid()), "-iTCP:%d" % int(port), "-sTCP:LISTEN", "-Fp"],
                           capture_output=True, text=True, timeout=5, stdin=subprocess.DEVNULL,
                           env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"})
    except (OSError, subprocess.SubprocessError, ValueError):
        return None
    pids = {line[1:] for line in r.stdout.splitlines() if line.startswith("p") and line[1:].isdigit()}
    return pids.pop() if len(pids) == 1 else None


def age_seconds(pid):
    """Seconds since pid started, or None when unknown."""
    try:
        r = subprocess.run(["/bin/ps", "-o", "etime=", "-p", str(int(pid))], capture_output=True, text=True, timeout=5,
                           stdin=subprocess.DEVNULL, env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"})
        days, _, clock = r.stdout.strip().rpartition("-")
        total = 0
        for part in clock.split(":"):
            total = total * 60 + int(part)
        return total + int(days or 0) * 86400
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def recorded_server(data, pid, port, age):
    """True only when the app window's own server on this data folder wrote this pid, port and start time (scripts/start.cjs)."""
    try:
        with open(os.path.join(data, "app-server-%d.json" % port), "r", encoding="utf-8") as stream:
            rec = json.loads(stream.read(4096))
        return str(rec["pid"]) == str(pid) and rec["port"] == port and abs(time.time() - age - rec["started"] / 1000) <= 5
    except (OSError, ValueError, KeyError, TypeError):
        return False


def runs_no_host(procs, pid):
    """True only when every child of the server is provably its own helper, a desk viewer (tmux keeps the desk) or an
    idle terminal. A desk host, a terminal with a running job, or anything unknown means: leave this server alone."""
    kids = procs.children(pid)
    if kids is None:
        return False
    for kid in kids:
        argv = procs.argv(kid)
        if not argv:
            return False
        line, name = " ".join(argv), os.path.basename(argv[0]).lstrip("-")
        if "/lib/backend/ipc-bootstrap" in line or "/lib/backend/plugin-host" in line or name == "tmux" or "/vendor/tmux/tmux " in line:
            continue
        shell = name in ("sh", "bash", "zsh", "fish", "dash") and all(a in ("-l", "-i", "-il", "-li", "--login") for a in argv[1:])
        if not shell or procs.children(kid) != []:
            return False
    return True


def free_port(data, port, backend, procs=None, owner=port_owner, age=age_seconds, settle=1.5, grace=REAP_GRACE, min_age=20):
    """look7: after a hard kill of the app window the old server can release the desks and still hold the usual port, so
    Omo moved to another port and the window's saved choices looked reset. Stop that server only when ALL are proven:
    nobody holds the desk lock, the listener is the server an app window started on THIS data folder, it runs no desk
    host, it runs THIS app's backend file, its launcher chain is orphaned, it has no
    window (checked twice) and it is not just starting. SIGTERM first; SIGKILL only after the same checks again."""
    procs = procs or Procs()
    if lock_state(data)[0] != "free":
        return {"result": "busy", "why": "the desks are in use"}
    pid = owner(port)
    token = procs.token(pid) if pid else ""
    if not token:
        return {"result": "unknown", "why": "port owner not provable"}

    def unused():
        argv = procs.argv(pid)
        if not argv or backend not in " ".join(argv) or not runs_no_host(procs, pid) or not procs.alive(pid, token):  # joined: macOS splits a path with spaces
            return False
        orphan = _reparented(procs, pid)
        if orphan is False:
            parent = procs.parent(pid)
            orphan = _has(procs.argv(parent), "scripts/start.cjs") and _reparented(procs, parent)
        return orphan is True and procs.connections(pid) == 0

    old = age(pid)
    if old is None or old < min_age or not recorded_server(data, pid, port, old) or not unused():
        return {"result": "busy", "why": "the port is used by something that is not a leftover"}
    time.sleep(settle)
    if not unused() or lock_state(data)[0] != "free" or not procs.signal(pid, token):
        return {"result": "busy", "why": "the port owner is in use"}
    end = time.time() + grace
    while time.time() < end and procs.alive(pid, token):
        time.sleep(0.1)
    if procs.alive(pid, token) and not (unused() and procs.kill(pid, token)):
        return {"result": "unknown", "why": "the leftover did not stop"}
    return {"result": "stopped", "what": "port"}


def main(argv):
    if len(argv) == 5 and argv[2] == "port" and argv[3].isdigit() and os.path.isabs(argv[1]) and os.path.isabs(argv[4]):
        print(json.dumps(free_port(argv[1], int(argv[3]), argv[4])))
        return 0
    if len(argv) == 5 and argv[2] == "reap" and argv[3].isdigit():
        print(json.dumps({"reap": reap(argv[3], argv[4])}))
        return 0
    if len(argv) < 2 or not os.path.isabs(argv[1]) or (len(argv) > 2 and argv[2] != "check"):
        print(json.dumps({"result": "unknown", "why": "usage: host_takeover.py <absolute data dir> [check]"}))
        return 2
    out = take_over(argv[1], check_only=len(argv) > 2)
    print(json.dumps(out))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
