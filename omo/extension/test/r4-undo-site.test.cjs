// r3 leftover (persona D, 4 min lost): "Undo of an applied generated world restores the desks but leaves the Mars scene:
// HQ penthouse desks now stand on Mars". The undo inverse never touched the world's site (the baked scenery).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const Module = require('node:module'), typescript = require('typescript');
const loader = Module._extensions['.ts'];
Module._extensions['.ts'] = (module, filename) => module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020 }, fileName: filename }).outputText, filename);
const model = require('../src/common/world-model.ts'), wp = require('../src/common/world-pack.ts'), rules = require('../src/common/world-admin-rules.ts');
const store = require('../src/browser/world-store.ts');
Module._extensions['.ts'] = loader;
const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'world-pack', 'pack.json'), 'utf8'));
const guard = require('../../server/src/world-guard.cjs');

test('the undo of a generated world takes its scenery away (no site left), and redo brings it back', () => {
    const base = { version: model.WORLD_VERSION, name: 'Room', shell: { theme: 'station', width: 12, depth: 10 }, entities: [], revision: 3 };
    const plan = rules.planDataWorld(base, wp.worldFromPack(PACK), 'pack', { makeId: () => 'p1' });
    const after = model.applyWorldOps(base, plan.ops); assert.ok(after.ok);
    assert.equal(after.world.site.kit, 'wd-fixture-court');
    const inverse = store.diffWorlds(after.world, base);
    const back = model.applyWorldOps(after.world, inverse); assert.ok(back.ok, back.error);
    assert.equal(back.world.site, undefined, 'the scenery is gone after undo');
    assert.ok(store.sameWorld(back.world, base));
    const again = model.applyWorldOps(back.world, store.diffWorlds(back.world, after.world)); assert.ok(again.ok);
    assert.deepEqual(again.world.site, after.world.site);
});

test('sameWorld sees a site difference; site:null is a valid op, also through the room server guard', () => {
    const a = { version: model.WORLD_VERSION, name: 'R', shell: { theme: 'station', width: 12, depth: 10 }, entities: [], revision: 0 };
    assert.equal(store.sameWorld(a, { ...a, site: { kit: 'wd-x' } }), false);
    const r = model.applyWorldOps({ ...a, site: { kit: 'wd-x' } }, [{ op: 'site', site: null }]); assert.ok(r.ok); assert.equal(r.world.site, undefined);
    assert.equal(rules.describeOp(a, { op: 'site', site: null }), 'Clear the scenery');
    assert.deepEqual(guard.sanitizeOps([{ op: 'site', site: null }]), [{ op: 'site', site: null }]);
});
