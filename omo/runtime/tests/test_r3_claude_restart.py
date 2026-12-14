"""r3 quit reason 2 (persona A): a desk's Claude Code tab must get its conversation back after an app restart.

Real host + private tmux. The fake `claude` behaves like Claude Code 2.1 when the tab's conversation is kept
under a config dir the host cannot see (a CLAUDE_CONFIG_DIR set inside a claude wrapper, as in the persona
kit): `--session-id <id>` exits at once with "Session ID <id> is already in use", and `--resume <id>` opens
the conversation. Before r3 the revived tab died with that error ("Claude lost on restart").
"""
from __future__ import annotations

import json
import os
import sys
import time
import unittest
from pathlib import Path

try:
    from runtime.tests.test_owned_interactive_real_tmux import HostHarness, PYTHON, text_of
except ImportError:  # run from runtime/tests (discover -s runtime/tests)
    from test_owned_interactive_real_tmux import HostHarness, PYTHON, text_of

CLAUDE_LIKE = r'''#!{python}
import json, os, sys, time
LOG = {log!r}
KNOWN = {known!r}
args = sys.argv[1:]
with open(LOG, "a", encoding="utf-8") as fh:
    fh.write(json.dumps({{"event": "start", "name": "claude", "argv": args, "pid": os.getpid(), "t": time.time()}}) + "\n")
if "--session-id" in args and args[args.index("--session-id") + 1] in KNOWN:
    print("Error: Session ID %s is already in use." % args[args.index("--session-id") + 1], file=sys.stderr, flush=True)
    sys.exit(1)
if "--resume" in args and args[args.index("--resume") + 1] not in KNOWN:
    print("No conversation found with session ID: %s" % args[args.index("--resume") + 1], flush=True)
    sys.exit(1)
sid = args[args.index("--resume") + 1] if "--resume" in args else args[args.index("--session-id") + 1] if "--session-id" in args else "-"
print("CLAUDE-LIKE mode=%s sid=%s history=%s" % ("resume" if "--resume" in args else "new", sid, "yes" if "--resume" in args else "no"), flush=True)
for raw in sys.stdin:
    if raw.strip() == "/exit":
        break
'''


class ClaudeRestartTests(unittest.TestCase):
    def setUp(self):
        self.h = HostHarness(self)
        self.addCleanup(self.h.cleanup)

    def install_claude(self, known):
        path = self.h.bin / "claude"
        path.write_text(CLAUDE_LIKE.format(python=PYTHON, log=str(self.h.log), known=list(known)), encoding="utf-8")
        path.chmod(0o755)

    def starts(self):
        return [e for e in self.h.events() if e.get("event") == "start" and e.get("name") == "claude"]

    def wait_text(self, view, needle, timeout=15):
        return self.h.poll(view["viewId"], lambda f: needle in text_of(f), timeout=timeout, what=needle)

    def test_revive_after_restart_resumes_a_conversation_kept_elsewhere(self):
        self.h.start()
        ws = self.h.request("open", {"stationId": "ix-desk", "projectUri": self.h.project.as_uri(), "projectDir": str(self.h.project), "name": "IX", "profile": "default"})
        desc = self.h.request("tab_new", {"workspaceId": ws["id"], "kind": "claude", "confirmedStart": True})
        tab = desc["tabs"][-1]
        sid = f"omo:{ws['id']}:{tab['id']}"
        import uuid
        sid = str(uuid.uuid5(uuid.NAMESPACE_URL, sid))
        # The conversation exists, but not under the host's CLAUDE_CONFIG_DIR (no projects/*/<sid>.jsonl there).
        self.install_claude([sid])
        self.h.stop()
        self.assertEqual(self.h.tmux("kill-server").returncode, 0)   # app restart: the tmux server is gone
        self.h.start()
        state = next(t for t in self.h.request("get", {"workspaceId": ws["id"]})["tabs"] if t["id"] == tab["id"])
        self.assertEqual(state["state"], "interrupted")
        self.h.request("tab_revive", {"workspaceId": ws["id"], "tabId": tab["id"], "confirmedStart": True})
        view = self.h.request("attach", {"workspaceId": ws["id"], "tabId": tab["id"], "cols": 160, "rows": 40})
        frame = self.wait_text(view, f"CLAUDE-LIKE mode=resume sid={sid} history=yes")
        self.assertNotIn("already in use", text_of(frame).split("resuming it")[-1])
        modes = [s["argv"] for s in self.starts()]
        self.assertTrue(any("--resume" in a and sid in a for a in modes), modes)

    def test_new_tab_still_starts_a_new_conversation_when_none_exists(self):
        self.install_claude([])
        self.h.start()
        ws = self.h.request("open", {"stationId": "ix-desk", "projectUri": self.h.project.as_uri(), "projectDir": str(self.h.project), "name": "IX", "profile": "default"})
        desc = self.h.request("tab_new", {"workspaceId": ws["id"], "kind": "claude", "confirmedStart": True})
        tab = desc["tabs"][-1]
        view = self.h.request("attach", {"workspaceId": ws["id"], "tabId": tab["id"], "cols": 160, "rows": 40})
        self.wait_text(view, "CLAUDE-LIKE mode=new")
        self.assertEqual(len(self.starts()), 1, "one start, no fallback when the first guess works")


    def test_owned_resume_wraps_claude_in_the_session_fallback(self):
        from runtime import owned_agent_exec as oe
        exe = self.h.bin / "claude"; exe.write_text("#!/bin/sh\n"); exe.chmod(0o755)
        cmd = oe.build_argv("claude", str(exe), "sid-1", str(self.h.home / ".claude"), str(self.h.root / "s.json"))
        wrapped = oe.with_session_fallback(cmd, "claude", "sid-1")
        self.assertEqual(wrapped, [str(oe.SESSION_WRAPPER), "--session-id", "sid-1", "--settings", str(self.h.root / "s.json")])
        self.assertEqual(os.environ.get("OMO_CLAUDE_REAL_BIN"), str(exe))
        self.assertEqual(oe.with_session_fallback([str(exe)], "codex", ""), [str(exe)])

    def test_wrapper_falls_back_only_on_a_fast_failure(self):
        import subprocess
        self.install_claude(["known-id"])
        env = {"PATH": "/usr/bin:/bin", "OMO_CLAUDE_REAL_BIN": str(self.h.bin / "claude"), "OMO_CLAUDE_FALLBACK_SECONDS": "8"}
        wrapper = str(Path(__file__).resolve().parents[1] / "claude_session.sh")
        out = subprocess.run([wrapper, "--session-id", "known-id"], env=env, input="/exit\n", capture_output=True, text=True, timeout=20)
        self.assertIn("mode=resume sid=known-id", out.stdout)
        out = subprocess.run([wrapper, "--resume", "fresh-id"], env=env, input="/exit\n", capture_output=True, text=True, timeout=20)
        self.assertIn("mode=new sid=fresh-id", out.stdout)
        # review r3: a Ctrl-C / signal death inside the window is never re-run
        sig = self.h.bin / "claude-sig"; sig.write_text("#!/bin/sh\necho START-$*; kill -INT $$; sleep 1\nexit 130\n"); sig.chmod(0o755)
        out = subprocess.run([wrapper, "--session-id", "x"], env={**env, "OMO_CLAUDE_REAL_BIN": str(sig)}, capture_output=True, text=True, timeout=20)
        self.assertEqual(out.stdout.count("START-"), 1, out.stdout)
        env["OMO_CLAUDE_FALLBACK_SECONDS"] = "0"   # a long session that ends with an error is never re-run
        out = subprocess.run([wrapper, "--session-id", "known-id"], env=env, input="/exit\n", capture_output=True, text=True, timeout=20)
        self.assertNotIn("CLAUDE-LIKE", out.stdout)
        self.assertEqual(out.returncode, 1)

    def test_wrapper_starts_a_new_conversation_in_manual_mode(self):
        """Kaviru's pick ("manual"): a desk's Claude asks before edits. Only a NEW conversation gets the mode;
        a resumed one keeps its own; the person's own permissions.defaultMode wins."""
        import subprocess
        self.install_claude(["known-id"])
        cfg = self.h.root / "cfg-manual"; cfg.mkdir()
        env = {"PATH": "/usr/bin:/bin", "OMO_CLAUDE_REAL_BIN": str(self.h.bin / "claude"), "OMO_CLAUDE_FALLBACK_SECONDS": "8",
               "CLAUDE_CONFIG_DIR": str(cfg), "HOME": str(self.h.root)}
        wrapper = str(Path(__file__).resolve().parents[1] / "claude_session.sh")
        def argv_of(*args, extra_env=None):
            before = len(self.starts())
            subprocess.run([wrapper, *args], env={**env, **(extra_env or {})}, input="/exit\n", capture_output=True, text=True, timeout=20)
            return [s["argv"] for s in self.starts()[before:]]
        self.assertEqual(argv_of("--session-id", "fresh-id"), [["--permission-mode", "manual", "--session-id", "fresh-id"]])
        self.assertEqual(argv_of("--resume", "known-id"), [["--resume", "known-id"]], "a resumed conversation keeps its mode")
        # a --resume guess that falls back to a new conversation starts that one in manual mode
        self.assertEqual(argv_of("--resume", "new-id"), [["--resume", "new-id"], ["--permission-mode", "manual", "--session-id", "new-id"]])
        # a --session-id guess that falls back to resume: the resume carries no mode
        self.assertEqual(argv_of("--session-id", "known-id"), [["--permission-mode", "manual", "--session-id", "known-id"], ["--resume", "known-id"]])
        (cfg / "settings.json").write_text(json.dumps({"permissions": {"defaultMode": "acceptEdits"}}))
        self.assertEqual(argv_of("--session-id", "fresh-2"), [["--session-id", "fresh-2"]], "their own default wins")
        (cfg / "settings.json").write_text("{ not json")
        self.assertEqual(argv_of("--session-id", "fresh-3"), [["--permission-mode", "manual", "--session-id", "fresh-3"]])


if __name__ == "__main__":
    unittest.main()
