// space:arrange (A) — walking room in every starter world, measured with the real walking rules (space-metrics.ts).
// Fails on master 73ee66b1b: Research library and Review studio spawn the player inside the sofa (0% reachable),
// and the 12-desk onboarding world leaves desks unreachable. Run: node --test extension/test/space-metrics.test.cjs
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
const templates = require('../src/common/world-templates.ts');
const planner = require('../src/browser/onboarding-planner.ts');
Module._extensions['.ts'] = originalTs; Module._resolveFilename = originalResolve;

const starters = () => [
  ...templates.WORLD_TEMPLATES.map(t => [`template ${t.id}`, templates.instantiateTemplate(t.id, { name: t.label })]),
  ...planner.ONBOARDING_TEMPLATES.map(t => [`onboarding ${t.id}`, planner.planWorld(t.prompt).world]),
  ['onboarding 12 desks', planner.planWorld('team floor: 12 desks, 2 monitor walls, a web wall, plants, a sofa, a bookshelf and a whiteboard').world]
];

test('the harness sees a blocked floor: furniture over the whole floor leaves nothing reachable', () => {
  const w = templates.instantiateTemplate('solo-builder', { name: 'x' });
  const trapped = { ...w, entities: [...w.entities, { id: 'trap', kind: 'decor', decor: 'crystal', scale: 40, transform: { x: 0, z: 0, rotation: 0 } }] };
  assert.equal(metrics.measureSpace(trapped).reachable, 0);
  assert.ok(metrics.measureSpace(w).reachable > 0.5);
});

test('the spawn steps out of furniture standing on the home spot (Research library sofa)', () => {
  const w = templates.instantiateTemplate('research-library', { name: 'x' });
  const home = metrics.sceneWalking(w).home, blocked = metrics.sceneWalking(w).blocked;
  assert.equal(blocked(home.x, home.z), false, `spawn ${home.x},${home.z} is inside furniture`);
  const free = templates.instantiateTemplate('solo-builder', { name: 'x' });
  assert.deepEqual(metrics.sceneWalking(free).home, { x: 0, z: Math.min(4.1, free.shell.depth / 2 - 0.9), yaw: 0, pitch: 0 }, 'a free home spot is unchanged');
});

test('the harness counts a stuck point when a desk stands between spawn and target', () => {
  const mover = (p, input, s) => p; // a wall everywhere
  const r = metrics.walkRoute(mover, { x: 0, z: 0, yaw: 0, pitch: 0 }, { x: 0, z: -5 }, 3);
  assert.equal(r.reached, false); assert.ok(r.stuck >= 3, String(r.stuck));
});

for (const [name, world] of starters()) {
  test(`${name}: the player can walk from the spawn to every desk and wall`, () => {
    const r = metrics.measureSpace(world);
    assert.ok(r.reachable >= 0.6, `only ${(r.reachable * 100).toFixed(0)}% of the floor is reachable from the spawn`);
    const missed = r.routes.filter(x => !x.reached).map(x => x.target);
    assert.deepEqual(missed, [], `cannot walk to ${missed.join(', ')}`);
  });
}
