// r4 (persona p1 4 min, 3 min lost): after "Make HQ floors", Builder Talk "add 6 desks" planned the world 658 x 22 m.
const test = require('node:test'), assert = require('node:assert/strict');
const L = '../lib/';
const rules = require(L + 'common/world-admin-rules.js'), M = require(L + 'common/world-model.js'), H = require(L + 'common/hq-floors.js');
const SK = require(L + 'browser/starter-world.js');
const hq = () => { const w = SK.starterWorld('p', { getItem: () => null, setItem() {} }); const r = M.applyWorldOps(w, H.hqFloorOps(w)); assert.ok(r.ok); return r.world; };

for (const q of ['add 6 desks', 'add 6 desks to Studio', 'add 2 desks']) test(`HQ with floors: "${q}" never grows the ground shell`, () => {
    const w = hq(), p = rules.planWithRules(w, q, {});
    assert.ok(p.proposal, p.explanation);
    const a = M.applyWorldOps(w, p.ops); assert.ok(a.ok, a.error);
    assert.deepEqual([a.world.shell.width, a.world.shell.depth], [w.shell.width, w.shell.depth], `shell ${a.world.shell.width} x ${a.world.shell.depth}`);
    assert.equal(a.world.entities.filter(e => e.kind === 'station').length, w.entities.filter(e => e.kind === 'station').length + Number(q.match(/\d+/)[0]));
});

test('the shared rule: an entity inside a floor room or a floor room needs no growth; the ground still grows as before', () => {
    const w = hq(), studio = w.entities.find(e => e.id === 'floor-studio');
    const desk = { id: 'x', kind: 'station', label: 'x', transform: { x: studio.transform.x, z: 0, rotation: 0 }, station: { name: 'x', kind: 'shell', tabs: [{ name: 'Shell', kind: 'shell' }] } };
    assert.deepEqual(M.growOpsFor(w, desk), []);
    assert.deepEqual(M.growOpsFor(w, studio), []);
    const far = { ...desk, transform: { x: 30, z: 0, rotation: 0 } };
    assert.equal(M.growOpsFor(w, far)[0].op, 'shell', 'outside every floor: the ground grows (unchanged)');
});
