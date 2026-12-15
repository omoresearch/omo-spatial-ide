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
        t.feed("pig")
        self.assertEqual(t.feed("\x7fng example.com\r"), ["ping example.com"])

    def test_ctrl_u_cleared_line_is_not_the_command(self):
        t = DeskCommandTracker()
        out = []
        out += t.feed("rm -rf /")
        out += t.feed("\x15")
        out += t.feed("ls -la\r")
        self.assertEqual(out, ["ls -la"])

    def test_escape_sequences_are_ignored_not_typed(self):
        t = DeskCommandTracker()
        out = t.feed("\x1b[A")  # up arrow: history recall — the line is no longer certain (r5 review B3)
        out += t.feed("make test\r")
        self.assertEqual(out, [], "a line recalled/edited with arrows is never recorded as the last command")

    def test_tab_completion_and_alt_edits_are_not_recorded(self):
        t = DeskCommandTracker()
        self.assertEqual(t.feed("mak\t te\t\r"), [])
        t2 = DeskCommandTracker()
        self.assertEqual(t2.feed("make\x1bb test\r"), [], "Alt+b moves the cursor: reconstructed line would be wrong")

    def test_clean_lines_after_a_dirty_one_record_again(self):
        t = DeskCommandTracker()
        self.assertEqual(t.feed("pig\t\r"), [])
        self.assertEqual(t.feed("echo ok\r"), ["echo ok"])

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
