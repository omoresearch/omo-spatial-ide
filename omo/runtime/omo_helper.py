#!/usr/bin/env python3
"""Omo desk helper (follow-you desks v1, Kaviru 22 Dec 2026): one long-lived owner of a machine's shared desks.

Without it every IDE starts its own runtime host (omo_spatial_host.py) and owns it through one stdio pipe. tmux
keeps the desks alive, but the HOST is tied to that IDE: while a sleeping laptop's ssh link is half-open the host
keeps the data-directory lock, and every other machine is refused for minutes (until sshd's keep-alive gives up).

The helper is the same, unchanged host, started once per machine and data dir and kept running, with many
clients instead of one:

    omo_helper.py serve     run the helper: start the host as a child, accept clients on a 0600 unix socket in the
                            data dir. There is no network listener, ever: ssh (or Tailscale SSH) is the only door
                            and its keys are the only auth. An already-running helper makes this exit 0.
    omo_helper.py connect   one client: bridge stdin/stdout to the helper (start it first if needed). An IDE runs
                            this through `ssh -T <machine>`, exactly like an SSH desk, or locally for this computer.
    omo_helper.py list      print this machine's shared desks as one JSON line (never starts a helper).
    omo_helper.py stop      ask a running helper to stop (the desks keep running in tmux).

Wire format is the host's own: one JSON object per line, {id, op, args} -> {id, ok, result|error}. The helper
renumbers ids per client, so clients never see each other's answers, and when a client goes away it detaches
that client's screens (the desks keep running).

Versions: every IDE passes OMO_KIT_HASH (the content hash of its runtime folder). The helper says its own hash and
protocol in the ready line. `connect` from a different kit replaces an idle helper (no other client) and refuses
with a plain message (exit 4) while another IDE still uses the old one, so two app versions never share one host.
"""
import collections
import fcntl
import json
import os
import select
import socket
import subprocess
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
HOST = os.path.join(HERE, "omo_spatial_host.py")
SOCK_NAME = "helper.sock"
LOG_NAME = "helper.log"
PROTOCOL = 1
MAX_LINE = 16 * 1024 * 1024     # one host frame can be large (a full truecolor screen); a peer past this is broken
MAX_CLIENTS = 32
LOG_MAX = 1024 * 1024           # helper.log rotates to helper.log.1 past 1 MB
EXIT_VERSION = 4
EXIT_FULL = 5
# A client this far behind (asleep, frozen link) is dropped, never waited for. Tests may lower both bounds.
OUT_QUEUE_BYTES = max(65536, int(os.environ.get("OMO_HELPER_QUEUE_BYTES") or 32 * 1024 * 1024))
SEND_TIMEOUT = max(1.0, float(os.environ.get("OMO_HELPER_SEND_TIMEOUT") or 20.0))   # one write stuck this long drops the client
HANDSHAKE_GRACE = 2.0               # a just-connected client counts as "another window" only after it sent something


def kit():
    """The runtime version this helper or IDE speaks: OMO_KIT_HASH, else the runtime-<hash> folder it runs from."""
    k = os.environ.get("OMO_KIT_HASH", "")
    if not k:
        base = os.path.basename(HERE)
        k = base[len("runtime-"):] if base.startswith("runtime-") else ""
    return k if 0 < len(k) <= 64 and all(c in "0123456789abcdef" for c in k) else ""


def data_dir():
    d = os.environ.get("OMO_DATA", "")
    if not d or not os.path.isabs(d):
        raise SystemExit("omo-helper: OMO_DATA must be an absolute path")
    os.makedirs(d, mode=0o700, exist_ok=True)
    return d


def sock_path():
    return os.path.join(data_dir(), SOCK_NAME)


_LOG_LOCK = threading.Lock()


def log(msg):
    """One short line per event (start, client in/out, version replace). Never a frame, never typed input."""
    path = os.path.join(data_dir(), LOG_NAME)
    with _LOG_LOCK:
        try:
            if os.path.getsize(path) > LOG_MAX:
                os.replace(path, path + ".1")
        except OSError:
            pass
        try:
            fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
            with os.fdopen(fd, "a") as fh:
                fh.write(time.strftime("%Y-%m-%dT%H:%M:%S ") + msg[:300] + "\n")
        except OSError:
            pass


class Helper:
    def __init__(self):
        self.lock = threading.Lock()
        self.next_id = 1
        self.routes = {}            # helper id -> (client, client id, op)
        self.clients = set()
        self.started = time.time()
        self.kit = kit()
        self.host = subprocess.Popen([sys.executable, "-I", "-B", "-u", HOST], stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, cwd=data_dir(), bufsize=0)
        ready = json.loads(self.host.stdout.readline() or b"null")
        if not isinstance(ready, dict) or ready.get("id") != 0 or not ready.get("ok"):
            try:
                self.host.kill()
            except OSError:
                pass
            raise SystemExit("omo-helper: the desk host did not start (see host output above)")
        self.ready = ready
        self.host_out = threading.Lock()
        threading.Thread(target=self.read_host, daemon=True).start()

    def ready_for(self, others):
        """The host's own ready line plus who we are, so an IDE can check the version before it sends anything."""
        msg = dict(self.ready)
        result = dict(msg.get("result") or {})
        result["helper"] = {"protocol": PROTOCOL, "kit": self.kit, "pid": os.getpid(), "machine": socket.gethostname(),
                            "upSeconds": int(time.time() - self.started), "otherClients": others}
        msg["result"] = result
        return msg

    def to_host(self, client, msg):
        with self.lock:
            hid = self.next_id
            self.next_id += 1
            self.routes[hid] = (client, msg.get("id"), msg.get("op"))
        line = json.dumps({"id": hid, "op": msg.get("op"), "args": msg.get("args") or {}}) + "\n"
        with self.host_out:
            self.host.stdin.write(line.encode())

    def read_host(self):
        for raw in self.host.stdout:
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            if not isinstance(msg, dict):
                continue
            with self.lock:
                route = self.routes.pop(msg.get("id"), None)
            if not route:
                continue
            client, cid, op = route
            if op == "attach" and msg.get("ok") and isinstance(msg.get("result"), dict):
                client.views.add(msg["result"].get("viewId"))
            elif op == "detach":
                client.views.discard(((msg.get("result") or {}) if isinstance(msg.get("result"), dict) else {}).get("viewId"))
            msg["id"] = cid
            client.send(msg)
        # The host died: every client loses its link and reconnects through `connect` (a fresh helper).
        log("desk host exited; helper exits")
        self.unlink_mine()
        os._exit(3)

    def others(self, me=None):
        """Windows that really use this helper: past their handshake (sent a request) or connected a while ago."""
        now = time.time()
        with self.lock:
            return sum(1 for c in self.clients if c is not me and (c.active or now - c.joined > HANDSHAKE_GRACE))

    def serve_client(self, client):
        others = self.others(client)
        client.send(self.ready_for(others))
        log(f"client in ({others + 1} connected)")
        buf = b""
        try:
            while True:
                chunk = client.conn.recv(65536)
                if not chunk:
                    break
                buf += chunk
                if len(buf) > MAX_LINE:
                    break
                while b"\n" in buf:
                    line, buf = buf.split(b"\n", 1)
                    try:
                        msg = json.loads(line)
                    except ValueError:
                        continue
                    if not isinstance(msg, dict):
                        continue
                    op = msg.get("op")
                    if op != "helper_stop":
                        client.active = True
                    if op == "shutdown":                 # a client leaving never stops the shared host
                        client.send({"id": msg.get("id"), "ok": True, "result": None})
                        raise EOFError
                    if op == "helper_info":
                        client.send({"id": msg.get("id"), "ok": True, "result": self.info()})
                        continue
                    if op == "helper_stop":
                        client.send({"id": msg.get("id"), "ok": True, "result": None})
                        self.stop("asked to stop")
                    if op == "detach":
                        client.views.discard((msg.get("args") or {}).get("viewId"))
                    self.to_host(client, msg)
        except (OSError, EOFError):
            pass
        finally:
            with self.lock:
                self.clients.discard(client)
                left = len(self.clients)
            for view in list(client.views):      # this client's screens close; desks keep running
                self.to_host(Client(None), {"op": "detach", "args": {"viewId": view}})
            client.close()
            log(f"client out ({left} connected)")

    def info(self):
        n = self.others()
        return {"helperPid": os.getpid(), "hostPid": self.host.pid, "upSeconds": int(time.time() - self.started),
                "clients": n, "machine": socket.gethostname(), "protocol": PROTOCOL, "kit": self.kit}

    sock_ino = None

    def unlink_mine(self):
        """Remove our socket, never a newer helper's that replaced it."""
        try:
            if self.sock_ino is not None and os.stat(sock_path()).st_ino == self.sock_ino:
                os.unlink(sock_path())
        except OSError:
            pass

    def stop(self, why):
        log(f"stopping: {why}")
        self.unlink_mine()                  # first: no new client can reach a helper that is going away
        try:
            with self.host_out:
                self.host.stdin.write(b'{"id":-1,"op":"shutdown"}\n')
            self.host.wait(5)
        except Exception:
            self.host.kill()
        os._exit(0)


class Client:
    """One Omo window. Replies go through its own bounded queue and writer thread, so a window that stops reading
    (a laptop that fell asleep mid-frame) can never stall the host or the other windows: it is dropped instead."""

    def __init__(self, conn):
        self.conn = conn
        self.views = set()
        self.joined = time.time()
        self.active = False             # sent at least one request (the version handshake is done)
        self.cv = threading.Condition()
        self.queue = collections.deque()
        self.queued = 0
        self.dead = False
        if conn is not None:
            threading.Thread(target=self.writer, daemon=True).start()

    def send(self, msg):
        if self.conn is None or self.dead:
            return
        data = (json.dumps(msg, separators=(",", ":")) + "\n").encode()
        with self.cv:
            if self.queued + len(data) > OUT_QUEUE_BYTES:
                overflow = True
            else:
                overflow = False
                self.queue.append(data)
                self.queued += len(data)
                self.cv.notify()
        if overflow:
            self.kill("too far behind")

    def writer(self):
        while True:
            with self.cv:
                while not self.queue and not self.dead:
                    self.cv.wait()
                if self.dead:
                    return
                data = self.queue.popleft()
                self.queued -= len(data)
            try:
                view = memoryview(data)
                while view:
                    _, w, _ = select.select([], [self.conn], [], SEND_TIMEOUT)
                    if not w:
                        raise OSError("send timed out")
                    try:   # non-blocking: a big frame goes out piece by piece, each piece bounded by SEND_TIMEOUT
                        view = view[self.conn.send(view, socket.MSG_DONTWAIT):]
                    except BlockingIOError:
                        continue
            except (OSError, ValueError) as exc:
                self.kill(str(exc)[:60])
                return

    def kill(self, why):
        with self.cv:
            if self.dead:
                return
            self.dead = True
            self.queue.clear()
            self.cv.notify_all()
        log(f"dropping a client: {why}")
        try:
            self.conn.shutdown(socket.SHUT_RDWR)    # its reader thread wakes up and detaches its views
        except OSError:
            pass

    def close(self):
        end = time.time() + 1.0          # let a last queued reply (e.g. to `shutdown`) go out, bounded
        while time.time() < end:
            with self.cv:
                if self.dead or not self.queue:
                    break
            time.sleep(0.01)
        with self.cv:
            self.dead = True
            self.cv.notify_all()
        try:
            self.conn.close()
        except OSError:
            pass


def _alive(path):
    probe = socket.socket(socket.AF_UNIX)
    try:
        probe.connect(path)
        return True
    except OSError:
        return False
    finally:
        probe.close()


def serve():
    path = sock_path()
    # One `serve` at a time per data dir (autostart and a connect, or two windows, can race): hold helper.lock for life.
    lock_fd = os.open(os.path.join(data_dir(), "helper.lock"), os.O_RDWR | os.O_CREAT | os.O_CLOEXEC, 0o600)
    try:
        fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("omo-helper: already running", file=sys.stderr)
        sys.exit(0)                      # autostart and a racing `connect` both end up with the one helper
    if _alive(path):
        print("omo-helper: already running", file=sys.stderr)
        sys.exit(0)
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass
    helper = Helper()                    # takes the host's data-dir lock: one helper per machine and data dir
    srv = socket.socket(socket.AF_UNIX)
    old = os.umask(0o177)
    try:
        srv.bind(path)                   # 0600: only this user (the one ssh logged in as) can talk to it
    finally:
        os.umask(old)
    srv.listen(16)
    mine = helper.sock_ino = os.stat(path).st_ino
    log(f"helper up pid {os.getpid()} kit {helper.kit or '-'} protocol {PROTOCOL}")

    def watchdog():
        # The desk folder was removed (Forget, a test clean-up) or another helper took the socket: stop, never linger.
        while True:
            time.sleep(10)
            try:
                gone = os.stat(path).st_ino != mine
            except OSError:
                gone = True
            if gone:
                helper.stop("socket removed")
    threading.Thread(target=watchdog, daemon=True).start()
    while True:
        conn, _ = srv.accept()
        c = Client(conn)
        with helper.lock:
            full = len(helper.clients) >= MAX_CLIENTS
            if not full:
                helper.clients.add(c)
        if full:
            try:
                conn.settimeout(2.0)
                conn.sendall((json.dumps({"id": 0, "ok": False, "error": f"omo-helper: {MAX_CLIENTS} Omo windows are already connected"}) + "\n").encode())
            except OSError:
                pass
            c.close()
            continue
        threading.Thread(target=helper.serve_client, args=(c,), daemon=True).start()


def spawn_helper():
    fd = os.open(os.path.join(data_dir(), LOG_NAME), os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
    try:
        subprocess.Popen([sys.executable, "-I", "-B", "-u", os.path.abspath(__file__), "serve"],
                         stdin=subprocess.DEVNULL, stdout=fd, stderr=fd, start_new_session=True, cwd=data_dir())
    finally:
        os.close(fd)


def start_via_autostart():
    """After replacing a helper: if the opt-in autostart is installed, let launchd / systemd start the new one, so it is
    still restarted after a crash. Best effort; `dial` starts it directly when this does nothing."""
    home = os.path.expanduser("~")
    if os.environ.get("OMO_DATA", "").rstrip("/") != os.path.join(home, ".omo-desk", "data-shared"):
        return False        # autostart only ever serves the shared desks
    try:
        if os.path.exists(os.path.join(home, "Library", "LaunchAgents", "space.omo.desk-helper.plist")):
            r = subprocess.run(["launchctl", "kickstart", f"gui/{os.getuid()}/space.omo.desk-helper"], timeout=5,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return r.returncode == 0
        if os.path.exists(os.path.join(home, ".config", "systemd", "user", "omo-desk-helper.service")):
            r = subprocess.run(["systemctl", "--user", "restart", "omo-desk-helper.service"], timeout=5,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return r.returncode == 0
    except (OSError, subprocess.SubprocessError):
        pass
    return False


def dial(start=True, wait=20.0):
    path = sock_path()
    end = time.time() + wait
    spawned = 0.0
    while True:
        s = socket.socket(socket.AF_UNIX)
        try:
            s.connect(path)
            return s
        except (FileNotFoundError, ConnectionRefusedError):
            s.close()
            if not start:
                return None
            if time.time() - spawned > 1.0:   # again every second: a start that lost a race (old host still exiting) retries
                spawn_helper()
                spawned = time.time()
            if time.time() > end:
                raise SystemExit("omo-helper: could not start the helper (see helper.log in the desk folder)")
            time.sleep(0.05)


def read_line(s, limit=MAX_LINE):
    buf = b""
    while b"\n" not in buf:
        chunk = s.recv(65536)
        if not chunk:
            return None, buf
        buf += chunk
        if len(buf) > limit:
            return None, b""
    line, rest = buf.split(b"\n", 1)
    return line, rest


def call(s, op, args=None, rest=b""):
    s.sendall((json.dumps({"id": 1, "op": op, "args": args or {}}) + "\n").encode())
    buf = rest
    while True:
        while b"\n" in buf:
            line, buf = buf.split(b"\n", 1)
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if isinstance(msg, dict) and msg.get("id") == 1:
                return msg
        chunk = s.recv(65536)
        if not chunk:
            return {"ok": False, "error": "helper closed the link"}
        buf += chunk


def wait_gone(path, seconds=10.0):
    """Wait until the old helper AND its host are gone: the socket answers no more and the host's data-dir lock is free."""
    end = time.time() + seconds
    lock = os.path.join(os.path.dirname(path), "spatial-host.lock")
    while time.time() < end:
        if not _alive(path):
            try:
                fd = os.open(lock, os.O_RDWR | os.O_CLOEXEC)
            except FileNotFoundError:
                return
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                fcntl.flock(fd, fcntl.LOCK_UN)
                return
            except BlockingIOError:
                pass
            finally:
                os.close(fd)
        time.sleep(0.05)


def connect():
    want = kit()
    for attempt in range(3):
        s = dial()
        line, rest = read_line(s)
        try:
            ready = json.loads(line) if line else None
        except ValueError:
            ready = None
        if not isinstance(ready, dict) or not ready.get("ok"):
            err = (ready or {}).get("error") if isinstance(ready, dict) else ""
            print(err or "omo-helper: the helper did not say ready", file=sys.stderr)
            sys.exit(EXIT_FULL if err else 3)
        info = (ready.get("result") or {}).get("helper") or {}
        have = str(info.get("kit") or "")
        if not want or (have == want and info.get("protocol") == PROTOCOL):
            break
        if int(info.get("otherClients") or 0) == 0 and attempt < 2:
            # Nobody else uses the old helper: replace it with this version. Desks keep running in tmux.
            call(s, "helper_stop", rest=rest)
            s.close()
            wait_gone(sock_path())
            log(f"replaced helper kit {have or '-'} with {want}")
            if start_via_autostart():
                time.sleep(1.5)     # launchd / systemd start it (so it stays supervised); dial starts one only if they did not
            continue
        print(f"omo-helper: version: this machine's desk helper runs Omo kit {have or 'unknown'} "
              f"(protocol {info.get('protocol')}) for {info.get('otherClients')} other Omo window(s); "
              f"this Omo is kit {want} (protocol {PROTOCOL})", file=sys.stderr)
        sys.exit(EXIT_VERSION)
    sys.stdout.buffer.write(line + b"\n" + rest)
    sys.stdout.buffer.flush()

    def up():
        try:
            for chunk in iter(lambda: sys.stdin.buffer.read1(65536), b""):
                s.sendall(chunk)
        except OSError:
            pass
        try:
            s.shutdown(socket.SHUT_WR)
        except OSError:
            pass
    threading.Thread(target=up, daemon=True).start()
    out = sys.stdout.buffer
    try:
        while True:
            chunk = s.recv(65536)
            if not chunk:
                break
            out.write(chunk)
            out.flush()
    except (OSError, BrokenPipeError):
        pass


def list_desks():
    s = dial(start=False)
    base = {"machine": socket.gethostname(), "protocol": PROTOCOL}
    if s is None:
        print(json.dumps({**base, "helper": False, "desks": []}))
        return
    line, rest = read_line(s)
    try:
        ready = json.loads(line) if line else {}
    except ValueError:
        ready = {}
    info = ((ready or {}).get("result") or {}).get("helper") or {}
    ws = call(s, "ws_list", rest=rest).get("result") or []
    s.close()
    desks = [{"workspaceId": w.get("id"), "name": w.get("name"), "state": w.get("state"),
              "stations": w.get("stations"),
              "tabs": [{"id": t.get("id"), "name": t.get("name"), "kind": t.get("kind"), "state": t.get("state"),
                        "busy": bool(t.get("busy"))} for t in w.get("tabs", [])]} for w in ws if isinstance(w, dict)]
    print(json.dumps({**base, "helper": True, "kit": info.get("kit", ""), "upSeconds": info.get("upSeconds", 0),
                      "clients": info.get("otherClients", 0), "desks": desks}))


def stop():
    s = dial(start=False)
    if s is not None:
        line, rest = read_line(s)
        call(s, "helper_stop", rest=rest)
        s.close()
        wait_gone(sock_path())


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    {"serve": serve, "connect": connect, "list": list_desks, "stop": stop}.get(
        cmd, lambda: sys.exit("usage: omo_helper.py serve|connect|list|stop"))()
