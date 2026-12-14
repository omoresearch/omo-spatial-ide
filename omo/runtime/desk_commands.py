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
        self._dirty = False  # r5 review B3: Tab/arrow/Alt/cursor edits make the reconstructed line unreliable

    def feed(self, data: str) -> list[str]:
        """Consume raw input; return the lines it submits (Enter), in order."""
        submitted: list[str] = []
        i = 0
        while i < len(data):
            ch = data[i]
            if ch == "\x1b":  # escape sequence (arrows, Alt+key): skip whole; the line is no longer certain
                self._dirty = True
                i += 1
                if i < len(data) and data[i] == "[":
                    i += 1
                    while i < len(data) and not ("@" <= data[i] <= "~"):
                        i += 1
                    i += 1
                elif i < len(data) and data[i] in "OP":
                    i += 2
                elif i < len(data):
                    i += 1  # Alt+<char>: the char is a readline command, not typed text
                continue
            if ch in ("\r", "\n"):
                line = "".join(self._line).strip()
                dirty, self._dirty = self._dirty, False
                self._line = []
                if line and not dirty:
                    submitted.append(line[:MAX_LINE])
            elif ch == "\t":
                self._dirty = True  # completion changed the line in ways keystrokes cannot reconstruct
            elif ch in ("\x7f", "\x08"):
                if self._line:
                    self._line.pop()
            elif ch == "\x15" or ch == "\x03":  # Ctrl-U kills the line; Ctrl-C discards it in the shell too
                self._line = []
                self._dirty = False
            elif ch in ("\x01", "\x05", "\x02", "\x06", "\x17", "\x0b", "\x0e", "\x10"):
                # Ctrl-A/E/B/F/W/K/N/P: cursor moves / word edits — the reconstructed line can differ
                # from what the shell ran. Backspace and Ctrl-U above stay exact.
                self._dirty = True
            elif ord(ch) >= 0x20 and ch != "\x7f":
                if len(self._line) < MAX_LINE:
                    self._line.append(ch)
            i += 1
        return submitted
