// r4 (persona n1 12.5 min; r3 C + D): generated worlds placed desk pairs 0.92 m apart, monitors overlapping.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const Module = require('node:module'), typescript = require('typescript');
const loader = Module._extensions['.ts'];
Module._extensions['.ts'] = (module, filename) => module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020 }, fileName: filename }).outputText, filename);
const wp = require('../src/common/world-pack.ts'), model = require('../src/common/world-model.ts');
Module._extensions['.ts'] = loader;
const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'world-pack', 'pack.json'), 'utf8'));
const term = PACK.screens.find(s => s.kind === 'terminal');

test('two monitors 0.92 m apart facing the same way in one room are ONE desk, in front of their middle', () => {
    const pair = { ...PACK, screens: [...PACK.screens, { ...term, id: 't9', pos: [term.pos[0] + 0.92, term.pos[1], term.pos[2]] }] };
    const desks = wp.worldFromPack(pair).entities.filter(e => e.kind === 'station');
    assert.equal(desks.length, 1);
    const single = wp.worldFromPack(PACK).entities.find(e => e.kind === 'station');
    assert.ok(Math.abs(desks[0].transform.x - (single.transform.x + 0.46)) < 0.01, `x ${desks[0].transform.x}`);
    assert.ok(!/ \d$/.test(desks[0].station.name), 'one desk in its room keeps the plain room name');
});

test('screens further apart, facing another way, or in another room stay separate desks', () => {
    for (const extra of [{ pos: [term.pos[0] + 1.0, term.pos[1], term.pos[2]] }, { pos: [term.pos[0] + 0.9, term.pos[1], term.pos[2]], rotY: term.rotY + 1.57 }, { pos: [term.pos[0] + 0.9, term.pos[1], term.pos[2]], room: 'zz' }])
        assert.equal(wp.worldFromPack({ ...PACK, screens: [...PACK.screens, { ...term, id: 't9', ...extra }] }).entities.filter(e => e.kind === 'station').length, 2, JSON.stringify(extra));
});

{
    const dir = path.join(__dirname, '..', '..', 'kits', 'worlds');
    for (const id of ['lighthouse-library', 'mars-research-base', 'kyoto-tea-house']) {
        const f = path.join(dir, id, 'pack.json');
        test(`${id}: no two desks closer than 1.2 m (before: lighthouse and Mars had pairs 0.92 m apart)`, { skip: !fs.existsSync(f) && 'pack not installed' }, () => {
            const w = wp.worldFromPack(JSON.parse(fs.readFileSync(f, 'utf8')));
            assert.ok(model.validateWorld(w).ok);
            const d = w.entities.filter(e => e.kind === 'station');
            for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++)
                assert.ok(Math.hypot(d[i].transform.x - d[j].transform.x, d[i].transform.z - d[j].transform.z) >= 1.2, `${d[i].label} / ${d[j].label}`);
        });
    }
}

test('review S4: merging never renumbers desk ids; each surviving desk keeps its pre-merge id and room (tmux sessions stay bound)', () => {
    // lighthouse-like: 3 pairs in 3 rooms -> before r4 ids desk-1..6; now desk-1, desk-3, desk-5 in the same rooms
    const rooms = ['r3', 'r6', 'r4'];
    const screens = [];
    rooms.forEach((room, k) => { screens.push({ ...term, id: `a${k}`, room, pos: [term.pos[0] + 3 * k, term.pos[1], term.pos[2]] }); screens.push({ ...term, id: `b${k}`, room, pos: [term.pos[0] + 3 * k + 0.9, term.pos[1], term.pos[2]] }); });
    const pack = { ...PACK, rooms: [...PACK.rooms, ...rooms.map(id => ({ ...PACK.rooms[0], id }))], screens: [...PACK.screens.filter(s => s.kind !== 'terminal'), ...screens] };
    const old = new Map(); screens.forEach((s, i) => old.set(`desk-${i + 1}`, s.room));
    const desks = wp.worldFromPack(pack).entities.filter(e => e.kind === 'station');
    assert.equal(desks.length, 3);
    for (const d of desks) { const n = d.id.replace(/^.*-(desk-\d+)$/, '$1'); assert.ok(old.has(n), d.id); }
    assert.deepEqual(desks.map(d => d.id.replace(/^.*-(desk-\d+)$/, '$1')), ['desk-1', 'desk-3', 'desk-5']);
    // an unmerged pack keeps exactly its old ids
    const apart = { ...pack, screens: pack.screens.map((s, i) => s.kind === 'terminal' ? { ...s, pos: [s.pos[0] + i * 2, s.pos[1], s.pos[2]] } : s) };
    assert.deepEqual(wp.worldFromPack(apart).entities.filter(e => e.kind === 'station').map(d => d.id.replace(/^.*-(desk-\d+)$/, '$1')), ['desk-1', 'desk-2', 'desk-3', 'desk-4', 'desk-5', 'desk-6']);
});

test('review nit: a pair at rotY pi and -pi (the same facing) is merged', () => {
    const a = { ...term, id: 'p1', rotY: Math.PI }, b = { ...term, id: 'p2', rotY: -Math.PI + 0.01, pos: [term.pos[0] + 0.9, term.pos[1], term.pos[2]] };
    assert.equal(wp.mergeScreenPairs([a, b]).length, 1);
});
