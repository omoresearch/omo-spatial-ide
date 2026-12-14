"""r5 (persona p1): track the last line a person submitted in a desk shell tab.

Keystrokes arrive as raw terminal input: printable text, backspace (\\x7f / \\x08), Ctrl-U (\\x15, kill
line), Enter (\\r or \\n) and escape sequences (arrows, function keys). Only printable text edits the
line; an escape sequence is skipped whole so its bytes never become part of the "command". The host
keeps the last submitted non-empty line per shell tab (bounded), so after a restart the desk can
offer a one-click re-run instead of the person retyping every loop.
"""
from __future__ import annotations

MAX_LINE = 512


class DeskCommandTracker:
    def __init__(self) -> None:
        self._line: list[str] = []

    def feed(self, data: str) -> list[str]:
        """Consume raw input; return the lines it submits (Enter), in order."""
        submitted: list[str] = []
        i = 0
        while i < len(data):
            ch = data[i]
            if ch == "\x1b":  # escape sequence: skip CSI/SS2/SS3 forms whole
                i += 1
                if i < len(data) and data[i] == "[":
                    i += 1
                    while i < len(data) and not ("@" <= data[i] <= "~"):
                        i += 1
                    i += 1
                elif i < len(data) and data[i] in "OP":
                    i += 2
                continue
            if ch in ("\r", "\n"):
                line = "".join(self._line).strip()
                self._line = []
                if line:
                    submitted.append(line[:MAX_LINE])
            elif ch in ("\x7f", "\x08"):
                if self._line:
                    self._line.pop()
            elif ch == "\x15" or ch == "\x03":  # Ctrl-U kills the line; Ctrl-C discards it in the shell too
                self._line = []
            elif ch == "\x01":  # Ctrl-A: home (line content unchanged)
                pass
            elif ch == "\x05":  # Ctrl-E: end (line content unchanged)
                pass
            elif ord(ch) >= 0x20 and ch != "\x7f":
                if len(self._line) < MAX_LINE:
                    self._line.append(ch)
            i += 1
        return submitted
