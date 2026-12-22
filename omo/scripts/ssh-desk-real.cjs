#!/usr/bin/env node
/* SSH desks real-app slice runner: starts this tree's app on an owned port with a fixture `ssh` first on its PATH (the
 * "other machine" is a scratch home on this computer, reached the way sshd would run a command), runs
 * extension/test/ssh-desk-real-app.cjs, then stops only what it started.
 * Live mode: OMO_SSH_DESK_TARGET=<alias> keeps the real ssh (and the real ~/.ssh) and uses a real second machine. */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const pause = ms => new Promise(r => setTimeout(r, ms));
const LIVE = process.env.OMO_SSH_DESK_TARGET;
/** An owned free port: a fixed default once collided with a long-running app from another worktree. */
async function freePort() {
    const net = require('node:net');
    const busy = p => new Promise(r => { const c = net.connect(Number(p), '127.0.0.1'); c.once('connect', () => { c.destroy(); r(true); }); c.once('error', () => r(false)); });
    if (process.env.OMO_CI_PORT && process.env.OMO_CI_PORT !== '') { if (await busy(process.env.OMO_CI_PORT)) throw new Error(`port ${process.env.OMO_CI_PORT} is already in use by another app`); return process.env.OMO_CI_PORT; }
    return new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(String(p))); }); });
}
(async () => {
    const port = await freePort();
    const run = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-sshdesk-'));
    const socket = `omo-spatial-ci-${run}`;
    const { discoverRuntime } = require('../extension/lib/node/runtime-discovery');
    const tmux = process.env.OMO_SPATIAL_TEST_TMUX || process.env.OMO_SPATIAL_TMUX || discoverRuntime(process.env).tmux;
    const python = ['/usr/bin/python3', '/usr/local/bin/python3', '/opt/homebrew/bin/python3'].find(p => fs.existsSync(p)
        && spawnSync(p, ['-c', 'import sys;sys.exit(0 if sys.version_info>=(3,11) else 1)']).status === 0);
    if (!LIVE && !python) { console.log('SKIP ssh-desk-real: no Python 3.11+ for the fixture machine'); return; }
    const env = { ...process.env, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX: tmux,
        OMO_SPATIAL_TMUX_SOCKET: socket, OMO_URL: `http://127.0.0.1:${port}`,
        // follow-you: this run's own desk share (tmux socket omo-desk-<share>), never a real machine's shared desks.
        OMO_SPATIAL_DESK_SHARE: `ci${run}` };
    if (!LIVE) {
        const bin = path.join(S, 'sshbin'), home = path.join(S, 'remote home'), tools = path.join(S, 'remote-tools');
        for (const d of [bin, home, tools]) fs.mkdirSync(d, { recursive: true });
        fs.symlinkSync(tmux, path.join(tools, 'tmux')); fs.symlinkSync(python, path.join(tools, 'python3'));
        // fixture-refuses: the key is refused; anything else: run the command like sshd, as a separate "remote" home.
        fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/bash
while [ "$1" != "--" ]; do shift; done; shift; t="$1"; shift
case "$t" in *fixture-refuses*) echo "$t: Permission denied (publickey)." >&2; exit 255;; esac
exec env -i HOME='${home}' USER=remote SHELL=/bin/bash PATH='${tools}:/usr/bin:/bin' /bin/sh -c "$1"
`, { mode: 0o755 });
        env.PATH = `${bin}:${process.env.PATH}`;
        env.HOME = path.join(S, 'home'); fs.mkdirSync(env.HOME);      // no real ~/.ssh reaches the fixture
    }
    const log = fs.openSync(path.join(S, 'server.log'), 'a');
    const server = spawn(process.execPath, [path.join(ROOT, 'scripts/start.cjs'), '--port', port], { cwd: ROOT, env, detached: true, stdio: ['ignore', log, log] });
    fs.closeSync(log);
    let code = 1;
    try {
        let ready = false;
        for (let n = 0; n < 300 && !ready; n++) { try { ready = (await fetch(env.OMO_URL, { signal: AbortSignal.timeout(500) })).ok; } catch { /* starting */ } if (!ready) await pause(200); }
        if (!ready) throw new Error('app did not start');
        const child = spawn(process.execPath, [path.join(ROOT, 'extension/test/ssh-desk-real-app.cjs')], { cwd: ROOT, env: { ...env, HOME: process.env.HOME }, stdio: 'inherit' });
        code = await new Promise(r => child.once('exit', r));
    } catch (e) { console.error(e.message); console.error(fs.readFileSync(path.join(S, 'server.log'), 'utf8').split('\n').slice(-40).join('\n')); }
    finally {
        try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
        for (let n = 0; n < 40 && server.exitCode === null && server.signalCode === null; n++) await pause(100);
        try { process.kill(-server.pid, 'SIGKILL'); } catch { /* gone */ }
        spawnSync(tmux, ['-L', socket, 'kill-server'], { stdio: 'ignore' });
        // The "remote" tmux server this IDE started (socket omo-desk-<ide id>): fixture = on this computer.
        // follow-you: the remote desks of this run live under share ci<run> (helper + tmux socket omo-desk-ci<run>).
        const share = env.OMO_SPATIAL_DESK_SHARE;
        if (!LIVE) {
            const data = path.join(S, 'remote home', '.omo-desk', `data-${share}`);
            const helper = fs.existsSync(path.join(S, 'remote home', '.omo-desk')) ? fs.readdirSync(path.join(S, 'remote home', '.omo-desk')).filter(n => n.startsWith('runtime-')).map(n => path.join(S, 'remote home', '.omo-desk', n, 'omo_helper.py')).find(f => fs.existsSync(f)) : undefined;
            if (helper) spawnSync(python, ['-I', '-B', helper, 'stop'], { env: { OMO_DATA: data, PATH: '/usr/bin:/bin' }, stdio: 'ignore', timeout: 15000 });
            spawnSync(tmux, ['-L', `omo-desk-${share}`, 'kill-server'], { stdio: 'ignore' });
            try { fs.rmSync(path.join(os.tmpdir(), `tmux-${process.getuid()}`, `omo-desk-${share}`), { force: true }); } catch { /* gone */ }
        } else {
            spawnSync('ssh', ['-T', '-o', 'BatchMode=yes', '--', LIVE, `sh -lc 'D=~/.omo-desk; P=$D/python/bin/python3; [ -x $P ] || P=python3; for h in $D/runtime-*/omo_helper.py; do OMO_DATA=$D/data-${share} $P -I -B $h stop 2>/dev/null; break; done; $D/bin/tmux -L omo-desk-${share} kill-server 2>/dev/null; tmux -L omo-desk-${share} kill-server 2>/dev/null; rm -rf $D/data-${share}'`], { stdio: 'ignore', timeout: 20000 });
        }
        fs.rmSync(S, { recursive: true, force: true });
    }
    console.log(`ssh-desk-real: slice exit ${code}`);
    process.exitCode = code;
})();
