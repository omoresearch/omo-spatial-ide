// r2 (Kaviru's Mac: "it feels laggy") — generated-world foliage draws as an alpha-tested cutout, never blended.
// Intel MacBook (Radeon 5500M, Retina), Kyoto walk: 20 fps / 217 ms worst frame with the tree's 483k-tri leaves BLENDed;
// 58.5 fps / 33 ms with the same leaves as a cutout. Pure material test; the real-GPU numbers are in the r2 report.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const typescript = require('typescript');
const THREE = require('three');

const loader = Module._extensions['.ts'];
Module._extensions['.ts'] = (module, filename) => {
  module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020 }, fileName: filename }).outputText, filename);
};
const foliage = require('../src/browser/world-pack-foliage.ts');
Module._extensions['.ts'] = loader;

const tex = () => new THREE.Texture();

test('a blended leaf atlas becomes an opaque alpha-tested cutout (drawn once, depth-written, not sorted)', () => {
  const m = new THREE.MeshStandardMaterial({ map: tex(), transparent: true, side: THREE.DoubleSide });
  m.depthWrite = false;
  assert.equal(foliage.foliageCutout(m), true);
  assert.equal(m.transparent, false);
  assert.equal(m.depthWrite, true);
  assert.equal(m.alphaTest, 0.5);
  assert.equal(m.side, THREE.DoubleSide, 'leaves stay double-sided');
});

test('glass and tinted see-through materials keep their blend', () => {
  const glass = new THREE.MeshStandardMaterial({ map: tex(), transparent: true, opacity: 0.3 });
  assert.equal(foliage.foliageCutout(glass), false); assert.equal(glass.transparent, true);
  const plain = new THREE.MeshStandardMaterial({ transparent: true }); // no texture = no leaf shape to cut
  assert.equal(foliage.foliageCutout(plain), false); assert.equal(plain.transparent, true);
  const opaque = new THREE.MeshStandardMaterial({ map: tex() });
  assert.equal(foliage.foliageCutout(opaque), false); assert.equal(opaque.alphaTest, 0);
});

test('the director loader cuts every pack plant material and reports the count (canvas data-world-pack-cutouts)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'world-scene-director.ts'), 'utf8');
  assert.match(src, /'pack-plant'\); if \(foliageCutout\(mt\) \|\| noTransmission\(mt\)\) cutouts\+\+;/);
  const scene = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'room-scene.ts'), 'utf8');
  assert.match(scene, /dataset\.worldPackCutouts = String\(loaded\.cutouts\)/);
});

// The real Kyoto pack (git-ignored kits/, present on build machines): its tree leaves are the BLEND material that cost
// the frame time. Skips when the pack is not installed.
const KYOTO_TREE = path.join(__dirname, '..', '..', 'kits', 'worlds', 'kyoto-tea-house', 'plants', 'tree_small_02', 'tree_small_02.glb');
test('Kyoto: tree_small_02 leaves ship as alphaMode BLEND (the material this fix cuts)', { skip: !fs.existsSync(KYOTO_TREE) && 'Kyoto pack not installed' }, () => {
  const b = fs.readFileSync(KYOTO_TREE), len = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + len).toString('utf8'));
  const leaves = j.materials.find(m => /leaves/.test(m.name));
  assert.equal(leaves.alphaMode, 'BLEND');
  assert.ok(leaves.pbrMetallicRoughness.baseColorTexture, 'textured leaf atlas');
});

test('r2 bug hunt (persona E, lighthouse 35 fps on a slow CPU): pack materials draw without transmission (no 2nd scene pass)', () => {
  const glass = new THREE.MeshPhysicalMaterial({ transmission: 1, transparent: true, opacity: 1 });
  assert.equal(foliage.noTransmission(glass), true);
  assert.equal(glass.transmission, 0); assert.equal(glass.transparent, true); assert.ok(glass.opacity <= 0.35, 'glass stays see-through');
  const paper = new THREE.MeshPhysicalMaterial({ transmission: 0.6 });
  assert.equal(foliage.noTransmission(paper), true); assert.equal(paper.transmission, 0); assert.equal(paper.transparent, false);
  assert.equal(foliage.noTransmission(new THREE.MeshStandardMaterial()), false);
  assert.equal(foliage.noTransmission(new THREE.MeshPhysicalMaterial({ clearcoat: 1 })), false);
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'world-scene-director.ts'), 'utf8');
  assert.match(src, /if \(noTransmission\(m\)\) cutouts\+\+;/);
});

test('director loader: the cutouts counter is declared before any loop uses it (Kyoto failed to load: TDZ error)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'world-scene-director.ts'), 'utf8');
  const decl = src.indexOf('let cutouts = 0'), first = src.indexOf('cutouts++');
  assert.ok(decl > 0 && first > 0 && decl < first, `declared at ${decl}, first used at ${first}`);
});
