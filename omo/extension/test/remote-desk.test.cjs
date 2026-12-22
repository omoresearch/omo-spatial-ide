// SSH desks (Kaviru's go "3", 20 Dec 2026; spike PR #27). A desk's terminal can run on ANOTHER machine: the IDE starts
// the same runtime host (runtime/omo_spatial_host.py) through `ssh -T <target>` and speaks the same JSON-lines pipe.
//  1. pure checks: targets can never become ssh options or shell commands; ssh never prompts; every remote path is quoted;
//     ssh failures and missing tools become one plain sentence each.
//  2. machine store: no secrets, 0600, a removed machine frees its desks.
//  3. real processes behind a fixture `ssh` (runs the remote command locally, like sshd would): a desk assigned to a
//     machine opens THERE (runtime copied once to ~/.omo-desk), a typed echo comes back; a refused key, a machine
//     without tmux and a machine that does not answer each fall back to a local desk with a one-line reason, fast.
//  4. optional live run: OMO_REMOTE_DESK_TARGET=<ssh alias> repeats 3 against a real second machine and prints
//     first-input and key-echo latency.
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
const pyOk = PYTHON && cp.spawnSync(PYTHON, ['-c', 'import sys;sys.exit(0 if sys.version_info>=(3,11) else 1)']).status === 0;
const skip = TMUX && pyOk ? false : 'tmux or python3.11+ not available on this machine';

test('SSH targets: aliases and user@host pass, anything that could be an option or a command is refused', () => {
    for (const ok of ['intelmac', 'harry@10.0.0.5', 'dev-box.tailnet.ts.net', 'me@build_1', 'u@[fd7a::1]']) {
        assert.equal(remote.parseSshTarget(ok), ok, ok);
    }
    for (const bad of ['', '-oProxyCommand=touch /tmp/x', 'host;rm -rf ~', 'a b', 'host$(id)', 'host`id`', "h'x", 'h\nx', 'x'.repeat(256), '@host', 'user@']) {
        assert.throws(() => remote.parseSshTarget(bad), /SSH target/, JSON.stringify(bad));
    }
});

const FACTS = { os: 'Darwin', arch: 'x86_64', home: '/Users/me two', path: '/Users/me/.local/bin:/usr/local/bin:/usr/bin:/bin', tmux: '/usr/local/bin/tmux', tmuxVersion: 'tmux 3.5',
    python: '/usr/local/bin/python3.12', pythonVersion: '3.12', bash: '/bin/bash', runtime: true, agents: ['claude'] };

test('the ssh argv ends options with --, never prompts, refuses a changed host key, and quotes every remote path', () => {
    const spec = remote.remoteLaunch('intelmac', FACTS, '0123456789abcdef', 'abc123');
    assert.equal(spec.file, 'ssh');
    const dd = spec.args.indexOf('--');
    assert.ok(dd > 0 && spec.args[dd + 1] === 'intelmac', 'target follows --');
    assert.equal(spec.args.length, dd + 3, 'exactly one remote command after the target');
    for (const o of ['BatchMode=yes', 'StrictHostKeyChecking=accept-new', '-T', 'ForwardAgent=no', 'ForwardX11=no', 'ClearAllForwardings=yes',
        'PermitLocalCommand=no', 'ControlMaster=no', 'ControlPath=none']) assert.ok(spec.args.includes(o), o);
    const wrapped = spec.args[spec.args.length - 1];
    assert.match(wrapped, /^\/bin\/sh -c '/, 'one POSIX sh command, whatever the login shell is');
    // unwrap the outer single-quoting the way sh would, then check the inner command
    const cmd = wrapped.slice("/bin/sh -c '".length, -1).replace(/'\\''/g, "'");
    assert.match(cmd, /exec env PATH=/);
    assert.match(cmd, /'\/Users\/me two\/\.omo-desk\/runtime-0123456789abcdef\/omo_spatial_host\.py'/);
    // quotes and backslashes in remote-reported paths are refused (they break the nested quoting under fish)
    for (const bad of ["/Users/o'neil", '/Users/a\\b']) assert.throws(() => remote.remoteLaunch('intelmac', { ...FACTS, home: bad }, '0123456789abcdef', 'abc123'), /path Omo cannot use/);
    assert.throws(() => remote.remoteLaunch('intelmac', { ...FACTS, path: '/bin:/x\nrm' }, '0123456789abcdef', 'abc123'), /PATH Omo cannot use/);
    assert.match(cmd, /OMO_TMUX_SOCKET='omo-desk-abc123'/);
    assert.match(cmd, /'\/usr\/local\/bin\/python3\.12' -I -B -u /);
    assert.throws(() => remote.remoteLaunch('intelmac', { ...FACTS, python: 'python3' }, '0123456789abcdef', 'abc123'), /path/);
    assert.throws(() => remote.remoteLaunch('intelmac', FACTS, '../x', 'abc123'), /hash/);
    const env = remote.sshEnv({ PATH: '/bin', HOME: '/h', SSH_AUTH_SOCK: '/a', OPENAI_API_KEY: 'sk-x', HERMES_HOME: '/x' });
    assert.deepEqual(Object.keys(env).sort(), ['HOME', 'PATH', 'SSH_AUTH_SOCK'], 'only what ssh needs reaches ssh');
});

test('only runtime code is copied (allowlist), the hash is stable, and each IDE install gets its own random id', () => {
    const files = remote.runtimeFiles(RUNTIME);
    assert.ok(files.includes('omo_spatial_host.py') && files.includes('bridge/omobridge.py') && files.includes('bridge/tmux.conf')
        && files.includes('bridge/vendor/websockets/__init__.py') && files.includes('bridge/vendor/pyte/screens.py'), 'the bridge and its vendored packages');
    assert.ok(!files.some(f => f.startsWith('tests/') || f.startsWith('.') || f.includes('/.') || f.endsWith('.pyc') || f.includes(',cover') || f.endsWith('.c')), files.filter(f => /,cover|\.c$|^\./.test(f)).join(' '));
    assert.equal(remote.runtimeHash(RUNTIME), remote.runtimeHash(RUNTIME));
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-ideid-'));
    try {
        const a = remote.ideId(path.join(dir, 'a')), b = remote.ideId(path.join(dir, 'b'));
        assert.match(a, /^[0-9a-f]{10}$/); assert.notEqual(a, b, 'two installs never share a remote socket');
        assert.equal(remote.ideId(path.join(dir, 'a')), a, 'stable for one install');
        assert.equal(fs.statSync(path.join(dir, 'a', 'desk-machine-id')).mode & 0o777, 0o600);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    assert.throws(() => remote.runtimeFiles(os.tmpdir()), /not an Omo runtime folder/);
});

test('ssh failures become one plain sentence each', () => {
    const m = { label: 'Studio Mac', target: 'studio' };
    const k = (err, code = 255) => remote.classifySshFailure(err, code, m);
    assert.equal(k('ssh: Could not resolve hostname studio: nodename nor servname provided').kind, 'unknown-host');
    assert.equal(k('harry@studio: Permission denied (publickey,password).').kind, 'auth');
    assert.match(k('harry@studio: Permission denied (publickey).').message, /ssh-add --apple-use-keychain/);
    assert.equal(k('ssh: connect to host studio port 22: Operation timed out').kind, 'unreachable');
    assert.equal(k('ssh: connect to host studio port 22: Connection refused').kind, 'unreachable');
    assert.equal(k('Host key verification failed.').kind, 'host-key');
    for (const r of [k('Permission denied'), k('timed out'), k('Could not resolve hostname')]) {
        assert.ok(r.message.includes('Studio Mac') && !r.message.includes('\n') && r.message.length < 220, r.message);
    }
});

test('probe output: missing tmux / old Python are named with how to fix them; a good machine says what it found', () => {
    const out = (extra) => ['noise from .zshrc', 'omo-probe-v1', 'os=Darwin', 'arch=x86_64', 'home=/Users/me', 'path=/usr/bin:/bin', ...extra, 'bash=/bin/bash', 'omo-probe-end'].join('\n');
    const m = { label: 'Intel Mac', target: 'intelmac' };
    let f = remote.parseProbe(out(['tmux=', 'pyold=/usr/bin/python3 3.9']));
    let r = remote.judgeFacts(f, m, 900);
    assert.equal(r.kind, 'no-tmux'); assert.match(r.message, /brew install tmux/);
    f = remote.parseProbe(out(['tmux=/usr/local/bin/tmux', 'tmuxv=tmux 3.5', 'pyold=/usr/bin/python3 3.9']));
    r = remote.judgeFacts(f, m, 900);
    assert.equal(r.kind, 'no-python'); assert.match(r.message, /3\.11 or newer \(found only Python 3\.9\)/);
    f = remote.parseProbe(out(['tmux=/usr/local/bin/tmux', 'tmuxv=tmux 3.5', 'python=/x/python3', 'pyv=3.12', 'agent=claude', 'agent=evil;rm']));
    r = remote.judgeFacts(f, m, 1234);
    assert.equal(r.ok, true); assert.deepEqual(r.agents, ['claude']);
    assert.match(r.message, /Connected to Intel Mac \(macOS x86_64\) in 1\.2 s/);
    assert.equal(remote.parseProbe('omo-probe-v1\nos=Darwin\n'), undefined, 'a cut-off probe is not a machine');
});

test('machine store: saves only label/target/id (0600), maps desks, a removed machine frees its desks', () => {
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-machines-'));
    try {
        const store = new remote.DeskMachineStore(path.join(dir, 'machines.json'));
        const a = store.save({ label: 'Intel Mac', target: 'intelmac', password: 'nope', key: '-----BEGIN' });
        const b = store.save({ label: 'Intel Mac', target: 'harry@100.73.82.91' });
        assert.equal(a.id, 'intel-mac'); assert.equal(b.id, 'intel-mac-2');
        assert.throws(() => store.save({ target: '-oProxyCommand=x' }), /SSH target/);
        store.setDesk('desk-1', a.id);
        assert.equal(store.deskMachine('desk-1').target, 'intelmac');
        assert.throws(() => store.setDesk('desk-2', 'nope'), /no such machine/);
        const raw = fs.readFileSync(store.file, 'utf8');
        assert.ok(!/nope|BEGIN|password|"key"/.test(raw), 'nothing but machine names is stored');
        assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);
        store.remove(a.id);
        assert.equal(store.deskMachine('desk-1'), undefined);
        assert.equal(store.list().length, 1);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

/** A fixture `ssh`: logs argv, then behaves like sshd running the remote command (or fails like a broken one). */
function fixtureSsh(s, mode = 'ok') {
    const bin = path.join(s.root, `sshbin-${mode}`); fs.mkdirSync(bin, { recursive: true });
    const remoteHome = path.join(s.root, 'remote home'); fs.mkdirSync(remoteHome, { recursive: true });
    const log = path.join(s.root, `ssh-${mode}.log`);
    const tools = path.join(s.root, 'remote-tools'); fs.mkdirSync(tools, { recursive: true });
    for (const [n, t] of [['tmux', TMUX], ['python3', PYTHON]]) { try { fs.symlinkSync(t, path.join(tools, n)); } catch { /* exists */ } }
    // s.bin holds fixture agent CLIs (record argv + cwd, never call a model): they are "installed" on the remote box.
    const remotePath = mode === 'no-tmux' ? '/usr/bin:/bin' : `${tools}:${s.bin}:/usr/bin:/bin`;
    const run = `exec env -i HOME='${remoteHome}' USER=remote SHELL=/bin/bash PATH='${remotePath}' FIXTURE_AGENT_LOG='${s.log}' /bin/sh -c "$1"`;
    // noready: the probe and upload work, but the host command hangs like a .bashrc that execs another shell
    const noready = `case "$1" in *omo_spatial_host.py*|*omo_helper.py*connect*) exec sleep 60;; esac; ${run}`;
    const body = { ok: run, 'no-tmux': run, noready, auth: `echo "remote@fixture-box: Permission denied (publickey)." >&2; exit 255`, hang: `sleep 30` }[mode];
    fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/bash\nprintf '%s\\n' "$@" >> '${log}'; echo --- >> '${log}'\nenv | sort > '${log}.env'\nwhile [ "$1" != "--" ]; do shift; done; shift; shift\n${body}\n`, { mode: 0o755 });
    return { bin, remoteHome, log, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('---\n').filter(Boolean).length : 0) };
}

function routedService(s, ssh, retryAfterMs = 15000) {
    const { discoverRuntime } = h.lib('runtime-discovery');
    const { RuntimeHost } = h.lib('runtime-host');
    const { OmoRuntimeServiceImpl } = h.lib('omo-runtime-service');
    const env = { ...s.env, PATH: `${ssh.bin}:${s.env.PATH}` };
    const host = new RuntimeHost(discoverRuntime(env, s.home), env);
    const store = new remote.DeskMachineStore(path.join(s.data, 'machines.json'));
    const router = new remote.DeskRouter(host, store, RUNTIME, env, retryAfterMs, undefined, `t${process.pid}`, `t${process.pid}`); // follow-you: own share
    return { host, router, store, service: new OmoRuntimeServiceImpl(host, router) };
}

async function typeAndWait(service, viewId, text, pred, ms = 20000) {
    const t0 = Date.now();
    await service.input({ viewId, data: text });
    const r = await h.pollUntil(service, viewId, pred, ms);
    return { ...r, ms: Date.now() - t0 };
}

async function cleanup(s, router, host, extraSockets = []) {
    await router.forgetAll(); await host.stop();
    h.killScratchServer(s);
    for (const sock of extraSockets) cp.spawnSync(TMUX, ['-L', sock, 'kill-server'], { stdio: 'ignore' });
    fs.rmSync(s.root, { recursive: true, force: true });
}

test('fixture ssh: a desk assigned to a machine opens THERE; the runtime is copied once; typing comes back on its screen', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('sshdesk');
    const ssh = fixtureSsh(s, 'ok');
    const { host, router, store, service } = routedService(s, ssh);
    try {
        const m = store.save({ label: 'Fixture box', target: 'fixture-box' });
        const probe = await service.testMachine({ target: 'fixture-box', label: 'Fixture box' });
        assert.equal(probe.ok, true, probe.message); assert.match(probe.message, /Connected to Fixture box/);
        await service.setDeskMachine({ stationId: 'remote-desk', machineId: m.id });
        const ws = await service.openWorkspace({ stationId: 'remote-desk', projectUri: s.projectUri, name: 'Remote desk' });
        assert.equal(ws.machine?.remote, true, JSON.stringify(ws.machine));
        const copies = fs.readdirSync(path.join(ssh.remoteHome, '.omo-desk')).filter(n => n.startsWith('runtime-'));
        assert.equal(copies.length, 1, 'runtime copied into ~/.omo-desk once');
        assert.ok(fs.existsSync(path.join(ssh.remoteHome, '.omo-desk', copies[0], 'bridge', 'omobridge.py')));
        assert.ok(!fs.existsSync(path.join(ssh.remoteHome, '.omo-desk', copies[0], 'tests')), 'no tests shipped');
        const tab = ws.tabs.find(t => t.state === 'running');
        const { viewId } = await service.attach({ workspaceId: ws.id, tabId: tab.id, cols: 80, rows: 22, stationId: 'remote-desk' });
        await h.pollUntil(service, viewId, t => /\$\s*$/m.test(t), 15000);
        const marker = `ssh-desk-${process.pid}`;
        const r = await typeAndWait(service, viewId, `echo ${marker}; echo "HOME=$HOME"\r`, t => t.split('\n').some(l => l.trim() === marker) && t.includes('HOME=/'));
        assert.ok(r.text.split('\n').some(l => l.trim() === marker), r.text);
        assert.ok(r.text.replace(/\n/g, '').includes(`HOME=${ssh.remoteHome}`), 'the shell runs in the remote account, not the IDE one');
        // agents: the remote machine's own CLIs are listed and start there, still behind the confirmed start
        const st = await service.status({ workspaceId: ws.id });
        assert.ok(st.agents.some(a => a.kind === 'claude' && a.available), 'claude found on the remote box');
        await assert.rejects(service.newTab({ workspaceId: ws.id, kind: 'claude', confirmedStart: false }), /confirmed start/);
        const withAgent = await service.newTab({ workspaceId: ws.id, kind: 'claude', confirmedStart: true });
        const agentTab = withAgent.tabs.find(t => t.kind === 'claude');
        const av = await service.attach({ workspaceId: ws.id, tabId: agentTab.id, cols: 80, rows: 22 });
        const started = await h.pollUntil(service, av.viewId, t => t.includes('FIXTURE-claude-STARTED'), 15000);
        assert.ok(started.text.includes('FIXTURE-claude-STARTED'), started.text);
        await service.detach(av.viewId);
        const launched = h.agentLog(s).filter(r => r[0] === 'claude');
        assert.equal(launched.length, 1, 'exactly one claude start');
        assert.equal(launched[0][1], ssh.remoteHome, 'claude started in the desk folder on the remote box');
        await service.resize({ viewId, cols: 100, rows: 30 });
        const again = await service.getWorkspace(ws.id);
        assert.equal(again.id, ws.id);
        await assert.rejects(host.request('get', { workspaceId: ws.id }), /no such workspace/, 'the local host never saw this workspace');
        await service.detach(viewId);
        // reconnect after the link drops: the remote tmux kept the workspace; probe + host only, no re-upload
        const before = ssh.calls();
        await router.stopAll();
        const ws2 = await service.openWorkspace({ stationId: 'remote-desk', projectUri: s.projectUri, name: 'Remote desk' });
        assert.equal(ws2.id, ws.id, 'the remote tmux kept the workspace across a reconnect');
        assert.equal(ssh.calls() - before, 2, 'reconnect = probe + host, no re-upload');
        // forget: the remote tmux server and this IDE's data folder there are gone
        await router.forgetAll();
        assert.notEqual(cp.spawnSync(TMUX, ['-L', `omo-desk-t${process.pid}`, 'has-session'], { stdio: 'ignore' }).status, 0, 'remote tmux stopped');
        assert.ok(!fs.readdirSync(path.join(ssh.remoteHome, '.omo-desk')).some(n => n.startsWith('data-')), 'remote data removed');
    } finally {
        await cleanup(s, router, host, [`omo-desk-t${process.pid}`]);
    }
});

test('a refused key falls back to a local desk at once, with one plain line, and does not retry ssh on every open', { skip, timeout: 60000 }, async () => {
    const s = h.scratch('sshauth');
    const ssh = fixtureSsh(s, 'auth');
    const { host, router, store, service } = routedService(s, ssh);
    try {
        const m = store.save({ label: 'Studio', target: 'fixture-box' });
        await service.setDeskMachine({ stationId: 'd1', machineId: m.id });
        const t0 = Date.now();
        const ws = await service.openWorkspace({ stationId: 'd1', projectUri: s.projectUri, name: 'Desk' });
        assert.ok(Date.now() - t0 < 8000, 'no hang');
        assert.equal(ws.machine.remote, false); assert.equal(ws.machine.fallback, true);
        assert.match(ws.machine.notice, /Studio refused your SSH key.*This desk runs on this computer for now\./);
        assert.ok(ws.tabs.some(t => t.state === 'running'), 'a working local shell instead');
        const calls = ssh.calls();
        await service.openWorkspace({ stationId: 'd1', projectUri: s.projectUri, name: 'Desk' });
        assert.equal(ssh.calls(), calls, 'a machine that just failed is not retried on the next open');
    } finally { await cleanup(s, router, host); }
});

test('a machine without tmux says so (with the install line) and falls back', { skip, timeout: 60000 }, async () => {
    const s = h.scratch('sshnotmux');
    const ssh = fixtureSsh(s, 'no-tmux');
    const { host, router, store, service } = routedService(s, ssh);
    try {
        const p = await service.testMachine({ target: 'fixture-box', label: 'Bare box' });
        assert.equal(p.kind, 'no-tmux', p.message); assert.match(p.message, /Bare box \(Linux .*\) has no tmux\. Install it there \(sudo apt install tmux\)/);
        const m = store.save({ label: 'Bare box', target: 'fixture-box' });
        await service.setDeskMachine({ stationId: 'd1', machineId: m.id });
        const ws = await service.openWorkspace({ stationId: 'd1', projectUri: s.projectUri, name: 'Desk' });
        assert.equal(ws.machine.fallback, true); assert.match(ws.machine.notice, /has no tmux/);
    } finally { await cleanup(s, router, host); }
});

test('a machine that never answers is reported as not answering within the deadline (no hang)', { skip, timeout: 30000 }, async () => {
    const s = h.scratch('sshhang');
    const ssh = fixtureSsh(s, 'hang');
    try {
        const t0 = Date.now();
        const { result } = await remote.probeMachine({ label: 'Sleepy', target: 'fixture-box' }, remote.runtimeHash(RUNTIME), { ...s.env, PATH: `${ssh.bin}:${s.env.PATH}` }, 1500);
        assert.ok(Date.now() - t0 < 4000);
        assert.equal(result.kind, 'unreachable'); assert.match(result.message, /Sleepy did not answer within 2 s/);
    } finally { fs.rmSync(s.root, { recursive: true, force: true }); }
});

test('ssh connects but the desk never says ready: bounded, plain message, local fallback, then no probe storm', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('sshnoready');
    const ssh = fixtureSsh(s, 'noready');
    const { host, router, store, service } = routedService(s, ssh);
    try {
        const m = store.save({ label: 'Loopy box', target: 'fixture-box' });
        await service.setDeskMachine({ stationId: 'd1', machineId: m.id });
        const t0 = Date.now();
        const ws = await service.openWorkspace({ stationId: 'd1', projectUri: s.projectUri, name: 'Desk' });
        const ms = Date.now() - t0;
        assert.ok(ms < 40000, `bounded (${ms} ms)`);
        assert.equal(ws.machine.fallback, true);
        assert.match(ws.machine.notice, /Loopy box connected but its desk did not start within 25 s\. A login script there/);
        const calls = ssh.calls();
        const t1 = Date.now();
        const again = await service.openWorkspace({ stationId: 'd1', projectUri: s.projectUri, name: 'Desk' });
        assert.ok(Date.now() - t1 < 3000 && ssh.calls() === calls, 'the cooldown answers at once, no new ssh');
        assert.equal(again.machine.fallback, true);
    } finally { await cleanup(s, router, host); }
});

test('with a router present: a LOCAL desk still gets the Hermes lease check; the spawned ssh gets only its own env', { skip, timeout: 60000 }, async () => {
    const s = h.scratch('sshlease');
    const ssh = fixtureSsh(s, 'ok');
    const { host, router, store, service } = routedService(s, ssh);
    try {
        const ws = await service.openWorkspace({ stationId: 'local-desk', projectUri: s.projectUri, name: 'Local' });
        assert.equal(ws.machine, undefined, 'a desk with no machine is a plain local desk');
        // hold the default profile's lease: the local Hermes start must be refused before any launch
        const { DatabaseSync } = require('node:sqlite');
        const db = new DatabaseSync(path.join(s.hermesRoot, 'state.db'));
        db.prepare('INSERT INTO session_turn_leases (conversation_id, holder, acquired_at, expires_at) VALUES (?, ?, ?, ?)').run('held', 'fixture-holder', Date.now() / 1000, Date.now() / 1000 + 60);
        db.close();
        await assert.rejects(service.newTab({ workspaceId: ws.id, kind: 'hermes', confirmedStart: true }), /refusing to start|lease/);
        assert.equal(h.agentLog(s).filter(r => r[0] === 'hermes').length, 0, 'no Hermes start');
        // the env ssh is spawned with (test connection): nothing from the IDE beyond what ssh needs
        await service.testMachine({ target: 'fixture-box', label: 'x' });
        const env = fs.readFileSync(`${ssh.log}.env`, 'utf8');
        for (const leak of ['HERMES_SESSION_ID', 'HERMES_HOME', 'OMO_DATA', 'OMO_SPATIAL_DATA', 'TMUX=', 'FIXTURE_AGENT_LOG']) assert.ok(!env.includes(leak), `${leak} must not reach ssh`);
    } finally { await cleanup(s, router, host); }
});

test('removing a machine: its open desk stops reconnecting there and says why; re-opening lands on this computer', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('sshremove');
    const ssh = fixtureSsh(s, 'ok');
    const { host, router, store, service } = routedService(s, ssh);
    try {
        const m = store.save({ label: 'Gone box', target: 'fixture-box' });
        await service.setDeskMachine({ stationId: 'd1', machineId: m.id });
        const ws = await service.openWorkspace({ stationId: 'd1', projectUri: s.projectUri, name: 'Desk' });
        assert.equal(ws.machine.remote, true);
        await router.forgetAll();                                    // stop the fixture remote first (test cleanup)
        await service.removeMachine(m.id);
        const calls = ssh.calls();
        await assert.rejects(service.getWorkspace(ws.id), /Gone box was removed from your machines/);
        assert.equal(ssh.calls(), calls, 'no ssh to a removed machine');
        const local = await service.openWorkspace({ stationId: 'd1', projectUri: s.projectUri, name: 'Desk' });
        assert.equal(local.machine, undefined, 'the desk is a local desk again');
        await host.request('get', { workspaceId: local.id });
    } finally { await cleanup(s, router, host); }
});

test('a machine removed while its desk is still connecting never starts there (no ssh after retire)', { skip, timeout: 60000 }, async () => {
    const s = h.scratch('sshretire');
    const ssh = fixtureSsh(s, 'ok');
    const { host, router, store, service } = routedService(s, ssh);
    try {
        const m = store.save({ label: 'Racy box', target: 'fixture-box' });
        await service.setDeskMachine({ stationId: 'd1', machineId: m.id });
        const opening = service.openWorkspace({ stationId: 'd1', projectUri: s.projectUri, name: 'Desk' });
        await new Promise(r => setTimeout(r, 30));                        // the probe is under way
        await service.removeMachine(m.id);
        const ws = await opening;
        assert.equal(ws.machine?.remote, false, 'it fell back');
        assert.match(ws.machine.notice, /Racy box was removed from your machines/);
        await new Promise(r => setTimeout(r, 1500));
        const hostStarts = fs.readFileSync(ssh.log, 'utf8').split('---\n').filter(c => c.includes('omo_spatial_host.py') || c.includes('omo_helper.py')).length;
        assert.equal(hostStarts, 0, 'no remote host was launched after the machine was removed');
    } finally { await cleanup(s, router, host); }
});

const LIVE = process.env.OMO_REMOTE_DESK_TARGET;
test('live: a desk on a second machine over real ssh (prints first-input and key-echo latency)', { skip: LIVE ? false : 'set OMO_REMOTE_DESK_TARGET', timeout: 180000 }, async () => {
    const s = h.scratch('sshlive');
    const { discoverRuntime } = h.lib('runtime-discovery');
    const { RuntimeHost } = h.lib('runtime-host');
    const { OmoRuntimeServiceImpl } = h.lib('omo-runtime-service');
    const env = { ...s.env, PATH: process.env.PATH, SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK };
    const sshEnv = { ...env, HOME: process.env.HOME };                      // ssh reads ~/.ssh/config from the real home
    const host = new RuntimeHost(discoverRuntime(env, s.home), env);
    const store = new remote.DeskMachineStore(path.join(s.data, 'machines.json'));
    const ide = `live${process.pid}`;
    const router = new remote.DeskRouter(host, store, RUNTIME, sshEnv, 15000, undefined, ide, ide);
    const service = new OmoRuntimeServiceImpl(host, router);
    const out = { target: LIVE };
    try {
        let t0 = Date.now();
        const { result: probe } = await remote.probeMachine({ label: LIVE, target: LIVE }, remote.runtimeHash(RUNTIME), sshEnv);
        out.probe = { ms: Date.now() - t0, message: probe.message };
        assert.equal(probe.ok, true, probe.message);
        const m = store.save({ label: LIVE, target: LIVE });
        await service.setDeskMachine({ stationId: 'live-desk', machineId: m.id });
        t0 = Date.now();
        const ws = await service.openWorkspace({ stationId: 'live-desk', projectUri: s.projectUri, name: 'Live desk' });
        out.openMs = Date.now() - t0;
        assert.equal(ws.machine?.remote, true, JSON.stringify(ws.machine));
        const tab = ws.tabs.find(t => t.state === 'running');
        const { viewId } = await service.attach({ workspaceId: ws.id, tabId: tab.id, cols: 80, rows: 22, stationId: 'live-desk' });
        await h.pollUntil(service, viewId, t => /[$%#>]\s*$/m.test(t), 20000);
        out.connectToPromptMs = Date.now() - t0;
        const marker = `live-${process.pid}`;
        const first = await typeAndWait(service, viewId, `echo ${marker}; uname -s\r`, t => t.split('\n').some(l => l.trim() === marker) && t.split('\n').some(l => /^(Darwin|Linux)$/.test(l.trim())));
        out.firstInputEchoMs = first.ms;
        out.uname = (first.text.split('\n').map(l => l.trim()).find(l => /^(Darwin|Linux)$/.test(l))) || '?';
        const lat = [];
        const word = 'abcdefghijklmnopqrst';
        let typed = '';
        for (const ch of word) {
            typed += ch;
            const k0 = Date.now();
            await service.input({ viewId, data: ch });
            const r = await h.pollUntil(service, viewId, t => t.split('\n').some(l => l.trimEnd().endsWith(typed)), 5000);
            if (!r.timedOut) lat.push(Date.now() - k0);
        }
        await service.input({ viewId, data: '\u0015' });                  // clear the line, nothing runs
        lat.sort((a, b) => a - b);
        out.keyEcho = { n: lat.length, p50: lat[Math.floor(lat.length / 2)], p95: lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))], max: lat[lat.length - 1] };
        const st = await service.status({ workspaceId: ws.id });
        out.agents = st.agents.filter(a => a.available).map(a => a.kind);
        await service.detach(viewId);
        console.log(`SSH-DESK-LIVE ${JSON.stringify(out)}`);
        if (process.env.OMO_REMOTE_DESK_OUT) fs.writeFileSync(process.env.OMO_REMOTE_DESK_OUT, JSON.stringify(out, null, 1));
        assert.equal(lat.length, word.length, 'every key came back');
    } finally {
        await router.forgetAll(); await host.stop(); h.killScratchServer(s);
        fs.rmSync(s.root, { recursive: true, force: true });
    }
});
