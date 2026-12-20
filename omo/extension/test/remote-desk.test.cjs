// Remote desk spike (Kaviru, 18 Dec 2026: "the machine terminals, we need a better way").
// A desk's terminal host can run on ANOTHER machine: the IDE starts the same runtime host
// (runtime/omo_spatial_host.py) through `ssh -T <target>` and speaks the same JSON-lines pipe.
//  1. pure checks: the SSH target can never become an ssh option or a shell command;
//     the remote command quotes every path; ssh never prompts (BatchMode).
//  2. real-process: a fixture `ssh` (runs the remote command locally, like sshd would) drives
//     the real host: open a desk, attach, type `echo <marker>`, the marker comes back in the frame.
//  3. optional live run: OMO_REMOTE_DESK_TARGET=<ssh alias> + OMO_REMOTE_DESK_ROOT=<dir on that
//     machine holding runtime/, python/ and bin/tmux> repeats 2 against a real second machine.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const h = require('./runtime-test-helpers.cjs');

const remote = h.lib('remote-desk');
const RUNTIME = path.resolve(__dirname, '../../runtime');
const TMUX = h.findTmux();
const PYTHON = h.findPython();
const skip = TMUX && PYTHON ? false : 'tmux or python3 not available on this machine';

test('SSH targets: aliases and user@host pass, anything that could be an option or a command is refused', () => {
    for (const ok of ['intelmac', 'harry@10.0.0.5', 'dev-box.tailnet.ts.net', 'me@build_1', 'u@[fd7a::1]']) {
        assert.equal(remote.parseSshTarget(ok), ok, ok);
    }
    for (const bad of ['', '-oProxyCommand=touch /tmp/x', 'host;rm -rf ~', 'a b', 'host$(id)', 'host`id`', "h'x", 'h\nx', 'x'.repeat(256), '@host', 'user@']) {
        assert.throws(() => remote.parseSshTarget(bad), /SSH target/, JSON.stringify(bad));
    }
});

test('the ssh argv ends options with --, never prompts, and quotes every remote path', () => {
    const spec = remote.remoteLaunch({ target: 'intelmac', root: "/Users/me/omo desk's", socket: 'omo-remote-1' });
    assert.equal(spec.file, 'ssh');
    const dd = spec.args.indexOf('--');
    assert.ok(dd > 0 && spec.args[dd + 1] === 'intelmac', 'target follows --');
    assert.ok(spec.args.includes('BatchMode=yes'), 'no password prompt can hang the desk');
    assert.ok(spec.args.includes('-T'), 'no remote tty: the pipe stays line-clean');
    const cmd = spec.args[spec.args.length - 1];
    assert.match(cmd, /exec '\/Users\/me\/omo desk'\\''s\/python\/bin\/python3' -I -B -u /);
    assert.match(cmd, /OMO_TMUX_SOCKET='omo-remote-1'/);
    assert.throws(() => remote.remoteLaunch({ target: 'intelmac', root: 'relative/dir', socket: 'omo-remote-1' }), /absolute/);
    assert.throws(() => remote.remoteLaunch({ target: 'intelmac', root: '/x', socket: 'omo' }), /socket/);
});

async function driveDesk(host, projectDir, uname = '') {
    const projectUri = require('node:url').pathToFileURL(projectDir).href;
    const status = await host.request('status');
    assert.equal(status.tmux, true, 'remote tmux found');
    const ws = await host.request('open', { stationId: 'remote-desk-1', projectUri, projectDir, name: 'Remote desk' });
    const tab = ws.tabs.find(t => t.state === 'running');
    assert.ok(tab, 'a live shell tab');
    const { viewId } = await host.request('attach', { workspaceId: ws.id, tabId: tab.id, cols: 80, rows: 22 });
    const marker = `remote-desk-${process.pid}-${Date.now() % 100000}`;
    // wait for the prompt, then type (never two commands at once)
    const waitFor = async (pred, ms) => { let seq = 0, lines = []; const end = Date.now() + ms;
        while (Date.now() < end) { const r = await host.request('poll', { viewId, waitMs: 1000, afterSequence: seq }); if (r.frame) { seq = r.frame.sequence; lines = r.frame.lines; } if (pred(lines)) break; }
        return lines; };
    await waitFor(l => l.some(x => x.includes('$')), 15000);
    await host.request('input', { viewId, data: `echo ${marker}; uname -s\r` });
    const lines = await waitFor(l => l.some(x => x.trim() === marker) && (!uname || l.some(x => x.trim() === uname)), 20000);
    await host.request('detach', { viewId });
    return { marker, lines };
}

test('fixture ssh: the real host behind ssh -T opens a desk, a typed echo comes back on its screen', { skip, timeout: 60000 }, async () => {
    const s = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-remote-'));
    const root = path.join(s, 'remote root');                      // a space on purpose: quoting must hold
    fs.mkdirSync(path.join(root, 'python', 'bin'), { recursive: true });
    fs.mkdirSync(path.join(root, 'bin'));
    fs.symlinkSync(RUNTIME, path.join(root, 'runtime'));
    fs.symlinkSync(PYTHON, path.join(root, 'python', 'bin', 'python3'));
    fs.symlinkSync(TMUX, path.join(root, 'bin', 'tmux'));
    const project = path.join(s, 'project'); fs.mkdirSync(project);
    const bin = path.join(s, 'sshbin'); fs.mkdirSync(bin);
    const log = path.join(s, 'ssh.log');
    // Fixture ssh: logs its argv, skips options up to `--`, then runs the remote command in a login-less shell, like sshd.
    fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/bash\nprintf '%s\\n' "$@" > '${log}'\nwhile [ "$1" != "--" ]; do shift; done; shift; shift\nexec env -i HOME='${s}' PATH=/usr/bin:/bin bash -c "$1"\n`);
    fs.chmodSync(path.join(bin, 'ssh'), 0o755);
    const socket = `omo-remote-t${process.pid}`;
    const host = new remote.RemoteRuntimeHost({ target: 'fixture-box', root, socket }, { ...process.env, PATH: `${bin}:${process.env.PATH}` });
    try {
        const { marker, lines } = await driveDesk(host, project);
        assert.ok(lines.some(l => l.trim() === marker), `marker on the desk screen; got ${JSON.stringify(lines.filter(l => l.trim()).slice(-6))}`);
        const argv = fs.readFileSync(log, 'utf8').split('\n');
        assert.ok(argv.includes('fixture-box') && argv.includes('BatchMode=yes'), 'ssh got the target and BatchMode');
    } finally {
        await host.stop();
        cp.spawnSync(TMUX, ['-L', socket, 'kill-server'], { stdio: 'ignore' });
        fs.rmSync(s, { recursive: true, force: true });
    }
});

const LIVE = process.env.OMO_REMOTE_DESK_TARGET, LIVE_ROOT = process.env.OMO_REMOTE_DESK_ROOT;
test('live: a desk on a second machine over real ssh', { skip: LIVE && LIVE_ROOT ? false : 'set OMO_REMOTE_DESK_TARGET and OMO_REMOTE_DESK_ROOT', timeout: 90000 }, async () => {
    const socket = `omo-remote-live${process.pid}`;
    const host = new remote.RemoteRuntimeHost({ target: LIVE, root: LIVE_ROOT, socket }, process.env);
    try {
        const t0 = Date.now();
        const { marker, lines } = await driveDesk(host, process.env.OMO_REMOTE_DESK_PROJECT || path.posix.join(LIVE_ROOT, 'project'), process.env.OMO_REMOTE_DESK_UNAME || 'Darwin');
        console.log(`live remote desk: ${LIVE} round trip ${Date.now() - t0} ms; screen tail ${JSON.stringify(lines.filter(l => l.trim()).slice(-3))}`);
        assert.ok(lines.some(l => l.trim() === marker), 'marker came back from the second machine');
        assert.ok(lines.some(l => l.trim() === (process.env.OMO_REMOTE_DESK_UNAME || 'Darwin')), 'uname of the second machine');
    } finally {
        await host.stop();
        cp.spawnSync('ssh', ['-T', '-o', 'BatchMode=yes', '--', LIVE, `'${LIVE_ROOT}/bin/tmux' -L ${socket} kill-server`], { stdio: 'ignore', timeout: 15000 });
    }
});
