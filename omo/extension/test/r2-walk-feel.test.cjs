// r2 (Kaviru's Mac test of v0.8: "it feels laggy and a bit stuck ... did not see computer desks much").
// Walking from the first view must work in every starter world, and the first view must show the desks.
// Run: node --test extension/test/r2-walk-feel.test.cjs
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
const metrics = require('../src/browser/space-metrics.ts');
const collision = require('../src/browser/world-scene-collision.ts');
const footprintsCommon = require('../src/common/space-footprints.ts');
const templates = require('../src/common/world-templates.ts');
const planner = require('../src/browser/onboarding-planner.ts');
const kits = require('../src/common/world-style-kits.ts');
Module._extensions['.ts'] = originalTs; Module._resolveFilename = originalResolve;

const starters = () => [
  ...templates.WORLD_TEMPLATES.map(t => [`template ${t.id}`, templates.instantiateTemplate(t.id, { name: t.label })]),
  ...planner.ONBOARDING_TEMPLATES.map(t => [`onboarding ${t.id}`, planner.planWorld(t.prompt).world])
];
/** Hold W for `seconds` at 60 Hz from the world's spawn with the scene's own walking rules. */
function walkForward(world, seconds) {
  // where room-scene.ts puts the walker: a kit world's arrival (kitArrival), else worldHome
  const kit = kits.activeKit(world), { mover } = metrics.sceneWalking(world);
  const home = kit ? kits.kitArrival(kit) : metrics.sceneWalking(world).home;
  let p = { ...home };
  for (let i = 0; i < Math.round(seconds * 60); i++) p = mover(p, { forward: 1, right: 0 }, 1 / 60);
  return { home, moved: Math.hypot(p.x - home.x, p.z - home.z) };
}

test('holding W for 1 s from the first view walks at least 1.2 m in every starter world', () => {
  const stuck = [];
  for (const [name, world] of starters()) {
    const { home, moved } = walkForward(world, 1);
    if (moved < 1.2) stuck.push(`${name}: ${moved.toFixed(2)} m from (${home.x}, ${home.z})`);
  }
  assert.deepEqual(stuck, [], 'W from the spawn walked into furniture at once');
});

test('the penthouse starter (style kit) walks from where you arrive', () => {
  const kit = kits.STYLE_KITS.find(k => k.id === 'skyline-penthouse');
  const world = templates.instantiateTemplate('nyc-skyscraper', { name: 'Penthouse' });
  assert.ok(kits.activeKit(world) === kit, 'the nyc template draws the penthouse kit');
  const { mover } = metrics.sceneWalking(world), home = kits.kitArrival(kit);
  let p = { ...home }; for (let i = 0; i < 60; i++) p = mover(p, { forward: 1, right: 0 }, 1 / 60);
  const moved = Math.hypot(p.x - home.x, p.z - home.z);
  assert.ok(moved >= 1.2, `W for 1 s moved ${moved.toFixed(2)} m`);
});

test('the penthouse first view shows all three desks (not one desk close up)', () => {
  const kit = kits.STYLE_KITS.find(k => k.id === 'skyline-penthouse');
  const s = kits.kitArrival(kit), vfov = 65 * Math.PI / 180, aspect = 16 / 10;
  const half = Math.atan(Math.tan(vfov / 2) * aspect);
  for (const d of kit.desks) {
    // the monitor sits at the desk's back edge (desk-local z -0.1)
    const dx = d.x - s.x, dz = (d.z - 0.1) - s.z;
    const fwdX = -Math.sin(s.yaw), fwdZ = -Math.cos(s.yaw);
    const angle = Math.acos((dx * fwdX + dz * fwdZ) / Math.hypot(dx, dz));
    assert.ok(angle < half - 0.03, `desk at x ${d.x} is ${(angle * 180 / Math.PI).toFixed(1)} deg off centre (view half-width ${(half * 180 / Math.PI).toFixed(1)})`);
  }
});

test('a player standing inside furniture can walk out (before: every key did nothing)', () => {
  const world = templates.instantiateTemplate('research-library', { name: 'x' });
  const mover = collision.worldMover(world);
  const sofa = world.entities.find(e => e.id === 'sofa');
  let p = { x: sofa.transform.x, z: sofa.transform.z, yaw: 0, pitch: 0 };
  assert.ok(metrics.sceneWalking(world).blocked(p.x, p.z), 'the test spot is inside the sofa');
  for (let i = 0; i < 90; i++) p = mover(p, { forward: -1, right: 0 }, 1 / 60); // walk back 1.5 s
  assert.ok(!metrics.sceneWalking(world).blocked(p.x, p.z), `still inside the sofa at (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
  // and once out, the sofa blocks again
  const q0 = { ...p, yaw: Math.PI }; let q = q0;
  for (let i = 0; i < 120; i++) q = mover(q, { forward: -1, right: 0 }, 1 / 60);
  assert.ok(!metrics.sceneWalking(world).blocked(q.x, q.z), 'walked back into the sofa');
});

test('auto-arrange spawn (space-footprints homeOf) and the scene spawn (worldHome) agree', () => {
  for (const [name, world] of starters()) {
    if (kits.activeKit(world)) continue;
    const a = footprintsCommon.homeOf(world.shell, world.entities), b = collision.worldHome(world.shell, world.entities);
    assert.deepEqual([a.x, a.z], [b.x, b.z], name);
  }
});

test('every closed starter world starts with all its desk monitors in view (before: Research library 1/3, Review studio 0/2)', () => {
  const want = {}, got = {};
  for (const t of templates.WORLD_TEMPLATES) {
    const id = t.id, w0 = templates.instantiateTemplate(id, { name: id });
    if (w0.shell.open || kits.activeKit(w0)) continue;
    want[id] = w0.entities.filter(e => e.kind === 'station').length;
    const w = templates.instantiateTemplate(id, { name: id });
    got[id] = collision.desksInView(w.entities, collision.worldHome(w.shell, w.entities));
  }
  assert.deepEqual(got, want);
});

test('r2 bug hunt (persona E): the penthouse arrival is not pressed against the back wall (S walks 0.5 m+, all desks in view)', () => {
  const kit = kits.STYLE_KITS.find(k => k.id === 'skyline-penthouse');
  const world = templates.instantiateTemplate('nyc-skyscraper', { name: 'Penthouse' });
  const { mover } = metrics.sceneWalking(world), home = kits.kitArrival(kit);
  let p = { ...home }; for (let i = 0; i < 60; i++) p = mover(p, { forward: -1, right: 0 }, 1 / 60);
  const back = Math.hypot(p.x - home.x, p.z - home.z);
  assert.ok(back >= 0.5, `S for 1 s moved ${back.toFixed(2)} m (before: 0.05 m)`);
  const half = Math.atan(Math.tan(65 / 2 * Math.PI / 180) * 1.6);
  for (const d of kit.desks) {
    const edge = Math.atan2(Math.abs(d.x - home.x) + 0.35, home.z - (d.z + kit.deskScreen.z));
    assert.ok(edge < half, `desk at x ${d.x}: screen edge ${(edge * 180 / Math.PI).toFixed(1)} deg, view half ${(half * 180 / Math.PI).toFixed(1)}`);
  }
});

test('r2 bug hunt (persona D blocker): a world with moved kit furniture (Auto-arrange) and a grown shell still gets a spawn', () => {
  const world = templates.instantiateTemplate('nyc-skyscraper', { name: 'Penthouse' });
  const kit = kits.activeKit(world); assert.ok(kit, 'penthouse kit world');
  const g = kit.groups[0];
  // Auto-arrange writes the kit's furniture as decor entities kit-<group>; build mode then grew the shell past the kit size
  const moved = { ...world, entities: [...world.entities, { id: `kit-${g.id}`, kind: 'decor', decor: 'plant', kitGroup: g.id, label: g.id, transform: { x: 0, z: 0, rotation: 0 }, scale: 1 }] };
  const grown = { ...moved, shell: { ...moved.shell, width: moved.shell.width + 17 } };
  for (const w of [moved, grown]) {
    let home; assert.doesNotThrow(() => { home = collision.worldHome(w.shell, w.entities); }, 'worldHome threw (TypeError reading theme)');
    assert.ok(Number.isFinite(home.x) && Number.isFinite(home.z));
  }
});
