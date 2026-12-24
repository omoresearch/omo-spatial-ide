// shared room: areas from the room server, boards that open Discord links, people who glide
// instead of jump on a long link, and the connection check. The last tests use a REAL room server and REAL IDE clients.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const lib = p => require(path.resolve(__dirname, '../lib', p));
const A = lib('common/room-areas.js'), L = lib('common/open-loops.js'), wire = lib('common/room-wire-protocol.js');
const { PeerGlide, stepAside } = lib('browser/movement-smoothing.js'), { RemoteRoomClient, linkStats } = lib('node/remote-room-client.js');
const BIN = path.resolve(__dirname, '../../server/omo-room-server.cjs');
const NOW = 1_800_000_000_000, url = n => `https://discord.com/channels/100000000000000001/${n}`;
const doc = () => ({ format: 'omo-room-areas', version: 1, at: NOW, areas: [
    { name: 'HQ', state: 'needs-you', since: NOW - 3600_000, links: [{ label: '#hq', url: url(100000000000000002n) }] },
    { name: 'Omo IDE', state: 'working', since: NOW, links: [{ label: '#omo-space-ide', url: url(100000000000000003n) }, { label: 'IDE reset', url: url(100000000000000004n) }] }] });

test('areas: only known fields, state words and Discord channel links get through', () => {
    const d = doc();
    d.areas[0].title = 'a card title'; d.areas[0].links.push({ label: 'x', url: 'https://evil.example/' }, { label: 'y', url: 'javascript:alert(1)' }, { label: 'z', url: `${url(100000000000000002n)}@evil.example` });
    d.areas.push({ name: 'Bad', state: 'on fire', links: [] }, { name: 'hq', state: 'quiet', links: [] }, { name: 'line\nbreak', state: 'quiet', links: [] });
    const p = A.parseRoomAreas(d);
    assert.deepEqual(p.areas.map(a => a.name), ['HQ', 'Omo IDE']);
    assert.deepEqual(p.areas[0].links, [{ label: '#hq', url: url(100000000000000002n) }]);
    assert.ok(!JSON.stringify(p).includes('card title'));
    assert.deepEqual(A.parseRoomAreas(d, s => s === 'HQ').areas.map(a => a.name), ['Omo IDE', 'hq'], 'a refused label drops the area');
    for (const bad of [null, 5, {}, { at: 'x', areas: [] }, { at: 1, areas: {} }]) assert.equal(A.parseRoomAreas(bad), undefined);
    assert.deepEqual(wire.parseServerFrame(JSON.stringify({ t: 'areas', ...p })), { t: 'areas', ...p });
    assert.throws(() => wire.parseServerFrame('{"t":"areas"}'));
});

test('a board opens its channel, a note stand the link it names, anything else nothing', () => {
    const p = A.parseRoomAreas(doc());
    assert.equal(A.boardLink(p, { id: 'sign-omo-ide', label: 'Omo IDE' }).label, '#omo-space-ide');
    assert.equal(A.boardLink(p, { id: 'note-omo-ide-3', label: 'IDE reset' }).url, url(100000000000000004n));
    assert.equal(A.boardLink(p, { id: 'note-omo-ide-1', label: 'Now: Working' }), undefined);
    assert.equal(A.boardLink(p, { id: 'sign-elsewhere' }), undefined);
    assert.equal(A.boardLink(p, { id: 'terminal' }), undefined);
    assert.equal(A.boardLink(undefined, { id: 'sign-hq' }), undefined);
    assert.equal(A.areaLinksFor({ phase: 'joined', areas: p }).length, 3);
    assert.deepEqual(A.areaLinksFor({ phase: 'idle', areas: p }), []);
});

test('door signs from areas show the state word only, keep every state, and go grey when the feed is old', () => {
    for (const state of ['needs-you', 'blocked', 'done-check', 'working', 'quiet']) {
        const loops = L.toLoops(L.areaLoopCards([{ name: 'HQ', state, since: NOW - 60_000 }]), [], NOW);
        const [v] = L.areaViews(['HQ'], loops, NOW, { shared: true });
        assert.equal(v.state, state); assert.equal(v.title, ''); assert.equal(v.sign, L.STATE_WORD[state]); assert.equal(v.grey, false);
    }
    const [old] = L.areaViews(['HQ'], L.toLoops(L.areaLoopCards([{ name: 'HQ', state: 'working', since: NOW }]), [], NOW), NOW, { shared: true, sourceAgeMs: A.ROOM_AREAS_STALE_MS + 1, staleMs: A.ROOM_AREAS_STALE_MS });
    assert.ok(old.grey); assert.match(old.word, /not updating/);
});

/** Walk 1.4 m/s for `seconds`, poses sent every 200 ms and received with `delay(i)` ms, drawn at 60 fps. */
function drawn(delay, seconds = 6) {
    const got = []; let last = 0;
    for (let i = 0; i * 200 < seconds * 1000; i++) { last = Math.max(last, i * 200 + delay(i)); got.push({ at: last, x: i * 0.28 }); }
    const g = new PeerGlide({ x: 0, z: 0, yaw: 0 }), glide = [], raw = []; let k = 0, r = 0;
    for (let t = 0; t < seconds * 1000; t += 1000 / 60) { while (k < got.length && got[k].at <= t) { r = got[k].x; g.target({ x: r, z: 0, yaw: 0 }, got[k].at); k++; } g.step(t); glide.push(g.x); raw.push(r); }
    const jump = a => { let m = 0; for (let i = 90; i < a.length; i++) m = Math.max(m, a[i] - a[i - 1]); return m; };
    return { glide: jump(glide), raw: jump(raw), back: glide.some((x, i) => i && x < glide[i - 1] - 1e-9), lag: raw[raw.length - 1] - glide[glide.length - 1] };
}
test('another person glides on a long, uneven link: no jumps, never backwards, little extra lag', () => {
    const jitter = i => 175 + [0, 40, -35, 60, -20, 15, 220, -30][i % 8]; // one retransmit (lost packet) in eight
    const steady = drawn(() => 175), uneven = drawn(jitter);
    assert.ok(steady.raw > 0.27, 'the raw pose jumps a whole step'); assert.ok(steady.glide < 0.04, `steady ${steady.glide}`);
    assert.ok(uneven.raw > 0.5, `raw ${uneven.raw}`); assert.ok(uneven.glide < 0.09, `uneven ${uneven.glide}`);
    assert.ok(!steady.back && !uneven.back); assert.ok(steady.lag < 0.45 && uneven.lag < 0.9, `${steady.lag} ${uneven.lag}`);
});
test('glide: arrives exactly, turns the short way, a teleport does not slide', () => {
    const g = new PeerGlide({ x: 0, z: 0, yaw: 3 });
    assert.equal(g.target({ x: 0, z: 0, yaw: 3 }, 0), false); assert.equal(g.step(10), false);
    g.target({ x: 1, z: 1, yaw: -3 }, 1000); assert.equal(g.step(1100), true);
    assert.ok(g.yaw > 3 && g.yaw < 3.3, `short way round: ${g.yaw}`);
    assert.equal(g.step(9000), false); assert.deepEqual([g.x, g.z, g.yaw], [1, 1, -3]);
    g.target({ x: 200, z: 0, yaw: 0 }, 10_000); assert.equal(g.x, 200); assert.equal(g.step(10_001), false);
});

test('a newcomer who lands on somebody steps to a free place beside them, and only then', () => {
    const me = { x: 0, z: 4.1, yaw: 0, pitch: 0 }, d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    assert.equal(stepAside(me, [], () => true), undefined); assert.equal(stepAside(me, [{ x: 2, z: 4 }], () => true), undefined);
    const p = stepAside(me, [{ x: 0, z: 4.1 }], () => true); assert.ok(d(p, me) >= 1.2); assert.equal(p.yaw, 0);
    const q = stepAside(me, [{ x: 0, z: 4.1 }, p], c => c.x <= 0); assert.ok(d(q, me) >= 1 && d(q, p) >= 1 && q.x <= 0);
    assert.equal(stepAside(me, [{ x: 0, z: 4.1 }], () => false), undefined, 'no free place: stay');
});

test('connection numbers: median, mean change, slowest', () => {
    assert.equal(linkStats([]), undefined);
    assert.deepEqual(linkStats([200, 220, 200, 900]), { rtt: 210, jitter: 247, max: 900, samples: 4 });
    assert.deepEqual(linkStats([80]), { rtt: 80, jitter: 0, max: 80, samples: 1 });
});

const memStore = () => { let e; return { token: async () => e && { token: e.token, memberId: e.memberId }, save: async x => { e = x; }, remove: async () => {}, list: async () => [], claim: () => true, release: () => {} }; };
const until = async (fn, ms = 6000) => { const end = Date.now() + ms; for (;;) { const v = fn(); if (v || Date.now() > end) return v; await new Promise(r => setTimeout(r, 20)); } };
test('real server: areas reach every member, a change is pushed to people already in, a broken file changes nothing', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-areas-')), data = path.join(dir, 'd'), file = path.join(data, 'rooms/hq-room.areas.json');
    const key = /^omo1\.\S+/m.exec(execFileSync(process.execPath, [BIN, 'create-room', '--data', data, '--id', 'hq-room', '--owner', 'Ana'], { encoding: 'utf8' }))[0];
    fs.writeFileSync(file, JSON.stringify(doc()));
    const srv = spawn(process.execPath, [BIN, '--data', data, '--port', '0'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const ana = new RemoteRoomClient({ store: memStore() }), ben = new RemoteRoomClient({ store: memStore() });
    t.after(() => { ana.dispose(); ben.dispose(); srv.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
    const base = await new Promise((ok, no) => { srv.once('exit', () => no(new Error('server exited'))); srv.stdout.once('data', d => ok(JSON.parse(d).url)); });
    await ana.host({ server: base, roomId: 'hq-room', ownerToken: key }, { name: 'Ana' });
    assert.ok(await until(() => ana.status().areas), 'areas on join'); assert.equal(ana.status().areas.areas[0].state, 'needs-you');
    // the file changes, and somebody joins before the timer runs: Ana still has to hear about it
    const next = doc(); next.areas[0].state = 'quiet'; next.at++; fs.writeFileSync(file, JSON.stringify(next));
    await ben.joinInvite((await ana.createInvite({ role: 'viewer' })).link, { name: 'Ben' });
    assert.equal((await until(() => ben.status().areas))?.areas[0].state, 'quiet');
    assert.ok(await until(() => ana.status().areas.areas[0].state === 'quiet', 15_000), 'pushed to the person already in');
    fs.writeFileSync(file, '{broken'); await new Promise(r => setTimeout(r, 11_000));
    assert.equal(ana.status().phase, 'joined'); assert.equal(ana.status().areas.areas.length, 2, 'the last good list stays');
    const link = await ben.checkLink(); assert.equal(link.samples, 20); assert.ok(link.rtt < 200);
    fs.rmSync(file); assert.ok(await until(() => !ana.status().areas && !ben.status().areas, 15_000), 'a deleted file withdraws the links from people already in');
    const during = ben.checkLink(); await ben.leave(); assert.equal(await during, undefined, 'leaving during a check is not an error'); assert.equal(ben.status().areas, undefined); await assert.rejects(ben.checkLink(), /Join a room first/);
});

test('watching a desk: a first screen that lands together with the answer is kept (slow link, lost packet)', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-watch-')), data = path.join(dir, 'd');
    const key = /^omo1\.\S+/m.exec(execFileSync(process.execPath, [BIN, 'create-room', '--data', data, '--id', 'hq-room', '--owner', 'Ana'], { encoding: 'utf8' }))[0];
    const srv = spawn(process.execPath, [BIN, '--data', data, '--port', '0'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const ana = new RemoteRoomClient({ store: memStore() }), ben = new RemoteRoomClient({ store: memStore() });
    t.after(() => { ana.dispose(); ben.dispose(); srv.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
    const base = await new Promise((ok, no) => { srv.once('exit', () => no(new Error('server exited'))); srv.stdout.once('data', d => ok(JSON.parse(d).url)); });
    await ana.host({ server: base, roomId: 'hq-room', ownerToken: key }, { name: 'Ana' });
    await ben.joinInvite((await ana.createInvite({ role: 'member' })).link, { name: 'Ben' });
    await ana.shareDesk('terminal', true, 'idle');
    // hold everything Ben receives, then deliver it in one go, as TCP does after a lost packet
    const real = ben.handle.bind(ben), held = []; let hold = true;
    ben.handle = (...a) => { if (hold) held.push(a); else real(...a); };
    const watching = ben.watchDesk(ana.status().selfId, 'terminal', true);
    assert.ok(await until(() => ana.deskView().mine[0].watchers.length), 'Ana sees the watcher');
    assert.ok(ana.pushDeskScreen('terminal', { lines: ['hello from Ana'], cols: 80, rows: 22 }) > 0);
    assert.ok(await until(() => held.some(a => JSON.stringify(a).includes('hello from Ana'))), 'the screen is on its way');
    hold = false; for (const a of held.splice(0)) real(...a);
    await watching;
    assert.equal(ben.deskView().watching[0].lines[0], 'hello from Ana');
    // the answer comes too late: Ben gives up, and Ana does not keep a watcher who is not there
    await ben.watchDesk(ana.status().selfId, 'terminal', false); assert.ok(await until(() => !ana.deskView().mine[0].watchers.length));
    ben.options.requestMs = 400; hold = true; const late = assert.rejects(ben.watchDesk(ana.status().selfId, 'terminal', true), /in time/);
    assert.ok(await until(() => ana.deskView().mine[0].watchers.length)); await late; hold = false; held.length = 0;
    assert.ok(await until(() => !ana.deskView().mine[0].watchers.length), 'no phantom watcher'); assert.equal(ben.deskView().watching.length, 0);
    ben.options.requestMs = undefined; await ben.watchDesk(ana.status().selfId, 'terminal', true);
    // a refused watch leaves nothing behind
    await assert.rejects(ben.watchDesk(ana.status().selfId, 'not-shared', true)); assert.equal(ben.deskView().watching.length, 1);
});
