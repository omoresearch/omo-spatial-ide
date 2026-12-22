// open-loops spike: areas, the one most important loop per area, Ctrl+K order, and the read-only kanban reader.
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
    assert.match(ide.sign, /^Needs you · room presence/); assert.match(ide.why, /^n2 · needs you since 24 h · \+2 more here$/);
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
