'use strict';
// look3 (Kaviru, 19 Dec 2026: "C looks better but maybe we give the users a chance to customize").
// Settings > World look: C (default, look2) / A warm painterly / B realistic. Instant, saved on this device, the low
// tier always draws C, and a missing look falls back to C. These tests pin the pure rules and the wiring.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const L = require('../lib/browser/world-look-choice.js');
const { overridden } = require('../../scripts/hall-look-install.cjs');
const src = f => fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', f), 'utf8');

const store = init => { const m = new Map(Object.entries(init || {})); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), m }; };

test('C is the default; a saved pick is remembered; junk falls back to C', () => {
    assert.equal(L.DEFAULT_WORLD_LOOK, 'C');
    assert.deepEqual(L.WORLD_LOOKS.map(l => l.id), ['C', 'A', 'B'], 'C first in the picker');
    assert.equal(L.readWorldLook(store()), 'C');
    const s = store(); assert.equal(L.saveWorldLook('B', s), true); assert.equal(L.readWorldLook(s), 'B');
    assert.equal(L.readWorldLook(store({ 'omo.worldLook': 'Z' })), 'C');
    assert.equal(L.readWorldLook({ getItem: () => { throw new Error('blocked'); } }), 'C');
    assert.equal(L.saveWorldLook('Z', s), false); assert.equal(L.readWorldLook(s), 'B');
});

test('look files: C reads the kit root (look2 exactly); A/B read only the files they override, the rest is shared', () => {
    assert.equal(L.lookFilePath('C', 'office.glb'), 'office.glb');
    assert.equal(L.lookFilePath('C', 'look.json'), 'look.json');
    assert.equal(L.lookFilePath('A', 'look.json'), 'looks/A/look.json');
    assert.equal(L.lookFilePath('B', 'sky.jpg', ['office.glb']), 'sky.jpg', 'B shares C\'s sky');
    assert.equal(L.lookFilePath('B', 'office.glb', ['office.glb']), 'looks/B/office.glb');
    assert.equal(L.lookFilePath('A', 'plants.json', ['office.glb']), 'plants.json');
    assert.equal(L.lookFilePath('A', 'instances.json'), 'instances.json', 'desk positions are never per look');
});

test('the installer copies only files that differ from C', () => {
    const h = { look: { 'office.glb': 1, 'sky.jpg': 2 }, base: { 'office.glb': 9, 'sky.jpg': 2 } };
    assert.deepEqual(overridden((d, f) => h[d][f] ?? f, 'look', 'base'), ['office.glb']);
});

test('scene wiring: instant switch without reload, low tier = C, missing look = C, no procedural flash', () => {
    const scene = src('room-scene.ts');
    assert.match(scene, /setWorldLook\(id: WorldLookId\): void \{[^}]*this\.applyWorld\(this\.world\)/s, 'switching re-applies the world in place (no reload)');
    assert.match(scene, /quality\(\)\.tier === 'low'\) return 'C'/, 'the low tier always draws the lighter default');
    assert.match(scene, /kitMissing\.has\(`office-hall#\$\{this\.worldLook\}`\) \? 'C'/, 'a look that failed to load falls back to C');
    assert.match(scene, /return kit\.hall \? this\.loadedShell\(kit\) : undefined; \/\/ look3/, 'the current look stays on screen while the next one loads');
    assert.match(scene, /new HallKitLoader\(this\.renderer, kit, '', look\)/);
    const hall = src('world-scene-hall-baked.ts');
    assert.match(hall, /if \(!r\.ok\) throw new Error\(`look \$\{this\.look\} not installed`\)/, 'a missing A/B fails closed instead of a half look');
});

test('settings wiring: Settings > Room has the picker (C default first) and ⌘K has the three looks; the pick is saved', () => {
    const w = src('omo-world-widget.tsx');
    assert.match(w, /\{this\.worldLookPicker\(\)\}/);
    assert.match(w, /role="radiogroup"/);
    assert.match(w, /saveWorldLook\(id\); this\.worldScene\?\.setWorldLook\(id\)/);
    assert.match(w, /id: `world-look-\$\{l\.id\}`/);
    assert.doesNotMatch(w, /location\.reload\(\)[^\n]*worldLook/, 'never reloads the page to switch');
});

test('review fixes: a dropped look frees its own GPU memory; late loads and loads after dispose are freed', () => {
    const scene = src('room-scene.ts'), hall = src('world-scene-hall-baked.ts');
    assert.match(hall, /export function freeHallLook/);
    for (const slot of ['map', 'lightMap', 'emissiveMap', 'normalMap']) assert.ok(hall.includes(`'${slot}'`), slot);
    assert.match(scene, /private dropLook\(key: string\)[^]*?freeHallLook\(o\.root\)/, 'dropLook frees the hall clones (disposeTree skips lookShared on purpose)');
    assert.match(scene, /if \(this\.disposed\) \{ if \(kit\.hall\) \{ freeHallLook\(loaded\.root\)/);
    assert.match(scene, /key === this\.hallShownKey\) return/, 'never frees the look on screen');
});

test('freeHallLook disposes cloned materials, their textures, geometry, instances and the load\'s own plant copies', () => {
    const disposed = [];
    const tex = n => ({ isTexture: true, dispose: () => disposed.push(n) });
    const mat = (n, look, extra = {}) => ({ userData: { look }, dispose: () => disposed.push(n), ...extra });
    const geo = n => ({ dispose: () => disposed.push(n) });
    const meshes = [
        { isMesh: true, geometry: geo('g1'), material: mat('m1', 'kit:hall-arch', { map: tex('t-map'), lightMap: tex('t-lm') }) },
        { isMesh: true, isInstancedMesh: true, geometry: geo('g2'), material: mat('m2', 'kit:hall-instance'), dispose: () => disposed.push('inst') },
        { isMesh: true, geometry: geo('gp'), material: mat('mp', 'kit:hall-plant', { map: tex('t-plant') }) }
    ];
    const root = { traverse: f => meshes.forEach(f) };
    // compiled module needs three only for types at runtime; load it through the lib build
    const { freeHallLook } = require('../lib/browser/world-scene-hall-baked.js');
    freeHallLook(root);
    for (const n of ['g1', 'm1', 't-map', 't-lm', 'g2', 'm2', 'inst', 'gp', 'mp', 't-plant']) assert.ok(disposed.includes(n), n);
});

test('a look keeps C\'s linear fog type (no FogExp2: that recompiled every hall shader on the Intel Mac)', () => {
    const scene = src('room-scene.ts');
    assert.doesNotMatch(scene, /new THREE\.FogExp2\(/);
    const m = scene.match(/export function linearFogFor[^]*?\n\}/)[0];
    const linearFogFor = new Function(`${m.replace('export ', '').replace(/: number/g, '').replace(/: \{ near; far \}/, '')}; return linearFogFor;`)();
    for (const density of [0.004, 0.0045]) {
        const f = linearFogFor(density), lin = d => Math.min(1, Math.max(0, (d - f.near) / (f.far - f.near))), exp2 = d => 1 - Math.exp(-((d * density) ** 2));
        for (const d of [25, 60]) assert.ok(Math.abs(lin(d) - exp2(d)) < 0.005, `${density} @ ${d} m`);
        assert.ok(f.far > f.near && f.near >= 0);
    }
});

test('a switch uploads the next look\'s textures one per frame before showing it (first load unchanged)', () => {
    const scene = src('room-scene.ts');
    assert.match(scene, /this\.hallShownKey && id !== this\.hallShownKey\) await this\.uploadHallTextures\(loaded\.root\)/);
    assert.match(scene, /r\.initTexture\(t\); await new Promise\(res => requestAnimationFrame\(res\)\)/);
    assert.doesNotMatch(scene, /compileAsync\(/, 'no shader pre-compile (measured worse on the Intel Mac)');
});
