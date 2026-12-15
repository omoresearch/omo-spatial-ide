// r4 review S2: a starter world opened from a generated world kept the generated world's site, so its rooms stood inside the
// Mars pack's shell and walls (same class as the r3 D undo bug).
const test = require('node:test'), assert = require('node:assert/strict');
const rules = require('../lib/common/world-admin-rules.js'), M = require('../lib/common/world-model.js'), T = require('../lib/common/world-templates.js');

test('generated (site) world -> starter world: Apply clears the scenery; starter -> generated keeps setting it', () => {
    const base = T.instantiateTemplate('agent-lab');
    const mars = M.applyWorldOps(base, [{ op: 'site', site: { kit: 'wd-mars-research-base' } }]); assert.ok(mars.ok, mars.error);
    const p = rules.planDataWorld(mars.world, T.instantiateTemplate('open-campus'), 'Open campus');
    assert.ok(p.proposal, p.explanation);
    assert.deepEqual(p.ops.filter(o => o.op === 'site'), [{ op: 'site', site: null }]);
    const a = M.applyWorldOps(mars.world, p.ops); assert.ok(a.ok, a.error);
    assert.equal(a.world.site, undefined);
    assert.equal(a.world.name, 'Open campus');
    assert.ok(p.ops.length <= 64, `${p.ops.length} ops`);
    assert.ok(p.steps.includes('Clear the scenery'));
    // no site before and after: no site op at all
    const q = rules.planDataWorld(base, T.instantiateTemplate('open-campus'), 'Open campus');
    assert.equal(q.ops.filter(o => o.op === 'site').length, 0);
});
