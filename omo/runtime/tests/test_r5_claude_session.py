"""r5 (persona s1): desk Claude revive printed the scary "Error: Session ID ... is already in use" line
before resuming. When the tab's conversation file already exists under the Claude config dir, the wrapper
must go straight to --resume and never make the doomed --session-id attempt."""
from __future__ import annotations

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "runtime" / "claude_session.sh"
SID = "69f2c794-1e64-53b7-8928-0995ddb259b8"

FAKE = r'''#!/usr/bin/env python3
import os, sys
log = os.environ["FAKE_LOG"]
with open(log, "a") as fh:
    fh.write(" ".join(sys.argv[1:]) + "\n")
args = sys.argv[1:]
if "--session-id" in args:
    print("Error: Session ID %s is already in use." % args[args.index("--session-id") + 1], file=sys.stderr, flush=True)
    sys.exit(1)
print("OK " + " ".join(args), flush=True)
'''


class ClaudeSessionPrecheckTest(unittest.TestCase):
    def run_wrapper(self, mode, with_session_file):
        with tempfile.TemporaryDirectory() as td:
            home = Path(td) / "home"; cfg = Path(td) / "cfg"
            proj = cfg / "projects" / "-tmp-proj"
            proj.mkdir(parents=True)
            if with_session_file:
                (proj / f"{SID}.jsonl").write_text("{}\n")
            fake = Path(td) / "claude"; fake.write_text(FAKE); fake.chmod(0o755)
            log = Path(td) / "log"
            env = {**os.environ, "HOME": str(home), "CLAUDE_CONFIG_DIR": str(cfg),
                   "OMO_CLAUDE_REAL_BIN": str(fake), "FAKE_LOG": str(log)}
            p = subprocess.run(["bash", str(SCRIPT), mode, SID], capture_output=True, text=True, env=env, timeout=30)
            calls = log.read_text() if log.exists() else ""
            return p, calls

    def test_existing_conversation_resumes_without_the_error_line(self):
        p, calls = self.run_wrapper("--session-id", True)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertNotIn("already in use", p.stdout + p.stderr)
        self.assertNotIn("--session-id", calls, "no doomed first attempt")
        self.assertIn("--resume " + SID, calls)

    def test_new_conversation_starts_with_session_id(self):
        p, calls = self.run_wrapper("--session-id", False)
        # The fake refuses --session-id (as a pre-existing id would) only when the id is taken; here the
        # wrapper must try --session-id first (and only fall back after a fast refusal).
        self.assertIn("--session-id " + SID, calls.splitlines()[0])


if __name__ == "__main__":
    unittest.main()
