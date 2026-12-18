// r3 quit reasons 3 and 5: desks that don't respond from the spawn spot (personas C, D, E) and open campus starting with
// 0 desks in view (persona E). Every desk click either works or says why; every world starts facing desks.
'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const collision = require('../lib/browser/world-scene-collision.js');
const footprints = require('../lib/common/space-footprints.js');
const templates = require('../lib/common/world-templates.js');
const kits = require('../lib/common/world-style-kits.js');
const src = f => fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', f), 'utf8');

test('open campus starts in a desk room with every desk of that room in view (before: 0 of 7, facing the lounge)', () => {
    const w = templates.instantiateTemplate('open-campus', { name: 'c' });
    const home = collision.worldArrival(w.shell, w.entities);
    const seen = collision.desksInView(w.entities, home);
    assert.ok(seen >= 4, `desks in view at spawn: ${seen}`);
    // standing inside a room that has desks, on free floor, with the first W press free
    const room = w.entities.filter(e => e.kind === 'room').find(r => { const b = require('../lib/common/world-model.js').roomRect(r); return home.x > b.minX && home.x < b.maxX && home.z > b.minZ && home.z < b.maxZ; });
    assert.ok(room && room.id === 'agents-room', `spawn room: ${room && room.id}`);
    const mover = collision.worldMover(w); let p = { ...home }; for (let i = 0; i < 30; i++) p = mover(p, { forward: 1, right: 0 }, 1 / 60);
    assert.ok(Math.hypot(p.x - home.x, p.z - home.z) > 0.4, 'W moves at once');
});

test('every open template: both arrival copies agree, and any world whose rooms hold desks starts with desks in view', () => {
    for (const t of templates.WORLD_TEMPLATES) {
        const w = templates.instantiateTemplate(t.id, { name: t.id });
        if (!w.shell.open || kits.activeKit(w)) continue;
        const a = footprints.arrivalOf(w.shell, w.entities), b = collision.worldArrival(w.shell, w.entities);
        assert.deepEqual([a.x, a.z], [b.x, b.z], t.id);
        if (w.entities.some(e => e.kind === 'station')) assert.ok(collision.desksInView(w.entities, b) > 0, `${t.id}: 0 desks in view`);
    }
});

test('the scene arrives at worldArrival; auto-arrange and the space metrics keep measuring from worldHome', () => {
    assert.match(src('room-scene.ts'), /: worldArrival\(world\.shell, world\.entities\)/);
    assert.match(src('space-metrics.ts'), /: worldHome\(world\.shell, world\.entities\)/);
});

test('an open world without rooms keeps the old plaza/classic spawn (no regression)', () => {
    const w = { version: 3, name: 'o', shell: { theme: 'station', width: 60, depth: 60, open: true }, entities: [{ id: 'd', kind: 'station', label: 'd', transform: { x: 0, z: -5, rotation: 0 }, station: { name: 'd', kind: 'shell', tabs: [{ name: 'Shell', kind: 'shell' }], locked: false } }], revision: 0 };
    assert.equal(footprints.deskRoomHome(w.shell, w.entities, p => p), undefined);
});

test('a far desk click walks you there and opens it (no second click); a blocked walk opens it from where you stand', () => {
    const s = src('room-scene.ts');
    const i = s.indexOf("this.camera.position.distanceTo(center)>3.2"), block = s.slice(i, i + 4800);
    assert.match(block, /walker\.canWalkTo\(to\) && walker\.walkTo\(to, 1100\)/);
    assert.match(block, /setTimeout\(\(\) => \{[^]*this\.options\.onSelect\(action\); if \(!walker\.attachRequest\?\.\(\)\) walker\.focusTerminal\(\)/, 'opens the desk when the walk ends');
    assert.match(block, /blocked walk: attach from here/);
    assert.match(block, /is too far to type on\. Walk closer, or press Ctrl\+K/, 'classic dock: says why');
    assert.ok(!/Click it again to use it/.test(block.split("ent.kind === 'web-wall'")[0]), 'desks no longer need a second click');
    assert.match(block, /this\.options\.onSelect\('web'\); this\.options\.onMessage\('Web wall: type an address in the address box/, 'a far web wall opens its address box');
});

test('a desk picked through a wall says it is behind a wall (lighthouse clock / window picks)', () => {
    const s = src('room-scene.ts');
    assert.match(s, /this\.navigation === 'walk' && this\.behindShell\(hit\.distance, ray\)\) \{ this\.options\.onMessage\(`\$\{this\.deskTitle\(id\)\} is behind a wall/);
    assert.match(s, /private behindShell\(distance: number, ray: THREE\.Raycaster\): boolean/);
    // stationTargets.visible means real sight (not only the frustum): a desk above the ceiling is not 'visible'
    assert.match(s, /sight = !this\.behindShell\(dist, sightRay\) && /);
    assert.match(s, /if \(n\?\.userData\.workstation\) return n\.userData\.workstation === action;/, 'another screen in front hides it');
    assert.match(s, /return false; \/\/ the screen itself was not hit: you see its back/);
});

test('a desk label click chooses the desk before giving it the keys (persona D: typing went nowhere)', () => {
    const s = src('room-scene.ts');
    const i = s.indexOf('private labelClicked'), block = s.slice(i, i + 1500);
    const sel = block.indexOf("this.options.onSelect(id as Workstation);"), focus = block.indexOf('this.walker.focusTerminal()');
    assert.ok(sel > 0 && focus > sel, 'onSelect runs before focusTerminal');
});

test('F opens the desk you face even from the start spot; Ctrl+1..9 opens desk n in a world without floors', () => {
    assert.match(src('focus-screen.ts'), /export const FOCUS_VIEW_REACH = 16/);
    assert.match(src('focus-mode.ts'), /nearestStation\(this\.bound\.scene, c\.element, c\.pose, stationIds\(\), FOCUS_VIEW_REACH\)/);
    const w = src('omo-world-widget.tsx');
    assert.match(w, /desk = rail\.length > 1 \? undefined : this\.stationList\.find\(s => s\.slot === n\)/);
    assert.match(w, /!this\.isVisible \|\| !this\.node\.contains\(document\.activeElement\)\) return;/, 'never from an editor tab in front');
    assert.match(w, /keys: info\.slot <= 9 && !this\.worldHasFloors\(\) \? `Ctrl\+\$\{info\.slot\}`/, 'palette shows Ctrl+n for a desk only when the key does that');
});
