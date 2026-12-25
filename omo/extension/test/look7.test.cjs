// look7: found by using look6 the way Kaviru does (goal-outputs/2026-12-24/kaviru/look7/FINDINGS.md).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const ROOT = path.resolve(__dirname, '../..'), lib = p => require(path.join(ROOT, 'extension/lib', p));
const { planWithRules } = lib('common/world-admin-rules.js'), { casualRequest } = lib('common/casual-admin.js');
const { applyWorldOps } = lib('common/world-model.js'), { activeKit } = lib('common/world-style-kits.js'), { WORLD_TEMPLATES } = lib('common/world-templates.js');
const kitWorld = () => { const t = WORLD_TEMPLATES.find(x => activeKit(x.world)); assert.ok(t, 'a template with a finished kit room'); return { ...JSON.parse(JSON.stringify(t.world)), revision: 0 }; };
const plan = (w, q) => lib('common/casual-admin.js').planRequest(w, q); // the same path the app uses

test('casual requests get a change or a useful answer, never "I did not understand"', () => {
    for (const q of ['can u make it bigger', 'this room is ugly make it nicer', 'where is my terminal', 'rename this to Backend', 'make it night', 'its too dark in here', 'clean this place up', 'can we have a library',
        'what can u do', 'hi', 'start over', 'make it look like a cafe', 'change the floor to wood', 'move the desks closer together', 'bring back the old room', 'add a big screen on the wall']) {
        const r = plan(kitWorld(), q);
        assert.doesNotMatch(`${r.explanation} ${r.notes.join(' ')}`, /did not understand|could not tell what|Entity |\bJSON\b|schema/i, `${q} -> ${r.explanation}`);
    }
});
test('casual rules leave ordinary requests alone', () => {
    for (const q of ['add 2 desks', 'move desk two left 2 m', 'rename desk one to Build', 'add a plant and a lamp', 'arrange the desks in a U-shape', 'remove the mirror']) assert.equal(casualRequest(kitWorld(), q), undefined, q);
});
test('"rename this to Backend" renames the world and keeps the case', () => {
    const w = kitWorld(), r = plan(w, 'rename this to Backend'), n = applyWorldOps(w, r.ops);
    assert.ok(n.ok); assert.equal(n.world.name, 'Backend');
});
test('a new room next to a finished room is a floor: the room keeps its look', () => {
    const w = kitWorld(), kit = activeKit(w).id, r = planWithRules(w, 'make a meeting room'), n = applyWorldOps(w, r.ops);
    assert.ok(r.proposal, r.explanation); assert.ok(n.ok); assert.equal(activeKit(n.world)?.id, kit);
    assert.ok(n.world.entities.some(e => e.kind === 'room' && e.floor && /meeting/i.test(e.label)));
});
test('"add a test desk" is called Test desk, and can then be found', () => {
    const w = kitWorld(), r = planWithRules(w, 'add a test desk'), n = applyWorldOps(w, r.ops);
    assert.ok(n.ok); const d = n.world.entities.find(e => e.label === 'Test desk'); assert.ok(d, r.explanation);
    assert.ok(!/could not find/.test(planWithRules(n.world, 'move the test desk left 1 m').explanation));
    const plain = applyWorldOps(w, planWithRules(w, 'add a new desk').ops); assert.ok(plain.world.entities.some(e => /^Desk /.test(e.label ?? '')));
});
test('"put a table in the meeting room" never builds a second meeting room', () => {
    let w = kitWorld(); w = applyWorldOps(w, planWithRules(w, 'make a meeting room').ops).world;
    const rooms = w.entities.filter(e => e.kind === 'room').length, r = planWithRules(w, 'put a table in the meeting room');
    const n = r.ops.length ? applyWorldOps(w, r.ops).world : w; assert.equal(n.entities.filter(e => e.kind === 'room').length, rooms, r.explanation);
});
test('PATH from the login shell: noisy profile, slow profile, other shells', async () => {
    const L = require(path.join(ROOT, 'packaging/desktop/main-logic.cjs')), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'l7-'));
    const sh = (name, body) => { const p = path.join(dir, name, 'bash'); fs.mkdirSync(path.dirname(p)); fs.writeFileSync(p, `#!/bin/bash\n${body}\n`, { mode: 0o755 }); return p; };
    try {
        const run = 'eval "$2"';
        assert.equal(await L.loginShellPath(sh('noisy', `echo "Welcome!"; export PATH="/x/nvm/bin:/usr/bin:/bin"; ${run}`), process.env), '/x/nvm/bin:/usr/bin:/bin');
        const t = Date.now(); assert.equal(await L.loginShellPath(sh('slow', 'sleep 30'), process.env, 400), ''); assert.ok(Date.now() - t < 3000);
        assert.equal(await L.loginShellPath('/usr/bin/fish', process.env), '');
        assert.equal(await L.loginShellPath('/nope/zsh', process.env), '');
        assert.equal(L.mergePath('/a:/b', '/b:/c', ''), '/a:/b:/c');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('port: the usual port is waited for after a leftover check, and the second choice is steady', async () => {
    const { choosePort } = require(path.join(ROOT, 'packaging/desktop-launch.cjs'));
    let busy = 3, checks = 0; const free = async p => p !== 3290 || --busy < 0;
    assert.equal(await choosePort({}, {}, { free, leftover: () => { checks++; return true; }, waitMs: 3000 }), 3290); assert.equal(checks, 1);
    assert.equal(await choosePort({}, {}, { free: async p => p > 3291, leftover: () => {}, waitMs: 10 }), 3292);
});
test('code-base arrange: everything in a room moves with it (a coffee table stayed behind)', () => {
    const { planLayout } = lib('common/project-arrange.js'); let w = kitWorld();
    for (const q of ['add a sofa and 2 plants and a lamp', 'add a coffee table']) w = applyWorldOps(w, planWithRules(w, q).ops).world;
    const desk = name => [{ name, tabs: [{ name: 'Shell', kind: 'shell' }] }];
    const p = planLayout(w, { summary: 's', zones: [{ name: 'Backend', why: 'a', desks: desk('Api') }, { name: 'Frontend', why: 'b', desks: desk('Web') }] });
    assert.ok(p.proposal, p.explanation); const n = applyWorldOps(w, p.proposal.ops).world, rooms = n.entities.filter(e => e.kind === 'room');
    const out = n.entities.filter(e => e.kind !== 'room' && !rooms.some(r => Math.abs(e.transform.x - r.transform.x) <= r.width / 2 + 0.3 && Math.abs(e.transform.z - r.transform.z) <= r.depth / 2 + 0.3));
    assert.deepEqual(out.map(e => e.label ?? e.id), []);
});
test('overview beacon: only a room that needs you, never a stale sign', () => {
    const { wantsBeacon } = lib('browser/world-scene-loops.js');
    assert.equal(wantsBeacon({ state: 'needs-you', grey: false }), true); assert.equal(wantsBeacon({ state: 'needs-you', grey: true }), false);
    for (const state of ['blocked', 'done-check', 'working', 'quiet']) assert.equal(wantsBeacon({ state, grey: false }), false); assert.equal(wantsBeacon(undefined), false);
});
test('floors: a thing goes on the floor that was named, without resizing it', () => {
    let w = kitWorld(); w = applyWorldOps(w, planWithRules(w, 'add a room called Library').ops).world; w = applyWorldOps(w, planWithRules(w, 'make a meeting room').ops).world;
    for (const [q, name] of [['add 2 desks to the library', 'Library'], ['add a plant to the meeting room', 'Meeting room'], ['put a tv in the meeting room', 'Meeting room']]) {
        const r = planWithRules(w, q), n = applyWorldOps(w, r.ops); assert.ok(n.ok, q); assert.ok(r.ops.every(o => o.op === 'add'), `${q}: ${r.steps.join('; ')}`);
        const room = n.world.entities.find(e => e.kind === 'room' && e.label === name);
        for (const o of r.ops) assert.ok(Math.abs(o.entity.transform.x - room.transform.x) <= room.width / 2 && Math.abs(o.entity.transform.z - room.transform.z) <= room.depth / 2, `${q}: outside ${name}`);
    }
    const plain = planWithRules(w, 'add a desk'); assert.ok(Math.abs(plain.ops[0].entity.transform.x) < 30, 'an unnamed desk stays in the room you are in'); assert.doesNotMatch(plain.explanation, /is full/);
});
test('undo survives a room change (page reload), and never applies to a world changed elsewhere', () => {
    const { WorldStore } = lib('browser/world-store.js'), map = new Map(), storage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => void map.set(k, String(v)), removeItem: k => void map.delete(k) };
    const open = () => { const s = new WorldStore({ projectUri: 'file:///p', storage }); s.load(); return s; };
    const a = open(), before = a.world.entities.length, r = planWithRules(a.world, 'add a plant'); a.propose({ source: 'admin', summary: r.summary, ops: r.ops }); assert.ok(a.apply().ok);
    const b = open(); assert.equal(b.canUndo, true); assert.ok(b.undo().ok); assert.equal(b.world.entities.length, before); assert.equal(open().canUndo, false);
    const c = open(); c.propose({ source: 'admin', summary: 'x', ops: planWithRules(c.world, 'add a lamp').ops }); c.apply();
    const key = [...map.keys()].find(k => k.startsWith('omo.world.v2:')), other = JSON.parse(map.get(key)); other.name = 'Changed elsewhere'; map.set(key, JSON.stringify(other)); assert.equal(open().canUndo, false);
});
test('plain errors: no class names, pids, errno, paths or protocol words', () => {
    const { plainError, plainSentence } = lib('common/plain-error.js');
    const raw = ["Error: runtime host is not running", "Request 'attach' failed with message: no such view (detached or closed)", "RuntimeHostError: runtime host did not answer 'open' in time", 'runtime host exited (1) during start: Traceback (most recent call last)',
        "ENOENT: no such file or directory, stat '/Users/k/x/y/z'", 'EACCES: permission denied, mkdir', 'NotAllowedError: Permission denied', 'tmux could not create the owned resume pane: exit 1', 'Entity terminal-2 is invalid.', 'Failed to fetch', 'Hermes turn-lease state is held; refusing to start an agent.', 'write failed for pid 4123 in /Users/k/Library/App/a.json'];
    for (const r of raw) { const p = plainSentence(new Error(r)); assert.doesNotMatch(p, /Error:|\bpid\b|ENO|EACC|\/Users|runtime host|tmux|Traceback|Entity|turn-lease|failed with message/, `${r} -> ${p}`); assert.match(p, /^[A-Z“].*[.!?]$/s, p); }
    assert.equal(plainError(new Error('Only a builder can change this room.')), 'Only a builder can change this room');
    assert.equal(plainSentence(undefined), 'Something went wrong. Try again.');
});
test('bell: an agent that stops to ask for approval has not finished', () => {
    const { NotificationsHub } = lib('browser/notifications-hub.js');
    const run = lines => {
        let now = 0, activity = 'idle', screen = ['$']; const got = [];
        const tab = { id: 't1', name: 'Claude', kind: 'claude', state: 'running' };
        const hub = new NotificationsHub({ desk: d => d === 'terminal' ? { workspace: { tabs: [tab] }, activeTabId: 't1', phase: 'live', lines: screen, unreadBells: 0 } : { lines: [], unreadBells: 0 },
            agents: () => [{ key: 'terminal:t1', desk: 'terminal', kind: 'claude', tabName: 'Claude', activity }], watching: () => undefined, now: () => now }, n => got.push(n.kind));
        const step = (ms, a, l) => { now += ms; activity = a; screen = l; hub.tick(); };
        step(0, 'idle', ['$']); step(250, 'idle', ['$']); step(250, 'working', ['thinking']); step(6000, 'working', ['thinking']); step(250, 'idle', lines); return got;
    };
    assert.deepEqual(run(['Do you want to make this edit to calc.js?', '1. Yes']), ['approval']);
    assert.deepEqual(run(['All done.']), ['finished']);
});
test('shared desk: a hidden value is marked once, however often the line is cleaned', () => {
    const { redactDeskLine, DESK_HIDDEN } = lib('common/desk-watch.js');
    const once = redactDeskLine('API_TOKEN=abc123secret'); assert.equal(once, `API_TOKEN=${DESK_HIDDEN}`); assert.equal(redactDeskLine(once), once);
    assert.doesNotMatch(redactDeskLine('password: hunter2hunter2'), /hunter2/);
});
test('shared desk: the password in a database address is hidden, the rest stays readable', () => {
    const { redactDeskLine } = lib('common/desk-watch.js');
    for (const l of ['postgres://app:s3cretpw@db.local:5432/shop', 'DB is mysql://root:hunter2@localhost/x']) { const out = redactDeskLine(l); assert.doesNotMatch(out, /s3cretpw|hunter2/); assert.match(out, /db\.local|localhost/); }
    assert.equal(redactDeskLine('open http://localhost:3290/path'), 'open http://localhost:3290/path');
});
test('bell with Claude status on: a job with an approval in it still says finished, and the answered question is read', () => {
    const { NotificationsHub } = lib('browser/notifications-hub.js');
    let now = 0, status = 'idle'; const got = [], tab = { id: 't1', name: 'Claude', kind: 'claude', state: 'running' };
    const hub = new NotificationsHub({ desk: d => d === 'terminal' ? { workspace: { tabs: [tab] }, activeTabId: 't1', phase: 'live', lines: ['...'], unreadBells: 0 } : { lines: [], unreadBells: 0 },
        agents: () => [{ key: 'terminal:t1', desk: 'terminal', kind: 'claude', tabName: 'Claude', activity: 'idle' }], watching: () => undefined, now: () => now,
        signals: () => [{ status, source: 'hook', at: now }], signalsReady: () => true }, n => got.push(n.kind));
    const step = (ms, s) => { now += ms; status = s; hub.tick(); };
    step(0, 'idle'); step(250, 'idle'); step(250, 'working'); step(1000, 'waiting-approval'); assert.equal(hub.unread, 1);
    step(24000, 'working'); assert.equal(hub.unread, 0, 'answered'); step(300, 'idle');
    assert.deepEqual(got, ['approval', 'finished']);
    step(250, 'working'); step(1000, 'idle'); assert.equal(got.length, 2, 'a short reply stays quiet');
});
test('review M3: ordinary requests are never captured by the casual rules', () => {
    let w = kitWorld(); w = applyWorldOps(w, planWithRules(w, 'add a lamp').ops).world; w = applyWorldOps(w, planWithRules(w, 'add a room called Library').ops).world;
    for (const q of ['remove the lamp', 'add a room called Cafe', 'add 2 desks to the library', 'rename this room to Kitchen', 'tidy up and add 2 plants', 'add a dark sofa', 'add a room called Night Shift', 'rename the library to Night lab'])
        assert.deepEqual(plan(w, q).steps, planWithRules(w, q).steps, q);
    const n = applyWorldOps(w, plan(w, 'rename this room to Kitchen').ops); assert.ok(n.ok); assert.doesNotMatch(n.world.name, /room to/);
});
test('review M2: sharing never shows more than look6 did, and the server hides the same', () => {
    const C = lib('common/desk-watch.js'), S = require(path.join(ROOT, 'server/vendor/desk-watch.cjs'));
    for (const l of ['git clone https://token:p@TAILSECRET@github.com/a/b', 'https://token:x1@h/p?api_key=SHORTKEY', 'postgres://app:a@TAILSECRET@db/x', 'API_TOKEN=abc123secret', 'password: hunter2hunter2']) {
        const out = C.redactDeskLine(l); assert.doesNotMatch(out, /TAILSECRET|SHORTKEY|abc123secret|hunter2/, out); assert.equal(S.redactDeskLine(out), out, 'client then server'); assert.equal(S.redactDeskLine(l), out, 'server alone');
    }
});
test('review S5/S7: microphone, Git and web addresses', () => {
    const { plainError } = lib('common/plain-error.js');
    assert.match(plainError(new DOMException('Permission denied', 'NotAllowedError')), /microphone is not allowed/);
    assert.match(plainError(new Error('spawn git ENOENT')), /Git is not installed/);
    assert.match(plainError(new Error('/home/k/work/app already exists and is not empty. Use Open folder.')), /already exists and is not empty/);
    assert.match(plainError(new Error('Could not load https://example.com/docs/page')), /https:\/\/example\.com\/docs\/page/);
    assert.match(plainError(new Error("'websocketd' is running in this tab; finish or interrupt it first")), /websocketd/);
});
test('a new room beside a floor stays near you (the world grew to 388 m)', () => {
    const { planLayout } = lib('common/project-arrange.js'); let w = kitWorld(); w = applyWorldOps(w, planWithRules(w, 'make a meeting room').ops).world;
    const p = planLayout(w, { summary: 's', zones: [{ name: 'Backend', why: 'a', desks: [{ name: 'Api', tabs: [{ name: 'Shell', kind: 'shell' }] }] }] }); w = applyWorldOps(w, p.proposal.ops).world;
    const n = applyWorldOps(w, planWithRules(w, 'add a room called Library').ops); assert.ok(n.ok); assert.ok(n.world.shell.width < 120, String(n.world.shell.width));
});
test('review S1: undo history never stops a world from being saved', () => {
    const { WorldStore } = lib('browser/world-store.js'), map = new Map(), LIMIT = 700_000;
    const storage = { getItem: k => map.get(k) ?? null, removeItem: k => void map.delete(k), setItem: (k, v) => { let n = v.length; for (const [a, b] of map) if (a !== k) n += b.length; if (n > LIMIT) throw new Error('QuotaExceededError'); map.set(k, String(v)); } };
    for (let i = 0; i < 40; i++) { const s = new WorldStore({ projectUri: `file:///p${i}`, storage }); s.load(); for (const q of ['add a plant', 'add a lamp', 'add a plant', 'add a desk']) { s.propose({ source: 'admin', summary: q, ops: planWithRules(s.world, q).ops }); assert.ok(s.apply().ok, `project ${i}: ${q}`); } }
});
test('a desk is found by the exact name the app shows, and a new floor gets the agent that was asked for', () => {
    const w = kitWorld(), name = w.entities.find(e => e.kind === 'station' && /·/.test(e.label ?? e.station.name)); assert.ok(name);
    const r = planWithRules(w, `move ${name.label ?? name.station.name} left 1 m`); assert.doesNotMatch(r.explanation, /could not find/); 
    const f = planWithRules(w, 'make a meeting room with 3 claude desks'), desks = f.ops.filter(o => o.op === 'add' && o.entity.kind === 'station'); assert.equal(desks.length, 3);
    for (const d of desks) assert.equal(d.entity.station.tabs[0].kind, 'claude'); assert.ok(applyWorldOps(w, f.ops).ok);
});
test('blocker: after an arrange with a floor present, home is on the ground, not on the floor 200 m away', () => {
    const { worldArrival } = lib('browser/world-scene-collision.js'), { planLayout } = lib('common/project-arrange.js'); let w = kitWorld();
    w = applyWorldOps(w, planWithRules(w, 'make a meeting room').ops).world;
    const p = planLayout(w, { summary: 's', zones: ['Backend', 'Frontend', 'Tests'].map(name => ({ name, why: 'x', desks: [{ name: `${name} desk`, tabs: [{ name: 'Shell', kind: 'shell' }] }] })) });
    assert.ok(p.proposal, p.explanation); w = applyWorldOps(w, p.proposal.ops).world;
    const home = worldArrival(w.shell, w.entities); assert.ok(Math.abs(home.x) < 60, `home x ${home.x}`); assert.ok(w.shell.width < 150, `world width ${w.shell.width}`);
});
test('rooms with a named thing, and "face the window", do what was asked', () => {
    const w = kitWorld(), r = planWithRules(w, 'make a room with a sofa'); assert.ok(r.ops.some(o => o.entity?.decor === 'sofa'), r.steps.join('; ')); assert.ok(!r.ops.some(o => o.entity?.kind === 'station'), 'no desks nobody asked for');
    const f = plan(w, 'make the first desk face the window'); assert.ok(!f.ops.some(o => o.op === 'add'), f.steps.join('; '));
    assert.match(plan(w, 'take me to the meeting room').explanation, /Ctrl\+K/); assert.match(plan(w, 'make it bigger').explanation, /built at one size/);
});
test('review 2: names, windows, counts, directions and politeness', () => {
    let w = kitWorld(); const lamp = applyWorldOps(w, planWithRules(w, 'add a lamp').ops); w = lamp.world; const names = q => plan(w, q).ops.filter(o => o.op === 'name').map(o => o.name);
    assert.deepEqual(names('please rename this to Backend'), ['Backend']); assert.deepEqual(names('rename this desk to Backend'), []); assert.deepEqual(names('name this lamp Bob'), []);
    let m = applyWorldOps(w, planWithRules(w, 'make a meeting room').ops).world; assert.ok(!plan(m, 'rename this meeting room to War room').ops.some(o => o.op === 'name'));
    assert.ok(plan(w, 'put the lamp near the window').ops.some(o => o.op === 'move'), plan(w, 'put the lamp near the window').explanation);
    assert.match(plan(w, 'can you please make it bigger').explanation, /built at one size/);
    assert.equal(planWithRules(w, 'make a meeting room with 3 plants').ops.filter(o => o.entity?.decor === 'plant').length, 3);
    assert.ok(planWithRules(w, 'turn desk one to face left').ops.some(o => o.op === 'move')); assert.ok(!plan(w, 'make all the desks face the window').ops.some(o => o.op === 'add'));
    const two = planWithRules(w, 'make a room with 2 desks for claude and codex').ops.filter(o => o.entity?.kind === 'station').map(o => o.entity.station.tabs[0].kind).sort(); assert.deepEqual(two, ['claude', 'codex']);
    const ids = w.entities.filter(e => e.kind === 'station').map(e => e.id); for (const [i, label] of ['Код', 'Бэкенд 1', 'Тесты'].entries()) w = applyWorldOps(w, [{ op: 'rename', id: ids[i], label }, { op: 'update-station', id: ids[i], station: { name: label } }]).world;
    assert.deepEqual(planWithRules(w, 'remove desk 1').ops.map(o => o.id), [ids[0]]); assert.deepEqual(planWithRules(w, 'remove Бэкенд 1').ops.map(o => o.id), [ids[1]]);
});
test('review 2 R3: a waiting agent stays in "Needs you" and keeps its first time', () => {
    const { deskLoopCards } = lib('common/open-loops.js'); const now = 3_600_000;
    const [c] = deskLoopCards([{ desk: 'd', deskName: 'D', tabId: 't', agent: 'Codex', status: 'waiting-approval', at: now, since: now - 1_800_000, area: 'x' }]);
    assert.equal(c.blockedAt, (now - 1_800_000) / 1000); assert.equal(c.heartbeatAt, now / 1000);
});
test('Ctrl/Cmd+K: a second close never takes the keys from the editor, and it opens when nothing has the keys', () => {
    const src = fs.readFileSync(path.join(ROOT, 'extension/src/browser/omo-world-widget.tsx'), 'utf8');
    assert.match(src, /private closePalette = \(\): void => \{ if \(!this\.paletteOpen\) return;/);
    assert.match(src, /inMonacoEditor\(event\.target\) \|\| \(this\.seat\.seated && event\.target === document\.body\)/);
});
test('round 3 K69: a key cut by the edge of the screen never reaches a watcher, at any column', () => {
    const { DeskFrameDiffer } = lib('common/desk-watch.js'), key = 'sk-0abcdefFAKE1234567890mlkSECONDfake0987654321';
    for (const cols of [40, 80, 132]) for (let pad = 0; pad < cols; pad++) {
        const line = ' '.repeat(pad) + 'export OPENAI_API_KEY=' + key, lines = []; for (let i = 0; i < line.length; i += cols) lines.push(line.slice(i, i + cols)); while (lines.length < 22) lines.push('');
        const out = new DeskFrameDiffer('d').next({ lines, cols, rows: 22 }).flatMap(f => f.lines.map(l => l[1])).join('\n');
        for (let i = 0; i + 8 <= key.length; i++) assert.ok(!out.includes(key.slice(i, i + 8)), `${cols} cols, pad ${pad}`);
    }
    const plain = ['harry@pc:~/project$ npm test', '> 12 passing', '']; assert.deepEqual(new DeskFrameDiffer('d').next({ lines: plain, cols: 80, rows: 3 })[0].lines.map(l => l[1]), plain);
});
test('round 3 K65/K75: "here" and "this place" mean the room you stand in; a floor goes with its things', () => {
    let w = applyWorldOps(kitWorld(), planWithRules(kitWorld(), 'make a meeting room').ops).world; const floor = w.entities.find(e => e.kind === 'room' && e.floor), at = { x: floor.transform.x, z: floor.transform.z };
    const on = e => Math.abs(e.transform.x - at.x) <= floor.width / 2, C = lib('common/casual-admin.js'), here = (q, p) => C.planRequest(w, q, p ? { at: p } : {});
    const add = here('add a plant here', at).ops.find(o => o.op === 'add'); assert.ok(add && on(add.entity), 'the plant is in the meeting room');
    const ids = new Set(w.entities.filter(e => e.kind === 'station' && on(e)).map(e => e.id)); assert.ok(ids.size);
    for (const o of here('clean this place up', { x: 0, z: 0 }).ops) assert.ok(!ids.has(o.id), 'HQ tidy leaves the other floor alone');
    const tidy = applyWorldOps(w, here('clean this place up', at).ops); assert.ok(tidy.ok); for (const id of ids) assert.ok(on(tidy.world.entities.find(e => e.id === id)));
    const gone = applyWorldOps(w, here('remove the meeting room').ops); assert.ok(gone.ok); assert.ok(!gone.world.entities.some(e => e.id === floor.id || ids.has(e.id)));
});
test('review 3: group turns, odd desk names, accents and world names', () => {
    let w = applyWorldOps(kitWorld(), planWithRules(kitWorld(), 'add 2 lamps').ops).world; const kind = o => w.entities.find(e => e.id === o.id)?.kind;
    assert.ok(planWithRules(w, 'turn both lamps to face the door').ops.every(o => kind(o) !== 'station'));
    const id = w.entities.find(e => e.kind === 'station').id, name = n => applyWorldOps(w, [{ op: 'rename', id, label: n }, { op: 'update-station', id, station: { name: n } }]).world;
    assert.doesNotMatch(planWithRules(name('All hands'), 'turn all the desks to face the left wall').explanation, /call stack/);
    assert.deepEqual(planWithRules(name('\u0926\u093f\u0928'), 'remove \u0926\u093e\u0928').ops, []); assert.equal(planWithRules(name('2024'), 'remove 2024').ops.length, 1);
    const names = q => plan(w, q).ops.filter(o => o.op === 'name').map(o => o.name);
    assert.deepEqual(names('rename this office desk to Backend'), []); assert.deepEqual(names('rename it Backend'), ['Backend']); assert.deepEqual(names("rename this to Kaviru's room"), ["Kaviru's room"]);
});
test('review 4 U1-U4: joining rows only ever hides more, and no old screen is kept', () => {
    const { redactDeskScreen, redactDeskLine } = lib('common/desk-watch.js'), full = 'a1'.repeat(40);
    for (const l of ['password: hunter2', 'PASSWORD=!hunter2?', 'token: hunter2', 'postgres://app:hunter2@db/x']) for (const above of [full, full.slice(1), 'x'.repeat(80), 'token="abc'.padStart(80, '.')])
        assert.doesNotMatch(redactDeskScreen(['$ ls', above, l, ''], 80).join('\n'), /hunter2/, l);
    assert.doesNotMatch(redactDeskLine('pi_3abcDEF123456_secret_FAKEfake1234567890 succeeded'), /FAKEfake/);
    const key = 'sk-0abcdefFAKE1234567890mlkSECONDfake', line = '\u2705 \u2705 '.concat('x'.repeat(50), ' ', key), a = line.slice(0, 78), b = line.slice(78);
    assert.doesNotMatch(redactDeskScreen(['', a, b], 80).join('\n'), /SECONDfake|mlkSEC/);
    assert.equal(redactDeskScreen(['look7.test.cjs ok', 'ubuntu22-server:~$ ls'], 80)[0], 'look7.test.cjs ok');
});
test('review 4 U6-U8: rooms named in a request, and every thing of a list, go where they should', () => {
    const w = applyWorldOps(kitWorld(), planWithRules(kitWorld(), 'make a meeting room').ops).world, f = w.entities.find(e => e.kind === 'room' && e.floor), at = { x: f.transform.x, z: f.transform.z }, on = t => Math.abs(t.x - at.x) <= f.width / 2;
    const go = (q, p) => lib('common/casual-admin.js').planRequest(w, q, p ? { at: p } : {}).ops;
    for (const q of ['remove all the desks in the meeting room', 'clear the meeting room']) { const ops = go(q); assert.ok(ops.length, q); assert.ok(!ops.some(o => o.id === f.id), q); assert.ok(ops.every(o => on(w.entities.find(e => e.id === o.id).transform)), q); }
    assert.ok(go('add a desk in HQ', at).filter(o => o.op === 'add').every(o => !on(o.entity.transform)));
    assert.ok(go('arrange all the desks in HQ in a grid', at).filter(o => o.op === 'move').every(o => !on(o.transform)));
    const both = go('add a plant and a desk', at).filter(o => o.op === 'add'); assert.equal(both.length, 2); assert.ok(both.every(o => on(o.entity.transform)));
});
test('review 5: joined text, broken quotes and room names', () => {
    const { redactDeskLine, redactDeskScreen } = lib('common/desk-watch.js'), S = require(path.join(ROOT, 'server/vendor/desk-watch.cjs'));
    for (const n of [0, 21, 22, 40, 90]) for (const f of [redactDeskLine, S.redactDeskLine]) assert.doesNotMatch(f('b'.repeat(n) + 'postgres://app:hunter2@db/x'), /hunter2/, String(n));
    assert.doesNotMatch(redactDeskScreen(['x'.repeat(80), 'token="abcAPI_KEY="qwertyhunter2"', ''], 80).join('\n'), /hunter2/);
    const w = applyWorldOps(kitWorld(), planWithRules(kitWorld(), 'make a meeting room').ops).world, f = w.entities.find(e => e.kind === 'room' && e.floor), at = { x: f.transform.x, z: f.transform.z }, on = id => Math.abs(w.entities.find(e => e.id === id).transform.x - at.x) <= f.width / 2;
    const go = (q, p) => lib('common/casual-admin.js').planRequest(w, q, p ? { at: p } : {}).ops;
    assert.equal(go('clear meeting room desk 1').filter(o => o.op === 'remove').length, 1);
    const main = go('remove all the desks in the main room'); assert.ok(main.length && main.every(o => !on(o.id)), 'main desks only');
    assert.ok(go('arrange the desks in this room in a grid', { x: 0, z: 0 }).filter(o => o.op === 'move').every(o => !on(o.id)));
    const t = planWithRules(w, 'add a big table with 6 chairs'); assert.ok(t.ops.some(o => /table/.test(o.entity?.id ?? '')), t.steps.join('; ')); assert.match(t.notes.join(' '), /table only/);
});
test('Ctrl+K: "HQ" goes to HQ, it does not build floors', () => {
    const { filterCommands } = lib('browser/command-palette-core.js'), c = (id, label) => ({ id, label, group: 'x', run() {} });
    assert.equal(filterCommands([c('build', 'Make HQ floors'), c('go', 'Go to HQ')], 'hq')[0].id, 'go');
});
test('the agent planner is told where the person stands', () => {
    const { buildHermesPrompt } = lib('node/world-admin-service.js'), w = applyWorldOps(kitWorld(), planWithRules(kitWorld(), 'make a meeting room').ops).world, f = w.entities.find(e => e.kind === 'room' && e.floor);
    assert.match(buildHermesPrompt(w, 'add a table here', { x: f.transform.x, z: f.transform.z }), /in the room "Meeting room"/); assert.match(buildHermesPrompt(w, 'x', { x: 0, z: 0 }), /main place \(HQ\)/); assert.doesNotMatch(buildHermesPrompt(w, 'x'), /STANDS AT/);
});
test('review 6: clear empties and never removes a room; one desk stays one desk; a table lamp is a lamp', () => {
    const w = applyWorldOps(kitWorld(), planWithRules(kitWorld(), 'make a meeting room').ops).world, f = w.entities.find(e => e.kind === 'room' && e.floor);
    const gone = (q, at) => lib('common/casual-admin.js').planRequest(w, q, at ? { at } : {}).ops.filter(o => o.op === 'remove').map(o => o.id);
    for (const q of ['clear the meeting room', 'clear the meeting room please', 'clear the meeting room!', 'clear the whole meeting room', 'clear out meeting room now']) { const g = gone(q); assert.ok(g.length, q); assert.ok(!g.includes(f.id), `${q}: keeps the room`); }
    for (const q of ['clear desk 1 in the meeting room', 'remove desk one in the meeting room']) assert.deepEqual(gone(q), ['floor-studio-desk-1'], q);
    assert.equal(gone('remove desk 9 in the meeting room').length, 0);
    assert.ok(gone('clear desk one in this room', { x: 0, z: 0 }).length <= 1);
    assert.ok(gone('clear the desks in the meeting room').length > 1);
    const add = q => planWithRules(w, q).ops.filter(o => o.op === 'add').map(o => JSON.stringify(o.entity)).join(' ');
    assert.match(add('add a table lamp'), /lamp/i); assert.match(add('add a rug under the table'), /rug|carpet/i); assert.match(add('add a table'), /table/i);
});
test('review 7: clear never removes a room, one named desk stays one, the table comes first', () => {
    const run = (w, q, at) => lib('common/casual-admin.js').planRequest(w, q, at ? { at } : {}), gone = (w, q, at) => run(w, q, at).ops.filter(o => o.op === 'remove').map(o => o.id);
    const one = applyWorldOps(kitWorld(), planWithRules(kitWorld(), 'make a meeting room').ops).world, isRoom = (w, id) => w.entities.find(e => e.id === id).kind === 'room';
    for (const q of ['clear the meeting room in HQ', 'clear the meeting room from HQ', 'clear the meeting room on this floor', 'clear all rooms', 'clear every room']) { const g = gone(one, q, { x: 0, z: 0 }); assert.ok(g.length, q); assert.ok(!g.some(id => isRoom(one, id)), `${q}: ${g}`); }
    const kinds = gone(one, 'clear the meeting room desks').map(id => one.entities.find(e => e.id === id).kind); assert.ok(kinds.length && kinds.every(k => k === 'station'), String(kinds));
    for (const q of ['clear the hermes desk in the meeting room', 'clear James desk in the meeting room', 'clear the sales desk in the meeting room']) assert.ok(gone(one, q).length <= 1, q);
    assert.deepEqual(gone(one, 'remove desk 4 in the meeting room'), []);
    const campus = WORLD_TEMPLATES.map(t => t.world).find(w => w.entities.filter(e => e.kind === 'room' && !e.floor).length > 1), inRoom = (r, e) => Math.abs(e.transform.x - r.transform.x) <= r.width / 2 && Math.abs(e.transform.z - r.transform.z) <= r.depth / 2;
    for (const r of campus.entities.filter(e => e.kind === 'room')) for (const id of gone(campus, 'clear desk one in this room', { x: r.transform.x, z: r.transform.z })) assert.ok(inRoom(r, campus.entities.find(e => e.id === id)), `${r.label}: ${id}`);
    assert.equal(gone(campus, 'remove desk one in the agents room').length, 1);
    const n = run(one, 'clear the foo').notes; assert.equal(new Set(n).size, n.length, n.join(' '));
    const add = q => planWithRules(one, q).ops.filter(o => o.op === 'add').map(o => JSON.stringify(o.entity)).join(' ');
    for (const q of ['add a table on the rug', 'add a table under the lamp', 'add a table facing the window', 'add a table opposite the sofa']) assert.match(add(q), /table/i, q);
    assert.match(add('add a lamp on the table'), /lamp/i);
});
test('review 8: clear reads the whole line; “make desk … red” adds nothing; “where is my terminal” does not guess', () => {
    const run = (w, q, at) => lib('common/casual-admin.js').planRequest(w, q, at ? { at } : {}), gone = (w, q, at) => run(w, q, at).ops.filter(o => o.op === 'remove').map(o => o.id), kind = (w, id) => w.entities.find(e => e.id === id).kind;
    const grow = (w, q) => { const n = applyWorldOps(w, planWithRules(w, q).ops); assert.ok(n.ok, q); return n.world; };
    const one = grow(kitWorld(), 'make a meeting room'), two = grow(one, 'add a room called Plant room'), plantRoom = two.entities.find(e => e.kind === 'room' && /plant/i.test(e.label ?? '')); assert.ok(plantRoom);
    const inPlant = id => { const e = two.entities.find(x => x.id === id); return Math.abs(e.transform.x - plantRoom.transform.x) <= plantRoom.width / 2 && Math.abs(e.transform.z - plantRoom.transform.z) <= plantRoom.depth / 2; };
    for (const q of ['clear the plants in the meeting room', 'clear the plants in HQ']) assert.ok(!gone(two, q).some(inPlant), q);
    assert.ok(gone(two, 'clear the plants in the plant room').every(id => kind(two, id) !== 'station'));
    for (const q of ['clear the meeting room except the desks', 'clear the meeting room but keep the desks', 'clear the meeting room so we can add plants', 'clear the meeting room desk 9', 'clear the meeting room desk']) assert.deepEqual(gone(one, q), [], q);
    assert.deepEqual(gone(one, 'clear meeting room desk 1'), ['floor-studio-desk-1']);
    const both = gone(two, 'clear the meeting room, then the plant room'); assert.ok(both.length && both.every(id => kind(two, id) !== 'room'), String(both));
    for (const q of ['remove desk 4 in HQ', 'clear desk 4 from HQ']) assert.deepEqual(gone(one, q, { x: 0, z: 0 }), [], q);
    assert.equal(gone(one, 'remove desk one in HQ', { x: 0, z: 0 }).length, 1);
    assert.ok(gone(one, 'remove the lamp in meeting room').every(id => kind(one, id) !== 'room'));
    for (const q of ['make desk one red', 'make desk one bigger', 'make desk two blue']) { const p = run(one, q); assert.ok(!p.ops.some(o => o.op === 'add'), q); assert.ok(p.notes.length || p.ops.length, q); }
    assert.ok(run(one, 'make 2 desks').ops.some(o => o.op === 'add'));
    assert.match(run(one, 'where is my terminal').explanation, /You have 6 desks/);
});
test('K90: a load that starts standing always has the full-window world', () => {
    const src = f => fs.readFileSync(path.join(ROOT, 'extension/src/browser', f), 'utf8');
    assert.match(src('home-controller.ts'), /else \{ this\.deps\.seat\.startStanding\(\); worldLoadGate\.open\('standing'\)/);
    assert.match(src('seat-service.ts'), /startStanding\(\): void \{ if \(!this\._seated && !this\.immersive\.mode\.enabled\) \{ this\.immersive\.mode\.setEnabled\(true\)/);
    assert.match(src('omo-world-widget.tsx'), /openReviewedFile=[^\n]*this\.seat\.sit\(\);/);
});
test('K91: a list of room names gives each room its own name', () => {
    const labels = (w, q) => lib('common/casual-admin.js').planRequest(w, q).ops.filter(o => o.op === 'add' && o.entity.kind === 'room').map(o => o.entity.label);
    for (const q of ['make 3 rooms: frontend, backend and design', 'make 3 rooms called Frontend, Backend and Design']) assert.deepEqual(labels(kitWorld(), q), ['Frontend', 'Backend', 'Design'], q);
    assert.deepEqual(labels(kitWorld(), 'make two rooms called Frontend and Design'), ['Frontend', 'Design']);
    assert.equal(labels(kitWorld(), 'make a room called Library').length, 1);
});
test('K92: Ctrl+Z while walking undoes, and never while typing, seated, at a desk, in build or Shape', () => {
    const s = fs.readFileSync(path.join(ROOT, 'extension/src/browser/omo-world-widget.tsx'), 'utf8'), body = s.slice(s.indexOf('private walkUndoKey'), s.indexOf('private undoWorldChange'));
    for (const w of ['this.seat.seated', 'this.buildMode.active', 'omo-shaping', 'c.attached || c.typing', 'textarea', 'this.paletteOpen']) assert.ok(body.includes(w), w);
});
test('review 9: clear leaves what you keep, quoted names work, desks get the names you give', () => {
    const run = (w, q, at) => lib('common/casual-admin.js').planRequest(w, q, at ? { at } : {}), gone = (w, q, at) => run(w, q, at).ops.filter(o => o.op === 'remove').map(o => o.id), ent = (w, id) => w.entities.find(e => e.id === id);
    const grow = (w, q) => { const n = applyWorldOps(w, planWithRules(w, q).ops); assert.ok(n.ok, q); return n.world; };
    const w = grow(grow(kitWorld(), 'make a meeting room'), 'add a room called Studio'), rooms = w.entities.filter(e => e.kind === 'room'), studio = rooms.find(r => r.label === 'Studio'); assert.ok(studio);
    const inStudio = id => Math.abs(ent(w, id).transform.x - studio.transform.x) <= studio.width / 2;
    for (const q of ['clear the studio. Keep the desks in the meeting room', 'clear the studio. Do not touch the desks in HQ', 'clear the studio room', 'clear "Studio"']) { const g = gone(w, q); assert.ok(g.length && g.every(id => inStudio(id) && ent(w, id).kind !== 'room'), `${q}: ${g}`); }
    assert.ok(gone(w, 'clear "Meeting room" desks').every(id => ent(w, id).kind === 'station')); assert.deepEqual(gone(w, 'clear the "Meeting room" except the desks'), []);
    assert.ok(gone(w, 'remove the studio from HQ', { x: 0, z: 0 }).includes(studio.id));
    const names = q => run(kitWorld(), q).ops.filter(o => o.op === 'add').map(o => o.entity.label);
    assert.deepEqual(names('i want 3 more desks for frontend backend and tests'), ['Frontend desk', 'Backend desk', 'Tests desk']);
    assert.deepEqual(names('add 2 desks for api and docs').map(x => x.toLowerCase()), ['api desk', 'docs desk']);
    assert.equal(names('add 2 desks for claude and codex').length, 2); assert.equal(names('add 2 desks').length, 2);
    assert.deepEqual(names('make 3 rooms: frontend, backend and design please').filter(x => !/desk/i.test(x)), ['Frontend', 'Backend', 'Design']);
    assert.ok(run(kitWorld(), 'make 2 claude desks black').ops.some(o => o.op === 'add'));
    const wall = grow(kitWorld(), 'add a web wall called News wall'), r = run(wall, 'make news wall narrower').ops.find(o => o.op === 'resize'), old = wall.entities.find(e => e.kind === 'web-wall' && /news/i.test(e.label ?? ''));
    assert.ok(r && r.width < old.width && r.height === old.height);
});
test('round 7: chairs go around the table, lamps are not chairs, “this room” is the room you are in', () => {
    const run = (w, q, at) => lib('common/casual-admin.js').planRequest(w, q, at ? { at } : {}), adds = r => r.ops.filter(o => o.op === 'add').map(o => o.entity);
    const grow = (w, q, at) => { const n = applyWorldOps(w, run(w, q, at).ops); assert.ok(n.ok, q); return n.world; };
    const one = grow(kitWorld(), 'make a meeting room'), room = one.entities.find(e => e.kind === 'room'), at = { x: room.transform.x, z: room.transform.z + 4.8 };
    const w = grow(one, 'add a round wooden table', at), table = w.entities.find(e => e.prop === 'round_wooden_table_01'); assert.ok(table);
    for (const q of ['add 4 chairs around the table', 'add 4 chairs next to the table']) {
        const c = adds(run(w, q, at)); assert.equal(c.length, 4, q); assert.ok(c.every(e => e.prop === 'dining_chair_02'), q);
        assert.equal(new Set(c.map(e => `${e.transform.x},${e.transform.z}`)).size, 4, q);
        for (const e of c) { const d = Math.hypot(e.transform.x - table.transform.x, e.transform.z - table.transform.z); assert.ok(d > 0.6 && d < 3, `${q}: ${d}`); }
    }
    const chairs = grow(w, 'add 4 chairs around the table', at);
    assert.ok(!run(chairs, 'remove all lamps').ops.some(o => /chair/.test(o.id ?? ''))); assert.equal(run(chairs, 'remove all chairs').ops.length, 4); assert.equal(run(chairs, 'remove the table').ops.length, 1);
    const r = run(one, 'rename this room to War room', at).ops; assert.deepEqual(r.map(o => [o.op, o.id, o.label]), [['rename', room.id, 'War room']]);
    assert.equal(applyWorldOps(one, run(one, 'rename this world to Backend', at).ops).world.name, 'Backend');
    const me = { x: -1.4, z: 4.9 }; for (const e of adds(run(kitWorld(), 'add 2 more desks', me))) assert.ok(Math.abs(e.transform.x - me.x) >= 2.2 || Math.abs(e.transform.z - me.z) >= 1.5, JSON.stringify(e.transform));
});
test('K101: after a hard kill the later world wins, whatever the journal says', () => {
    const { mergeOnStart } = lib('common/rooms-persist-protocol.js'), k = 'omo.world.v2:file:///p', w = r => JSON.stringify({ version: 3, name: 'p', revision: r, entities: [] });
    const old = mergeOnStart({ [k]: w(80) }, { [k]: w(86) }, [k]); assert.deepEqual(old.upload, {}); assert.equal(old.restore[k], w(86));
    const mine = mergeOnStart({ [k]: w(87) }, { [k]: w(86) }, [k]); assert.equal(mine.upload[k], w(87)); assert.deepEqual(mine.restore, {});
    assert.deepEqual(mergeOnStart({}, { [k]: w(86) }, [k]).remove, [k]);
});
test('K102: “make desk 2 face the window” turns that desk and adds nothing', () => {
    const ops = lib('common/casual-admin.js').planRequest(kitWorld(), 'make desk 2 face the window').ops; assert.ok(!ops.some(o => o.op === 'add'));
});
test('review 10: “keep” is kept, a plant is not the Plant room, “the room” is where you stand', () => {
    const run = (w, q, at) => lib('common/casual-admin.js').planRequest(w, q, at ? { at } : {}), gone = (w, q, at) => run(w, q, at).ops.filter(o => o.op === 'remove').map(o => o.id);
    const grow = (w, q) => { const n = applyWorldOps(w, planWithRules(w, q).ops); assert.ok(n.ok, q); return n.world; };
    const w = grow(grow(grow(kitWorld(), 'make a meeting room'), 'add a room called Studio'), 'add a room called Plant room'), rooms = w.entities.filter(e => e.kind === 'room'), hq = { x: 0, z: 0 };
    const roomOf = e => rooms.find(r => Math.abs(e.transform.x - r.transform.x) <= r.width / 2 && Math.abs(e.transform.z - r.transform.z) <= r.depth / 2)?.label;
    for (const q of ['clear the studio. Keep the meeting room', 'clear the studio. Not the meeting room', 'clear the studio. I like the meeting room']) { const g = gone(w, q); assert.ok(g.length && g.every(id => roomOf(w.entities.find(e => e.id === id)) === 'Studio'), `${q}: ${g}`); }
    for (const q of ['remove the plant in HQ', 'remove the plant from HQ']) assert.ok(!gone(w, q, hq).some(id => rooms.some(r => r.id === id)), q);
    for (const o of run(w, 'add 2 plants around the room', hq).ops) if (o.op === 'add') assert.equal(roomOf(o.entity), undefined);
});
test('K104: a desk renamed by an agent has one name everywhere', () => {
    const { checkHermesAnswer } = lib('node/world-admin-service.js'), w = kitWorld();
    for (const ops of [[{ op: 'rename', id: 'terminal', label: 'Chief' }], [{ op: 'update-station', id: 'terminal', station: { name: 'Chief' } }]]) {
        const n = applyWorldOps(w, checkHermesAnswer(w, { summary: 'x', ops }).ops); assert.ok(n.ok); const d = n.world.entities.find(e => e.id === 'terminal'); assert.deepEqual([d.label, d.station.name], ['Chief', 'Chief']);
    }
});
test('K106: “make the first desk called Captain” renames it', () => {
    const w = kitWorld(), ops = lib('common/casual-admin.js').planRequest(w, 'make the first desk called Captain').ops; assert.ok(!ops.some(o => o.op === 'add'));
    assert.equal(applyWorldOps(w, ops).world.entities.find(e => e.id === 'terminal').label, 'Captain');
    assert.ok(lib('common/casual-admin.js').planRequest(w, 'make a desk called Captain').ops.some(o => o.op === 'add'));
});
test('review 11: edits on a stale world never overwrite the newer saved one, and both are kept', async () => {
    const { RoomsStorageMirror } = lib('browser/rooms-storage-mirror.js'), { ROOMS_DIRTY_KEY } = lib('common/rooms-persist-protocol.js');
    const k = 'omo.world.v2:file:///p', kept = 'omo.world.kept.v1:file:///p', w = (name, revision) => JSON.stringify({ version: 3, name, revision, entities: [] });
    class Mem { constructor(o) { Object.defineProperty(this, 'm', { value: new Map(Object.entries(o)) }); } get length() { return this.m.size; } key(i) { return [...this.m.keys()][i] ?? null; } getItem(x) { return this.m.get(x) ?? null; } setItem(x, v) { this.m.set(x, String(v)); } removeItem(x) { this.m.delete(x); } }
    const go = async ({ start, dirty, disk, during }) => {
        const s = new Mem({ [k]: start, ...(dirty ? { [ROOMS_DIRTY_KEY]: JSON.stringify([k]) } : {}) }); let give; const file = { [k]: disk };
        const m = new RoomsStorageMirror({ load: () => new Promise(r => { give = r; }), save: async c => { Object.assign(file, c.set); return { ok: true }; } }, s);
        await m.start(5, 5); if (during) s.setItem(k, during); give({ entries: { [k]: disk }, state: 'ok', file: 'f', readOnly: false });
        await new Promise(r => setTimeout(r, 10)); await m.flush(); m.dispose(); return { now: s.getItem(k), kept: s.getItem(kept), file: file[k] };
    };
    const a = await go({ start: w('Old', 86), dirty: true, disk: w('New', 87), during: w('Old', 88) }); assert.deepEqual([a.now, a.file, a.kept], [w('New', 87), w('New', 87), w('Old', 88)]);
    const b = await go({ start: w('p', 86), dirty: false, disk: w('p', 86), during: w('p', 88) }); assert.deepEqual([b.now, b.file], [w('p', 88), w('p', 88)]);
    const c = await go({ start: w('Old', 86), dirty: false, disk: w('New', 3) }); assert.deepEqual([c.now, c.file], [w('New', 3), w('New', 3)]);
    const d = await go({ start: w('p', 87), dirty: true, disk: w('p', 86) }); assert.deepEqual([d.now, d.file], [w('p', 87), w('p', 87)]);
});
test('review 11: a lock with a name, and lines that only talk about a room', () => {
    const { checkHermesAnswer } = lib('node/world-admin-service.js'), w0 = kitWorld();
    const n = applyWorldOps(w0, checkHermesAnswer(w0, { summary: 'x', ops: [{ op: 'update-station', id: 'terminal', station: { name: 'Chief', locked: true } }] }).ops); assert.ok(n.ok); assert.equal(n.world.entities.find(e => e.id === 'terminal').label, 'Chief');
    const grow = (w, q) => { const r = applyWorldOps(w, planWithRules(w, q).ops); assert.ok(r.ok, q); return r.world; }, w = grow(grow(w0, 'make a meeting room'), 'add a room called Studio');
    const meeting = w.entities.find(e => /meeting/i.test(e.label ?? '') && e.kind === 'room'), run = q => lib('common/casual-admin.js').planRequest(w, q, { at: { x: 0, z: 0 } }).ops;
    const hits = q => run(q).filter(o => o.op === 'remove').some(o => { const e = w.entities.find(x => x.id === o.id); return e.id === meeting.id || Math.abs(e.transform.x - meeting.transform.x) < meeting.width / 2; });
    for (const q of ['We still use the desks in the meeting room', 'The desks in the meeting room must remain', 'Save the meeting room', 'The meeting room must remain']) assert.ok(!hits(`clear the studio. ${q}`), q);
    assert.ok(hits('clear the studio, then the desks in the meeting room'));
    assert.ok(!run('make the desk in the meeting room called Captain').some(o => o.op === 'rename' && o.id === meeting.id));
});
test('review 12: the saved world is copied to disk before its first overwrite after a start', async () => {
    const { RoomsPersistStore, KEPT_WORLDS_FILE } = lib('node/rooms-persist-store.js'), dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-kept-')), k = 'omo.world.v2:file:///p';
    const kept = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, KEPT_WORLDS_FILE), 'utf8')).worlds.map(w => w.value); } catch { return []; } };
    try {
        const a = new RoomsPersistStore(() => dir); await a.load(); await a.save({ set: { [k]: 'New 87' } }); assert.deepEqual(kept(), []);
        const b = new RoomsPersistStore(() => dir); await b.load(); await b.save({ set: { [k]: 'Old 88' } }); await b.save({ set: { [k]: 'Old 89' } }); assert.deepEqual(kept(), ['New 87']);
        await b.load(); await b.save({ remove: [k] }); assert.deepEqual(kept(), ['New 87', 'Old 89']);
        for (let i = 0; i < 5; i++) { await b.save({ set: { [k]: `v${i}` } }); await b.load(); } await b.save({ set: { [k]: 'end' } }); assert.deepEqual(kept(), ['New 87', 'Old 89', 'v0', 'v1', 'v2', 'v3', 'v4']); // nothing young is dropped
        const later = new RoomsPersistStore(() => dir, { now: () => Date.now() + 31 * 86_400_000 }); await later.load(); await later.save({ set: { [k]: 'late' } }); assert.deepEqual(kept(), ['v3', 'v4', 'end']);
        assert.equal(fs.statSync(path.join(dir, KEPT_WORLDS_FILE)).mode & 0o777, 0o600); assert.deepEqual(fs.readdirSync(dir).filter(f => f.endsWith('.tmp')), []);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('review 12: keep lines add nothing, names with “and” work, a lamp is not the room Lamp', () => {
    const grow = (w, q) => { const r = applyWorldOps(w, planWithRules(w, q).ops); assert.ok(r.ok, q); return r.world; }, w = grow(grow(kitWorld(), 'make a meeting room'), 'add a room called Studio');
    const run = (x, q) => lib('common/casual-admin.js').planRequest(x, q, { at: { x: 0, z: 0 } });
    for (const q of ['clear the studio. Keep the meeting room and a lamp', 'clear the studio. Keep the meeting room and two desks']) assert.ok(!run(w, q).ops.some(o => o.op === 'add'), q);
    const r = run(w, 'make the first desk called Research and Development').ops; assert.ok(!r.some(o => o.op === 'add')); assert.ok(r.some(o => o.op === 'rename' && o.label === 'Research and Development'));
    assert.deepEqual(run(w, 'make the first desk called Captain face the window').ops, []);
    const l = grow(grow(kitWorld(), 'add a room called "Lamp"'), 'add a lamp in HQ'), room = l.entities.find(e => e.kind === 'room'); assert.ok(!run(l, 'remove the lamp in HQ').ops.some(o => o.id === room.id));
});
test('K110: a desk on another floor moves inside its own room', () => {
    const grow = (w, q) => { const r = applyWorldOps(w, planWithRules(w, q).ops); assert.ok(r.ok, q); return r.world; }, w = grow(kitWorld(), 'make a meeting room');
    const room = w.entities.find(e => e.kind === 'room'), desk = w.entities.filter(e => e.kind === 'station' && Math.abs(e.transform.x - room.transform.x) < room.width / 2)[1];
    for (const q of ['to the left', 'to the right', 'left 2 m', 'to the back wall', 'to the left wall', 'to the middle']) {
        const ops = lib('common/casual-admin.js').planRequest(w, `move ${desk.label} ${q}`, { at: { x: room.transform.x, z: room.transform.z } }).ops;
        for (const o of ops) { assert.equal(o.op, 'move', q); assert.ok(Math.abs(o.transform.x - room.transform.x) <= room.width / 2 && Math.abs(o.transform.z - room.transform.z) <= room.depth / 2, `${q}: ${JSON.stringify(o.transform)}`); }
        if (q === 'to the left') assert.ok(ops.length === 1 && Math.abs(desk.transform.x - ops[0].transform.x - 1) < 0.02, JSON.stringify(ops));
    }
});
test('K111: undo puts a removed desk back in its old place, so desk numbers stay', () => {
    const { diffWorlds } = lib('browser/world-store.js'), w = kitWorld(), order = x => x.entities.map(e => e.id);
    for (const ids of [['terminal'], ['terminal', 'terminal-2'], [w.entities.at(-1).id], w.entities.filter(e => e.kind === 'station').map(e => e.id)]) {
        const gone = applyWorldOps(w, ids.map(id => ({ op: 'remove', id }))); assert.ok(gone.ok); const back = applyWorldOps(gone.world, diffWorlds(gone.world, w)); assert.ok(back.ok); assert.deepEqual(order(back.world), order(w), ids.join());
    }
});
test('K112: “put that back” after an undo is a redo, “redo” works, otherwise it is an undo', () => {
    const { redoRequest } = lib('common/project-arrange.js');
    for (const q of ['redo', 'redo that', 'pls redo', 'undo the undo']) assert.equal(redoRequest(q), 'redo', q);
    for (const q of ['put that back', 'ok put it back']) assert.equal(redoRequest(q), 'put-back', q);
    for (const q of ['undo', 'put it back how it was', 'bring back the desk', 'put the desk back', 'go back', 'put everything back', 'bring it back']) assert.equal(redoRequest(q), undefined, q);
});
test('K113: a desk that is only the place is not added', () => {
    const run = q => lib('common/casual-admin.js').planRequest(kitWorld(), q), adds = q => run(q).ops.filter(o => o.op === 'add');
    for (const q of ['make the desks closer together', 'add a wall between desk 1 and desk 2', 'put a cat on desk 2', 'add a name to desk 1', 'make the desks nicer']) assert.ok(!adds(q).some(o => o.entity.kind === 'station'), `${q}: ${JSON.stringify(run(q).ops)}`);
    assert.match(run('put a cat on desk 2').explanation, /do not have .*cat/);
    for (const q of ['add a desk next to desk one', 'add 2 more desks', 'add a codex desk near the window', 'make a desk called Captain', 'give me another desk by desk two']) assert.ok(adds(q).some(o => o.entity.kind === 'station'), q);
    assert.ok(adds('add a lamp next to desk two').every(o => o.entity.kind === 'decor')); assert.ok(adds('put a tv on the wall').some(o => o.entity.kind === 'monitor-wall'));
});
test('review 15: normal ways to ask for a desk still add one', () => {
    const kinds = q => lib('common/casual-admin.js').planRequest(kitWorld(), q).ops.filter(o => o.op === 'add').map(o => o.entity.kind);
    for (const open of ['i want to add', 'i need to add', 'we need to add', "i'd like to add", 'id like to add', 'i want to have', 'i want to put', 'i need to set up', 'add', 'give me', 'i want', 'can you add']) { assert.ok(kinds(`${open} a desk`).includes('station'), open); assert.ok(kinds(`${open} a desk next to desk one`).includes('station'), `${open} next to`); }
    for (const q of ['add another next to desk one', 'add one more next to desk two', 'add 2 more by desk one', 'add claude to a new desk', 'set up codex at a new desk', 'give me codex on a desk', 'make the codex desk', 'make the reception desk']) assert.ok(kinds(q).includes('station'), q);
    for (const q of ['create a place to work with a desk', 'i want to work at a new desk', 'add a workplace next to desk one']) assert.ok(kinds(q).includes('station'), q);
    for (const q of ['make the desks in a row', 'make my desks tidy']) assert.ok(lib('common/casual-admin.js').planRequest(kitWorld(), q).ops.every(o => o.op === 'move'), q);
    for (const q of ['give desk 2 a cat', 'add a cat for desk 2', 'make desks closer together', 'i want the desks closer together', 'make desk one closer to desk two', 'give the desks more space', 'put a cat on desk 2']) assert.ok(!kinds(q).includes('station'), q);
});
test('K116-K118: darker, swap and “look like space” do not add things', () => {
    const w = kitWorld(), run = q => lib('common/casual-admin.js').planRequest(w, q);
    for (const q of ['make the room darker', 'make it brighter', 'make this place a bit darker', 'make it look like space', 'make it look like a jungle', 'i want it to look like a castle']) assert.deepEqual(run(q).ops, [], q);
    assert.match(run('make it look like space').explanation, /Space station/);
    const at = id => w.entities.find(e => e.id === id).transform;
    for (const q of ['swap the plan desk and the code desk', 'swap desk 1 and desk 2', 'swap desk one with desk two']) { const ops = run(q).ops; assert.deepEqual(ops.map(o => [o.op, o.id, o.transform.x]), [['move', 'terminal', at('terminal-2').x], ['move', 'terminal-2', at('terminal').x]], q); }
    assert.ok(run('add a room').ops.some(o => o.op === 'add'));
});
test('K121: many desks never cost the finished room its look', () => {
    const { activeKit } = lib('common/world-style-kits.js'), w = kitWorld();
    for (const q of ['add 6 desks', 'add 8 desks', 'add 100 desks', 'add 8 sofas']) { const p = lib('common/casual-admin.js').planRequest(w, q), n = applyWorldOps(w, p.ops); assert.ok(n.ok, q); assert.ok(p.ops.length, q); assert.ok(activeKit(n.world), q); assert.ok(!p.ops.some(o => o.op === 'shell'), q); }
    let full = w, said = ''; // keep asking until the room is full
    for (let i = 0; i < 6 && !said; i++) { const p = lib('common/casual-admin.js').planRequest(full, 'add 8 desks'); assert.ok(!p.ops.some(o => o.op === 'shell')); said = /its own floor/.exec(`${p.notes.join(' ')} ${p.explanation}`)?.[0] ?? ''; const n = applyWorldOps(full, p.ops); assert.ok(n.ok); full = n.world; }
    assert.ok(said, 'says why no more fit'); assert.ok(activeKit(full));
});
test('K122: “make the meeting room bigger” says why not; a given size still works', () => {
    const r = applyWorldOps(kitWorld(), planWithRules(kitWorld(), 'make a meeting room').ops); assert.ok(r.ok);
    const p = lib('common/casual-admin.js').planRequest(r.world, 'make the meeting room bigger'); assert.deepEqual(p.ops, []); assert.match(p.explanation, /one size/);
    assert.ok(lib('common/casual-admin.js').planRequest(r.world, 'resize the meeting room to 20 x 15').ops.some(o => o.op === 'reshape' && o.width === 20 && o.depth === 15));
});
test('K117: a swap is not taken for “arrange around the project”', () => {
    const { isSmartArrangeRequest } = lib('common/project-arrange.js');
    for (const q of ['swap the plan desk and the code desk', 'pls swap the code desk with the review desk', 'switch the plan desk and the code desk']) assert.equal(isSmartArrangeRequest(q), false, q);
    for (const q of ['arrange it based on the code base', 'organize the desks around my project']) assert.equal(isSmartArrangeRequest(q), true, q);
});
test('review 16: “I want you to add a desk” works, and “looks like” does not eat the request', () => {
    const run = q => lib('common/casual-admin.js').planRequest(kitWorld(), q), kinds = q => run(q).ops.filter(o => o.op === 'add').map(o => o.entity.kind);
    for (const q of ['i want you to add a desk', 'i need you to add a desk', "i'd like you to add a desk", 'i want u to add a desk', 'i want you to create 2 desks', 'i want also to add a desk', 'I want you to add a desk and a lamp', 'add a new one next to desk one', 'add a second one next to desk one', 'add an extra one by desk two', 'add tests to a new desk', 'add a tester at a new desk', 'add 4 desks so it looks like a classroom']) assert.ok(kinds(q).includes('station'), q);
    assert.ok(kinds('build a room that looks like a lab with 3 desks').includes('room'));
    for (const q of ['make it look like space', 'i want it to look like a castle', 'make this room look like a jungle', 'put a cat on desk 2']) assert.deepEqual(run(q).ops, [], q);
});
test('K124: in another room, “desk 2” is that room’s desk 2', () => {
    const r = applyWorldOps(kitWorld(), planWithRules(kitWorld(), 'make a meeting room').ops); assert.ok(r.ok);
    const w = r.world, room = w.entities.find(e => e.kind === 'room'), at = { x: room.transform.x, z: room.transform.z }, local = w.entities.filter(e => e.kind === 'station' && Math.abs(e.transform.x - at.x) < 10).map(e => e.id), hq = w.entities.filter(e => e.kind === 'station' && !local.includes(e.id)).map(e => e.id);
    const ids = (q, o) => lib('common/casual-admin.js').planRequest(w, q, o).ops.map(x => x.id);
    for (const q of ['remove desk 2', 'remove desk two', 'remove the second desk', 'remove meeting room desk 2']) assert.deepEqual(ids(q, { at }), [local[1]], q);
    assert.deepEqual(ids('swap desk 1 and desk 2', { at }), [local[0], local[1]]); assert.ok(!ids('remove desk 1 and desk 2', { at }).some(id => hq.includes(id)), 'two at once is refused, never taken from HQ');
    assert.deepEqual(ids('remove desk 2 in hq', { at }), [hq[1]]); assert.deepEqual(ids('remove desk 2'), [hq[1]]); assert.deepEqual(ids('remove desk 2', { at: { x: 0, z: 0 } }), [hq[1]]);
});
test('K127: a desk that left the built-in table is not drawn as a bare screen', () => {
    const { onModuleSeat } = lib('common/floor-size.js'), r = applyWorldOps(kitWorld(), planWithRules(kitWorld(), 'make a meeting room').ops); assert.ok(r.ok);
    const room = r.world.entities.find(e => e.kind === 'room'), at = { x: room.transform.x, z: room.transform.z }, desks = w => w.entities.filter(e => e.kind === 'station' && Math.abs(e.transform.x - at.x) < 10);
    assert.equal(desks(r.world).length, 3); for (const e of desks(r.world)) assert.ok(onModuleSeat(room, 'studio', e.transform), e.id);
    const n = applyWorldOps(r.world, lib('common/casual-admin.js').planRequest(r.world, 'clean this place up', { at }).ops); assert.ok(n.ok);
    for (const e of desks(n.world)) assert.ok(!onModuleSeat(room, 'studio', e.transform), e.id);
    const scene = fs.readFileSync(path.join(__dirname, '../src/browser/room-scene.ts'), 'utf8'); assert.match(scene, /onKit, this\.onModuleDesk\(entity\), kitShell/, 'a move off the table redraws the desk');
});
test('K125: an app invite opened in a browser is never redeemed by the page', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../server/src/server.cjs'), 'utf8'), js = /const JOIN_APP_JS = `([\s\S]*?)`;/.exec(src)[1];
    assert.doesNotMatch(js, /fetch|api\/join/); assert.match(src, /url\.pathname === '\/join' \? joinPage\(\) : appInvitePage\(\)/); assert.doesNotMatch(src, /Connect to a room server/);
});
test('K128: two sofas can be told apart', () => {
    const plan = (w, q) => lib('common/casual-admin.js').planRequest(w, q); let w = kitWorld();
    for (const q of ['add a sofa', 'add a sofa']) { const n = applyWorldOps(w, plan(w, q).ops); assert.ok(n.ok); w = n.world; }
    const ids = w.entities.filter(e => e.kind === 'decor' && e.decor === 'sofa').map(e => e.id); assert.equal(ids.length, 2);
    const got = q => plan(w, q).ops.map(o => o.id);
    assert.deepEqual(got('remove the first sofa'), [ids[0]]); assert.deepEqual(got('remove the second sofa'), [ids[1]]); assert.deepEqual(got('remove the last couch'), [ids[1]]);
    assert.deepEqual(got('remove both sofas').sort(), [...ids].sort()); assert.deepEqual(got('rename the second sofa to Red couch'), [ids[1]]); assert.equal(got('remove the sofa near desk one').length, 1);
    assert.deepEqual(got('remove the sofa'), []); assert.match(plan(w, 'remove the sofa').explanation, /the second sofa/);
});
test('K129: copies of a desk are real copies', () => {
    const w = kitWorld(), run = q => lib('common/casual-admin.js').planRequest(w, q).ops, tabs = w.entities.find(e => e.id === 'terminal').station.tabs;
    for (const [q, n] of [['make 3 copies of the plan desk', 3], ['make a copy of desk one', 1], ['duplicate desk one', 1], ['copy the plan desk', 1]]) { const ops = run(q); assert.equal(ops.length, n, q); for (const o of ops) { assert.equal(o.op, 'add'); assert.deepEqual(o.entity.station.tabs, tabs); assert.match(o.entity.label, /copy/); } assert.ok(applyWorldOps(w, ops).ok, q); }
});
test('review 17: a desk from elsewhere comes to this room, and a named place wins', () => {
    const r = applyWorldOps(kitWorld(), planWithRules(kitWorld(), 'make a meeting room').ops); assert.ok(r.ok); let w = r.world;
    const room = w.entities.find(e => e.kind === 'room'), at = { x: room.transform.x, z: room.transform.z }, hq = w.entities.filter(e => e.kind === 'station' && Math.abs(e.transform.x - at.x) > 20).map(e => e.id), local = w.entities.filter(e => e.kind === 'station' && !hq.includes(e.id)).map(e => e.id);
    const ids = q => lib('common/casual-admin.js').planRequest(w, q, { at }).ops.map(o => o.id);
    for (const q of ['move desk 2 to this room', 'move desk 2 to the meeting room', 'bring desk two here']) assert.deepEqual(ids(q), [hq[1]], q);
    assert.deepEqual(ids('remove HQ desk 2'), [hq[1]]); assert.deepEqual(ids('i want you to remove desk 1'), [local[0]]); assert.deepEqual(ids('i want to remove desk 1'), [local[0]]);
    const n = applyWorldOps(w, [{ op: 'remove', id: local[1] }]); assert.ok(n.ok); w = n.world; assert.ok(!ids('remove desk 2').includes(local[2]), 'never desk 3');
});
test('“the plan desk” is found by one word of its name', () => {
    const ids = q => lib('common/casual-admin.js').planRequest(kitWorld(), q).ops.map(o => o.id);
    assert.deepEqual(ids('move the plan desk left'), ['terminal']); assert.equal(ids('rename the claude desk to Boss')[0], 'terminal-2'); assert.deepEqual(ids('remove the banana desk'), []); assert.deepEqual(ids('remove desk nine'), []);
});
test('review 18: a workspace never replaces the world, and an add stays an add', () => {
    const run = q => lib('common/casual-admin.js').planRequest(kitWorld(), q).ops;
    for (const q of ['I want to set up a workspace for the api', 'i need to create a workspace for testing', 'i want to drop a sofa next to desk one', 'i want to bring a sofa here']) { const ops = run(q); assert.ok(ops.length, q); assert.ok(ops.every(o => o.op === 'add'), q + JSON.stringify(ops.map(o => o.op))); }
    assert.deepEqual(run('i want you to remove desk 1').map(o => [o.op, o.id]), [['remove', 'terminal']]); assert.ok(run('i want you to swap desk 1 and desk 2').every(o => o.op === 'move'));
    assert.equal(run('make 3 copies of the plan desk pls').length, 3); assert.equal(run('copy the plan desk 3 times').length, 3); assert.equal(run('make a copy of desk one called API')[0].entity.label, 'API');
    assert.ok(run('add a copy room').some(o => o.op === 'add' && o.entity.kind === 'room')); assert.deepEqual(run('remove the plan'), []);
    const w = applyWorldOps(kitWorld(), run('copy the plan desk')).world; assert.equal(lib('common/casual-admin.js').planRequest(w, 'copy the plan desk').ops.length, 1);
});
test('K134: a room colour is answered, not planned', () => {
    for (const q of ['make this room blue', 'make the room red', 'paint the walls green', 'make it dark blue', 'paint this room white please']) assert.deepEqual(lib('common/casual-admin.js').planRequest(kitWorld(), q).ops, [], q);
});
test('K135 and review 18 S4, S5: the thing in your room, the desk in the room you name', () => {
    const plan = (w, q, o) => lib('common/casual-admin.js').planRequest(w, q, o), grow = (w, q, o) => { const n = applyWorldOps(w, plan(w, q, o).ops); assert.ok(n.ok, q); return n.world; };
    let w = grow(grow(kitWorld(), 'add a lamp'), 'make a meeting room'); const room = w.entities.find(e => e.kind === 'room'), at = { x: room.transform.x, z: room.transform.z }, far = e => Math.abs(e.transform.x - at.x) > 20;
    w = grow(w, 'add a lamp', { at }); const lamps = w.entities.filter(e => e.kind === 'decor' && /lamp/.test(e.decor)), mine = lamps.filter(e => !far(e)); assert.equal(mine.length, 1);
    for (const q of ['remove the lamp', 'delete the lamp here', 'remove the lamp in this room']) assert.deepEqual(plan(w, q, { at }).ops.map(o => o.id), [mine[0].id], q);
    w = grow(w, 'add a room called Studio'); const studio = w.entities.find(e => e.label === 'Studio'), hqDesks = w.entities.filter(e => e.kind === 'station' && Math.abs(e.transform.x) < 20).map(e => e.id);
    const desks = r => w.entities.filter(e => e.kind === 'station' && Math.hypot(e.transform.x - r.transform.x, e.transform.z - r.transform.z) < 10).map(e => e.id);
    if (desks(studio).length > 1) for (const q of ['remove studio desk two', 'remove desk 2 of the studio']) assert.deepEqual(plan(w, q, { at }).ops.map(o => o.id), [desks(studio)[1]], q);
    for (const q of ['move desk 1 to the middle of the room', 'put desk 2 in the corner of this room', 'move desk 1 away from here', 'move desk 2 left here']) assert.ok(!plan(w, q, { at }).ops.some(o => hqDesks.includes(o.id)), q);
    assert.deepEqual(plan(w, 'move desk 2 to this room', { at }).ops.map(o => o.id), [hqDesks[1]]);
});
test('K140: “near the window” in another room stays in that room', () => {
    const r = applyWorldOps(kitWorld(), planWithRules(kitWorld(), 'make a meeting room').ops); assert.ok(r.ok);
    const room = r.world.entities.find(e => e.kind === 'room'), at = { x: room.transform.x, z: room.transform.z }, add = (q, o) => lib('common/casual-admin.js').planRequest(r.world, q, o).ops.find(x => x.op === 'add');
    for (const q of ['add a sofa near the window', 'add a plant near the window']) { const op = add(q, { at }); assert.ok(op, q); assert.ok(Math.abs(op.entity.transform.x - at.x) <= room.width / 2, `${q}: x ${op.entity.transform.x}`); assert.ok(Math.abs(add(q, {}).entity.transform.x) < 20, q); }
});
test('K137: a recovery copy is read back, an old or broken one is not', () => {
    const { draftKey, parseDraft, textMark, DRAFT_KEEP_MS } = lib('common/draft-recovery.js'), d = { root: 'file:///p', uri: 'file:///p/a.js', text: 'x', base: '1:a', at: 1000 };
    assert.deepEqual(parseDraft(JSON.stringify(d), 2000), d); assert.equal(parseDraft(JSON.stringify(d), 1001 + DRAFT_KEEP_MS), undefined);
    for (const bad of [null, '', '{}', '{"uri":"http://x"}']) assert.equal(parseDraft(bad, 0), undefined);
    assert.equal(textMark('a\r\nb'), textMark('a\nb')); assert.notEqual(textMark('ab'), textMark('ba'));
    assert.equal(lib('common/rooms-persist-protocol.js').TRACKED_PREFIXES.some(p => draftKey('w', d.uri).startsWith(p)), false, 'never in the rooms file');
});
test('K132: the notice about a shared desk names the command that exists inside a room', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/browser/omo-world-widget.tsx'), 'utf8'), label = /label: joined \? '([^']+)' : 'Share or join a room'/.exec(src)[1];
    assert.ok(src.includes(`shares a desk. To watch it, press Ctrl+K and choose “${label}”.`));
});
test('review 19: near, HQ and “pls” in a room pick the right thing', () => {
    const plan = (w, q, o) => lib('common/casual-admin.js').planRequest(w, q, o), grow = (w, q, o) => { const n = applyWorldOps(w, plan(w, q, o).ops); assert.ok(n.ok, q); return n.world; };
    let w = grow(grow(grow(kitWorld(), 'add a sofa'), 'add a lamp'), 'make a meeting room'); const room = w.entities.find(e => e.kind === 'room'), at = { x: room.transform.x, z: room.transform.z }, inRoom = x => Math.abs(x - at.x) <= room.width / 2;
    w = grow(grow(w, 'add a sofa', { at }), 'add a lamp', { at }); const pick = (k, here) => w.entities.find(e => e.kind === 'decor' && new RegExp(k).test(e.decor) && inRoom(e.transform.x) === here).id, ids = q => plan(w, q, { at }).ops.map(o => o.id);
    for (const q of ['remove the sofa near desk 1', 'remove the sofa next to desk 1', 'rename the sofa near desk 1 to Bed']) assert.deepEqual(ids(q), [pick('sofa', true)], q);
    assert.deepEqual(ids('remove the hq sofa'), [pick('sofa', false)]);
    for (const q of ['remove the lamp pls', 'remove the lamp please', 'delete the lamp here pls', 'delete the lamp here now', 'remove the first lamp']) assert.deepEqual(ids(q), [pick('lamp', true)], q);
    for (const q of ['put desk 2 near the window in this room', 'put desk 2 near the door in this room', 'bring the plan desk here by the window', 'bring the plan desk right here']) assert.ok(plan(w, q, { at }).ops.every(o => inRoom(o.transform.x)), q);
    assert.deepEqual(ids('bring the plan desk right here'), ['terminal']);
    for (const q of ['i want to clear the meeting room', 'i want to take out desk 1', 'i want to remove a desk']) assert.ok(!plan(w, q).ops.some(o => o.op === 'add'), q);
});
test('review 19 MF1: a kept copy goes into the file only when the file did not change', () => {
    const { sameBase, textMark, isSecretFile, parseDraft } = lib('common/draft-recovery.js'), d = { root: '', uri: 'file:///p/a.js', text: 'new', base: textMark('old'), at: 1 };
    assert.equal(sameBase(d, 'old'), true); assert.equal(sameBase(d, 'newer saved work'), false); assert.equal(sameBase(d, undefined), false); assert.equal(sameBase({ ...d, base: '' }, 'old'), false);
    for (const f of ['file:///p/.env', 'file:///p/.env.local', 'file:///p/x.pem']) assert.equal(isSecretFile(f), true, f); assert.equal(isSecretFile('file:///p/environment.ts'), false);
    assert.ok(parseDraft(JSON.stringify({ ...d, uri: 'untitled:/Untitled-1.js' }), 2));
});
test('K143, K144: from the code view, Ctrl+K brings the World forward for everything that shows there', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/browser/omo-world-widget.tsx'), 'utf8'), stays = new RegExp(/STAYS_SEATED = \/(.+)\/;/.exec(src)[1]);
    for (const id of ['view-world', 'admin', 'view-tasks', 'view-code', 'share', 'settings', 'build', 'chat', 'notifications', 'agents', 'keys', 'immersive', 'desk-web', 'desk-mirror', 'go-floor-hq', 'overview']) assert.equal(stays.test(id), false, id);
    for (const id of ['sit-at-desk', 'open-project', 'new-project-room', 'project-room-/a', 'voice', 'desk-terminal', 'desk-desk-3']) assert.equal(stays.test(id), true, id);
    assert.match(src, /return out\.map\(c => ownView\.has\(c\.id\) \|\| STAYS_SEATED\.test\(c\.id\) \? c : /);
});
test('K145: a dragged watch window stays whole on the screen and below the top bar', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/browser/desk-watch-panel.tsx'), 'utf8'), body = /export function watchWindowSpot[^{]*\{[^}]*\}[^{]*\{[^}]*\}[^{]*\{[^}]*\} \{\n([\s\S]*?)\n\}/.exec(src)[1];
    // eslint-disable-next-line no-new-func
    const spot = new Function('x', 'y', 'size', 'area', 'top', body), size = { width: 600, height: 300 }, area = { width: 1440, height: 757 };
    assert.deepEqual(spot(100, 200, size, area, 48), { left: 100, top: 200 }); assert.deepEqual(spot(-50, -50, size, area, 48), { left: 0, top: 48 }); assert.deepEqual(spot(9999, 9999, size, area, 48), { left: 840, top: 457 });
});
test('K146: Enter in the save dialog presses the button with the focus, else the main one', () => {
    const js = fs.readFileSync(path.join(__dirname, '../lib/browser/save-dialog-enter.js'), 'utf8'), i = js.indexOf('function enterButton('), body = js.slice(i, js.indexOf('\n}', i) + 2);
    // eslint-disable-next-line no-new-func
    const pick = new Function(`${body} return enterButton;`)(), cancel = {}, dont = {}, save = {}, all = [cancel, dont, save];
    assert.equal(pick(all, save, save), save); assert.equal(pick(all, cancel, save), cancel); assert.equal(pick(all, dont, save), dont); assert.equal(pick(all, {}, save), save);
    assert.match(fs.readFileSync(path.join(__dirname, '../src/browser/omo-frontend-module.ts'), 'utf8'), /^\s+fixSaveDialogEnter\(\);/m);
    assert.match(js, /addAcceptAction = function[\s\S]*?element\.click\(\)/, 'the focused main button must not accept before its answer is set');
});
test('K147: “Enter to reply” is said only when Enter opens the chat', () => {
    const chat = fs.readFileSync(path.join(__dirname, '../src/browser/chat-controller.ts'), 'utf8'), hub = fs.readFileSync(path.join(__dirname, '../src/browser/hud-hub.ts'), 'utf8');
    assert.match(chat, /enterOpensChat\?\.\(\) \? ' · Enter to reply' : ''/); assert.match(hub, /enterOpensChat\(\): boolean \{[^\n]*!c\.typing && !c\.attached/);
});
test('K148: a request for a ready world names it, and a room or desk stays a room or desk', () => {
    const plan = q => lib('common/casual-admin.js').planRequest(kitWorld(), q);
    for (const [q, name] of [['I want a mars base', 'Mars'], ['build me a space station', 'Space station'], ['I want a jungle pls', 'Jungle'], ['give me a japanese tea house', 'tea house'], ['i want a lighthouse', 'lighthouse']]) { const p = plan(q); assert.deepEqual(p.ops, [], q); assert.ok(p.explanation.includes(`type “${name}”`), q + p.explanation); }
    for (const q of ['make a mars room', 'add a room called Jungle', 'add a desk called Space', 'make a meeting room']) assert.ok(plan(q).ops.length, q);
    const { WORLD_TEMPLATES } = lib('common/world-templates.js'); for (const n of ['Space station', 'Jungle']) assert.ok(WORLD_TEMPLATES.some(t => t.label.toLowerCase().includes(n.toLowerCase())), n);
});
test('review 20: clearing a space never removes the desk beside it, and a named spot is kept', () => {
    const plan = (w, q, o) => lib('common/casual-admin.js').planRequest(w, q, o);
    for (const q of ['i want to clear the space next to desk two', 'clear the area around desk two', 'i want to clear the path to desk one', 'clear the history of desk 1']) assert.deepEqual(plan(kitWorld(), q).ops, [], q);
    assert.ok(!plan(kitWorld(), 'i want to clear the space beside desk two for a sofa').ops.some(o => o.op === 'remove'));
    for (const [q, name] of [['rename desk 1 to Many thanks', 'Many thanks'], ['rename desk 1 to Bob please', 'Bob']]) assert.equal(plan(kitWorld(), q).ops.find(o => o.op === 'rename').label, name, q);
    const grow = (w, q, o) => { const n = applyWorldOps(w, plan(w, q, o).ops); assert.ok(n.ok, q); return n.world; };
    const w = grow(grow(kitWorld(), 'add a lamp'), 'make a meeting room'), room = w.entities.find(e => e.kind === 'room'), at = { x: room.transform.x, z: room.transform.z }, desk = w.entities.find(e => /desk 1$/.test(e.label ?? '')).transform;
    const move = plan(w, 'bring the lamp here next to desk 1', { at }).ops.find(o => o.op === 'move'); assert.ok(move); assert.ok(Math.hypot(move.transform.x - desk.x, move.transform.z - desk.z) < 3, JSON.stringify(move.transform));
});
test('K149: a room from an agent with a rounded quarter turn is accepted, and “make a kitchen” is planned', () => {
    const { checkHermesAnswer } = lib('node/world-admin-service.js'), w = lib('common/world-templates.js').WORLD_TEMPLATES.find(t => t.world.shell.open).world;
    const answer = rotation => ({ summary: 's', explanation: 'e', ops: [{ op: 'shell', shell: { open: true, width: 150, depth: 150 } }, { op: 'add', entity: { id: 'room-kitchen', kind: 'room', label: 'Kitchen', transform: { x: 60, z: 60, rotation }, width: 6, depth: 5, doors: ['front'] } }] });
    for (const r of [1.5708, -1.5708, 1.571, 3.1416, 0]) assert.equal(checkHermesAnswer(w, answer(r)).ops.length, 2, String(r));
    assert.throws(() => checkHermesAnswer(w, answer(0.8)), /would not fit there/);
    const p = lib('common/casual-admin.js').planRequest(kitWorld(), 'make a kitchen'); assert.equal(p.ops[0].entity.kind, 'room'); assert.equal(p.ops[0].entity.label, 'Kitchen'); assert.ok(applyWorldOps(kitWorld(), p.ops).ok);
});
test('K150: two desks that face each other look at each other', () => {
    const plan = (w, q) => lib('common/casual-admin.js').planRequest(w, q), looks = (a, b) => { const l = Math.hypot(b.x - a.x, b.z - a.z); return (-Math.sin(a.rotation) * (b.x - a.x) - Math.cos(a.rotation) * (b.z - a.z)) / l; };
    const check = (a, b, q) => { assert.ok(looks(a, b) > 0.99 && looks(b, a) > 0.99, q + JSON.stringify([a, b])); assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 4, q); };
    for (const q of ['make 2 desks face each other', 'add 2 desks facing each other', 'add two claude desks facing each other']) { const p = plan(kitWorld(), q), e = p.ops.map(o => o.entity); assert.deepEqual(p.ops.map(o => o.op), ['add', 'add'], q + p.explanation); check(e[0].transform, e[1].transform, q); assert.ok(applyWorldOps(kitWorld(), p.ops).ok, q); }
    for (const q of ['make desk 1 and desk 2 face each other', 'make desks 1 and 2 face each other', 'make Plan · Hermes and Code · Claude face each other']) { const p = plan(kitWorld(), q); assert.ok(p.ops.length && p.ops.every(o => o.op === 'move'), q + p.explanation); const n = applyWorldOps(kitWorld(), p.ops).world, d = n.entities.filter(e => e.kind === 'station'); check(d[0].transform, d[1].transform, q); }
});
test('K151: “desk seven” is never a desk of another room, and new desks get a free name', () => {
    const plan = (w, q, o) => lib('common/casual-admin.js').planRequest(w, q, o), grow = (w, q, o) => { const n = applyWorldOps(w, plan(w, q, o).ops); assert.ok(n.ok, q); return n.world; };
    let w = grow(kitWorld(), 'make a meeting room'); for (const q of ['remove desk 4', 'remove desk five']) assert.deepEqual(plan(w, q).ops, [], q);
    w = grow(grow(w, 'add a desk'), 'add a desk'); const names = w.entities.filter(e => e.kind === 'station').map(e => e.label); assert.equal(new Set(names).size, names.length, names.join());
    w = grow(w, `remove ${names.at(-2)}`); w = grow(w, 'add a desk'); const now = w.entities.filter(e => e.kind === 'station').map(e => e.label); assert.equal(new Set(now).size, now.length, now.join());
});
test('review 21: clear on this floor works, clearing a space removes nothing, ready worlds only when a world is meant', () => {
    const plan = q => lib('common/casual-admin.js').planRequest(kitWorld(), q);
    assert.ok(plan('clear all desks on this floor').ops.some(o => o.op === 'remove'));
    for (const q of ['clear the spot next to desk two', 'clear the area next to desk two for 2 plants', 'clear the screen of desk 1 for a demo', 'i want to clear the wall beside desk one']) assert.ok(!plan(q).ops.some(o => o.op === 'remove'), q);
    for (const q of ['i need space', 'make space', 'make a jungle world']) assert.doesNotMatch(plan(q).explanation, /That is a whole world, and it is ready/, q);
    for (const q of ['add a mars base', 'i want to build a mars base', 'i want a research base on mars', 'add a space station']) assert.match(plan(q).explanation, /it is ready/, q);
});
test('K149: an agent room beside a floor becomes the next floor, with its things inside', () => {
    const { checkHermesAnswer, buildHermesPrompt } = lib('node/world-admin-service.js'), m = lib('common/world-model.js'), plan = q => lib('common/casual-admin.js').planRequest(kitWorld(), q);
    const w = applyWorldOps(kitWorld(), plan('add a library room').ops).world, floor = w.entities.find(e => e.kind === 'room'), x = floor.transform.x + 14;
    const ops = [{ op: 'add', entity: { id: 'music-room', kind: 'room', label: 'Music room', theme: 'skyline', transform: { x, z: 0, rotation: 0 }, width: 8, depth: 8, doors: ['left'] } }, { op: 'add', entity: { id: 'music-sofa', kind: 'decor', decor: 'sofa', transform: { x: x + 1, z: 1, rotation: 0 } } }];
    const n = applyWorldOps(w, checkHermesAnswer(w, { summary: 's', explanation: 'e', ops }).ops); assert.ok(n.ok, n.error);
    const room = n.world.entities.find(e => e.id === 'music-room'), sofa = n.world.entities.find(e => e.id === 'music-sofa');
    assert.equal(room.floor, true); assert.equal(m.floorAt(n.world, sofa.transform)?.id, 'music-room'); assert.ok(Math.abs(room.transform.x - floor.transform.x) >= 30 || Math.abs(room.transform.z - floor.transform.z) >= 30);
    assert.deepEqual(n.world.shell, w.shell); assert.match(buildHermesPrompt(w, 'x'), /a new room is its own floor/);
    assert.doesNotMatch(buildHermesPrompt(lib('common/world-templates.js').WORLD_TEMPLATES.find(t => t.world.shell.open).world, 'x'), /a new room is its own floor/);
});
test('review 22: “desk 7” is “Desk seven”, and face-each-other lines keep their meaning', () => {
    const plan = (w, q, o) => lib('common/casual-admin.js').planRequest(w, q, o), grow = (w, q) => { const n = applyWorldOps(w, plan(w, q).ops); assert.ok(n.ok, q); return n.world; };
    let w = grow(grow(kitWorld(), 'make a meeting room'), 'add a desk'); const seven = w.entities.find(e => e.label === 'Desk seven');
    for (const q of ['remove desk 7', 'remove desk seven', 'move desk 7 left']) assert.deepEqual(plan(w, q).ops.map(o => o.id), [seven.id], q);
    assert.ok(plan(kitWorld(), 'remove desk 1 and desk 2 that face each other').ops.every(o => o.op === 'remove'));
    assert.deepEqual(plan(kitWorld(), "don't make desk 1 and desk 2 face each other").ops, []);
    for (const q of ['add a room with 2 desks facing each other', 'add 4 desks facing each other', 'add 2 sofas facing each other', 'i want to make 2 desks face each other', 'make desk 1 face to face with desk 2']) assert.ok(plan(kitWorld(), q).ops.length, q);
    for (const q of ['clear all the space next to desk two', 'clear a bit of space next to desk two', 'clear the floor space next to desk two', 'clear the space right next to desk two']) assert.deepEqual(plan(kitWorld(), q).ops, [], q);
});
test('K155: “put X on the left of Y” puts it beside Y', () => {
    const plan = q => lib('common/casual-admin.js').planRequest(kitWorld(), q), at = id => kitWorld().entities.find(e => e.id === id).transform; let planned = 0;
    for (const [q, way] of [['put desk 1 on the right of desk 3', 1], ['put desk 1 to the right of desk 3', 1], ['move desk 1 right of desk 3', 1], ['put desk 3 on the left of desk 1', -1]]) {
        const p = plan(q); if (!p.ops.length) { assert.match(p.explanation, /no free spot on the/, q + p.explanation); continue; }
        planned++; const y = at(way > 0 ? 'desk-3' : 'terminal'), t = p.ops[0].transform; assert.equal(p.ops[0].id, way > 0 ? 'terminal' : 'desk-3', q); assert.ok(way * ((t.x - y.x) * Math.cos(y.rotation) - (t.z - y.z) * Math.sin(y.rotation)) > 1, q + JSON.stringify([y, t])); assert.ok(Math.hypot(t.x - y.x, t.z - y.z) < 6.5, q);
    }
    assert.ok(planned > 0); assert.equal(plan('move desk 1 left').ops[0].id, 'terminal');
});
test('K156: a thing’s name in Ctrl+K never finds Undo', () => {
    const { filterCommands } = lib('browser/command-palette-core.js'), list = [{ id: 'world-undo', group: 'Room', label: 'Undo: Move “Web · localhost”', run() {} }];
    assert.deepEqual(filterCommands(list, 'web · localhost'), []); assert.equal(filterCommands(list, 'undo').length, 1); assert.equal(filterCommands(list, 'undo move').length, 1);
});
test('K154: a shared desk stays listed, with Stop, while the room server is down', async () => {
    const { DeskWatchController } = lib('browser/desk-watch-controller.js'); let phase = 'joined', back = 0; const mine = [{ desk: 'terminal', state: 'idle', watchers: [{ id: 'm', name: 'Mia' }] }], calls = [];
    const c = new DeskWatchController({ shareDesk: async (d, on) => { calls.push([d, on]); return { seq: 1, shares: [], mine: [], watching: [] }; } }, { joined: () => phase === 'joined', paused: () => phase === 'reconnecting', role: () => 'member', myDesks: () => [], deskState: () => ({ phase: 'live', lines: [] }), onChange() {}, onResumed: n => { back = n; } });
    c.view = { seq: 1, shares: [], mine, watching: [] }; phase = 'reconnecting'; c.sync(); assert.equal(c.state.view.mine.length, 1); assert.equal(c.state.view.mine[0].watchers.length, 0);
    await c.share('terminal', false); assert.deepEqual(calls, [['terminal', false]]); assert.equal(c.state.view.mine.length, 0); phase = 'failed'; c.sync(); c.dispose(); assert.equal(back, 0);
});
test('K152: a side view never ignores the first click', () => {
    const theia = fs.readFileSync(require.resolve('@theia/core/lib/browser/view-container.js'), 'utf8');
    assert.match(theia, /handleResize\(\) \{[\s\S]{0,300}no-pointer-events/, 'Theia changed: check whether view-first-click.ts is still needed');
    assert.match(fs.readFileSync(path.join(__dirname, '../src/browser/omo-frontend-module.ts'), 'utf8'), /^\s+fixFirstClickInViews\(\);/m);
});
test('review 23: a line typed on the way to a desk arrives whole there, or not at all', () => {
    const THREE = require('three'), { FirstPersonControls } = lib('browser/first-person-controls.js');
    class Canvas extends EventTarget { constructor() { super(); this.dataset = {}; } focus() {} setPointerCapture() {} }
    const old = global.window; global.window = new EventTarget();
    const canvas = new Canvas(), sent = [], said = []; let hit = () => undefined;
    const c = new FirstPersonControls(canvas, new THREE.PerspectiveCamera(), () => hit(), t => sent.push(t), t => said.push(t));
    const fire = (type, props) => { const e = new Event(type, { cancelable: true }); for (const [k, v] of Object.entries({ target: canvas, ...props })) Object.defineProperty(e, k, { value: v }); global.window.dispatchEvent(e); };
    const type = text => { for (const key of text) fire('keydown', { key: key === '\r' ? 'Enter' : key, code: '' }); }, last = () => sent.splice(0).join('');
    const click = () => { canvas.dispatchEvent(Object.assign(new Event('pointerdown'), { button: 0, clientX: 5, clientY: 5, pointerId: 1 })); canvas.dispatchEvent(Object.assign(new Event('pointerup'), { button: 0, clientX: 5, clientY: 5, pointerId: 1 })); };
    try {
        c.setEnabled(true); const walk = desk => { c.typing = false; c.holdKeys(desk); };
        walk('a'); type('ls -l\r'); c.focusTerminal(); c.sendHeldKeys('a'); assert.equal(last(), 'ls -l\r');
        // MF1: a second click on the same desk near the end opens it at once, with the text and with a working keyboard
        walk('a'); type('ec'); hit = () => { canvas.dataset.clickHit = 'a'; return 'terminal'; }; click(); type('ho hi\r'); assert.equal(last(), 'echo hi\r');
        // another desk: nothing of it, also not its end
        walk('a'); type('rm -r x'); hit = () => { canvas.dataset.clickHit = 'b'; return 'terminal'; }; said.length = 0; click(); type('yz\r'); assert.equal(last(), ''); assert.match(said.join('\n'), /was not sent/); type('ls\r'); assert.equal(last(), 'ls\r');
        // the floor: the walk is over, keys walk again
        walk('a'); hit = () => undefined; click(); type('s'); assert.equal(c.waiting, undefined);
        // a click that hits nothing while the walk still runs keeps the text
        c.walkGoesOn = () => true; walk('a'); type('l'); click(); type('s\r'); c.focusTerminal(); c.sendHeldKeys('a'); assert.equal(last(), 'ls\r'); c.walkGoesOn = undefined;
        // S1: Ctrl+C and Ctrl+U start the line again; a paste keeps its place; an unknown edit drops the line
        for (const key of ['c', 'u']) { walk('a'); type('touch bad'); fire('keydown', { key, ctrlKey: true, code: '' }); type('touch good\r'); c.focusTerminal(); c.sendHeldKeys('a'); assert.equal(last(), 'touch good\r'); }
        walk('a'); type('touch part '); fire('paste', { clipboardData: { getData: () => 'name' } }); type('\r'); c.focusTerminal(); c.sendHeldKeys('a'); assert.equal(last(), 'touch part name\r');
        for (const lose of [() => fire('keydown', { key: 'w', ctrlKey: true, code: '' }), () => fire('paste', { clipboardData: { getData: () => 'a\nb' } })]) { walk('a'); type('rm -r '); lose(); type('x'); c.focusTerminal(); c.sendHeldKeys('a'); type('y\r'); assert.equal(last(), ''); }
    } finally { c.dispose(); if (old === undefined) delete global.window; else global.window = old; }
});
test('review 23: text typed before a desk is connected never runs in another place, late, cut or twice', async () => {
    const h = require('./frontend-runtime-helpers.cjs'), one = { stationId: 'terminal', projectUri: 'file:///one', name: 'One' }, sent = r => (r.service.inputs ?? r.service.calls?.filter(x => x[0] === 'input') ?? []);
    const rig = () => { const service = new h.FakeRuntime(), got = [], gate = h.deferred(); const attach = service.attach.bind(service); service.input = async x => { got.push(x.data); }; service.attach = async x => { await gate.promise; return attach(x); }; return { ...h.make({ service }), got, gate }; };
    { const r = rig(), p = r.controller.bind(one); await h.settle(); await r.controller.sendInput('echo '); await r.controller.pasteTyped('hi'); await r.controller.sendInput('\r'); r.gate.resolve(); await p; await h.settle(); assert.equal(r.got.join(''), 'echo hi\r'); r.controller.dispose(); }
    { const r = rig(), p = r.controller.bind(one); await h.settle(); await r.controller.sendInput('git clean -fd\r'); const q = r.controller.bind({ ...one, projectUri: 'file:///two' }); r.gate.resolve(); await Promise.all([p, q]); await h.settle(); assert.deepEqual(r.got, []); r.controller.dispose(); }
    { const r = rig(), p = r.controller.bind(one); await h.settle(); await r.controller.sendInput('restart\r'); r.controller.current.workspace.machine = { label: 'server-1', fallback: true }; r.gate.resolve(); await p; await h.settle(); assert.deepEqual(r.got, []); assert.match(r.controller.state.lost, /server-1 is not reachable.*was not sent/); r.controller.dispose(); }
    { const r = rig(), p = r.controller.bind(one); await h.settle(); await r.controller.sendInput('rm -rf ./bu'); r.gate.reject(new Error('down')); await p; await h.settle(); await r.controller.sendInput('ild'); r.service.attach = async () => ({ viewId: 'v9' }); await r.controller.attachActive(r.controller.epoch); await r.controller.sendInput(' & all\r'); assert.deepEqual(r.got, []); await r.controller.sendInput('ls\r'); assert.deepEqual(r.got, ['ls\r']); r.controller.dispose(); }
});
test('review 24: a lost line is always said, stays visible, and its rest never runs', async () => {
    const h = require('./frontend-runtime-helpers.cjs'), one = { stationId: 'terminal', projectUri: 'file:///one', name: 'One' };
    { const service = new h.FakeRuntime(), gate = h.deferred(), attach = service.attach.bind(service), got = []; service.input = async x => { got.push(x.data); }; service.attach = async x => { await gate.promise; return attach(x); };
        const { controller: c } = h.make({ service }), p = c.bind(one); await h.settle(); assert.equal(await c.pasteTyped('x'.repeat(5000)), false); assert.match(c.state.lost, /was not sent/);
        gate.resolve(); await p; await h.settle(); c.requestRecipeApply({ name: 'r', profile: 'p', tabs: [{ kind: 'shell' }] }, { setup: true }); assert.match(c.state.lost, /was not sent/); assert.deepEqual(got, []); c.dispose(); }
    { const service = new h.FakeRuntime(), got = []; let down = false; service.input = async x => { if (down) throw new Error('gone'); got.push(x.data); };
        const { controller: c } = h.make({ service }); await c.bind(one); await h.settle(); for (const k of 'rm -rf .') await c.sendInput(k); down = true; await c.sendInput('/'); down = false; for (const k of 'build && x\r') await c.sendInput(k);
        assert.equal(got.join(''), 'rm -rf .'); assert.match(c.state.lost, /Check the line/); await c.sendInput('l'); assert.equal(got.at(-1), 'l'); c.dispose(); }
});
test('K161: unsent text in the Claude and World admin boxes is kept per project', () => {
    const old = global.window, map = new Map(); global.window = { location: { hash: '#/a' }, localStorage: { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) } };
    try { const d = lib('browser/typed-draft.js'); d.keepTyped('claude', 'why'); assert.equal(d.readTyped('claude'), 'why'); global.window.location.hash = '#/b'; assert.equal(d.readTyped('claude'), ''); global.window.location.hash = '#/a'; d.keepTyped('claude', ''); assert.equal(map.size, 0); }
    finally { if (old === undefined) delete global.window; else global.window = old; }
});
test('review 25: a paste lost by the connection stops the rest of its line; long unsent text is kept whole', async () => {
    const h = require('./frontend-runtime-helpers.cjs'), one = { stationId: 'terminal', projectUri: 'file:///one', name: 'One' }, service = new h.FakeRuntime(), got = []; let down = false;
    service.input = async x => { got.push(x.data); }; service.paste = async x => { if (down) throw new Error('gone'); got.push(x.text); };
    const { controller: c } = h.make({ service }); await c.bind(one); await h.settle();
    await c.sendInput('rm -r '); down = true; assert.equal(await c.pasteTyped('build/old'), false); down = false; for (const k of ' keep\r') await c.sendInput(k);
    assert.equal(got.join(''), 'rm -r '); assert.match(c.state.lost, /Check the line/); await c.sendInput('\x03'); assert.equal(await c.pasteTyped('ls'), true); assert.equal(got.at(-1), 'ls'); c.dispose();
    const old = global.window, map = new Map(); global.window = { location: { hash: '#/a' }, localStorage: { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) } };
    try { const d = lib('browser/typed-draft.js'); d.keepTyped('claude', 'x'.repeat(25000)); assert.equal(d.readTyped('claude').length, 25000); d.keepTyped('world-builder', 'a'); d.keepTyped('world-admin', 'b'); assert.equal(d.readTyped('world-builder'), 'a'); }
    finally { if (old === undefined) delete global.window; else global.window = old; }
});
test('K162: after a reconnect a watcher never sees the old screen of a desk that may no longer be shared', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/node/remote-room-client.ts'), 'utf8'), replay = src.slice(src.indexOf('private replayDesks()'), src.indexOf('private readonly lostWatches'));
    assert.ok(replay.indexOf('w.screen = new DeskScreen()') > 0 && replay.indexOf('w.screen = new DeskScreen()') < replay.indexOf('this.rewatch(key)'));
});
test('review 26: right-click Paste follows the same rules as Ctrl+V, and a refused paste never drops the next line', async () => {
    assert.match(fs.readFileSync(path.join(__dirname, '../src/browser/focus-overlay.tsx'), 'utf8'), /if \(text\) await controller\?\.pasteTyped\(text\);/);
    const h = require('./frontend-runtime-helpers.cjs'), service = new h.FakeRuntime(), got = []; let down = true;
    service.input = async x => { got.push(x.data); }; service.paste = async () => { if (down) throw new Error('gone'); };
    const { controller: c } = h.make({ service }); await c.bind({ stationId: 'terminal', projectUri: 'file:///one', name: 'One' }); await h.settle();
    assert.equal(await c.pasteTyped('x'), false); down = false; await c.sendInput('\r'); got.length = 0;
    assert.equal(await c.pasteTyped('one\ntwo'), false); for (const k of 'git status\r') await c.sendInput(k); assert.equal(got.join(''), 'git status\r'); c.dispose();
});
