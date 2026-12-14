"""r5 (persona p1): the host tracks the last line a person submitted in each desk shell tab, so one click
can re-run it after a restart. Escape sequences and control keys never become the "command"."""
from __future__ import annotations

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "runtime"))

from desk_commands import DeskCommandTracker  # noqa: E402


class DeskCommandTrackerTest(unittest.TestCase):
    def test_plain_line_is_submitted_on_enter(self):
        t = DeskCommandTracker()
        self.assertEqual(t.feed("top -o %CPU\r"), ["top -o %CPU"])

    def test_partial_typing_submits_nothing(self):
        t = DeskCommandTracker()
        self.assertEqual(t.feed("ping -c "), [])

    def test_backspace_edits_the_line(self):
        t = DeskCommandTracker()
        t.feed("pmig")
        self.assertEqual(t.feed("\x7f\x7fng example.com\r"), ["ping example.com"])

    def test_ctrl_u_cleared_line_is_not_the_command(self):
        t = DeskCommandTracker()
        out = []
        out += t.feed("rm -rf /")
        out += t.feed("\x15")
        out += t.feed("ls -la\r")
        self.assertEqual(out, ["ls -la"])

    def test_escape_sequences_are_ignored_not_typed(self):
        t = DeskCommandTracker()
        out = t.feed("\x1b[A")  # up arrow: no text
        out += t.feed("\x1b[Bmake test\r")
        self.assertEqual(out, ["make test"])

    def test_empty_enter_and_whitespace_submit_nothing(self):
        t = DeskCommandTracker()
        self.assertEqual(t.feed("\r"), [])
        self.assertEqual(t.feed("   \r"), [])

    def test_paste_multiline_submits_each_line_last_wins_for_caller(self):
        t = DeskCommandTracker()
        self.assertEqual(t.feed("echo one\recho two\r"), ["echo one", "echo two"])

    def test_long_line_is_bounded(self):
        t = DeskCommandTracker()
        out = t.feed("x" * 5000 + "\r")
        self.assertEqual(len(out[0]), 512)


if __name__ == "__main__":
    unittest.main()
