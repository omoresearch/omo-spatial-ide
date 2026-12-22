// host-lock (Kaviru, 22 Dec 2026): "runtime host unavailable: runtime host exited (1) during start: omo-spatial-host:
// another Omo spatial runtime host (pid N) is using this data directory (...)".
//
// Reproduced on the Intel MacBook with the real look5 app: when the app dies hard (crash, force quit of its process
// tree), its IDE backend and runtime host keep running with no window, re-parented to launchd. That host keeps the
// data-folder lock, so the next Omo is refused with the raw line above on every desk.
//
// These tests use REAL processes: a real runtime host (python -I -B -u runtime/omo_spatial_host.py) holding the lock
// with a live desk, and the real RuntimeHost supervisor + OmoRuntimeServiceImpl of the next Omo on the same folder.
//   1. a leftover host (its Omo is gone) is stopped cleanly and replaced; the desk keeps running and is reused;
//   2. a host whose Omo still has a window connected is never stopped: one plain line + a Try again button, no pid,
//      path or stack text;
//   3. the data-folder lock still refuses a second writer (the guard is not weakened);
//   4. the UI: the plain line and the Try again button, and the button reopens the desk.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const cp = require('node:child_process');
const h = require('./runtime-test-helpers.cjs');

const RUNTIME = path.resolve(__dirname, '../../runtime');
const HOST_SCRIPT = path.join(RUNTIME, 'omo_spatial_host.py');
const skip = h.findTmux() && h.findPython() ? false : 'tmux or python3 not available on this machine';

/**
 * A stand-in for an Omo backend that owns a real runtime host over its stdio pipe, like runtime-host.ts does.
 * Its argv names backend/main.js (what host_takeover.py looks for). `window` opens a TCP connection to it, like a
 * browser window. `orphan` re-parents it to init: we start it through a short-lived shell, as the app's launcher was.
 */
function fakeBackend(s, label, { orphan }) {
    const dir = path.join(s.root, `${label}-app`, 'browser-app', 'lib', 'backend');
    fs.mkdirSync(dir, { recursive: true });
    const main = path.join(dir, 'main.js');
    fs.writeFileSync(main, `
const cp = require('node:child_process'), net = require('node:net'), fs = require('node:fs');
const env = { ...process.env, OMO_DATA: ${JSON.stringify(s.data)}, OMO_TMUX_SOCKET: ${JSON.stringify(s.socket)}, OMO_TMUX: ${JSON.stringify(s.env.OMO_SPATIAL_TMUX)}, OMO_SLEEP_AFTER: '0' };
const host = cp.spawn(${JSON.stringify(s.env.OMO_SPATIAL_PYTHON)}, ['-I', '-B', '-u', ${JSON.stringify(HOST_SCRIPT)}], { env, cwd: ${JSON.stringify(s.data)}, stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '', ready = false, n = 1; const waiting = new Map();
host.stdout.on('data', c => { buf += c; let i; while ((i = buf.indexOf('\\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
  if (m.id === 0) { ready = true; continue; } const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } } });
const call = (op, args) => new Promise(r => { const id = n++; waiting.set(id, r); host.stdin.write(JSON.stringify({ id, op, args }) + '\\n'); });
const srv = net.createServer(sock => { sock.on('data', async d => { for (const line of String(d).split('\\n').filter(Boolean)) { const q = JSON.parse(line); sock.write(JSON.stringify(await call(q.op, q.args)) + '\\n'); } }); });
// Theia-like graceful stop: SIGTERM -> shutdown op to the host over its pipe, then exit.
process.on('SIGTERM', () => { host.stdin.write(JSON.stringify({ id: -1, op: 'shutdown' }) + '\\n'); host.once('exit', () => process.exit(0)); setTimeout(() => process.exit(1), 4000); });
srv.listen(0, '127.0.0.1', () => { const iv = setInterval(() => { if (ready) { clearInterval(iv); fs.writeFileSync(${JSON.stringify(path.join(s.root, `${label}.json`))}, JSON.stringify({ pid: process.pid, host: host.pid, port: srv.address().port })); } }, 50); });
`);
    const node = process.execPath;
    const info = path.join(s.root, `${label}.json`);
    if (orphan) {
        // sh starts the backend in the background and exits at once: the backend is re-parented (init / subreaper).
        cp.spawnSync('/bin/sh', ['-c', `"${node}" "${main}" </dev/null >/dev/null 2>&1 &`], { env: { PATH: '/usr/bin:/bin', HOME: s.home } });
    } else {
        cp.spawn(node, [main], { env: { PATH: '/usr/bin:/bin', HOME: s.home }, stdio: 'ignore' });
    }
    return waitFor(() => fs.existsSync(info) && JSON.parse(fs.readFileSync(info, 'utf8')), 20000, `${label} backend ready`);
}

async function waitFor(fn, ms, what) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = fn(); if (v) return v; } catch { /* not yet */ }
        await new Promise(r => setTimeout(r, 100));
    }
    throw new Error(`timed out: ${what}`);
}

function ask(port, op, args = {}) {
    return new Promise((resolve, reject) => {
        const sock = net.connect(port, '127.0.0.1', () => sock.write(JSON.stringify({ op, args }) + '\n'));
        let buf = ''; sock.on('data', d => { buf += d; if (buf.includes('\n')) { sock.destroy(); resolve(JSON.parse(buf.split('\n')[0])); } });
        sock.on('error', reject);
    });
}

function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }

/** Whether the host_takeover subreaper rule sees "re-parented": on Linux a user session may use a subreaper (systemd --user). */
function parentName(pid) {
    try { const pp = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[1]; return pp === '1' ? 'init' : fs.readFileSync(`/proc/${pp}/comm`, 'utf8').trim(); } catch { return '?'; }
}

test('a leftover Omo (app gone, server still running, no window) is stopped and replaced; the desk keeps running and is reused', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('hl1');
    let old;
    try {
        old = await fakeBackend(s, 'old', { orphan: true });
        const ws = (await ask(old.port, 'open', { stationId: 'desk-1', projectUri: s.projectUri, projectDir: s.project, name: 'Desk 1' })).result;
        assert.ok(ws && ws.id, 'the old Omo opened a desk');
        // A running loop in the desk shell: it must keep counting through the handover (desks are never restarted).
        const tick = path.join(s.root, 'tick');
        await waitFor(() => h.tmux(s, 'list-panes', '-t', `=omo-${ws.id}`).status === 0, 10000, 'desk pane');
        h.tmux(s, 'send-keys', '-t', `=omo-${ws.id}:`, `i=0; while :; do i=$((i+1)); echo $i > '${tick}'; sleep 0.2; done`, 'Enter');
        await waitFor(() => Number(fs.readFileSync(tick, 'utf8')) > 2, 15000, 'desk loop running');
        const lock = fs.readFileSync(path.join(s.data, 'spatial-host.lock'), 'utf8').trim();
        assert.equal(lock, String(old.host), 'the old host holds the data-folder lock');
        const reaper = parentName(old.pid);
        assert.ok(['init', 'systemd', 'launchd'].includes(reaper), `the leftover backend is re-parented (parent: ${reaper})`);

        const { host, service } = h.makeService(s);
        try {
            const st = await service.status();
            assert.equal(st.available, true, `the next Omo starts instead of refusing: ${st.detail}`);
            assert.ok(!alive(old.host) && !alive(old.pid), 'the leftover backend and its host are gone');
            const hostPid = host.pid;
            const again = await service.openWorkspace({ stationId: 'desk-1', projectUri: s.projectUri, name: 'Desk 1' });
            assert.equal(again.id, ws.id, 'the same desk is reused, not a new one');
            assert.equal(host.pid, hostPid, 'later requests reuse the host that replaced the leftover (no second start)');
            const t1 = Number(fs.readFileSync(tick, 'utf8'));
            await new Promise(r => setTimeout(r, 1000));
            assert.ok(Number(fs.readFileSync(tick, 'utf8')) > t1, 'the desk shell kept running through the handover');
            assert.notEqual(fs.readFileSync(path.join(s.data, 'spatial-host.lock'), 'utf8').trim(), String(old.host));
        } finally { await host.stop(); }
    } finally {
        for (const p of [old?.pid, old?.host]) if (p && alive(p)) try { process.kill(p, 'SIGKILL'); } catch { /* gone */ }
        h.killScratchServer(s); fs.rmSync(s.root, { recursive: true, force: true });
    }
});

test('an Omo with a window connected is never stopped: one plain line and a Try again button, no pid, path or stack', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('hl2');
    let old, win;
    try {
        old = await fakeBackend(s, 'busy', { orphan: true });
        const ws = (await ask(old.port, 'open', { stationId: 'desk-1', projectUri: s.projectUri, projectDir: s.project, name: 'Desk 1' })).result;
        win = net.connect(old.port, '127.0.0.1');                       // a browser window of that other Omo
        await new Promise(r => win.once('connect', r));
        const before = fs.readFileSync(path.join(s.data, 'workspaces.json'), 'utf8');

        const { host, service } = h.makeService(s);
        try {
            const st = await service.status();
            assert.equal(st.available, false);
            assert.equal(st.blocked, 'busy');
            assert.equal(st.detail, 'Another Omo window is using your desks. Close it, then press Try again.');
            assert.doesNotMatch(st.detail, /pid|\/|exited|runtime host|data directory|\d{3,}/, 'no pid, path or stack text');
            assert.ok(alive(old.host) && alive(old.pid), 'the other Omo keeps running');
            assert.equal(fs.readFileSync(path.join(s.data, 'workspaces.json'), 'utf8'), before, 'its workspaces are untouched');
            assert.equal((await ask(old.port, 'ws_list')).result[0].id, ws.id, 'the other Omo still serves its desk');

            // The person closes the other window and presses Try again: now it is a leftover and is replaced.
            win.destroy(); win = undefined;
            const fixed = await service.fixHost();
            assert.equal(fixed.available, true, `Try again starts this Omo once the other window is closed: ${fixed.detail}`);
            assert.equal((await service.openWorkspace({ stationId: 'desk-1', projectUri: s.projectUri, name: 'Desk 1' })).id, ws.id);
        } finally { await host.stop(); }
    } finally {
        win?.destroy();
        for (const p of [old?.pid, old?.host]) if (p && alive(p)) try { process.kill(p, 'SIGKILL'); } catch { /* gone */ }
        h.killScratchServer(s); fs.rmSync(s.root, { recursive: true, force: true });
    }
});

test('the lock still refuses a second writer: a host that cannot be proven a leftover is never stopped', { skip, timeout: 60000 }, async () => {
    const s = h.scratch('hl3');
    // A host whose parent is THIS test process (not an Omo backend, not re-parented): "owned by another program".
    const env = { PATH: '/usr/bin:/bin', HOME: s.home, OMO_DATA: s.data, OMO_TMUX_SOCKET: s.socket, OMO_TMUX: s.env.OMO_SPATIAL_TMUX, OMO_SLEEP_AFTER: '0' };
    const first = cp.spawn(s.env.OMO_SPATIAL_PYTHON, ['-I', '-B', '-u', HOST_SCRIPT], { env, cwd: s.data, stdio: ['pipe', 'pipe', 'ignore'] });
    try {
        await new Promise(r => first.stdout.once('data', r));
        const { host, service } = h.makeService(s);
        try {
            const st = await service.status();
            assert.equal(st.available, false, 'two writers on one data folder stay impossible');
            assert.equal(st.blocked, 'busy');
            assert.equal(first.exitCode, null, 'the first host was not stopped');
        } finally { await host.stop(); }
    } finally {
        first.stdin.end(JSON.stringify({ id: -1, op: 'shutdown' }) + '\n');
        await new Promise(r => first.once('exit', r));
        h.killScratchServer(s); fs.rmSync(s.root, { recursive: true, force: true });
    }
});

test('concurrent requests during a takeover share ONE start: no second host, no self-lockout (review #1)', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('hl4');
    let old;
    try {
        old = await fakeBackend(s, 'old', { orphan: true });
        await ask(old.port, 'open', { stationId: 'desk-1', projectUri: s.projectUri, projectDir: s.project, name: 'Desk 1' });
        const { host, service } = h.makeService(s);
        try {
            // What the frontend does at load: several RPCs at once, while the takeover (1.5 s+) runs.
            const first = service.status();
            await new Promise(r => setTimeout(r, 600));
            const more = await Promise.all([service.status(), service.listWorkspaces(), service.status()].map(p => p.then(v => v, e => e)));
            const st = await first;
            assert.equal(st.available, true, st.detail);
            for (const r of more) assert.ok(!(r instanceof Error), `a concurrent request failed: ${r && r.message}`);
            const pid = host.pid;
            assert.ok(pid, 'one host is tracked');
            for (let i = 0; i < 3; i++) { await service.listWorkspaces(); assert.equal(host.pid, pid, 'later requests keep the same host'); }
            assert.equal(fs.readFileSync(path.join(s.data, 'spatial-host.lock'), 'utf8').trim(), String(pid), 'the tracked host is the one holding the lock');
        } finally { await host.stop(); }
    } finally {
        for (const p of [old?.pid, old?.host]) if (p && alive(p)) try { process.kill(p, 'SIGKILL'); } catch { /* gone */ }
        h.killScratchServer(s); fs.rmSync(s.root, { recursive: true, force: true });
    }
});

test('stop() during a takeover starts no host afterwards (review #2)', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('hl5');
    let old;
    try {
        old = await fakeBackend(s, 'old', { orphan: true });
        await ask(old.port, 'open', { stationId: 'desk-1', projectUri: s.projectUri, projectDir: s.project, name: 'Desk 1' });
        const { host, service } = h.makeService(s);
        // Hold the takeover open, then stop() the host while it runs: exactly the backend shutting down mid-handover.
        const real = host.takeover.bind(host);
        let inTakeover; const entered = new Promise(r => { inTakeover = r; });
        host.takeover = async (...a) => { inTakeover(); const out = await real(...a); await new Promise(r => setTimeout(r, 500)); return out; };
        const st = service.status();
        await entered;
        await host.stop();
        const res = await st;
        assert.equal(res.available, false, 'the stopped host does not report a fresh start');
        await new Promise(r => setTimeout(r, 1500));
        assert.equal(host.pid, undefined, 'no host is left running after stop()');
        const lock = (() => { try { return fs.readFileSync(path.join(s.data, 'spatial-host.lock'), 'utf8').trim(); } catch { return ''; } })();
        assert.ok(!lock || !alive(Number(lock)), `nothing holds the folder after stop() (lock ${lock})`);
    } finally {
        for (const p of [old?.pid, old?.host]) if (p && alive(p)) try { process.kill(p, 'SIGKILL'); } catch { /* gone */ }
        h.killScratchServer(s); fs.rmSync(s.root, { recursive: true, force: true });
    }
});

test('a busy verdict is remembered: polls do not look at the other Omo again until Try again (review #3), and no request shows raw text (review #4)', { skip, timeout: 90000 }, async () => {
    const s = h.scratch('hl6');
    let old, win;
    try {
        old = await fakeBackend(s, 'busy', { orphan: true });
        win = net.connect(old.port, '127.0.0.1'); await new Promise(r => win.once('connect', r));
        const { host, service } = h.makeService(s);
        try {
            let looks = 0; const real = host.takeover.bind(host); host.takeover = (...a) => { looks++; return real(...a); };
            assert.equal((await service.status()).blocked, 'busy');
            for (let i = 0; i < 4; i++) {
                assert.equal((await service.status()).blocked, 'busy');
                const err = await service.openWorkspace({ stationId: 'desk-1', projectUri: s.projectUri, name: 'Desk 1' }).then(() => undefined, e => e);
                assert.ok(err, 'opening a desk is refused while the other Omo is in use');
                assert.doesNotMatch(err.message, /pid|\/|exited|data directory|runtime host/, `plain words on every request: ${err.message}`);
            }
            assert.equal(looks, 1, 'the other Omo was looked at once, not on every poll');
            win.destroy(); win = undefined;
            assert.equal((await service.fixHost()).available, true, 'Try again looks again at once');
            assert.equal(looks, 2);
        } finally { await host.stop(); }
    } finally {
        win?.destroy();
        for (const p of [old?.pid, old?.host]) if (p && alive(p)) try { process.kill(p, 'SIGKILL'); } catch { /* gone */ }
        h.killScratchServer(s); fs.rmSync(s.root, { recursive: true, force: true });
    }
});

test('UI: a blocked desk shows one plain line and a Try again button; it asks the backend and reopens the desk', async () => {
    const H = require('./frontend-runtime-helpers.cjs');
    const React = require('react'); const { renderToStaticMarkup } = require('react-dom/server');
    const { RuntimeConsoleStrip } = require('../lib/browser/runtime-console-strip.js');
    const { HOST_STUCK_LINE } = h.lib('runtime-host');
    const stuck = H.hostStatus({ available: false, blocked: 'stuck', detail: HOST_STUCK_LINE });
    const { controller, service } = H.make();
    service.statusValue = stuck;
    await controller.bind({ stationId: 'desk-1', projectUri: 'file:///p/a', name: 'Desk 1' });
    await H.settle();
    assert.equal(controller.state.phase, 'unavailable');
    const html = renderToStaticMarkup(React.createElement(RuntimeConsoleStrip, { state: controller.state, controller }));
    assert.match(html, /data-testid="runtime-fix"[^>]*>Try again</);
    assert.match(html, /Another Omo is still holding your desks\. Quit every Omo window, then press Try again\./);
    assert.doesNotMatch(html, /pid|exited|data directory|runtime host/);
    let fixed = 0;
    service.fixHost = async () => { fixed++; service.statusValue = H.hostStatus(); return service.statusValue; };
    await controller.fixHost();
    await H.settle();
    assert.equal(fixed, 1, 'Try again asked the backend once');
    assert.ok(service.named('openWorkspace').length >= 1, 'the desk opens again after Try again');
    assert.notEqual(controller.state.phase, 'unavailable');
    const busy = renderToStaticMarkup(React.createElement(RuntimeConsoleStrip, { state: { ...controller.state, phase: 'unavailable', host: H.hostStatus({ available: false, blocked: 'busy', detail: 'x' }) }, controller }));
    assert.match(busy, /data-testid="runtime-fix"[^>]*>Try again</);
    const plain = renderToStaticMarkup(React.createElement(RuntimeConsoleStrip, { state: { ...controller.state, phase: 'unavailable', host: H.hostStatus({ available: false, detail: 'tmux was not found.' }) }, controller }));
    assert.doesNotMatch(plain, /runtime-fix/, 'other problems get no Try again button');
    controller.dispose?.();
});

test('Quit never waits on a false "unsaved changes" sheet: the workspace service does not veto the unload', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/browser/desktop-shell.ts'), 'utf8');
    assert.match(src, /class OmoWorkspaceService extends WorkspaceService/);
    assert.match(src, /override onWillStop\(\): undefined \{ return undefined; \}/);
    assert.match(src, /override onStop\(\): void \{ this\.setMostRecentlyUsedWorkspace\(\); \}/);
    const mod = fs.readFileSync(path.resolve(__dirname, '../src/browser/omo-frontend-module.ts'), 'utf8');
    assert.match(mod, /rebind\(WorkspaceService\)\.to\(OmoWorkspaceService\)/);
});

test('packaging ships host_takeover.py with the runtime', () => {
    const pkg = fs.readFileSync(path.resolve(__dirname, '../../scripts/package-release.cjs'), 'utf8');
    assert.match(pkg, /'runtime\/host_takeover\.py'/);
});
