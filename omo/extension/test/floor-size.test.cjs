// space:rooms C — larger HQ floors (16 x 12 m halls round the baked module) and up to 9 floors with Ctrl+0..9.
// Run: node --test extension/test/floor-size.test.cjs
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
const fsz = require('../src/common/floor-size.ts');
const hq = require('../src/common/hq-floors.ts');
const rm = require('../src/common/room-modules.ts');
const model = require('../src/common/world-model.ts');
const templates = require('../src/common/world-templates.ts');
const hall = require('../src/browser/world-scene-floor-hall.ts');
const collision = require('../src/browser/world-scene-collision.ts');
Module._extensions['.ts'] = originalTs; Module._resolveFilename = originalResolve;

const penthouse = () => templates.instantiateTemplate('nyc-skyscraper', { name: 'HQ' });
const withOps = (w, ops) => { const r = model.applyWorldOps(w, ops); assert.equal(r.ok, true, r.error); return r.world; };

/** Walkable m² of one floor reached from its arrival spot (same pad as floorMover, module colliders + core walls). */
function floorWalk(room, module) {
  const b = model.roomRect(room), pad = 0.35, cell = 0.25;
  const blocks = hall.moduleRoomFootprints(room, rm.MODULES[module]);
  const blocked = (x, z) => x < b.minX + pad || x > b.maxX - pad || z < b.minZ + pad || z > b.maxZ - pad || blocks.some(f => collision.inside(f, x, z));
  const a = hq.floorArrival(room), nx = Math.round((b.maxX - b.minX) / cell), nz = Math.round((b.maxZ - b.minZ) / cell);
  const at = (i, j) => [b.minX + (i + 0.5) * cell, b.minZ + (j + 0.5) * cell];
  const seen = new Set(), q = [[Math.floor((a.x - b.minX) / cell), Math.floor((a.z - b.minZ) / cell)]];
  assert.equal(blocked(...at(...q[0])), false, `arrival ${a.x},${a.z} is blocked`);
  seen.add(q[0].join());
  while (q.length) { const [i, j] = q.pop(); for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = [i + di, j + dj]; if (k[0] < 0 || k[1] < 0 || k[0] >= nx || k[1] >= nz || seen.has(k.join()) || blocked(...at(...k))) continue; seen.add(k.join()); q.push(k); } }
  return seen.size * cell * cell;
}

test('new HQ floors are large (16 x 12 m) and the module sits against the back wall', () => {
  const w = withOps(penthouse(), hq.hqFloorOps(penthouse()));
  const floors = model.floorRooms(w);
  assert.equal(floors.length, 3);
  for (const f of floors) { assert.deepEqual([f.width, f.depth], [16, 12]); assert.equal(fsz.isLargeFloor(f), true); }
  const core = fsz.moduleCore(floors[0]);
  assert.equal(core.z, floors[0].transform.z - 3, 'module core 3 m back from the centre of a 12 m deep room');
});

test('a large floor gives at least twice the walking room of the 8 x 6 module', () => {
  for (const module of ['library', 'lounge', 'studio']) {
    const small = { id: 's', kind: 'room', transform: rm.floorSpot(0), width: 8, depth: 6, module, floor: true, doors: ['front'] };
    const large = fsz.floorRoom('l', 'L', module, 1);
    const s = floorWalk(small, module), l = floorWalk(large, module);
    assert.ok(l >= 2 * s, `${module}: ${l.toFixed(1)} m² vs ${s.toFixed(1)} m²`);
  }
});

test('studio desks stand on the module desk anchors at the back of a large floor and stay walkable to', () => {
  const w = withOps(penthouse(), hq.hqFloorOps(penthouse()));
  const studio = model.floorRooms(w).find(f => f.module === 'studio');
  const desks = w.entities.filter(e => e.kind === 'station' && e.id.startsWith(studio.id));
  assert.equal(desks.length, 3);
  const core = fsz.moduleCore(studio);
  rm.MODULES.studio.desks.forEach((d, i) => assert.deepEqual(desks[i].transform, rm.toWorld(core, d)));
});

test('up to 9 floors: Add floor fills slot by slot, 60 m apart, then refuses', () => {
  let w = withOps(penthouse(), hq.hqFloorOps(penthouse()));
  for (let i = 0; i < 6; i++) w = withOps(w, fsz.addFloorOps(w, ['studio', 'library', 'lounge'][i % 3]));
  const floors = model.floorRooms(w);
  assert.equal(floors.length, 9);
  assert.deepEqual(fsz.addFloorOps(w, 'studio'), [], 'a tenth floor is refused');
  // Every pair of floors is at least one pitch (60 m) apart: no floor can see another.
  for (const a of floors) for (const b of floors) if (a !== b) assert.ok(Math.hypot(a.transform.x - b.transform.x, a.transform.z - b.transform.z) >= rm.FLOOR_PITCH - 1e-9, `${a.id} ${b.id}`);
  assert.equal(new Set(floors.map(f => f.id)).size, 9, 'unique ids');
  assert.equal(new Set(floors.map(f => f.label)).size, 9, 'unique names (Studio, Studio 2, ...)');
  assert.equal(model.validateWorld(w).ok, true);
  const rail = hq.railEntries(w);
  assert.equal(rail.length, 10);
  assert.equal(fsz.railKeyTarget(rail, '0'), 'hq');
  assert.equal(fsz.railKeyTarget(rail, '9'), rail[9].id);
  assert.equal(fsz.railKeyTarget(rail, 'a'), undefined);
});

test('a removed floor frees its slot for the next one', () => {
  let w = withOps(penthouse(), hq.hqFloorOps(penthouse()));
  const lounge = model.floorRooms(w).find(f => f.module === 'lounge');
  w = withOps(w, [{ op: 'remove', id: lounge.id }]);
  const ops = fsz.addFloorOps(w, 'library');
  assert.equal(ops[0].entity.transform.x, lounge.transform.x);
});
