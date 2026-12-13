// r3 quit reason 4 (persona B): rejoining a room after a page reload must keep your display name.
const test = require('node:test'), assert = require('node:assert/strict');
function withStorage(fn) {
    const data = {}; const old = global.localStorage;
    global.localStorage = { getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: k => { delete data[k]; } };
    try { return fn(data); } finally { if (old === undefined) delete global.localStorage; else global.localStorage = old; }
}
const fresh = () => { delete require.cache[require.resolve('../lib/browser/display-name.js')]; return require('../lib/browser/display-name.js'); };

test('the name field starts from the last name used on this device, not Builder', () => withStorage(() => {
    const d = fresh();
    assert.equal(d.readDisplayName(), 'Builder');
    d.rememberDisplayName('Mate-B2', 'http://127.0.0.1:3915', 'team');
    assert.equal(d.readDisplayName(), 'Mate-B2');
    assert.equal(d.nameForRoom('http://127.0.0.1:3915', 'team'), 'Mate-B2');
}));

test('each room keeps its own name; unknown rooms fall back to the device name', () => withStorage(() => {
    const d = fresh();
    d.rememberDisplayName('Lead', 'https://a.example', 'one');
    d.rememberDisplayName('Mate', 'https://b.example', 'two');
    assert.equal(d.nameForRoom('https://a.example', 'ONE'), 'Lead');
    assert.equal(d.nameForRoom('https://b.example', 'two'), 'Mate');
    assert.equal(d.nameForRoom('https://c.example', 'x'), 'Mate');
}));

test('empty or control-character names are not stored; names are capped at 32', () => withStorage(data => {
    const d = fresh();
    d.rememberDisplayName('   ');
    assert.equal(data['omo.displayName'], undefined);
    d.rememberDisplayName('a\u0007' + 'b'.repeat(40));
    assert.equal(d.readDisplayName().length, 32);
    assert.ok(!/\u0007/.test(d.readDisplayName()));
}));

test('the controller rejoins with the room name after a reload (a fresh controller, nothing typed)', async () => withStorage(async () => {
    fresh().rememberDisplayName('Mate-B2', 'http://127.0.0.1:3915', 'team');
    delete require.cache[require.resolve('../lib/browser/remote-room-controller.js')];
    const { RemoteRoomController, RoutedPresenceService } = require('../lib/browser/remote-room-controller.js');
    const calls = [];
    const status = { phase: 'joined', server: 'http://127.0.0.1:3915', roomId: 'team', attempt: 0, error: '', members: [], worldRevision: 0 };
    const service = { status: async () => ({ phase: 'idle', attempt: 0, error: '', members: [] }), saved: async () => [], rejoin: async (s, r, join) => { calls.push(join.name); return status; },
        world: async () => undefined, worldSince: async () => undefined, voiceEnabled: async () => undefined, setVoice: async () => undefined, leave: async () => undefined, snapshot: async () => ({}) };
    const joined = [];
    const host = { joinPresence: (room, name) => joined.push(name), leavePresence() {}, presence: () => ({ phase: 'solo' }), agents: () => [], seedWorld: () => undefined, schedule: () => 0, cancel() {}, onChange() {} };
    const c = new RemoteRoomController(service, new RoutedPresenceService({}, service), host);
    await c.rejoin({ server: 'http://127.0.0.1:3915', roomId: 'team', roomName: 'Team', role: 'member', savedAt: 1 }, 'Builder');
    assert.deepEqual(calls, ['Mate-B2']);
    assert.deepEqual(joined, ['Mate-B2']);
    c.dispose?.();
}));

test('the panels start their name field from the saved name', () => {
    const fs = require('node:fs'), path = require('node:path'), src = f => fs.readFileSync(path.join(__dirname, '../src/browser', f), 'utf8');
    assert.match(src('remote-room-panel.tsx'), /React\.useState\(readDisplayName\)/);
    assert.match(src('presence-strip.tsx'), /React\.useState\(readDisplayName\)/);
    assert.ok(!/useState\('Builder'\)/.test(src('remote-room-panel.tsx') + src('presence-strip.tsx')));
});
