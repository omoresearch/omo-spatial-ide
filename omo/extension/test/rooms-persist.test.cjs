// rooms-persist (Kaviru's go "1 yes"): rooms + layouts saved to a file on disk.
// Format/migration logic, the crash-safe backend store (real files in a temp dir), and the frontend mirror.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const P = require('../lib/common/rooms-persist-protocol.js');
const { RoomsPersistStore } = require('../lib/node/rooms-persist-store.js');
const { RoomsStorageMirror } = require('../lib/browser/rooms-storage-mirror.js');

const W = 'omo.world.v2:file:///c/alpha', R = 'omo.runtime.v1:file:///c/alpha#terminal';
const tmp = () => fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-rooms-test-'));
const store = (dir, log = []) => new RoomsPersistStore(() => dir, Date.now, m => log.push(m));

/** A Storage-like object with its own prototype (the mirror patches the prototype, like window.localStorage). */
function fakeStorage(init = {}) {
    class S {}
    const m = new Map(Object.entries(init));
    S.prototype.getItem = function (k) { return m.has(k) ? m.get(k) : null; };
    S.prototype.setItem = function (k, v) { m.set(String(k), String(v)); };
    S.prototype.removeItem = function (k) { m.delete(k); };
    S.prototype.key = function (i) { return [...m.keys()][i] ?? null; };
    S.prototype.clear = function () { m.clear(); };
    const s = new S(); Object.defineProperty(s, 'length', { get: () => m.size }); s.m = m; return s;
}

test('tracks rooms, layouts and desk/loop pointers; not device prefs or drafts', () => {
    for (const k of ['omo.rooms.v1', W, 'omo.room.v1:file:///x', R, 'omo.agent-task-run.v1:abc', 'omo.home.last', 'omo.station-setup.v1:"x"#d']) assert.ok(P.tracksKey(k), k);
    for (const k of ['omo.worldLook', 'omo.quality', 'omo.displayName', 'omo.agent-task-draft.v1:x', 'omo.world.v2:', 'omo.rooms.v1x', 'x', '']) assert.ok(!P.tracksKey(k), k);
});

test('parseRoomsFile: current, v0 migration, newer kept read-only, corrupt shapes', () => {
    const ok = P.parseRoomsFile({ format: 'omo-rooms', version: 1, savedAt: 5, entries: { [W]: '{}', 'omo.quality': 'x' } });
    assert.ok(ok.ok); assert.deepEqual(Object.keys(ok.file.entries), [W]);
    const v0 = P.parseRoomsFile({ [W]: '{"a":1}' }); assert.ok(v0.ok); assert.equal(v0.migratedFrom, 0); assert.equal(v0.file.version, P.ROOMS_VERSION);
    assert.deepEqual(P.parseRoomsFile({ format: 'omo-rooms', version: 99, entries: {} }), { ok: false, reason: 'newer', version: 99 });
    for (const bad of [null, [], 'x', 3, { format: 'other', version: 1, entries: {} }, { format: 'omo-rooms', version: 1, entries: [] }, { format: 'omo-rooms', version: 0.5, entries: {} }, { foo: 'bar' }]) assert.equal(P.parseRoomsFile(bad).ok, false, JSON.stringify(bad));
});

test('mergeOnStart: file fills a wiped window; window-only keys migrate to the file; window wins on conflict', () => {
    const r = P.mergeOnStart({ [W]: 'local', 'omo.quality': 'q' }, { [W]: 'disk', [R]: 'ptr', 'omo.rooms.v1': '[]' });
    assert.deepEqual(r.restore, { [R]: 'ptr', 'omo.rooms.v1': '[]' });
    assert.deepEqual(r.upload, { [W]: 'local' });
    const wiped = P.mergeOnStart({}, { [W]: 'disk' }); assert.deepEqual(wiped.restore, { [W]: 'disk' }); assert.deepEqual(wiped.upload, {});
});

test('store: save -> new process load round-trips; file is 0600 and versioned; no temp files left', async () => {
    const dir = tmp();
    try {
        const a = store(dir);
        assert.equal((await a.load()).state, 'new');
        assert.ok((await a.save({ set: { [W]: '{"rooms":2}', [R]: '{"workspaceId":"w1"}', 'omo.quality': 'nope' } })).ok);
        await a.save({ set: { 'omo.rooms.v1': '[{"path":"/c/alpha"}]' }, remove: [R] });
        const b = store(dir), snap = await b.load();
        assert.equal(snap.state, 'ok');
        assert.deepEqual(snap.entries, { [W]: '{"rooms":2}', 'omo.rooms.v1': '[{"path":"/c/alpha"}]' });
        const file = path.join(dir, P.ROOMS_FILE), raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.equal(raw.format, 'omo-rooms'); assert.equal(raw.version, 1);
        assert.equal(fs.statSync(file).mode & 0o777, 0o600);
        assert.ok(fs.existsSync(`${file}.bak`), 'previous good copy kept');
        assert.deepEqual(fs.readdirSync(dir).filter(f => f.endsWith('.tmp')), []);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('store: concurrent saves are serialized (no lost writes)', async () => {
    const dir = tmp();
    try {
        const a = store(dir);
        await Promise.all(Array.from({ length: 30 }, (_, i) => a.save({ set: { [`omo.world.v2:file:///p/${i}`]: String(i) } })));
        const snap = await store(dir).load();
        assert.equal(Object.keys(snap.entries).length, 30);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('store: corrupt file -> recovered from .bak; corrupt file kept aside, never deleted', async () => {
    const dir = tmp(), log = [];
    try {
        const a = store(dir); await a.save({ set: { [W]: 'one' } }); await a.save({ set: { [W]: 'two' } }); // .bak = "one"
        const file = path.join(dir, P.ROOMS_FILE);
        fs.writeFileSync(file, '{"format":"omo-rooms","version":1,"entries":{"om'); // torn write
        const snap = await store(dir, log).load();
        assert.equal(snap.state, 'recovered-backup'); assert.equal(snap.entries[W], 'one');
        assert.equal(fs.readdirSync(dir).filter(f => f.includes('.corrupt-')).length, 1);
        assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).entries[W] === 'one', 'good file written back');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('store: corrupt file and no backup -> empty, app keeps opening, next save works', async () => {
    const dir = tmp();
    try {
        fs.writeFileSync(path.join(dir, P.ROOMS_FILE), '\u0000\u0000garbage');
        const s = store(dir), snap = await s.load();
        assert.equal(snap.state, 'corrupt-reset'); assert.deepEqual(snap.entries, {}); assert.equal(snap.readOnly, false);
        assert.ok((await s.save({ set: { [W]: 'x' } })).ok);
        assert.equal((await store(dir).load()).entries[W], 'x');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('store: a file from a newer app version is never overwritten', async () => {
    const dir = tmp();
    try {
        const file = path.join(dir, P.ROOMS_FILE), body = JSON.stringify({ format: 'omo-rooms', version: 7, entries: { future: 1 } });
        fs.writeFileSync(file, body);
        const s = store(dir), snap = await s.load();
        assert.equal(snap.state, 'newer-read-only'); assert.equal(snap.readOnly, true);
        assert.equal((await s.save({ set: { [W]: 'x' } })).ok, false);
        assert.equal(fs.readFileSync(file, 'utf8'), body);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('store: v0 bare-object file migrates to v1 on disk', async () => {
    const dir = tmp();
    try {
        const file = path.join(dir, P.ROOMS_FILE); fs.writeFileSync(file, JSON.stringify({ [W]: 'old' }));
        const snap = await store(dir).load();
        assert.equal(snap.state, 'migrated'); assert.equal(snap.entries[W], 'old');
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 1);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('store: no data dir -> unavailable, never throws', async () => {
    const s = new RoomsPersistStore(() => 'relative/dir');
    const snap = await s.load(); assert.equal(snap.state, 'unavailable'); assert.equal((await s.save({ set: { [W]: 'x' } })).ok, false);
});

test('mirror: upgrade migrates window storage to disk; wipe + relaunch restores it; clear() does not wipe disk', async () => {
    const dir = tmp();
    try {
        // 1. an older build left rooms only in window storage
        const ls = fakeStorage({ [W]: 'layout', 'omo.rooms.v1': '[r]', 'omo.quality': 'high' });
        const m1 = new RoomsStorageMirror(store(dir), ls);
        await m1.start(); assert.equal(m1.status.uploaded, 2); await m1.flush();
        // 2. live writes are mirrored, removes too
        ls.setItem(R, 'ptr'); ls.setItem('omo.displayName', 'me'); ls.removeItem('omo.rooms.v1'); ls.setItem('omo.rooms.v1', '[r2]');
        await m1.flush();
        ls.clear(); // wiping the window profile is not a delete
        await m1.flush();
        assert.deepEqual((await store(dir).load()).entries, { [W]: 'layout', [R]: 'ptr', 'omo.rooms.v1': '[r2]' });
        // 3. relaunch on an empty window profile: everything back before the world opens
        const fresh = fakeStorage();
        const m2 = new RoomsStorageMirror(store(dir), fresh); await m2.start();
        assert.equal(m2.status.restored, 3); assert.equal(fresh.getItem(W), 'layout'); assert.equal(fresh.getItem(R), 'ptr'); assert.equal(fresh.getItem('omo.quality'), null);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('mirror: a broken or slow backend leaves the app on window storage', async () => {
    const ls = fakeStorage({ [W]: 'x' });
    const m = new RoomsStorageMirror({ load: () => Promise.reject(new Error('down')), save: () => Promise.reject(new Error('down')) }, ls);
    const warn = console.warn; console.warn = () => undefined;
    try { await m.start(); } finally { console.warn = warn; }
    assert.equal(m.status.state, 'unavailable'); assert.equal(ls.getItem(W), 'x');
    const slow = new RoomsStorageMirror({ load: () => new Promise(() => undefined), save: async () => ({ ok: true }) }, fakeStorage());
    const t = Date.now(); await slow.start(50); assert.equal(slow.status.state, 'timeout'); assert.ok(Date.now() - t < 1000);
});
