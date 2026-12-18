# Machine terminals: a better way (Kaviru, 18 Dec 2026)

## How it works today
Every desk's terminal is a tmux session on the **same machine as the IDE**. The IDE backend starts one
Python process (`runtime/omo_spatial_host.py`) and talks to it over **one JSON-lines stdin/stdout pipe**
(`open`, `attach`, `poll`, `input`, ...). tmux keeps the shells alive across IDE restarts. On a Mac this
needs Python 3.11+ (macOS ships 3.9, so today that means Homebrew) and tmux (bundled in the app since v0.13).

Because the host already sits behind a plain pipe, **ssh can carry the pipe to any machine**
without changing a single op. That is the key fact behind the recommendation.

## The four options

| | What it is | Effort | Risk | Cost | Fits "only the world and agents" |
|---|---|---|---|---|---|
| **a. Local, no setup** | Bundle a standalone Python (python-build-standalone, ~63 MB unpacked on x64) next to the bundled tmux; no Homebrew; clear first-run errors | S (2-3 days) | Low | Free | Needed anyway: the "this Mac" desk |
| **b. SSH desks** | A desk = a machine. The IDE runs the same host on the other machine through `ssh -T <alias>`. Keys stay in ssh-agent / macOS Keychain; Omo never sees them | M (1-2 weeks to product) | Medium: first-time install on the box, link drops | Free | Good: a desk can sit on your PC, a server, a VM |
| **c. Cloud dev box per room** | A container/VM per project that teammates share | L (3-6 weeks) | High: auth, isolation, billing, abuse | **Costs money** (Codespaces/Fly/Hetzner per hour or month). Only free on a machine you already own | Strong for teams, but it is option b plus someone else's machine |
| **d. Agent daemon per machine** | A long-running `omo-desk` service on each machine; the IDE connects over Tailscale/WebSocket; machines show up by themselves | L (3-4 weeks) | Medium-high: a new always-on listener, its own auth and updates | Free | Strongest end state: the IDE just lists "your machines" |

## Recommendation
**Do a, then b, and grow b into d.** Do not build c now.

1. **a first (days):** ship Python inside the app like tmux already is, so a Mac works with no Homebrew.
   The spike proved the parts on the Intel MacBook: the bundled tmux 3.7c and a standalone CPython 3.12
   run the unchanged host (`"ready":true`); the system Python 3.9 fails at import.
2. **b next (the spike below):** "Add a machine" = pick an ssh alias. The IDE copies a small desk kit
   (runtime + Python + tmux, ~70 MB, once, checksummed) and starts the host over ssh. Nothing listens on the
   network, so there is nothing new to secure; Tailscale SSH gives the auth.
3. **d later, built on b:** the daemon is the same host started by launchd/systemd instead of by ssh, with
   the IDE attaching over the tailnet. Same ops, same frames, same tests. Build it only when people keep many
   machines connected all day.
4. **c only as a b-target:** a cloud box is just another ssh machine. Hosted boxes later are a spend
   decision for Kaviru and Harry, not an architecture change.

## Spike (branch `omo/remote-desk-spike`)
- `extension/src/node/remote-desk.ts`: `RemoteRuntimeHost` = the existing `RuntimeHost` with one change:
  the host process starts through `ssh -T -o BatchMode=yes -- <target> '<quoted command>'`. The target is
  validated (no options, no shell characters), every remote path is quoted, only `PATH/HOME/USER/SSH_AUTH_SOCK`
  reach ssh, and ssh never prompts.
- `runtime-host.ts`: `spawnHost` split into `launchChild()` + `awaitReady()` so a subclass can swap the start.
  No behaviour change for local desks.
- `extension/test/remote-desk.test.cjs`: target/argv checks, a real-host run behind a fixture `ssh`, and a
  live run against a real second machine (`OMO_REMOTE_DESK_TARGET`, `OMO_REMOTE_DESK_ROOT`).

### Measured (this PC -> Intel MacBook over Tailscale SSH)
- Live test 3/3 green: open desk, attach, type `echo <marker>; uname -s`; the marker and `Darwin` come back on
  the desk screen. Connect + open + first echo: 1.4-1.7 s.
- Keystroke to echo on the remote screen: p50 19 ms, p95 79 ms (20 keys).

### Not done in the spike
- No UI yet: a desk cannot be pointed at a machine from the world (next step: a "Machine" field in station
  setup, saved per desk, default "This Mac").
- No kit installer: the desk kit was copied by hand (`runtime/`, `python/`, `bin/tmux`).
- Reconnect after a link drop relies on the existing restart-on-next-request; not tested with a pulled cable.
- Arm64 desk kit, Linux remote boxes, and agents (Claude/Hermes) on a remote desk are untested.
