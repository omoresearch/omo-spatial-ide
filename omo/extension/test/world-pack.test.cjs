// World Director — world packs (common/world-pack.ts): a generated world becomes an ordinary, valid WorldSpec whose IDE
// desks stand on the generated terminal anchors and web walls on the web anchors; colliders cover solid walls (door gaps
// stay open) and big props; and the data-world planner keeps the pack's site so the frontend draws the baked pack.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const typescript = require('typescript');
const loader = Module._extensions['.ts'];
Module._extensions['.ts'] = (module, filename) => {
  module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020 }, fileName: filename }).outputText, filename);
};
const model = require('../src/common/world-model.ts');
const wp = require('../src/common/world-pack.ts');
const rules = require('../src/common/world-admin-rules.ts');
Module._extensions['.ts'] = loader;

const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'world-pack', 'pack.json'), 'utf8'));

test('a world pack becomes a valid v3 world drawn with its pack (site.kit wd-<id>)', () => {
  const w = wp.worldFromPack(PACK);
  const v = model.validateWorld(w);
  assert.ok(v.ok, v.error);
  assert.equal(wp.worldPackId(w), 'fixture-court');
  assert.ok(w.shell.width >= 22.5 + 12 && w.shell.depth >= 21 + 12, 'the shell covers the pack plus the garden walk');
  assert.deepEqual(wp.worldFromPack(PACK), w, 'deterministic');
});

test('every terminal anchor gets an IDE desk facing it; every web anchor gets a web wall with its page', () => {
  const w = wp.worldFromPack(PACK);
  const desks = w.entities.filter(e => e.kind === 'station'), webs = w.entities.filter(e => e.kind === 'web-wall');
  assert.equal(desks.length, 1); assert.equal(webs.length, 2);
  // anchor t1 at Blender (14.045, 14.11) -> IDE (14.045 - 11.25, -(14.11 - 10.5)) = (2.795, -3.61); desk 1.1 m in front (+Z rotated by PI)
  const d = desks[0];
  assert.ok(Math.abs(d.transform.x - 2.795) < 0.01, `desk x ${d.transform.x}`);
  assert.ok(Math.abs(d.transform.z - (-3.61 - 1.1)) < 0.01, `desk z ${d.transform.z}`);
  assert.equal(d.station.tabs[0].kind, 'shell', 'desks start as plain shells (no agent auto-start)');
  assert.equal(webs[0].home, 'https://en.wikipedia.org/wiki/Japanese_tea_ceremony');
  assert.equal(webs[1].home, undefined, 'a lab-local page (relative URL) is not a web home the IDE accepts: dropped, the wall stays');
  assert.match(d.label, /Tea Hall/);
  assert.equal(d.id, 'wd-fixture-court-desk-1', 'desk ids carry the pack id: another pack never reuses this desk\'s shell');
  const other = wp.worldFromPack({ ...PACK, id: 'other-world' });
  assert.ok(other.entities.every(e => !w.entities.some(x => x.id === e.id)), 'two packs share no entity id');
  assert.ok(w.entities.every(e => model.WORLD_ID_RE.test(e.id)));
});

test('colliders: solid walls block except the door gap; glass blocks; cups do not block; rocks do', () => {
  const blocks = wp.packBlocks(PACK);
  const inside = (b, x, z) => { const c = Math.cos(b.rotation), s = Math.sin(b.rotation), dx = x - b.x, dz = z - b.z, lx = c * dx - s * dz, lz = s * dx + c * dz; return lx > b.rect.left && lx < b.rect.right && lz > b.rect.front && lz < b.rect.back; };
  const hit = (bx, by) => { const p = wp.packToWorld(PACK, bx, by); return blocks.some(b => inside(b, p.x, p.z)); };
  assert.equal(hit(12.0, 14.0), false, 'door at x 12 on the south wall of r4 is open');
  assert.equal(hit(9.0, 14.0), true, 'the same wall blocks beside the door');
  assert.equal(hit(10.0, 21.0), true, 'glass blocks');
  assert.equal(hit(11.0, 9.0), true, 'a court boulder blocks');
  assert.equal(blocks.filter(b => b.id.startsWith('wd-prop')).length, 2, 'the tea cup is too small to block');
});

test('replacing a world with a pack world keeps the site (the baked pack draws), as one undoable proposal', () => {
  const base = { version: model.WORLD_VERSION, name: 'Room', shell: { theme: 'station', width: 12, depth: 10 }, entities: [], revision: 3 };
  const target = wp.worldFromPack(PACK);
  const plan = rules.planDataWorld(base, target, 'world pack', { makeId: () => 'p1' });
  assert.ok(plan.proposal, plan.explanation);
  const r = model.applyWorldOps(base, plan.ops);
  assert.ok(r.ok, r.error);
  assert.equal(r.world.site?.kit, 'wd-fixture-court');
  assert.equal(r.world.entities.length, target.entities.length);
  assert.ok(plan.steps.includes('Draw the generated world “fixture-court”'), plan.steps.join(' | '));
});

test('every installed pack (omo/kits/worlds/*) turns into a valid world', () => {
  const dir = path.join(__dirname, '..', '..', 'kits', 'worlds');
  const ids = fs.existsSync(dir) ? fs.readdirSync(dir).filter(d => fs.existsSync(path.join(dir, d, 'pack.json'))) : [];
  for (const id of ids) {
    const w = wp.worldFromPack(JSON.parse(fs.readFileSync(path.join(dir, id, 'pack.json'), 'utf8')));
    const v = model.validateWorld(w); assert.ok(v.ok, `${id}: ${v.error}`);
  }
});
