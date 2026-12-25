// host desks: in a shared room a desk opens on the room's host computer, in that area's folder, always labelled, and
// NEVER on this computer instead. The invite gives no shell. No network: the ssh here is a fixture that runs locally.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const h = require('./runtime-test-helpers.cjs');
const H = require('./frontend-runtime-helpers.cjs');

const roomHost = require('../lib/common/room-host.js');
const hostDesk = require('../lib/common/host-desk.js');
const { WorldStations } = require('../lib/browser/world-stations.js');
const { RemoteRoomClient } = require('../lib/node/remote-room-client.js');
const remote = h.lib('remote-desk');
const RUNTIME = path.resolve(__dirname, '../../runtime');
const BIN = path.resolve(__dirname, '../../server/omo-room-server.cjs');
const TMUX = h.findTmux(), PYTHON = h.findPython();
const pyOk = PYTHON && cp.spawnSync(PYTHON, ['-c', 'import sys;sys.exit(0 if sys.version_info>=(3,11) else 1)']).status === 0;
const skip = TMUX && pyOk ? false : 'tmux or python3.11+ not available on this machine';
const HOST = { kind: 'ssh', label: 'Linux PC', address: 'pc.example.ts.net', folders: [{ area: 'Baker', folder: '~/work/baker' }, { area: 'HQ', folder: '~/work/hq' }] };
const until = async (fn, ms = 6000) => { const end = Date.now() + ms; for (;;) { const v = fn(); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 20)); } };

test('the host map: a plain address and folders in the person\'s own home; one bad entry refuses the whole map', () => {
    assert.deepEqual(roomHost.parseRoomHost({ ...HOST, secret: 'x' }), HOST);
    for (const address of ['', 'me@pc', '-oProxyCommand=x', 'pc;id', 'pc 1', 'pc:22', '$(id)', 'prod', 'localhost', 'a.localhost', 'localhost.localdomain', '127.0.0.1', '127.1', '0.0.0.0', '0x7f.0.0.1', '010.0.0.1', '10.0.0.256', '1.2.3']) assert.equal(roomHost.parseRoomHost({ ...HOST, address }), undefined, address);
    assert.ok(roomHost.parseRoomHost({ ...HOST, address: '100.64.0.7' })); assert.equal(roomHost.parseRoomHost({ ...HOST, kind: undefined }).kind, 'ssh');
    assert.equal(roomHost.parseRoomHost({ ...HOST, kind: 'cloud', address: 'team-7' }).kind, 'cloud', 'a newer kind is kept, so its desks stop instead of opening here'); assert.equal(roomHost.parseRoomHost({ ...HOST, kind: 'X y' }), undefined);
    for (const folder of ['/etc', '~/../x', '~/a/../b', '~/.ssh', '~/a;id', "~/a'b", '~sam', '~/a/', '', '~/$(id)', '~/a\nb']) {
        assert.equal(roomHost.parseRoomHost({ ...HOST, folders: [HOST.folders[0], { area: 'X', folder }] }), undefined, folder);
    }
    assert.equal(roomHost.parseRoomHost({ ...HOST, folders: [HOST.folders[0], { area: 'baker', folder: '~' }] }), undefined, 'one folder per area');
    assert.equal(roomHost.hostFolder(HOST, ' baker '), '~/work/baker'); assert.equal(roomHost.hostFolder(HOST, 'Antler'), undefined);
});

const at = (x, z) => ({ x, z, rotation: 0 });
const WORLD = { version: 3, revision: 0, entities: [
    { id: 'r1', kind: 'room', label: 'Baker', transform: at(0, 0), width: 10, depth: 8 }, { id: 'r2', kind: 'room', label: 'Antler', transform: at(20, 0), width: 10, depth: 8 },
    { id: 'terminal', kind: 'station', label: 'Baker desk', transform: at(1, 1), station: { name: 'Baker desk', kind: 'shell', tabs: [{ name: 'Shell', kind: 'shell' }], locked: false } },
    { id: 'desk-a', kind: 'station', label: 'Antler desk', transform: at(21, 1), station: { name: 'Antler desk', kind: 'shell', tabs: [{ name: 'Shell', kind: 'shell' }], locked: false } }] };

test('a desk takes the folder of the area it stands in; an area without one opens the home folder and says so', () => {
    const t = hostDesk.hostDeskTarget(HOST, WORLD, 'terminal');
    assert.deepEqual(t, { kind: 'ssh', address: HOST.address, label: 'Linux PC', folder: '~/work/baker', area: 'Baker' });
    const a = hostDesk.hostDeskTarget(HOST, WORLD, 'desk-a'); assert.equal(a.folder, undefined); assert.equal(hostDesk.hostDeskPlace(a), 'home folder');
    assert.notDeepEqual(hostDesk.hostDeskKey('hq', 'terminal', t), hostDesk.hostDeskKey('hq', 'terminal', a), 'another folder is another desk');
    for (const u of ['http://localhost:3000', 'http://127.0.0.1', 'http://[::1]:80/', 'http://0.0.0.0:5']) assert.ok(hostDesk.isLoopbackUrl(u), u);
    for (const u of ['https://example.com', 'http://localhost.example.com', 'nope']) assert.ok(!hostDesk.isLoopbackUrl(u), u);
});

test('bindings: every desk of a shared room says where it runs; host and own computer never share a saved desk', () => {
    const stations = new WorldStations({ service: new H.FakeRuntime(), storage: new H.MemoryStorage(), schedule: () => 0, cancel: () => {}, onChange: () => {} });
    stations.setWorld(WORLD, true);
    const base = { projectUri: 'file:///p/a', roomName: 'Room' }, local = new Set();
    const shared = { roomId: 'hq', host: HOST, here: 'on my Mac', local: id => local.has(id) };
    const solo = stations.binding('terminal', base); assert.equal(solo.where, undefined); assert.equal(solo.host, undefined);
    const there = stations.binding('terminal', { ...base, shared }); assert.equal(there.where, 'on Linux PC'); assert.equal(there.host.folder, '~/work/baker');
    local.add('terminal'); const here = stations.binding('terminal', { ...base, shared });
    assert.equal(here.where, 'on my Mac'); assert.equal(here.host, undefined); assert.equal(here.stationId, solo.stationId, 'my own desk is the one I had before');
    assert.notEqual(there.stationId, here.stationId); assert.notEqual(there.projectUri, here.projectUri);
    assert.equal(stations.binding('terminal', { ...base, shared: { ...shared, host: undefined } }).where, 'on my Mac', 'no host for this role: labelled, on the own computer');
    stations.dispose();
});

test('when the room or its host goes away, a host desk closes and waits for a click; it never reopens on this computer by itself', async () => {
    const service = new HostRuntime(), storage = new H.MemoryStorage(), stations = new WorldStations({ service, storage, schedule: () => 0, cancel: () => {}, onChange: () => {} });
    stations.setWorld(WORLD, true); service.pollQueue.push({ state: 'live', frame: { sequence: 1, cols: 80, rows: 22, lines: ['$'] } });
    const alone = { projectUri: 'file:///p/a', roomName: 'Room' }, inRoom = { ...alone, shared: { roomId: 'hq', host: HOST, here: 'on my Mac', local: () => false } };
    await stations.controller('terminal').bind(stations.binding('terminal', alone)); await H.settle(); assert.equal(service.named('openWorkspace').length, 1, 'I used this desk in my own project before');
    stations.follow('terminal', stations.binding('terminal', inRoom)); await stations.controller('terminal').bind(stations.binding('terminal', inRoom)); await H.settle();
    assert.ok(stations.state('terminal').hostDesk); assert.equal(service.named('openHostDesk').length, 1);
    for (const ctx of [alone, { ...inRoom, shared: { ...inRoom.shared, host: undefined } }]) { stations.reconnectSaved(ctx); stations.follow('terminal', stations.binding('terminal', ctx)); stations.reconnectSaved(ctx); await H.settle(); }
    assert.equal(service.named('openWorkspace').length, 1, 'nothing opened here'); assert.equal(stations.state('terminal').phase, 'idle'); assert.equal(stations.state('terminal').workspace, undefined);
    stations.allow('terminal'); await stations.controller('terminal').bind(stations.binding('terminal', alone)); await H.settle(); assert.equal(service.named('openWorkspace').length, 2, 'a click opens it');
    stations.follow('terminal', stations.binding('terminal', inRoom)); await stations.controller('terminal').bind(stations.binding('terminal', inRoom)); await H.settle();
    stations.projectChanged(); stations.reconnectSaved(alone); await H.settle(); assert.equal(service.named('openWorkspace').length, 3, 'another project reconnects its own saved desks as usual');
    stations.dispose();
});

class HostRuntime extends H.FakeRuntime {
    constructor() { super(); this.answer = undefined; this.login = ''; }
    async openHostDesk(input) { this.record('openHostDesk', input); const g = await this.gate('openHostDesk'); return g ?? this.answer ?? { workspace: { ...JSON.parse(JSON.stringify(this.ws)), machine: { id: 'h', label: 'Linux PC', remote: true } } }; }
    async hostLogin() { return this.login; }
    async setHostLogin(input) { this.record('setHostLogin', input); this.login = input.user; }
}
const BIND = { stationId: 'host-terminal', projectUri: 'file:///omo-room/hq/x', name: 'Baker', where: 'on Linux PC', host: { kind: 'ssh', address: HOST.address, label: 'Linux PC', folder: '~/work/baker', area: 'Baker' } };

test('console: every failure stops the desk with its reason; nothing is ever opened or typed on this computer', async () => {
    for (const kind of ['login', 'folder', 'connect']) {
        const service = new HostRuntime(); service.answer = { failure: { kind, message: `why ${kind}` } };
        const env = H.make({ service });
        await env.controller.bind(BIND); await env.controller.sendInput('rm -rf x\r'); await H.settle();
        assert.equal(env.controller.state.phase, 'error'); assert.deepEqual(env.controller.state.hostFailure, { kind, message: `why ${kind}` });
        assert.match(env.controller.state.statusText, /It was not opened on your own computer either/);
        for (const call of ['openWorkspace', 'attach', 'input', 'paste', 'newTab', 'status']) assert.equal(service.named(call).length, 0, `${kind}: ${call}`);
    }
    const old = new H.FakeRuntime(), env = H.make({ service: old }); // a backend without host desks
    await env.controller.bind(BIND); await H.settle(); assert.equal(env.controller.state.hostFailure.kind, 'connect'); assert.equal(old.named('openWorkspace').length, 0);
});

test('console: my login name is saved and the desk connects; the label and the agent question name the host', async () => {
    const service = new HostRuntime(); service.answer = { failure: { kind: 'login', message: 'log in' } };
    service.pollQueue.push({ state: 'live', frame: { sequence: 1, cols: 80, rows: 22, lines: ['$'] } });
    const env = H.make({ service });
    await env.controller.bind(BIND); await H.settle(); service.answer = undefined;
    await env.controller.useHostLogin(' sam '); await H.settle();
    assert.deepEqual(service.named('setHostLogin')[0].arg, { address: HOST.address, user: 'sam' });
    assert.equal(env.controller.state.phase, 'live'); assert.equal(env.controller.state.hostFailure, undefined);
    assert.match(env.controller.state.statusText, / · on Linux PC · ~\/work\/baker$/);
    await env.controller.requestNewTab('claude'); assert.match(env.controller.state.pending.message, /It runs on Linux PC under your own account/);
    env.controller.cancelPending();
    await env.controller.bindToWorkspace('local-ws'); await env.controller.setDeskMachine('other'); await env.controller.refreshBoard();
    assert.equal(service.named('bindStation').length + service.named('listWorkspaces').length + service.named('openWorkspace').length, 0);
    // back to my own desk: nothing of the host stays behind
    await env.controller.bind({ stationId: 'terminal-1', projectUri: 'file:///p/a', name: 'Mine' }); await H.settle();
    assert.equal(env.controller.state.hostDesk, undefined); assert.equal(service.named('openWorkspace').length, 1);
});

test('console: the host restarted: the desk says its tab was interrupted and offers to start it, not "Reconnecting" for ever', async () => {
    const service = new HostRuntime(), timers = new H.ManualTimers(), { RuntimeConsoleController } = H.loadController();
    service.attach = async () => { throw new Error('tab is interrupted; revive it before attaching'); };
    service.getWorkspace = async () => ({ ...service.ws, tabs: [H.tab('t1', { name: 'Shell', state: 'interrupted' })] });
    const c = new RuntimeConsoleController({ service, schedule: timers.schedule, cancel: timers.cancel, onChange: () => {} });
    await c.bind(BIND); await H.settle(); assert.equal(c.state.phase, 'reconnecting');
    c.pollIntervalChanged(); await c.selectTab('t1'); await H.settle(); assert.equal(c.state.phase, 'interrupted'); assert.match(c.state.statusText, /was interrupted/);
    c.dispose();
});

test('console: a desk moved while it connects never shows or types into the old place', async () => {
    const service = new HostRuntime(), slow = service.hold.openHostDesk = H.deferred(), env = H.make({ service });
    const first = env.controller.bind(BIND); await H.settle(); void env.controller.sendInput('secret\r');
    await env.controller.reconnect({ stationId: 'terminal-1', projectUri: 'file:///p/a', name: 'Mine' });
    slow.resolve({ workspace: { ...service.ws, id: 'far' } }); await first; await H.settle();
    assert.equal(env.controller.state.phase, 'idle'); assert.equal(env.controller.state.workspace, undefined);
    assert.equal(service.named('attach').length + service.named('input').length, 0);
});

/** ssh that logs its target, then runs the command locally in its own home, as sshd would. */
function fixture(mode) {
    const s = h.scratch('hostdesk'), bin = path.join(s.root, 'sshbin'), home = path.join(s.root, 'far'), log = path.join(s.root, 'ssh.log'), tools = path.join(s.root, 'tools');
    for (const d of [bin, home, tools]) fs.mkdirSync(d, { recursive: true });
    fs.symlinkSync(TMUX, path.join(tools, 'tmux')); fs.symlinkSync(PYTHON, path.join(tools, 'python3'));
    const modeFile = path.join(s.root, 'mode'); fs.writeFileSync(modeFile, mode);
    fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/bash\nwhile [ "$1" != "--" ]; do shift; done; shift; echo "$1" >> '${log}'; shift\n`
        + `case "$(cat '${modeFile}')" in auth) echo "Permission denied (publickey)." >&2; exit 255;; down) echo "ssh: connect to host x port 22: Connection refused" >&2; exit 255;; esac\n`
        + `exec env -i HOME='${home}' USER=far SHELL=/bin/bash TMUX_TMPDIR='${s.root}' PATH='${tools}:/usr/bin:/bin' /bin/sh -c "$1"\n`, { mode: 0o755 });
    const { discoverRuntime } = h.lib('runtime-discovery'), { RuntimeHost } = h.lib('runtime-host'), { OmoRuntimeServiceImpl } = h.lib('omo-runtime-service');
    const env = { ...s.env, PATH: `${bin}:${s.env.PATH}` }, host = new RuntimeHost(discoverRuntime(env, s.home), env);
    const asked = []; const request = host.request.bind(host); host.request = (op, ...a) => { asked.push(op); return request(op, ...a); };
    const store = new remote.DeskMachineStore(path.join(s.data, 'machines.json')), share = `h${process.pid}`;
    const router = new remote.DeskRouter(host, store, RUNTIME, env, 15000, undefined, share, share);
    return { s, home, asked, router, store, service: new OmoRuntimeServiceImpl(host, router), set: m => fs.writeFileSync(modeFile, m),
        targets: () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [],
        done: async () => { await router.forgetAll(); await host.stop(); h.killScratchServer(s); fs.rmSync(s.root, { recursive: true, force: true }); } };
}
const OPEN = { stationId: 'host-terminal', projectUri: 'file:///omo-room/hq/x', name: 'Baker', host: BIND.host };

test('backend: no login, a refused login, no answer and a missing folder each stop; the local host is never asked', { skip, timeout: 90000 }, async () => {
    const f = fixture('auth');
    try {
        assert.equal((await f.service.openHostDesk(OPEN)).failure.kind, 'login'); assert.deepEqual(f.targets(), [], 'without a login name nothing is contacted');
        for (const user of ['-oProxyCommand=x', 'a b', 'a@b', '$(id)']) await assert.rejects(f.service.setHostLogin({ address: HOST.address, user }), /login name/);
        await f.service.setHostLogin({ address: HOST.address, user: 'sam' });
        const refused = await f.service.openHostDesk(OPEN); assert.equal(refused.failure.kind, 'login'); assert.match(refused.failure.message, /did not accept the login “sam”.*invite does not give you one/);
        assert.ok(f.targets().every(t => t === `sam@${HOST.address}`));
        f.set('down'); assert.equal((await f.service.openHostDesk({ ...OPEN, retry: true })).failure.kind, 'connect');
        f.set('ok'); const none = await f.service.openHostDesk({ ...OPEN, retry: true }); assert.equal(none.failure.kind, 'folder'); assert.match(none.failure.message, /no folder ~\/work\/baker/);
        assert.ok(!fs.existsSync(path.join(f.home, 'work')), 'no folder is made for you');
        for (const host of [{ ...BIND.host, address: 'me@x' }, { ...BIND.host, folder: '/etc' }, { ...BIND.host, folder: '~/../x' }]) await assert.rejects(f.service.openHostDesk({ ...OPEN, host }), /not allowed/);
        assert.match((await f.service.openHostDesk({ ...OPEN, host: { ...BIND.host, kind: 'cloud', address: 'team-7' } })).failure.message, /Update Omo/);
        assert.deepEqual(f.asked, [], 'the runtime of this computer was never used');
        assert.equal(f.store.list().length, 0, 'the room host is not added to my own machines');
        assert.equal(fs.statSync(path.join(f.s.data, 'room-host-logins.json')).mode & 0o777, 0o600);
    } finally { await f.done(); }
});

test('backend: the desk opens on the host in the area folder, and is still there after the link drops', { skip, timeout: 90000 }, async () => {
    const f = fixture('ok');
    try {
        fs.mkdirSync(path.join(f.home, 'work/baker'), { recursive: true });
        await f.service.setHostLogin({ address: HOST.address, user: 'sam' });
        const { workspace: ws } = await f.service.openHostDesk(OPEN); assert.equal(ws.machine.label, 'Linux PC');
        const { viewId } = await f.service.attach({ workspaceId: ws.id, tabId: ws.tabs[0].id, cols: 100, rows: 22 });
        await f.service.input({ viewId, data: 'echo "at=$(basename "$PWD")" > proof; echo done-$((40+2))\r' });
        const seen = await h.pollUntil(f.service, viewId, t => t.includes('done-42'), 20000); assert.ok(seen.text.includes('done-42'), seen.text);
        assert.equal(fs.readFileSync(path.join(f.home, 'work/baker/proof'), 'utf8').trim(), 'at=baker');
        await f.router.stopAll();
        assert.equal((await f.service.openHostDesk(OPEN)).workspace.id, ws.id, 'same desk after a reconnect');
        assert.deepEqual(f.asked, []);
    } finally { await f.done(); }
});

const memStore = () => { let e; return { token: async () => e && { token: e.token, memberId: e.memberId }, save: async x => { e = x; }, remove: async () => {}, list: async () => [], claim: () => true, release: () => {} }; };
test('room server: only builders and owners get the host, a role change gives or takes it at once, and it holds no login', { timeout: 90000 }, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-host-')), data = path.join(dir, 'd'), run = (...a) => cp.execFileSync(process.execPath, [BIN, ...a, '--data', data], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const key = /^omo1\.\S+/m.exec(run('create-room', '--id', 'hq-room', '--owner', 'Ana'))[0];
    const set = () => run('host', '--room', 'hq-room', '--label', 'Linux PC', '--address', HOST.address, '--folder', 'Baker=~/work/baker', '--folder', 'HQ=~/work/hq'); set();
    assert.throws(() => run('host', '--room', 'hq-room', '--label', 'x', '--address', 'me@pc')); assert.match(run('host', '--room', 'hq-room'), /Baker: ~\/work\/baker/);
    const srv = cp.spawn(process.execPath, [BIN, '--data', data, '--port', '0'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const ana = new RemoteRoomClient({ store: memStore() }), ben = new RemoteRoomClient({ store: memStore() });
    t.after(() => { ana.dispose(); ben.dispose(); srv.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
    const base = await new Promise((ok, no) => { srv.once('exit', () => no(new Error('server exited'))); srv.stdout.once('data', d => ok(JSON.parse(d).url)); });
    const joined = await ana.host({ server: base, roomId: 'hq-room', ownerToken: key }, { name: 'Ana' });
    assert.deepEqual(joined.host, HOST, 'known in the join answer itself, before any desk can open');
    const b = await ben.joinInvite((await ana.createInvite({ role: 'member' })).link, { name: 'Ben' }); assert.equal(b.host, null, 'a member does not get it');
    await ana.setMemberRole(b.selfId, 'builder'); assert.ok(await until(() => ben.status().host)); assert.deepEqual(ben.status().host, HOST);
    await ana.setMemberRole(b.selfId, 'viewer'); assert.ok(await until(() => ben.status().host === null), 'taken away with the role');
    run('host', '--room', 'hq-room', '--clear'); assert.ok(await until(() => ana.status().host === null, 15000), 'removed for people already in'); assert.equal(ben.status().host, null);
});
