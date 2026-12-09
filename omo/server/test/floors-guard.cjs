'use strict';
// space:rooms C — the room server keeps a floor room's `module` and `floor` (HQ floors in a shared room).
const assert = require('node:assert/strict');
const { canonicalWorld } = require('../src/world-guard.cjs');
const room = { id: 'floor-studio', kind: 'room', transform: { x: 200, z: 0, rotation: 0 }, width: 16, depth: 12, theme: 'skyline', doors: ['front'], module: 'studio', floor: true, extra: 'dropped' };
const w = canonicalWorld({ version: 2, name: 'HQ', shell: { theme: 'skyline', width: 18, depth: 12 }, entities: [room], revision: 0 });
assert.equal(w.entities[0].module, 'studio');
assert.equal(w.entities[0].floor, true);
assert.equal(w.entities[0].extra, undefined);
console.log('floors-guard ok');
// Bad values are refused by the shared contract (vendor/world-model.cjs validRoom), never stored.
const W = require('../vendor/world-model.cjs');
const world = e => ({ version: 2, name: 'HQ', shell: { theme: 'skyline', width: 18, depth: 12 }, entities: [{ ...room, extra: undefined, ...e }], revision: 0 });
assert.equal(W.validateWorld(world({})).ok, true);
for (const bad of [{ module: 'evil<script>' }, { module: { x: 1 } }, { module: 'x'.repeat(40) }, { floor: 'yes' }, { floor: 1 }]) assert.equal(W.validateWorld(world(bad)).ok, false, JSON.stringify(bad));
console.log('floors-guard refuses bad module/floor ok');
