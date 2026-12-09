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
