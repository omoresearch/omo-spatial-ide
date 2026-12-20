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
  live run against a real second machine (`OMO_REMOTE_DESK_TARGET`).

### Measured (this PC -> Intel MacBook over Tailscale SSH)
- Live test 3/3 green: open desk, attach, type `echo <marker>; uname -s`; the marker and `Darwin` come back on
  the desk screen. Connect + open + first echo: 1.4-1.7 s.
- Keystroke to echo on the remote screen: p50 19 ms, p95 79 ms (20 keys).

### Not done in the spike (all closed by "SSH desks" below except the arm64 kit)
- No UI, no kit installer, reconnect untested, agents on a remote desk untested.

## SSH desks (product, Kaviru's go "3", 21 Dec 2026, branch `omo/ssh-desks` on look3)

**How a person uses it.** Click a desk, open the console strip, press the machine button ("This computer").
Type an SSH alias or `user@host`, press **Test connection**, then **Save and use for this desk**. The desk
re-opens on that machine. Its monitor, typing, resize, tabs and agent tabs work as on a local desk. Pick
"This computer" to go back. Tabs on the other machine keep running in its tmux.

**Keys.** Omo uses your own SSH: `ssh -T -o BatchMode=yes`. The key comes from ssh-agent; on a Mac, run
`ssh-add --apple-use-keychain ~/.ssh/id_ed25519` once and the Keychain supplies it after that. Omo never asks
for, reads, stores or forwards a password or key. `machines.json` (0600, in the IDE data dir) holds only
`{id, label, target}` and which desk uses which machine. A new machine's host key is accepted the first time
(`StrictHostKeyChecking=accept-new`); a CHANGED host key is refused.

**What the other machine needs.** tmux, Python 3.11+ and bash, found on its login PATH or in
`~/.omo-desk/bin/tmux` and `~/.omo-desk/python/bin/python3`. A Mac without Homebrew can use the same static tmux
and standalone CPython the app bundles; copy them there. The IDE copies the runtime scripts (~1 MB) to
`~/.omo-desk/runtime-<hash>` once per runtime version, atomically. Each IDE gets its own tmux socket
(`omo-desk-<ide id>`) and data folder there. Nothing listens on the network.

**Kind failures (one line each, then a local desk).**
| What happened | Message (example) |
|---|---|
| Name not found | Can't find studio. Check the name, or that Tailscale (or your VPN) is on. |
| Key refused | Studio refused your SSH key. Load it into the agent (Mac: ssh-add --apple-use-keychain ...) ... |
| Not answering | Studio is not answering on SSH. Is it awake and online, with Remote Login (SSH) turned on? |
| Host key changed | Studio's identity changed since you last connected, so Omo stopped. ... |
| No tmux / old Python / no bash | Intel Mac (macOS x86_64) has no tmux. Install it there (brew install tmux), or put a tmux binary in ~/.omo-desk/bin/tmux. |
The desk opens on this computer with "... This desk runs on this computer for now." A machine that just
failed is not retried for 15 s, so it never stalls every click. Every ssh call has a hard deadline (probe 15 s).

**Code.** `extension/src/node/remote-desk.ts` (probe, classify, upload, `RemoteRuntimeHost`, `DeskMachineStore`,
`DeskRouter`), routing in `omo-runtime-service.ts` (each workspace/view goes to the host that opened it; local is
the default), the machine panel in `runtime-console-strip.tsx`, controller methods in
`runtime-console-controller.ts`. Hermes turn-lease checks for a remote desk run on that machine (its own guarded
launcher), not against this computer's profiles.

**Measured (real machines, `scripts/ssh-desk-measure.cjs` and the live test, 3 runs each).** See the PR body and
`evidence/ssh-desks/*.json`.

**Not done.** No in-app installer for tmux/Python on the other machine (the message says how). Windows hosts
untested. Machines are per IDE install, not shared through rooms. Remote tabs are not listed on the workspace
board (it lists this computer's workspaces).
