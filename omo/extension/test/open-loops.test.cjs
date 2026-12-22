// open loops v1: areas, the one most important loop per area, Ctrl+K order, and the read-only kanban reader.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const L = require('../lib/common/open-loops.js');
const NOW = 1_800_000_000_000, S = NOW / 1000;
const card = (id, status, title, extra = {}) => ({ id, status, title, assignee: 'default', createdAt: S - 7200, ...extra });

test('states: blocked on a person = needs-you, dependency = blocked, recent done = done-check, old done closed', () => {
    assert.equal(L.loopState(card('a', 'blocked', 'x', { blockKind: 'needs_input' }), NOW), 'needs-you');
    assert.equal(L.loopState(card('a', 'blocked', 'x', { blockKind: 'dependency' }), NOW), 'blocked');
    assert.equal(L.loopState(card('a', 'triage', 'x'), NOW), 'needs-you');
    assert.equal(L.loopState(card('a', 'running', 'x'), NOW), 'working');
    assert.equal(L.loopState(card('a', 'done', 'x', { completedAt: S - 3600 }), NOW), 'done-check');
    assert.equal(L.loopState(card('a', 'done', 'x', { completedAt: S - 13 * 3600 }), NOW), undefined);
    assert.equal(L.loopState(card('a', 'archived', 'x'), NOW), undefined);
});

test('each area shows ONE loop: needs-you beats working; the longest wait wins', () => {
    const loops = L.toLoops([
        card('w', 'running', '/goal Kaviru: explore open loops in the world', { startedAt: S - 60 }),
        card('n1', 'blocked', "/goal Kaviru's go: office next IDE build", { blockKind: 'needs_input', blockedAt: S - 3600 }),
        card('n2', 'blocked', '/goal I want room presence for the IDE', { blockKind: 'needs_input', blockedAt: S - 86400 }),
        card('p', 'done', 'PhonicsMaker F2 older books list', { completedAt: S - 600 })
    ], L.DEMO_AREAS, NOW);
    const [ide, pm] = L.areaViews(['Omo IDE', 'PhonicsMaker'], loops, NOW);
    assert.equal(ide.state, 'needs-you'); assert.equal(ide.top.id, 'n2'); assert.equal(ide.others, 2);
    assert.match(ide.sign, /^Needs you · room presence/); assert.match(ide.why, /^n2 · waiting on your answer · needs you since 24 h · \+2 more here$/);
    assert.equal(pm.state, 'done-check'); assert.match(pm.why, /10 min ago/);
});

test('a quiet area says so; Ctrl+K puts needs-you first, then blocked, done, working, quiet', () => {
    const loops = L.toLoops([card('w', 'running', 'omo ide thing'), card('b', 'blocked', 'macbook unreal', { blockKind: 'dependency' }), card('n', 'triage', 'phonics trial')], L.DEMO_AREAS, NOW);
    const views = L.areaViews(['Omo IDE', 'Unreal & Mac', 'PhonicsMaker', 'Agents & ops'], loops, NOW);
    assert.equal(views[3].sign, 'Quiet · nothing open');
    assert.deepEqual(L.paletteOrder(views).map(v => v.area), ['PhonicsMaker', 'Unreal & Mac', 'Omo IDE', 'Agents & ops']);
});

test('a running card with no heartbeat for 45 min is marked stale, not hidden', () => {
    const [v] = L.areaViews(['Omo IDE'], L.toLoops([card('w', 'running', 'omo build', { heartbeatAt: S - 3600 })], L.DEMO_AREAS, NOW), NOW);
    assert.equal(v.state, 'working'); assert.match(v.sign, /no heartbeat/);
});

test('shortTitle drops the /goal and request prefix and caps the length', () => {
    assert.equal(L.shortTitle('/goal Kaviru\'s go "1": fix the auto-resolution stutter'), 'fix the auto-resolution stutter');
    assert.equal(L.shortTitle('/goal I want office next: bundle the dusk-office kit'), 'office next: bundle the dusk-office kit');
    assert.ok(L.shortTitle('x'.repeat(200)).length <= 54);
});

test('viewKey changes only when the words or state change (no needless repaints)', () => {
    const a = L.areaViews(['Omo IDE'], L.toLoops([card('w', 'running', 'omo ide')], L.DEMO_AREAS, NOW), NOW)[0];
    const b = L.areaViews(['Omo IDE'], L.toLoops([card('w', 'running', 'omo ide')], L.DEMO_AREAS, NOW + 1000), NOW + 1000)[0];
    assert.equal(L.viewKey(a), L.viewKey(b));
});

test('kanban reader: read-only, skips archived and old done, never reads bodies', () => {
    const { DatabaseSync } = require('node:sqlite');
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'loops-')), file = path.join(dir, 'k.db');
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE tasks (id TEXT, title TEXT, body TEXT, status TEXT, block_kind TEXT, assignee TEXT, created_at INT, started_at INT, completed_at INT, last_heartbeat_at INT);
             CREATE TABLE task_events (task_id TEXT, kind TEXT, created_at INT);`);
    const now = Math.floor(Date.now() / 1000), ins = db.prepare('INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?)');
    ins.run('t1', 'omo ide', 'SECRET BODY', 'blocked', 'needs_input', 'default', now - 100, null, null, null);
    ins.run('t2', 'old', 'x', 'done', null, 'default', now - 999999, null, now - 200000, null);
    ins.run('t3', 'arch', 'x', 'archived', null, 'default', now, null, null, null);
    ins.run('t4', 'fresh done', 'x', 'done', null, 'default', now - 100, null, now - 50, null);
    db.prepare('INSERT INTO task_events VALUES (?,?,?)').run('t1', 'blocked', now - 90); db.close();
    const { readKanbanLoops } = require('../lib/node/open-loops-route.js');
    const before = fs.readFileSync(file);
    const cards = readKanbanLoops(file, now);
    assert.deepEqual(cards.map(c => c.id).sort(), ['t1', 't4']);
    assert.equal(cards.find(c => c.id === 't1').blockedAt, now - 90);
    assert.ok(!JSON.stringify(cards).includes('SECRET BODY'));
    assert.ok(before.equals(fs.readFileSync(file)), 'the board file is unchanged');
    assert.deepEqual(readKanbanLoops(path.join(dir, 'missing.db'), now), []);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('v1 source shape: a project loops file is parsed, bad cards dropped, an area on a card is never guessed', () => {
    const doc = L.parseLoopSource({ format: 'omo-loops', version: 1, at: NOW, source: 'ci', cards: [
        { id: 'p1', status: 'blocked', blockKind: 'needs_input', title: 'approve the deploy', area: 'Website', createdAt: S - 600 },
        { id: '', status: 'running', createdAt: S }, { status: 'running' }, null, { id: 'x', status: 'running' }
    ] }, NOW);
    assert.equal(doc.cards.length, 1); assert.equal(doc.cards[0].area, 'Website');
    assert.equal(L.parseLoopSource({ format: 'other', version: 1, cards: [] }, NOW), undefined);
    assert.equal(L.parseLoopSource({ format: 'omo-loops', version: 2, cards: [] }, NOW), undefined);
    const [l] = L.toLoops(doc.cards, L.DEMO_AREAS, NOW);
    assert.equal(l.area, 'Website'); assert.equal(l.state, 'needs-you'); assert.equal(l.why, 'waiting on your answer');
});

test('v1 desk agents: waiting for approval = needs you in the desk\'s room; working = working; idle/exited are not loops', () => {
    const cards = L.deskLoopCards([
        { desk: 'terminal', deskName: 'Desk one', tabId: 'a', agent: 'Claude', status: 'waiting-approval', at: NOW - 120000, area: 'Omo IDE' },
        { desk: 'terminal-2', deskName: 'Desk two', tabId: 'b', agent: 'Codex', status: 'working', at: NOW - 3600_000, area: 'Omo IDE' },
        { desk: 'terminal-3', deskName: 'Desk three', tabId: 'c', agent: 'Hermes', status: 'idle', at: NOW, area: 'Omo IDE' },
        { desk: 'terminal-4', deskName: 'Desk four', tabId: 'd', agent: 'Hermes', status: 'exited', at: NOW, area: 'Omo IDE' }
    ]);
    assert.equal(cards.length, 2);
    const loops = L.toLoops(cards, L.DEMO_AREAS, NOW);
    assert.deepEqual(loops.map(l => [l.id, l.state, l.kind, l.stale]), [['desk:terminal:a', 'needs-you', 'desk', false], ['desk:terminal-2:b', 'working', 'desk', true]]);
    assert.equal(loops[0].why, 'the agent asks you to approve');
    const [v] = L.areaViews(['Omo IDE'], loops, NOW);
    assert.equal(v.top.id, 'desk:terminal:a'); assert.match(v.sign, /^Needs you · Desk one · Claude$/);
    assert.equal(L.deskLoopCards([{ desk: 'd', deskName: 'Claude', tabId: 't', agent: 'Claude', status: 'working', at: NOW, area: 'X' }])[0].title, 'Claude', 'no "Claude · Claude"');
});

test('v1 Ctrl+K needs-you list: every needs-you loop across areas, oldest wait first; nothing else', () => {
    const loops = L.toLoops([
        card('new', 'blocked', 'omo ide new', { blockKind: 'needs_input', blockedAt: S - 60 }),
        card('old', 'blocked', 'phonics old', { blockKind: 'needs_input', blockedAt: S - 86400 * 3 }),
        card('mid', 'review', 'unreal mid', { createdAt: S - 7200 }),
        card('dep', 'blocked', 'omo dep', { blockKind: 'dependency', blockedAt: S - 86400 * 9 }),
        card('run', 'running', 'omo run')
    ], L.DEMO_AREAS, NOW);
    assert.deepEqual(L.needsYouList(loops).map(l => l.id), ['old', 'mid', 'new']);
    assert.equal(L.needsYouList(loops).find(l => l.id === 'mid').why, 'ready for your review');
});

test('v1 done-acknowledge: a done-check loop acknowledged after it finished closes; a later finish opens again', () => {
    const cards = [card('d', 'done', 'omo ide finished', { completedAt: S - 600 }), card('r', 'running', 'omo ide running')];
    let loops = L.toLoops(cards, L.DEMO_AREAS, NOW);
    assert.deepEqual(L.doneCheckIds(loops, 'omo ide'), ['d']);
    let acks = L.addAcks({}, L.doneCheckIds(loops, 'Omo IDE'), NOW);
    assert.deepEqual(L.applyAcks(loops, acks).map(l => l.id), ['r']);
    // round-trips through storage text, old acks are pruned
    acks = L.readAcks(JSON.stringify({ ...acks, ancient: NOW - L.ACK_KEEP_MS - 1, bad: 'x' }));
    assert.equal(typeof acks.bad, 'undefined');
    assert.deepEqual(Object.keys(L.addAcks(acks, [], NOW)), ['d']);
    // the same card finishes again later (re-run): the old ack is older than the new finish -> open again
    loops = L.toLoops([card('d', 'done', 'omo ide finished', { completedAt: S + 60 })], L.DEMO_AREAS, NOW + 120000);
    assert.equal(L.applyAcks(loops, acks).length, 1);
    assert.deepEqual(L.readAcks('not json'), {}); assert.deepEqual(L.readAcks('[1]'), {});
    assert.ok(Object.keys(L.addAcks(Object.fromEntries(Array.from({ length: 700 }, (_, i) => [`k${i}`, NOW - i])), [], NOW)).length <= L.ACK_MAX);
});

test('v1 heartbeat greying: a running loop with no heartbeat greys its sign; an old source greys every sign', () => {
    const fresh = L.areaViews(['Omo IDE'], L.toLoops([card('w', 'running', 'omo build', { heartbeatAt: S - 60 })], L.DEMO_AREAS, NOW), NOW)[0];
    const lost = L.areaViews(['Omo IDE'], L.toLoops([card('w', 'running', 'omo build', { heartbeatAt: S - 3600 })], L.DEMO_AREAS, NOW), NOW)[0];
    assert.equal(fresh.grey, false); assert.equal(lost.grey, true); assert.equal(lost.word, 'Working (no heartbeat)');
    assert.notEqual(L.viewKey(fresh), L.viewKey(lost), 'greying repaints the sign');
    const loops = L.toLoops([card('n', 'blocked', 'omo ide', { blockKind: 'needs_input' })], L.DEMO_AREAS, NOW);
    const [ok] = L.areaViews(['Omo IDE'], loops, NOW, { sourceAgeMs: 60_000 });
    const [old] = L.areaViews(['Omo IDE'], loops, NOW, { sourceAgeMs: L.SOURCE_STALE_MS + 1 });
    assert.equal(ok.grey, false); assert.equal(old.grey, true); assert.match(old.sign, /^Needs you \(not updating\) · /);
    const [projOk] = L.areaViews(['Omo IDE'], loops, NOW, { sourceAgeMs: 3600_000, staleMs: L.PROJECT_SOURCE_STALE_MS });
    const [projOld] = L.areaViews(['Omo IDE'], loops, NOW, { sourceAgeMs: L.PROJECT_SOURCE_STALE_MS + 1, staleMs: L.PROJECT_SOURCE_STALE_MS });
    assert.equal(projOk.grey, false, 'a project file written an hour ago is not stale'); assert.equal(projOld.grey, true);
    const [quietOld] = L.areaViews(['Empty'], [], NOW, { sourceAgeMs: L.SOURCE_STALE_MS + 1 });
    assert.equal(quietOld.sign, 'Quiet (not updating)'); assert.equal(quietOld.grey, true);
});

test('v1 shared-room privacy: the sign carries the state word only, never a title', () => {
    const loops = L.toLoops([card('n', 'blocked', 'Refund $400 to Acme school', { blockKind: 'needs_input' })], L.DEMO_AREAS, NOW);
    const [priv] = L.areaViews(['PhonicsMaker'], loops, NOW);
    const [shared] = L.areaViews(['PhonicsMaker'], loops, NOW, { shared: true });
    assert.match(priv.sign, /Acme/);
    assert.equal(shared.sign, 'Needs you'); assert.equal(shared.title, ''); assert.equal(shared.word, 'Needs you');
    const done = L.areaViews(['PhonicsMaker'], L.toLoops([card('d', 'done', 'phonics Acme invoice', { completedAt: S - 60 })], L.DEMO_AREAS, NOW), NOW, { shared: true })[0];
    assert.equal(done.sign, 'Done · check me'); assert.ok(!/Acme/.test(JSON.stringify([done.sign, done.word, done.title])));
});

test('v1 calm palette: no red-ish ink, a distinct stale grey', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/browser/world-look.ts'), 'utf8');
    const ink = /LOOP_INK = \{([^}]*)\}/.exec(src)[1];
    for (const [, hex] of ink.matchAll(/'#([0-9a-f]{6})'/gi)) {
        const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
        assert.ok(!(r > 180 && g < 110 && b < 110), `#${hex} reads as alarm red`);
    }
    assert.match(ink, /stale: '#/);
    const scene = fs.readFileSync(path.join(__dirname, '../src/browser/world-scene-loops.ts'), 'utf8');
    assert.ok(!/setInterval|requestAnimationFrame|blink|pulse/i.test(scene), 'the sign never animates');
});

test('v1 project source: .omo/loops.json is read (team mode off), kanban env wins, missing/bad file = no source', async () => {
    const R = require('../lib/node/open-loops-route.js');
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'loops-p-'));
    const root = async req => req === 'file:///p' ? dir : undefined; // only the asking window's own, known project
    assert.equal(await R.loopSource({ projectRoot: root, env: {}, now: () => NOW }, 'file:///p'), undefined);
    fs.mkdirSync(path.join(dir, '.omo'));
    fs.writeFileSync(path.join(dir, '.omo', 'loops.json'), '{broken');
    assert.equal(await R.loopSource({ projectRoot: root, env: {}, now: () => NOW }, 'file:///p'), undefined);
    fs.writeFileSync(path.join(dir, '.omo', 'loops.json'), JSON.stringify({ format: 'omo-loops', version: 1, at: NOW, source: 'ci', cards: [{ id: 'c1', status: 'review', title: 'PR ready', area: 'Repo', createdAt: S }] }));
    const doc = await R.loopSource({ projectRoot: root, env: {}, now: () => NOW }, 'file:///p');
    assert.equal(doc.source, 'project:ci'); assert.equal(doc.cards[0].id, 'c1');
    assert.equal(await R.loopSource({ projectRoot: root, env: {}, now: () => NOW }, 'file:///other'), undefined, 'another window\'s project is never read');
    assert.equal(await R.loopSource({ projectRoot: root, env: {}, now: () => NOW }), undefined);
    assert.equal(await R.loopSource({ projectRoot: root, env: { OMO_SPATIAL_TEAM_MODE: '1' }, now: () => NOW }, 'file:///p'), undefined);
    const k = await R.loopSource({ projectRoot: root, env: { OMO_LOOPS_KANBAN: path.join(dir, 'none.db') }, now: () => NOW }, 'file:///p');
    assert.equal(k.source, 'kanban'); assert.deepEqual(k.cards, []);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('v1 acknowledgements live in the rooms file (rooms-persist tracks the key)', () => {
    const P = require('../lib/common/rooms-persist-protocol.js');
    assert.ok(P.tracksKey(L.LOOPS_ACK_KEY));
});

test('v1 kanban reader: on a big board the longest-waiting needs-you cards are never cut', () => {
    const { DatabaseSync } = require('node:sqlite');
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'loops-big-')), file = path.join(dir, 'k.db');
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE tasks (id TEXT, title TEXT, body TEXT, status TEXT, block_kind TEXT, assignee TEXT, created_at INT, started_at INT, completed_at INT, last_heartbeat_at INT);
             CREATE TABLE task_events (task_id TEXT, kind TEXT, created_at INT);`);
    const now = Math.floor(Date.now() / 1000), ins = db.prepare('INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?)');
    ins.run('old-wait', 'oldest blocked', '', 'blocked', 'needs_input', 'default', now - 86400 * 30, null, null, null);
    for (let i = 0; i < 700; i++) ins.run(`q${i}`, 'queued', '', 'todo', null, 'default', now - i, null, null, null);
    db.close();
    const { readKanbanLoops } = require('../lib/node/open-loops-route.js');
    const cards = readKanbanLoops(file, now);
    assert.equal(cards.length, 500); assert.equal(cards[0].id, 'old-wait');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('v1 kanban source: overlapping polls share one read (cache)', async () => {
    const R = require('../lib/node/open-loops-route.js');
    const cache = { at: 0 }; let t = NOW;
    const opts = { projectRoot: async () => undefined, env: { OMO_LOOPS_KANBAN: '/nonexistent/k.db' }, now: () => t };
    const a = await R.loopSource(opts, undefined, cache); t += 500;
    const b = await R.loopSource(opts, undefined, cache); t += R.KANBAN_CACHE_MS + 1;
    const c = await R.loopSource(opts, undefined, cache);
    assert.equal(a, b); assert.notEqual(b, c);
});

test('look5: Ctrl+K in a shared room shows the state word only, never a title, card id or why', () => {
    const loops = L.toLoops([
        card('n2', 'blocked', '/goal refund Mrs Smith $49 for PhonicsMaker', { blockKind: 'needs_input', blockedAt: S - 86400 }),
        card('w', 'running', '/goal Kaviru: explore open loops in the world', { startedAt: S - 60 }),
        card('p', 'done', 'PhonicsMaker F2 older books list', { completedAt: S - 600 })
    ], L.DEMO_AREAS, NOW);
    const areas = ['Omo IDE', 'PhonicsMaker'];
    const priv = L.paletteLoopRows(loops, L.areaViews(areas, loops, NOW), false, NOW);
    assert.ok(priv.some(r => /Mrs Smith/.test(r.label)), 'a private room still shows the title');
    const shared = L.paletteLoopRows(loops, L.areaViews(areas, loops, NOW, { shared: true }), true, NOW);
    assert.ok(shared.length >= 1);
    for (const r of shared) {
        const text = `${r.id} ${r.label} ${r.hint}`;
        assert.doesNotMatch(text, /Mrs Smith|\$49|refund|explore|older books|\bn2\b|\bp\b ·|waiting on/i, text);
        assert.match(r.label, / · (Needs you|Blocked|Done · check me|Working)$/);
    }
    assert.equal(shared.filter(r => r.group === 'Needs you').length, 1, 'one area row, not one row per loop');
});
