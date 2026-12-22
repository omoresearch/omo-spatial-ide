// Follow-you desks v1 (Kaviru's go, 22 Dec 2026). Desks on a machine are SHARED by every Omo window that reaches it,
// through that machine's helper (runtime/omo_helper.py). A fixture `ssh` plays the other machine (it runs the remote
// command the way sshd would, in a scratch "remote home" on this computer).
//  1. a laptop IDE that goes silent (its link half-open, like a closed lid) does NOT lock the desk: a second IDE
//     opens the SAME desk through the helper and sees its loop still running; the laptop continues after it "wakes".
//  2. Your machines: one ssh per machine lists awake machines with their shared desks and busy tabs; a machine that
//     answered before and now does not is "asleep", one that never answered is "offline"; nothing hangs.
//  3. "Use here": a second IDE points one of its desks at a desk the first IDE made.
//  4. version skew: a helper from another Omo kit is replaced when idle, and refused with one plain line while another
//     window still uses it (nothing is stopped).
//  5. helper down: a crashed helper takes its host with it; the desk keeps running in tmux; the next click starts a new
//     helper and finds it.
//  6. opt-in autostart scripts: launchd on a Mac, systemd user unit on Linux, never sudo; off removes them.
//  7. the gap this closes: without the helper the second IDE is refused by the data-dir lock (kept visible).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const h = require('./runtime-test-helpers.cjs');

const remote = h.lib('remote-desk');
const RUNTIME = path.resolve(__dirname, '../../runtime');
const TMUX = h.findTmux();
const PYTHON = h.findPython();
const pyOk = PYTHON && cp.spawnSync(PYTHON, ['-c', 'import sys;sys.exit(0 if sys.version_info>=(3,11) else 1)']).status === 0;
const skip = TMUX && pyOk ? false : 'tmux or python3.11+ not available on this machine';
const SHARE = `fy${process.pid}`;

/** The other machine: a fixture ssh that runs the command like sshd in a separate home. `down` = not answering. */
function machine(s) {
    const bin = path.join(s.root, 'sshbin'); fs.mkdirSync(bin, { recursive: true });
    const remoteHome = path.join(s.root, 'remote home'); fs.mkdirSync(remoteHome, { recursive: true });
    const tools = path.join(s.root, 'remote-tools'); fs.mkdirSync(tools, { recursive: true });
    for (const [n, t] of [['tmux', TMUX], ['python3', PYTHON]]) fs.symlinkSync(t, path.join(tools, n));
    const down = path.join(s.root, 'machine-down');
    // the "remote" tmux sockets live in scratch, never in this computer's real /tmp/tmux-<uid> (where a real shared desk may run)
    const tmuxDir = path.join(s.root, 'tmuxdir'); fs.mkdirSync(tmuxDir, { mode: 0o700 });
    const tmuxEnv = { PATH: '/usr/bin:/bin', TMUX_TMPDIR: tmuxDir };
    const log = path.join(s.root, 'ssh.log');
    fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/bash
printf '%s\\n' "$*" >> '${log}'
while [ "$1" != "--" ]; do shift; done; shift; t="$1"; shift
if [ -e '${down}' ] || [ "$t" = never-seen ]; then echo "ssh: connect to host $t port 22: Operation timed out" >&2; exit 255; fi
exec env -i HOME='${remoteHome}' USER=remote SHELL=/bin/bash TMUX_TMPDIR='${tmuxDir}' PATH='${tools}:${s.bin}:/usr/bin:/bin' FIXTURE_AGENT_LOG='${s.log}' /bin/sh -c "$1"
`, { mode: 0o755 });
    const data = path.join(remoteHome, '.omo-desk', `data-${SHARE}`);
    const helperScript = () => {
        const d = path.join(remoteHome, '.omo-desk');
        const r = fs.existsSync(d) ? fs.readdirSync(d).find(n => n.startsWith('runtime-')) : undefined;
        return r ? path.join(d, r, 'omo_helper.py') : undefined;
    };
    const helperPid = () => {
        const out = cp.spawnSync('pgrep', ['-f', `${path.join(remoteHome, '.omo-desk')}.*omo_helper.py serve`], { encoding: 'utf8' }).stdout.trim();
        return out ? Number(out.split('\n')[0]) : 0;
    };
    return {
        bin, remoteHome, data, helperScript, helperPid, log, tmuxEnv,
        tmux: (...args) => cp.spawnSync(TMUX, args, { stdio: 'ignore', env: tmuxEnv }),
        env: { ...s.env, PATH: `${bin}:${s.env.PATH}` },
        sleep: () => fs.writeFileSync(down, ''), wake: () => fs.rmSync(down, { force: true }),
        stopAll: () => {
            const hs = helperScript();
            if (hs) cp.spawnSync(PYTHON, ['-I', '-B', hs, 'stop'], { env: { OMO_DATA: data, PATH: '/usr/bin:/bin' }, timeout: 15000 });
            const pid = helperPid(); if (pid) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
            for (const sock of [`omo-desk-${SHARE}`, 'omo-desk-shared']) cp.spawnSync(TMUX, ['-L', sock, 'kill-server'], { stdio: 'ignore', env: tmuxEnv });
        }
    };
}

/** One Omo window: its own local host, data dir, machine store and IDE id, sharing the machine's desks. */
function ide(s, m, name) {
    const { discoverRuntime } = h.lib('runtime-discovery');
    const { RuntimeHost } = h.lib('runtime-host');
    const { OmoRuntimeServiceImpl } = h.lib('omo-runtime-service');
    const data = path.join(s.root, `ide-${name}`); fs.mkdirSync(data, { recursive: true });
    const env = { ...m.env, OMO_SPATIAL_DATA: data, OMO_SPATIAL_TMUX_SOCKET: `${s.socket}-${name}` };
    const host = new RuntimeHost(discoverRuntime(env, s.home), env);
    const store = new remote.DeskMachineStore(path.join(data, 'machines.json'));
    const router = new remote.DeskRouter(host, store, RUNTIME, env, 15000, undefined, `${name}${process.pid}`, SHARE);
    const box = store.save({ label: 'Desk box', target: 'desk-box' });
    return { host, router, store, box, service: new OmoRuntimeServiceImpl(host, router), socket: `${s.socket}-${name}` };
}

async function openOn(w, stationId, s) {
    await w.service.setDeskMachine({ stationId, machineId: w.box.id });
    const ws = await w.service.openWorkspace({ stationId, projectUri: s.projectUri, name: 'Follow desk' });
    assert.equal(ws.machine?.remote, true, JSON.stringify(ws.machine));
    const tab = ws.tabs.find(t => t.state === 'running');
    const { viewId } = await w.service.attach({ workspaceId: ws.id, tabId: tab.id, cols: 80, rows: 22, stationId });
    return { ws, tab, viewId };
}

const tick = text => { const t = text.split('\n').map(l => l.trim()).filter(l => /^tick \d+$/.test(l)).pop(); return t ? Number(t.split(' ')[1]) : 0; };
const LOOP = 'i=0; while :; do i=$((i+1)); echo "tick $i"; sleep 0.2; done\r';

async function done(s, m, ...ws) {
    for (const w of ws) { try { await w.router.stopAll(); await w.host.stop(); } catch { /* best effort */ } cp.spawnSync(TMUX, ['-L', w.socket, 'kill-server'], { stdio: 'ignore' }); }
    m.stopAll();
    h.killScratchServer(s);
    fs.rmSync(s.root, { recursive: true, force: true });
}

test('a silent laptop does not lock the desk: another Omo window opens the SAME desk and sees it running; the laptop continues after it wakes', { skip, timeout: 120000 }, async () => {
    const s = h.scratch('fy1'); const m = machine(s);
    const laptop = ide(s, m, 'lap'), pc = ide(s, m, 'pc');
    let frozen;
    try {
        const a = await openOn(laptop, 'desk-1', s);
        await h.pollUntil(laptop.service, a.viewId, t => /\$\s*$/m.test(t), 15000);
        await laptop.service.input({ viewId: a.viewId, data: LOOP });
        const before = tick((await h.pollUntil(laptop.service, a.viewId, t => tick(t) >= 3, 15000)).text);
        assert.ok(before >= 3);
        // Lid closes: the laptop's ssh (and the IDE side of it) stops dead, its link stays half-open.
        const laptopRemote = laptop.router.remoteFor(laptop.box);
        frozen = laptopRemote.pid; process.kill(frozen, 'SIGSTOP');
        const t0 = Date.now();
        const b = await openOn(pc, 'desk-1', s);
        const openMs = Date.now() - t0;
        assert.equal(b.ws.id, a.ws.id, 'the same desk, not a new one');
        const seen = tick((await h.pollUntil(pc.service, b.viewId, t => tick(t) > before + 5, 15000)).text);
        assert.ok(seen > before + 5, `the loop kept running while the laptop slept (laptop saw ${before}, PC sees ${seen})`);
        assert.ok(openMs < 10000, `PC opened it in ${openMs} ms`);
        const pcInfo = pc.router.remoteFor(pc.box).helperInfo;
        assert.equal(pcInfo?.otherClients, 1, 'the helper still counts the sleeping laptop');
        // Wake: the laptop's link is still there; its next poll sees the loop further on.
        process.kill(frozen, 'SIGCONT'); frozen = undefined;
        const after = tick((await h.pollUntil(laptop.service, a.viewId, t => tick(t) > seen, 15000)).text);
        assert.ok(after > seen, `laptop continues after wake (${after} > ${seen})`);
    } finally {
        if (frozen) try { process.kill(frozen, 'SIGCONT'); } catch { /* gone */ }
        await done(s, m, laptop, pc);
    }
});

test('Your machines: awake with its shared desks and busy tabs; asleep after it stops answering; offline if never seen; one ssh each, bounded', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('fy2'); const m = machine(s);
    const a = ide(s, m, 'a'), b = ide(s, m, 'b');
    try {
        b.store.save({ label: 'Old laptop', target: 'never-seen' });
        let list = await b.service.listMachineDesks();
        assert.equal(list.length, 2);
        const box0 = list.find(x => x.machineId === b.box.id);
        assert.equal(box0.state, 'awake', box0.message);
        assert.equal(box0.helper, false, 'no helper yet: list never starts one');
        assert.equal(m.helperPid(), 0, 'listing did not start a helper');
        assert.equal(list.find(x => x.target === 'never-seen').state, 'offline');
        const d = await openOn(a, 'desk-7', s);
        await h.pollUntil(a.service, d.viewId, t => /\$\s*$/m.test(t), 15000);
        await a.service.input({ viewId: d.viewId, data: 'sleep 30\r' });
        await new Promise(r => setTimeout(r, 1500));
        const calls = fs.readFileSync(m.log, 'utf8').split('\n').filter(Boolean).length;
        list = await b.service.listMachineDesks();
        assert.equal(fs.readFileSync(m.log, 'utf8').split('\n').filter(Boolean).length - calls, 2, 'one ssh per machine');
        const box = list.find(x => x.machineId === b.box.id);
        assert.equal(box.helper, true); assert.equal(box.versionOk, true);
        assert.equal(box.clients, 1, 'window A is connected');
        const desk = box.desks.find(x => x.workspaceId === d.ws.id);
        assert.ok(desk, JSON.stringify(box.desks));
        assert.ok(desk.tabs.some(t => t.busy), 'the running sleep shows as busy');
        assert.deepEqual(desk.stations, ['desk-7']);
        // The machine sleeps (stops answering): it is "asleep" (seen before), never a hang.
        m.sleep();
        const t0 = Date.now();
        list = await b.service.listMachineDesks();
        assert.ok(Date.now() - t0 < 12000);
        const sleeping = list.find(x => x.machineId === b.box.id);
        assert.equal(sleeping.state, 'asleep'); assert.match(sleeping.message, /Desk box is not answering: asleep, lid closed or offline/);
        assert.ok(fs.existsSync(path.join(s.root, 'ide-b', 'machines-seen.json')), 'last seen kept for the next session');
        m.wake();
    } finally { m.wake(); await done(s, m, a, b); }
});

test('"Use here": a second window points its desk at a desk the first window made, and types into the same shell', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('fy3'); const m = machine(s);
    const a = ide(s, m, 'a'), b = ide(s, m, 'b');
    try {
        const d = await openOn(a, 'desk-1', s);
        await h.pollUntil(a.service, d.viewId, t => /\$\s*$/m.test(t), 15000);
        const otherProject = path.join(s.root, 'other project'); fs.mkdirSync(otherProject);
        const otherUri = require('node:url').pathToFileURL(otherProject).href;
        await b.service.useSharedDesk({ stationId: 'desk-3', projectUri: otherUri, machineId: b.box.id, workspaceId: d.ws.id });
        const ws = await b.service.openWorkspace({ stationId: 'desk-3', projectUri: otherUri, name: 'Desk 3' });
        assert.equal(ws.id, d.ws.id, 'B\'s desk 3 is A\'s desk 1');
        const tab = ws.tabs.find(t => t.state === 'running');
        const v = await b.service.attach({ workspaceId: ws.id, tabId: tab.id, cols: 80, rows: 22 });
        const marker = `from-b-${process.pid}`;
        await b.service.input({ viewId: v.viewId, data: `echo ${marker}\r` });
        const seenByA = await h.pollUntil(a.service, d.viewId, t => t.split('\n').some(l => l.trim() === marker), 15000);
        assert.ok(!seenByA.timedOut, 'A sees what B typed');
        await assert.rejects(b.service.useSharedDesk({ stationId: 'desk-3', projectUri: otherUri, machineId: 'nope', workspaceId: d.ws.id }), /no such machine/);
    } finally { await done(s, m, a, b); }
});

test('version skew: an idle helper from another Omo version is replaced; a busy one is refused with one plain line and keeps running', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('fy4'); const m = machine(s);
    const a = ide(s, m, 'a');
    let old;
    try {
        await openOn(a, 'desk-1', s);                       // copies the runtime and starts the helper
        await a.router.stopAll();
        m.stopAll();
        // An "older Omo" helper on that machine: same scripts, another kit hash.
        const hs = m.helperScript();
        const env = { OMO_DATA: m.data, OMO_TMUX_SOCKET: `omo-desk-${SHARE}`, OMO_TMUX: TMUX, OMO_KIT_HASH: '00000000000000aa', PATH: `${path.dirname(TMUX)}:/usr/bin:/bin`, HOME: m.remoteHome, TMUX_TMPDIR: m.tmuxEnv.TMUX_TMPDIR };
        cp.spawn(PYTHON, ['-I', '-B', '-u', hs, 'serve'], { env, detached: true, stdio: 'ignore' }).unref();
        for (let i = 0; i < 100 && !m.helperPid(); i++) await new Promise(r => setTimeout(r, 50));
        const oldPid = m.helperPid(); assert.ok(oldPid);
        // Idle (nobody connected): opening a desk replaces it with this version.
        const ws = await a.service.openWorkspace({ stationId: 'desk-1', projectUri: s.projectUri, name: 'Follow desk' });
        assert.equal(ws.machine.remote, true, JSON.stringify(ws.machine));
        assert.equal(a.router.remoteFor(a.box).helperInfo.kit, remote.runtimeHash(RUNTIME));
        assert.notEqual(m.helperPid(), oldPid, 'old helper replaced');
        await a.router.stopAll();
        m.stopAll();
        // Busy: an older window holds the old helper open, so this window is refused and nothing is stopped.
        cp.spawn(PYTHON, ['-I', '-B', '-u', hs, 'serve'], { env, detached: true, stdio: 'ignore' }).unref();
        for (let i = 0; i < 100 && !m.helperPid(); i++) await new Promise(r => setTimeout(r, 50));
        const busyPid = m.helperPid();
        old = cp.spawn(PYTHON, ['-I', '-B', '-u', hs, 'connect'], { env, stdio: ['pipe', 'pipe', 'ignore'] });
        await new Promise(r => old.stdout.once('data', r));
        old.stdin.write(JSON.stringify({ id: 1, op: 'ws_list', args: {} }) + '\n');      // a real window talks at once
        await new Promise(r => old.stdout.once('data', r));
        a.router.clearFailure(a.box.id);
        const refused = await a.service.openWorkspace({ stationId: 'desk-1', projectUri: s.projectUri, name: 'Follow desk' });
        assert.equal(refused.machine.fallback, true);
        assert.match(refused.machine.notice, /Desk box is running desks for a different Omo version, still used by 1 other Omo window\(s\)\. Update Omo on that computer/);
        assert.ok(!refused.machine.notice.includes('\n'));
        assert.equal(m.helperPid(), busyPid, 'the old helper was not stopped');
        const list = await a.service.listMachineDesks();
        assert.equal(list[0].versionOk, false, 'Your machines flags the version');
    } finally { old?.kill(); await done(s, m, a); }
});

test('forget from one window never ends the shared desks another window uses (only private shares are wiped)', { skip, timeout: 60000 }, async () => {
    const s = h.scratch('fy10'); const m = machine(s);
    const a = ide(s, m, 'a');
    try {
        const d = await openOn(a, 'desk-1', s);
        // the real shared share: a RemoteRuntimeHost with share 'shared' pointed at the same fixture machine
        const shared = new remote.RemoteRuntimeHost(a.box, RUNTIME, m.env, `a${process.pid}`, 20000, 15000, 'shared');
        await shared.start();
        await shared.request('open', { stationId: 'other-window', projectUri: s.projectUri, projectDir: shared.remoteHome, name: 'Other window desk' });
        assert.equal(m.tmux('-L', 'omo-desk-shared', 'has-session').status, 0, 'a shared desk runs');
        await shared.forgetRemote();
        const sharedData = path.join(m.remoteHome, '.omo-desk', 'data-shared');
        assert.ok(fs.existsSync(sharedData), 'shared desks folder kept');
        cp.spawnSync(PYTHON, ['-I', '-B', m.helperScript(), 'stop'], { env: { OMO_DATA: sharedData, PATH: '/usr/bin:/bin' }, timeout: 10000 });
        assert.equal(m.tmux('-L', 'omo-desk-shared', 'has-session').status, 0, 'shared desks still running after forget');
        m.tmux('-L', 'omo-desk-shared', 'kill-server');
        // a private share (tests) is removed completely
        await a.router.forgetAll();
        assert.ok(!fs.existsSync(m.data), 'private share removed');
        assert.notEqual(m.tmux('-L', `omo-desk-${SHARE}`, 'has-session').status, 0, 'private share tmux stopped');
        assert.ok(d.ws.id);
    } finally { await done(s, m, a); }
});

test('helper down: a crashed helper takes its host with it, the desk keeps running, the next request starts a new helper', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('fy5'); const m = machine(s);
    const a = ide(s, m, 'a');
    try {
        const d = await openOn(a, 'desk-1', s);
        await h.pollUntil(a.service, d.viewId, t => /\$\s*$/m.test(t), 15000);
        await a.service.input({ viewId: d.viewId, data: LOOP });
        const before = tick((await h.pollUntil(a.service, d.viewId, t => tick(t) >= 2, 15000)).text);
        const pid = m.helperPid(); assert.ok(pid);
        const hostPid = Number(fs.readFileSync(path.join(m.data, 'spatial-host.lock'), 'utf8'));
        process.kill(pid, 'SIGKILL');
        await new Promise(r => setTimeout(r, 1500));
        assert.throws(() => process.kill(hostPid, 0), 'the host does not outlive its helper');
        const t0 = Date.now();
        const ws = await a.service.openWorkspace({ stationId: 'desk-1', projectUri: s.projectUri, name: 'Follow desk' });
        const back = Date.now() - t0;
        assert.equal(ws.id, d.ws.id); assert.equal(ws.machine.remote, true);
        assert.notEqual(m.helperPid(), pid);
        const v = await a.service.attach({ workspaceId: ws.id, tabId: ws.tabs.find(t => t.state === 'running').id, cols: 80, rows: 22 });
        const seen = tick((await h.pollUntil(a.service, v.viewId, t => tick(t) > before + 3, 15000)).text);
        assert.ok(seen > before + 3, `desk kept running across the helper crash (${before} -> ${seen}); back in ${back} ms`);
        assert.ok(fs.readFileSync(path.join(m.data, 'helper.log'), 'utf8').includes('helper up'), 'helper.log written');
        assert.equal(fs.statSync(path.join(m.data, 'helper.sock')).mode & 0o777, 0o600, 'socket is 0600');
    } finally { await done(s, m, a); }
});

test('opt-in autostart: a launchd agent on a Mac, a systemd user unit on Linux; no sudo; off removes them', () => {
    const facts = { os: 'Darwin', arch: 'x86_64', home: '/Users/me two', path: '/usr/local/bin:/usr/bin:/bin', tmux: '/usr/local/bin/tmux', tmuxVersion: 'tmux 3.5',
        python: '/Users/me two/.omo-desk/python/bin/python3', pythonVersion: '3.12', bash: '/bin/bash', runtime: true, agents: [] };
    const mac = remote.autostartScript(facts, true);
    assert.match(mac, /space\.omo\.desk-helper\.plist/); assert.match(mac, /launchctl bootstrap "gui\/\$\(id -u\)"/);
    assert.match(mac, /<key>RunAtLoad<\/key><true\/>/); assert.match(mac, /omo_helper\.py 2>\/dev\/null \| head -n 1\)/); assert.match(mac, /"\$H" serve/);
    assert.match(mac, /OMO_TMUX_SOCKET='omo-desk-shared'/);
    assert.ok(!/sudo|pmset/.test(mac), 'never sudo');
    const macOff = remote.autostartScript(facts, false);
    assert.match(macOff, /launchctl bootout/); assert.match(macOff, /rm -f/); assert.ok(!/OMO_EOF/.test(macOff));
    const linux = remote.autostartScript({ ...facts, os: 'Linux', home: '/home/me', python: '/usr/bin/python3' }, true);
    assert.match(linux, /omo-desk-helper\.service/); assert.match(linux, /systemctl --user enable/); assert.match(linux, /Restart=on-failure/);
    assert.match(linux, /KillMode=process/, 'stopping the unit never kills the desks');
    assert.match(linux, /linger=yes/);
    assert.ok(!/(^|\s)sudo\s/m.test(linux.split('\n').filter(l => !l.includes('loginctl show-user')).join('\n')), 'never sudo');
    assert.throws(() => remote.autostartScript({ ...facts, python: "/x/o'neil/python3" }, true), /path Omo cannot use/);
    // the probe reports it
    const p = remote.parseProbe(['omo-probe-v1', 'os=Linux', 'home=/home/me', 'autostart=1', 'linger=1', 'omo-probe-end'].join('\n'));
    assert.equal(p.autostart, true); assert.equal(p.linger, true);
});

test('opt-in autostart script, executed with recorder systemctl/loginctl in a scratch HOME: on writes + enables, off removes; a refusing systemd reports failed and leaves nothing', { skip, timeout: 30000 }, async () => {
    // The script runs for real under /bin/sh; systemctl/loginctl are recorders (the real round trip is follow-you-autostart-live.cjs).
    const s = h.scratch('fy6');
    try {
        const fake = path.join(s.root, 'fakebin'); fs.mkdirSync(fake);
        const rec = path.join(s.root, 'calls.log');
        for (const n of ['systemctl', 'loginctl']) fs.writeFileSync(path.join(fake, n), `#!/bin/sh\necho "${n} $*" >> '${rec}'\n[ "$1" = show-user ] && echo yes\nexit 0\n`, { mode: 0o755 });
        const facts = { os: 'Linux', arch: 'x86_64', home: s.home, path: '/usr/bin:/bin', tmux: TMUX, tmuxVersion: '', python: PYTHON, pythonVersion: '3.12', bash: '/bin/bash', runtime: true, agents: [] };
        const run = on => cp.spawnSync('/bin/sh', ['-s'], { input: remote.autostartScript(facts, on), env: { HOME: s.home, PATH: `${fake}:/usr/bin:/bin` }, encoding: 'utf8' });
        let r = run(true);
        assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /autostart=on/); assert.match(r.stdout, /linger=yes/);
        const unit = path.join(s.home, '.config/systemd/user/omo-desk-helper.service');
        assert.ok(fs.existsSync(unit)); assert.ok(fs.existsSync(path.join(s.home, '.omo-desk/autostart.sh')));
        assert.equal(fs.statSync(path.join(s.home, '.omo-desk/autostart.sh')).mode & 0o777, 0o700);
        const sh = cp.spawnSync('/bin/sh', ['-n', path.join(s.home, '.omo-desk/autostart.sh')]);
        assert.equal(sh.status, 0, 'the autostart script parses');
        assert.match(fs.readFileSync(rec, 'utf8'), /systemctl --user enable omo-desk-helper\.service/);
        r = run(false);
        assert.match(r.stdout, /autostart=off/); assert.ok(!fs.existsSync(unit)); assert.ok(!fs.existsSync(path.join(s.home, '.omo-desk/autostart.sh')));
        // no user bus over ssh: systemctl fails -> failed with a reason, and no files are left behind
        fs.writeFileSync(path.join(fake, 'systemctl'), `#!/bin/sh\necho "Failed to connect to bus" >&2\nexit 1\n`, { mode: 0o755 });
        r = run(true);
        assert.match(r.stdout, /autostart=failed:systemd --user is not available/); assert.doesNotMatch(r.stdout, /autostart=on/);
        assert.ok(!fs.existsSync(unit), 'no unit left'); assert.ok(!fs.existsSync(path.join(s.home, '.omo-desk/autostart.sh')), 'no script left');
    } finally { fs.rmSync(s.root, { recursive: true, force: true }); }
});

test('the gap this closes: without the helper a second window is refused while the laptop link is half-open', { skip, timeout: 60000 }, async () => {
    const s = h.scratch('fy7'); const m = machine(s);
    const { discoverRuntime } = h.lib('runtime-discovery');
    const { RuntimeHost } = h.lib('runtime-host');
    const mk = name => { const data = path.join(s.root, `old-${name}`); fs.mkdirSync(data); const env = { ...m.env, OMO_SPATIAL_DATA: data };
        const host = new RuntimeHost(discoverRuntime(env, s.home), env); const store = new remote.DeskMachineStore(path.join(data, 'machines.json'));
        // share null + the same IDE id: the pre-helper behaviour (each window owns the host)
        return { host, store, router: new remote.DeskRouter(host, store, RUNTIME, env, 15000, undefined, `same${process.pid}`, null) };
    };
    const a = mk('a'), b = mk('b');
    let frozen;
    try {
        const ma = a.store.save({ label: 'Desk box', target: 'desk-box' });
        const ra = a.router.remoteFor(ma);
        await ra.request('ws_list');
        frozen = ra.pid; process.kill(frozen, 'SIGSTOP');
        const rb = b.router.remoteFor(b.store.save({ label: 'Desk box', target: 'desk-box' }));
        await assert.rejects(rb.request('ws_list'), /another Omo spatial runtime host/);
    } finally {
        if (frozen) try { process.kill(frozen, 'SIGCONT'); } catch { /* gone */ }
        for (const w of [a, b]) { await w.router.forgetAll().catch(() => undefined); await w.host.stop(); }
        m.tmux('-L', `omo-desk-same${process.pid}`, 'kill-server');
        h.killScratchServer(s); fs.rmSync(s.root, { recursive: true, force: true });
    }
});

test('a window that stops reading (asleep mid-frame) never stalls the other windows: it is dropped, they keep getting answers', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('fy8'); const m = machine(s);
    const a = ide(s, m, 'a'), b = ide(s, m, 'b');
    const net = require('node:net');
    let raw;
    try {
        await openOn(a, 'desk-1', s); await a.router.stopAll(); m.stopAll();   // copy the runtime there, then restart the helper
        // the same helper (its kit = its runtime folder), with a small queue bound so the test reaches it quickly
        cp.spawn(PYTHON, ['-I', '-B', '-u', m.helperScript(), 'serve'], { detached: true, stdio: 'ignore',
            env: { OMO_DATA: m.data, OMO_TMUX_SOCKET: `omo-desk-${SHARE}`, OMO_TMUX: TMUX, PATH: `${path.dirname(TMUX)}:/usr/bin:/bin`, HOME: m.remoteHome, TMUX_TMPDIR: m.tmuxEnv.TMUX_TMPDIR, OMO_HELPER_QUEUE_BYTES: '262144' } }).unref();
        for (let i = 0; i < 100 && !fs.existsSync(path.join(m.data, 'helper.sock')); i++) await new Promise(r => setTimeout(r, 50));
        const d = await openOn(a, 'desk-1', s);
        await h.pollUntil(a.service, d.viewId, t => /\$\s*$/m.test(t), 15000);
        // A raw client that asks for big replies (full-screen frames) and never reads them: its socket buffer and then
        // its queue in the helper fill up, like a laptop that fell asleep while frames were in flight.
        await a.service.input({ viewId: d.viewId, data: 'for i in $(seq 1 200); do echo "line $i $(printf %0120d 0)"; done\r' });
        await h.pollUntil(a.service, d.viewId, t => t.includes('line 200'), 15000);
        raw = net.connect(path.join(m.data, 'helper.sock'));
        await new Promise((res, rej) => { raw.once('connect', res); raw.once('error', rej); });
        raw.pause();
        let req = ''; for (let i = 1; i <= 300; i++) req += JSON.stringify({ id: i, op: 'poll', args: { viewId: d.viewId, afterSequence: 0 } }) + '\n';
        raw.write(req);
        await new Promise(r => setTimeout(r, 4000));
        // Window A still gets answers at once, and B can open the same desk.
        const t0 = Date.now();
        const r = await h.pollUntil(a.service, d.viewId, () => true, 3000);
        const ws = await b.service.openWorkspace({ stationId: 'desk-1', projectUri: s.projectUri, name: 'Follow desk' });
        const ms = Date.now() - t0;
        assert.equal(r.state, 'live');
        assert.ok(ms < 8000, `other windows answered in ${ms} ms while one window was not reading`);
        assert.equal(b.store.deskMachine('desk-1'), undefined, 'B opened locally (no machine chosen)');
        await b.service.setDeskMachine({ stationId: 'desk-1', machineId: b.box.id });
        const shared = await b.service.openWorkspace({ stationId: 'desk-1', projectUri: s.projectUri, name: 'Follow desk' });
        assert.equal(shared.id, d.ws.id, 'B reaches the same desk');
        assert.notEqual(ws.id, undefined);
        await new Promise(res => setTimeout(res, 500));
        assert.match(fs.readFileSync(path.join(m.data, 'helper.log'), 'utf8'), /dropping a client: (too far behind|send timed out)/, 'the stalled window was dropped');
    } finally { raw?.destroy(); await done(s, m, a, b); }
});

test('two `serve` at once (autostart + a window): exactly one helper wins and keeps serving; the other exits 0', { skip, timeout: 60000 }, async () => {
    const s = h.scratch('fy9'); const m = machine(s);
    const a = ide(s, m, 'a');
    try {
        await openOn(a, 'desk-1', s);                     // copies the runtime there
        await a.router.stopAll(); m.stopAll();
        const hs = m.helperScript();
        const env = { OMO_DATA: m.data, OMO_TMUX_SOCKET: `omo-desk-${SHARE}`, OMO_TMUX: TMUX, PATH: `${path.dirname(TMUX)}:/usr/bin:/bin`, HOME: m.remoteHome, TMUX_TMPDIR: m.tmuxEnv.TMUX_TMPDIR };
        const runs = [0, 1, 2].map(() => cp.spawn(PYTHON, ['-I', '-B', '-u', hs, 'serve'], { env, detached: true, stdio: ['ignore', 'ignore', 'pipe'] }));
        const exits = await Promise.all(runs.map(c => new Promise(r => { const t = setTimeout(() => r('running'), 4000); c.once('exit', code => { clearTimeout(t); r(code); }); })));
        assert.equal(exits.filter(x => x === 'running').length, 1, `one helper keeps running: ${JSON.stringify(exits)}`);
        assert.deepEqual(exits.filter(x => x !== 'running'), [0, 0], 'the others exit 0 (already running)');
        await new Promise(r => setTimeout(r, 11000));       // past the socket watchdog
        const list = cp.spawnSync(PYTHON, ['-I', '-B', hs, 'list'], { env, encoding: 'utf8', timeout: 10000 });
        assert.equal(JSON.parse(list.stdout.trim()).helper, true, 'the winner still serves after the watchdog');
        runs.forEach(c => { try { process.kill(c.pid, 0); } catch { /* exited */ } });
    } finally { await done(s, m, a); }
});
