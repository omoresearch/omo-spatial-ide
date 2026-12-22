# Desks that follow you, v1 (Kaviru's go, 22 Dec 2026)

Branch `omo/followyou-v1`, stacked on `omo/look4` (5a6e230b: look3 + stutter + SSH desks + glass). Draft PR, no merge.
Spike before this: `omo/followyou-spike` (FOLLOW-YOU spike report, 21 Dec).

## What it does
- **One desk helper per machine** (`runtime/omo_helper.py`, shipped in the app kit, copied to the other machine with the
  desk runtime). It owns that machine's desks for every Omo window. A sleeping laptop's half-open ssh link no longer
  locks the desks for everyone else (before: refused for ~3.5 min on this PC, up to 2 h on a box with no keep-alive).
- **Shared desks**: every SSH desk now goes through the helper. Desks on a machine live in `~/.omo-desk/data-shared`
  (tmux socket `omo-desk-shared`), so the PC and the Mac see the SAME desks on a third machine.
- **Your machines** (desk switcher button, Cmd+K "Your machines", and the top of the desk console's machine panel):
  This computer, then each saved machine with a dot and a plain state: awake (+ round trip), asleep (answered before,
  not now: "asleep, lid closed or offline. Desks on it are paused while it sleeps."), offline (never answered), or
  needs a fix. Under each awake machine: its shared desks, running/busy tabs, and **Use here** (points this desk at that
  desk). One ssh per machine, all at once, 10 s bound. Listing never starts anything.
- **Where a desk runs**: the desk switcher button says "· on <machine>". The status line says "· on <machine>"; when the
  link drops it says "Not reaching <machine>: asleep, lid closed or offline. Reconnecting…".
- **Version check**: the IDE sends its runtime hash. The helper says its hash and protocol in the ready line. If they
  differ and no other window uses the helper, it is replaced at once (desks keep running). If another window still uses
  it, the desk falls back to this computer with one line: "<machine> is running desks for a different Omo version, still
  used by N other Omo window(s). Update Omo on that computer (or close it there), then click the desk again. Nothing was
  stopped." Your machines flags it too.
- **Opt-in autostart** ("Keep desks ready after a restart of <machine>", off by default, per machine): a launchd agent
  on a Mac (`space.omo.desk-helper`, RunAtLoad, restart on crash after 30 s), a systemd user unit on Linux
  (`omo-desk-helper.service`, Restart=on-failure, KillMode=process). Never sudo. On Linux without loginctl linger
  it says that it starts at login, and gives the one command to start it at boot. Off removes the files. Desks keep running.
- Helper hardening: version in the ready line, max 32 clients, 1 MB rotating `helper.log` (events only, never typed text
  or screens), 0600 socket, removes only its own socket, exits when its socket is removed, host dies with it (no orphan).

- Review fixes: each window has its own bounded reply queue + writer, so one window that stops reading (asleep mid-frame)
  is dropped instead of freezing the others; one `serve` per data dir (flock), so autostart and a window cannot race;
  replacing an old helper waits for its host's lock and re-dials; "another window" counts only windows past their
  handshake; Forget never ends shared desks (only this window's link); autostart reports "failed: <why>" and leaves
  nothing when launchd/systemd refuse (e.g. no GUI login / no user bus over ssh); "asleep" only for a machine seen in the
  last week; a replaced helper is started through launchd/systemd when autostart is on.

**Existing SSH desks (from look4)**: they lived in `~/.omo-desk/data-<this IDE's id>` with their own tmux. v1 does not
move them: their shells keep running there, and Your machines says how many such folders it found, with how to end
them (`tmux -L omo-desk-<id> kill-server`). New desks open in the shared folder. Only the PC↔Mac test desks used that
path so far.

Not in v1: Tailscale auto-discovery (machines are still added by ssh alias), presence/multi-user, desk migration.

## Tested for real

| Test | Result |
|---|---|
| PC → Intel Mac, 2 windows, window A's ssh frozen (lid closed, link half-open) | B opened the SAME desk in **688 ms**, saw the loop go on (tick 3 → 8). A woke and continued (first frame **97 ms**, tick 14). |
| Mac → PC, same | B opened in **654 ms** (tick 3 → 8). A woke, first frame **44 ms**. |
| Mac → PC, A asleep **5 min** (past this PC's sshd keep-alive, ~3.5 min) | B opened in 365 ms. The desk kept running on the PC the whole time (tick 8 → **621**). A's link was gone on wake; it re-opened the same desk and had frames in 8.0 s (8 s of that is the test's wait on the dead view). |
| Helper down (kill -9 on the other machine) | Host exits with it, desk keeps running, next open starts a fresh helper: **1.25 s** (PC→Mac), **0.85 s** / 0.53 s (Mac→PC). Same desk, loop still counting. |
| Your machines | one ssh: **419 ms** (PC→Mac), **217-301 ms** (Mac→PC); lists the desk as busy, clients 1. |
| Version skew (fixture) | idle old helper replaced; busy old helper refused with the line above and left running. |
| Autostart on the Intel Mac (real launchd) | on in 373 ms, helper up 0.8 s later; after kill -9, launchd restarted it in 30.3 s; turning off left a running desk running (tick 7 → 11); files removed. |
| Autostart on this PC (real systemd --user, linger on) | on in 1.2 s, helper up 1.7 s; restart after crash 30.4 s; off: desk kept running (14 → 20), unit removed. |

Not tested for real: a true **lid close / pmset sleep** of the Intel Mac. The Mac has no sudo for `pmset sleepnow`
(error 0xe00002e2) and is held awake by `caffeinate` + SleepDisabled. "Asleep" was SIGSTOP of the IDE's ssh (the same
half-open link a real sleep leaves). A real lid close needs a person at a Mac (Kaviru's MacBook): open a desk on the PC,
close the lid for 5 min, open it again.

## What a lid close does (honest)
- **Mac laptop (desks on the Mac itself)**: everything on the Mac stops while it sleeps (spike: a loop went from tick 6
  to 7 across 60 s). Nothing is lost, nothing progresses; agents' API calls time out. On AC power with the lid closed
  and no external display, macOS sleeps too. Other windows see "asleep" in Your machines. macOS cannot run desks with
  the lid closed unless it is in clamshell mode (power + external display) or sleep is disabled.
- **This PC (always-on Linux, lid/idle sleep set to ignore, sleep.target masked)**: it does not sleep, so desks on it
  keep running whatever the laptops do. That is the setup "follow-you" needs.
- **A helper machine (any always-on box with the helper)**: desks keep running. A laptop that sleeps while connected
  holds nothing: the other windows open the same desk at once (measured above), and when the laptop wakes it reconnects
  (same link within sshd's keep-alive, otherwise a fresh link, about 1 s).

## Suites
See the PR body for the final counts on the final commit.
