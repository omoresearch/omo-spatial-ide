// space:arrange B — one-click auto-arrange: clear walkways, locked/pinned things never move, idempotent, valid ops.
// Measured with the real walking rules (browser/space-metrics.ts). Run: node --test extension/test/auto-arrange.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const typescript = require('typescript');

const originalTs = Module._extensions['.ts'], originalResolve = Module._resolveFilename;
Module._extensions['.ts'] = (module, filename) => module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020, jsx: typescript.JsxEmit.React }, fileName: filename }).outputText, filename);
Module._resolveFilename = function (request, parent, ...rest) {
  try { return originalResolve.call(this, request, parent, ...rest); } catch (error) { if (request.startsWith('.')) return originalResolve.call(this, request + '.ts', parent, ...rest); throw error; }
};
const arrange = require('../src/common/auto-arrange.ts');
const model = require('../src/common/world-model.ts');
const kits = require('../src/common/world-style-kits.ts');
const metrics = require('../src/browser/space-metrics.ts');
const templates = require('../src/common/world-templates.ts');
const planner = require('../src/browser/onboarding-planner.ts');
Module._extensions['.ts'] = originalTs; Module._resolveFilename = originalResolve;

const starters = () => [
  ...templates.WORLD_TEMPLATES.map(t => [`template ${t.id}`, templates.instantiateTemplate(t.id, { name: t.label })]),
  ...planner.ONBOARDING_TEMPLATES.map(t => [`onboarding ${t.id}`, planner.planWorld(t.prompt).world]),
  ['onboarding 12 desks', planner.planWorld('team floor: 12 desks, 2 monitor walls, a web wall, plants, a sofa, a bookshelf and a whiteboard').world]
];
// Free movement the baked kit allows at all (its fixed furniture), and worlds of rooms on open ground where straight walks
// between a room and the ground meet room walls: these keep their own floor, measured, not the 0.85 bar.
const freedomBar = world => kits.activeKit(world) ? 0.45 : world.entities.some(e => e.kind === 'room') ? 0.5 : 0.85;
const moved = (a, b) => JSON.stringify(a.transform) !== JSON.stringify(b.transform);

for (const [name, world] of starters()) {
  test(`${name}: auto-arrange leaves room to walk, keeps every desk reachable and is one valid batch`, () => {
    const before = metrics.measureSpace(world);
    const r = arrange.autoArrange(world);
    assert.equal(r.ok, true, r.error);
    const applied = model.applyWorldOps(world, r.ops);
    assert.equal(applied.ok, true, applied.error);
    assert.deepEqual(applied.world.entities, r.world.entities, 'the ops give exactly the arranged world');
    const after = metrics.measureSpace(r.world);
    assert.equal(after.unreached, 0, `unreached: ${after.routes.filter(x => !x.reached).map(x => x.target)}`);
    assert.ok(after.narrowest >= 1.2, `narrowest walkway ${after.narrowest} m`);
    assert.ok(after.stuckTotal <= before.stuckTotal, `stuck ${before.stuckTotal} -> ${after.stuckTotal}`);
    assert.ok(after.freedom >= Math.min(freedomBar(world), before.freedom), `free movement ${before.freedom} -> ${after.freedom}`);
    assert.equal(r.world.entities.length, world.entities.length, 'nothing added or removed');
    const again = arrange.autoArrange(r.world);
    assert.equal(again.ok, true); assert.deepEqual(again.ok && again.ops, [], 'arranging twice changes nothing');
  });
}

test('locked desks and pinned things never move', () => {
  const w = templates.instantiateTemplate('space-station', { name: 'x' });
  const desk = w.entities.find(e => e.kind === 'station');
  desk.station.locked = true;
  const decor = w.entities.find(e => e.kind === 'decor');
  const r = arrange.autoArrange(w, { pinned: new Set([decor.id]) });
  assert.equal(r.ok, true, r.error);
  assert.equal(moved(desk, r.world.entities.find(e => e.id === desk.id)), false, 'locked desk moved');
  assert.equal(moved(decor, r.world.entities.find(e => e.id === decor.id)), false, 'pinned decor moved');
  assert.ok(r.ops.length > 0, 'the rest is still arranged');
});

test('a kit world keeps its desks and wall on the kit anchors and its exact floor size', () => {
  const w = templates.instantiateTemplate('nyc-skyscraper', { name: 'x' });
  w.entities.push({ id: 'extra-plant', kind: 'decor', decor: 'plant', transform: { x: -1.4, z: 2.6, rotation: 0 } }); // in the spawn view
  const r = arrange.autoArrange(w);
  assert.equal(r.ok, true, r.error);
  assert.ok(kits.activeKit(r.world), 'still drawn by the baked kit');
  for (const e of w.entities.filter(e => e.kind === 'station' || e.kind === 'web-wall')) assert.equal(moved(e, r.world.entities.find(x => x.id === e.id)), false, `${e.id} left its anchor`);
  assert.equal(metrics.sceneWalking(r.world).blocked(-1.4, 2.6), false, 'the plant no longer stands in front of the spawn');
});

test('a crowded room grows instead of squeezing', () => {
  const w = templates.instantiateTemplate('solo-builder', { name: 'x' });
  for (let i = 0; i < 8; i++) w.entities.push({ id: `d-${i}`, kind: 'station', label: `D${i}`, transform: { x: 0, z: 0, rotation: 0 }, station: model.defaultStation(`D${i}`, 'shell') });
  const r = arrange.autoArrange(w);
  assert.equal(r.ok, true, r.error);
  assert.ok(r.world.shell.width * r.world.shell.depth > w.shell.width * w.shell.depth, 'the floor grew');
  const after = metrics.measureSpace(r.world);
  assert.equal(after.unreached, 0); assert.ok(after.narrowest >= 1.2, String(after.narrowest));
});

test('the walkway option is enforced (mutation guard: walkway 0 packs tighter than the default)', () => {
  const w = planner.planWorld('team floor: 12 desks, 2 monitor walls, a web wall, plants, a sofa, a bookshelf and a whiteboard').world;
  const tight = arrange.autoArrange(w, { walkway: 0 }), roomy = arrange.autoArrange(w);
  assert.equal(tight.ok && roomy.ok, true);
  assert.ok(metrics.measureSpace(roomy.world).narrowest >= metrics.measureSpace(tight.world).narrowest);
});

test('desks keep their left-to-right order, and windows move out with their wall when the floor grows', () => {
  const w = templates.instantiateTemplate('space-station', { name: 'x' });
  w.entities.filter(e => e.kind === 'station').forEach((d, i) => w.entities.push({ id: `aisle-${i}`, kind: 'decor', decor: 'plant', transform: { x: d.transform.x + 0.4, z: d.transform.z + 2, rotation: 0 } }));
  const r = arrange.autoArrange(w);
  assert.equal(r.ok, true, r.error);
  const order = world => world.entities.filter(e => e.kind === 'station').sort((a, b) => a.transform.x - b.transform.x).map(e => e.id);
  assert.deepEqual(order(r.world), order(w));
  assert.ok(r.world.shell.width > w.shell.width, 'this world grows');
  for (const id of ['window-l', 'window-r']) {
    const t = r.world.entities.find(e => e.id === id).transform;
    assert.ok(Math.abs(Math.abs(t.x) - r.world.shell.width / 2) < 0.2, `${id} at x ${t.x} is not on the wall of a ${r.world.shell.width} m floor`);
  }
});

// Review fixes (shared-qa, 89761c2ab): HQ floors, shared-room op limit, speed on the largest worlds.
test('HQ floors: floor rooms and everything on them never move; floor desks are not reported as stuck', () => {
  const hq = (() => { const o = Module._extensions['.ts']; Module._extensions['.ts'] = (m, f) => m._compile(typescript.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020 }, fileName: f }).outputText, f); try { return require('../src/common/hq-floors.ts'); } finally { Module._extensions['.ts'] = o; } })();
  const base = templates.instantiateTemplate('nyc-skyscraper', { name: 'HQ' });
  const seeded = model.applyWorldOps(base, hq.hqFloorOps(base)); assert.equal(seeded.ok, true, seeded.error);
  const w = seeded.world, lib = model.floorRooms(w).find(f => f.module === 'library');
  w.entities.push({ id: 'floor-plant', kind: 'decor', decor: 'plant', transform: { x: lib.transform.x + 3, z: lib.transform.z + 3, rotation: 0 } });
  const r = arrange.autoArrange(w);
  assert.equal(r.ok, true, r.error);
  const onFloor = e => (e.kind === 'room' && e.floor) || (e.kind !== 'room' && model.floorAt(w, e.transform));
  for (const e of w.entities.filter(onFloor)) assert.deepEqual(r.world.entities.find(x => x.id === e.id).transform, e.transform, `${e.id} moved`);
  assert.doesNotMatch(r.summary, /floor-studio-desk/, r.summary);
});

test('a shared room refuses an arrange of more than 64 changes up front (the room server takes at most 64)', () => {
  const w = planner.planWorld('floor: 48 desks, 2 monitor walls, a web wall, plants').world;
  const r = arrange.autoArrange(w);
  assert.equal(r.ok, true, r.error);
  assert.ok(r.ops.length > arrange.SHARED_MAX_OPS, `this world needs ${r.ops.length} ops`);
  assert.match(arrange.sharedRoomRefusal(r.ops, true), /at most 64/);
  assert.equal(arrange.sharedRoomRefusal(r.ops, false), undefined, 'a local world takes any number');
  assert.equal(arrange.sharedRoomRefusal(r.ops.slice(0, 64), true), undefined);
  const guard = require('../../server/src/world-guard.cjs');
  assert.equal(guard.MAX_OPS, arrange.SHARED_MAX_OPS, 'kept in step with the room server');
});

test('the largest world (48 desks) arranges in well under 2 s', () => {
  const w = planner.planWorld('floor: 48 desks, 2 monitor walls, a web wall, plants').world;
  const t0 = Date.now(); const r = arrange.autoArrange(w); const ms = Date.now() - t0;
  assert.equal(r.ok, true, r.error);
  assert.ok(ms < 2000, `${ms} ms`);
  const after = metrics.measureSpace(r.world);
  assert.equal(after.unreached, 0);
});
