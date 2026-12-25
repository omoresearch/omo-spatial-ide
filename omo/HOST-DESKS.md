# Host desks

In a shared room, a desk runs on the room's host computer, in the folder of the area it stands in.

## Rules

- **Always labelled.** Every desk of a shared room says where it runs, for example `on Linux PC` or `on my Mac`: on its monitor, in the desk list, in the console and in the attached view, also before it opens.
- **Never silently on the wrong computer.** If the host does not answer, refuses the login or has no such folder, the desk stops and says why. It opens on your own computer only when you click the label or "Open it on my computer instead".
- **The invite gives no shell.** The room server sends a name, an address and folder names, to builders and owners only. Each person signs in with their own SSH login. Omo stores the login name, never a key or a password.
- **SSH desks are different.** A desk you put on your own machine (REMOTE-DESKS.md) still falls back to this computer with a notice. Host desks use `openHostDesk`, which has no fallback. Do not merge the two.

## Set up a room

```
node omo/server/omo-room-server.cjs host --data DIR --room ROOM --label "Linux PC" --address my-pc.example.net \
     --folder "Baker=~/work/baker" --folder "HQ=~/work/hq"
node omo/server/omo-room-server.cjs host --data DIR --room ROOM            # show it
node omo/server/omo-room-server.cjs host --data DIR --room ROOM --clear    # remove it
```

- The area is the name of a room in the world. A folder is inside the person's own home. An area without a folder opens the home folder.
- The server reads a change within about 10 seconds. A server without this command, or a room without a host, works as before.
- The host needs sshd, tmux, bash and Python 3.11 or newer. Each person needs an account, their public key and the folders.

## When the host or the room goes away

- The host does not answer: the desk stops and says why.
- The host restarted: the desk says its tab was interrupted and offers Start.
- You leave, the room closes, your role changes, or the owner removes the host: the desk closes here and waits for a click. It never reopens on your own computer by itself. Its tabs keep running on the host.

## Limits

- The address must be a full name or an IPv4 address. `localhost` and short names are refused: a short name can be a private alias in your own ssh config.
- This check is not complete. SSH still reads your own ssh config, so an alias that contains a dot can match, and some public names point back to your own computer. Join only rooms whose owner you trust.
- An app older than host desks shows no host label and opens desks on its own computer, as before.

- `localhost` links printed by a host desk are not opened: the web wall shows pages from your own computer.
- Agent tasks (separate worktrees) and Code review use the project on your own computer, so they are off on a host desk. Agents started in a tab run on the host.
- "Read-only sharing" of a host desk works as before.
- The first connection trusts the host's SSH key (`accept-new`). A changed key is refused later.

## Another kind of host, later

`node/desk-host.ts` is the one place that knows how a host is reached. `ssh` is the only backend now. The area map, the labels, the desk keys and the no-fallback rule do not depend on SSH, Tailscale, Linux accounts or one computer. An app that does not know a room's kind of host stops the desk and asks for an update.

SSH accounts are for people who trust each other. A public server must give each person or team an isolated workspace: strangers must never share an account space, files, network or credentials on one machine. Nothing of that is built.

## Tests

`extension/test/host-desks.test.cjs` and `scripts/host-desk-real.cjs` (real app, room server and a fixture `ssh`; no network).
