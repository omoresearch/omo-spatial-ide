// r2 (round-2 bug hunt; personas A, C and E all hit it): from the start spot every desk is ~4.4 m away and the reach is
// 3.2 m, so the first click on a desk screen only said "Walk closer to the workstation" (or nothing). Now a click on a
// desk screen that is in view but out of reach walks you there when the straight walk is clear under the world's own
// collision. canWalkTo is the check; the real-app probe covers the click itself.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const THREE = require('three');
const { FirstPersonControls } = require('../lib/browser/first-person-controls.js');
const { worldMover } = require('../lib/browser/world-scene-collision.js');

class Canvas extends EventTarget { constructor() { super(); this.dataset = {}; } focus() {} setPointerCapture() {} }
function rig(world) {
  const old = global.window; global.window = new EventTarget();
  const c = new FirstPersonControls(new Canvas(), new THREE.PerspectiveCamera(), () => undefined, () => {}, () => {});
  c.setEnabled(true);
  if (world) c.mover = worldMover(world);
  return { c, close() { c.dispose(); if (old === undefined) delete global.window; else global.window = old; } };
}
const station = (id, x, z, rotation = 0) => ({ id, kind: 'station', label: id, transform: { x, z, rotation }, station: { name: id, kind: 'shell', tabs: [{ name: 'Shell', kind: 'shell' }], locked: false } });
const room = (id, x, z, width, depth) => ({ id, kind: 'room', label: id, transform: { x, z, rotation: 0 }, width, depth, doors: ['front'] });

test('canWalkTo: open floor to the stand spot in front of a desk 4.4 m away is walkable', () => {
  const world = { version: 3, name: 'w', shell: { theme: 'station', width: 12, depth: 12 }, entities: [station('d1', 0, 1)], revision: 0 };
  const { c, close } = rig(world);
  try {
    c.pose = { x: -1.4, z: 5.4, yaw: 0, pitch: 0 };
    assert.equal(c.canWalkTo({ x: 0, z: 2.75, yaw: 0, pitch: 0 }), true);
  } finally { close(); }
});

test('canWalkTo: a desk behind furniture on the straight line is not walkable (no glide through it)', () => {
  const world = { version: 3, name: 'w', shell: { theme: 'station', width: 12, depth: 12 }, entities: [station('d1', 0, -3), station('d2', 0, 1)], revision: 0 };
  const { c, close } = rig(world);
  try {
    c.pose = { x: 0, z: 5.0, yaw: 0, pitch: 0 };
    assert.equal(c.canWalkTo({ x: 0, z: -1.25, yaw: 0, pitch: 0 }), false, 'desk d2 stands in the way');
  } finally { close(); }
});

test('canWalkTo: further than the limit is not walkable; without a mover (classic room) it is', () => {
  const world = { version: 3, name: 'w', shell: { theme: 'station', width: 60, depth: 60 }, entities: [], revision: 0 };
  const { c, close } = rig(world);
  try { c.pose = { x: 0, z: 20, yaw: 0, pitch: 0 }; assert.equal(c.canWalkTo({ x: 0, z: -20, yaw: 0, pitch: 0 }), false); } finally { close(); }
  const free = rig();
  try { assert.equal(free.c.canWalkTo({ x: 3, z: 3, yaw: 0, pitch: 0 }), true); } finally { free.close(); }
});

test('room-scene: an out-of-reach click on a desk or web wall walks there when canWalkTo allows, else "Walk closer"', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'room-scene.ts'), 'utf8');
  const i = src.indexOf("this.camera.position.distanceTo(center)>3.2");
  assert.ok(i > 0);
  const block = src.slice(i, i + 4200);
  // r3: desks and web walls each have their own branch now (a desk opens at the end of the walk)
  assert.match(block, /ent\.kind === 'station' && this\.walker/);
  assert.match(block, /ent\.kind === 'web-wall' && this\.walker/);
  assert.match(block, /walker\.canWalkTo\(to\) && walker\.walkTo\(to, 1100\)/);
  assert.match(block, /this\.walker\.canWalkTo\(to\) && this\.walker\.walkTo\(to, 1100\)/);
  assert.match(block, /Walk closer to the code screen|is too far away\. Walk closer/); // r3: names what is too far
});

test('r2 bug hunt (persona C): opening a generated world from Ctrl+K closes Code review / Tasks so the world shows', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'omo-world-widget.tsx'), 'utf8');
  const i = src.indexOf('private openWorldPack = async');
  assert.ok(i > 0);
  const body = src.slice(i, src.indexOf('private closePalette', i));
  assert.match(body, /if \(this\.worldView !== 'world'\) this\.closeWorkspacePanels\(\);\s*\n\s*this\.proposeNewWorld\(/);
});

test('r2 bug hunt (persona C blocker, round 1 #7): immersive shows the web wall address strip when the web wall is active', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'omo-world-widget.tsx'), 'utf8');
  assert.match(src, /this\.immersive\.mode\.active && this\.activeMode === 'web'\s*\n\s*&& <div className="omo-web-float" data-testid="web-float".{0,120}><WebSurfaceStrip /);
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'world-chrome.css'), 'utf8');
  assert.match(css, /\.omo-web-float \{ position: absolute;/);
});

test('r2 bug hunt (personas C, E): top bar, heading and footer name the generated world you are in, not the old room', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'omo-world-widget.tsx'), 'utf8');
  assert.match(src, /private shownWorldName\(\): string \{ const w = this\.currentWorldStore\(\)\?\.world; return \(w && worldPackId\(w\) \? w\.name : ''\) \|\| this\.room\?\.projectName \|\| ''; \}/);
  assert.match(src, /<WorldTopBar roomName=\{this\.shownWorldName\(\)\}/);
  assert.match(src, /<h2>\{this\.configuring \? THEMES\[theme\]\.title : this\.shownWorldName\(\)\}<\/h2>/);
  assert.match(src, /'A workspace with a sense of place\.' : this\.shownWorldName\(\)\}/);
});

test('r2 bug hunt (persona B blocker): Ctrl+Shift+M or the Chat button over a screen moves the keys into the chat box', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'chat-panel.tsx'), 'utf8');
  assert.doesNotMatch(src, /toggleQuiet|quiet\.current/, 'no quiet (keys-stay-on-the-shell) open left');
  const open = src.slice(src.indexOf('data-testid="chat-open"'), src.indexOf('</button>', src.indexOf('data-testid="chat-open"')));
  assert.doesNotMatch(open, /keepKeys/, 'the open button no longer keeps the keys on the canvas');
  assert.match(open, /onClick=\{\(\) => \{ hub\.chat\.setOpen\(true\); hub\.focusChat\?\.\(\); \}\}/);
  const i = src.indexOf("window.addEventListener('omo:chat-toggle', listener)");
  assert.match(src.slice(src.lastIndexOf('const listener', i), i), /const listener = \(\): void => \{ hub\.chat\.setOpen\(true\); hub\.focusChat\?\.\(\); \};/);
});

test('r2 bug hunt (persona D): the palette puts the exact desk name first ("Studio 2 desk 2" no longer opens "Studio desk 2")', () => {
  const { filterCommands } = require('../lib/browser/command-palette-core.js');
  const cmds = ['Studio desk 2', 'Studio 2 desk 2', 'Studio 2 desk 3'].map((label, i) => ({ id: `d${i}`, group: 'Desks', label, run() {} }));
  assert.equal(filterCommands(cmds, 'Studio 2 desk 2')[0].label, 'Studio 2 desk 2');
  assert.equal(filterCommands(cmds, 'studio 2 desk')[0].label, 'Studio 2 desk 2', 'prefix match next, list order kept');
  assert.deepEqual(filterCommands(cmds, 'desk').map(c => c.label), ['Studio desk 2', 'Studio 2 desk 2', 'Studio 2 desk 3'], 'no exact/prefix: same order');
});

test('r2 bug hunt (persona D): floor rail tooltips name the real keys (0 = HQ, 1..9 = floors)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'world-scene-floors.ts'), 'utf8');
  assert.match(src, /i <= 9 \? `  \(Ctrl\+\$\{i\}\)` : ''/);
});

test('review r2: canWalkTo refuses a straight glide that would pass through a desk even when a sliding walk gets there', () => {
  const world = { version: 3, name: 'w', shell: { theme: 'station', width: 16, depth: 16 }, entities: [station('d1', -3, 0)], revision: 0 };
  const { c, close } = rig(world);
  try {
    c.pose = { x: -4, z: 5, yaw: 0, pitch: 0 };
    assert.equal(c.canWalkTo({ x: 0.5, z: -3, yaw: 0, pitch: 0 }), false, 'straight line crosses desk d1');
    c.pose = { x: 2, z: 5, yaw: 0, pitch: 0 };
    assert.equal(c.canWalkTo({ x: 2, z: -3, yaw: 0, pitch: 0 }), true, 'a clear line beside the desk');
  } finally { close(); }
});

test('review r2: the click-walk stand spot is pulled inside the 3.2 m use reach (a 5-8 m web wall stood 3.9-4.4 m back)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'room-scene.ts'), 'utf8');
  const i = src.indexOf("this.camera.position.distanceTo(center)>3.2");
  const block = src.slice(i, i + 1600);
  assert.match(block, /maxFlat = Math\.sqrt\(Math\.max\(0\.25, 2\.9 \* 2\.9 - dy \* dy\)\)/);
  // the same maths on the widest web wall the model allows: stand spot inside the reach
  const { placePose } = require('../lib/common/omo-agent.js');
  for (const width of [4.2, 5, 8]) {
    const wall = { id: 'web', kind: 'web-wall', label: 'Web', transform: { x: 0, z: -5, rotation: 0 }, width, height: 2.4, elevation: 0.4 };
    const w = { version: 3, name: 'w', shell: { theme: 'station', width: 20, depth: 20 }, entities: [wall], revision: 0 };
    const p0 = placePose(wall, w), centre = { x: 0, y: 0.4 + 1.2, z: -5 }, eye = 1.6, dy = centre.y - eye;
    const flat = Math.hypot(p0.x - centre.x, p0.z - centre.z), maxFlat = Math.sqrt(Math.max(0.25, 2.9 * 2.9 - dy * dy)), k = flat > maxFlat ? maxFlat / flat : 1;
    const to = { x: centre.x + (p0.x - centre.x) * k, z: centre.z + (p0.z - centre.z) * k };
    const dist = Math.hypot(to.x - centre.x, eye - centre.y, to.z - centre.z);
    assert.ok(dist <= 3.2, `width ${width}: ${dist.toFixed(2)} m from the screen (before ${Math.hypot(flat, dy).toFixed(2)})`);
  }
});
