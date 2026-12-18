// look-dev (Kaviru, xQc reference) — the bright hall kit and the quality tiers.
// Pins: the hall kit entry (anchors, signs, instanced field), the template on its anchors, activeKit picking the hall
// only for its exact 36x40 floor, the GPU -> tier rules, and the install script's instance pass-through.
// Run: node --test extension/test/look-dev-hall.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const typescript = require('typescript');

const originalTs = Module._extensions['.ts'], originalResolve = Module._resolveFilename;
Module._extensions['.ts'] = (module, filename) => module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020 }, fileName: filename }).outputText, filename);
const kits = require('../src/common/world-style-kits.ts');
const templates = require('../src/common/world-templates.ts');
const quality = require('../src/browser/world-quality.ts');
Module._extensions['.ts'] = originalTs; Module._resolveFilename = originalResolve;
const { instancesOf } = require('../../scripts/hall-kit-install.cjs');

const hall = kits.styleKit('office-hall');

test('the hall kit: 36x40 floor, six working desks back to back, web wall on the west wall, signs, instanced field', () => {
    assert.ok(hall, 'office-hall kit exists');
    assert.deepEqual(hall.shell, { width: 36, depth: 40, ceiling: 4.2 });
    assert.deepEqual(hall.offset, { x: -18, z: 20 });
    assert.equal(hall.desks.length, 6);
    for (const d of hall.desks) { assert.ok(Math.abs(d.x) < 18 && Math.abs(d.z) < 20, 'desk inside the floor'); }
    assert.equal(hall.desks.filter(d => d.rotation === 0).length, 3, 'three face -z, three face +z');
    assert.equal(hall.webWall.transform.rotation, Math.PI / 2, 'web wall faces east from the west wall');
    assert.ok(hall.hall && hall.hall.instances === 'instances.json');
    assert.ok(hall.hall.signs.length >= 5, 'in-world signs, not a HUD');
    for (const s of hall.hall.signs) { assert.ok(s.y > 1 && s.y < hall.shell.ceiling, `sign ${s.text} below the ceiling`); assert.ok(s.width > 0 && s.height > 0); }
    assert.ok(hall.officeScales && hall.officeScales.arch > 0, 'lightmap radiance scales from the bake');
});

test('the Bright hall template stands every station on a hall anchor and picks the hall kit', () => {
    const w = templates.instantiateTemplate('office-hall');
    assert.ok(w);
    assert.equal(w.shell.width, 36); assert.equal(w.shell.depth, 40);
    const st = w.entities.filter(e => e.kind === 'station');
    assert.equal(st.length, 6);
    for (const s of st) { assert.ok(kits.kitDeskIndex(hall, s.transform) >= 0, `${s.id} on an anchor`); assert.deepEqual(s.station.tabs.map(t => t.kind), ['shell'], 'shell desks only'); }
    assert.equal(kits.activeKit(w).id, 'office-hall');
    // the skyline kit and the office kits keep their own floors
    assert.equal(kits.activeKit(templates.instantiateTemplate('nyc-skyscraper')).id, 'skyline-penthouse');
    assert.equal(kits.activeKit(templates.instantiateTemplate('office-dusk')).id, 'office-dusk');
});

test('the hall desk anchors sit outside every collider (a person can reach each chair)', () => {
    for (const d of hall.desks) {
        const seat = { x: d.x + Math.sin(d.rotation) * 0.8, z: d.z + Math.cos(d.rotation) * 0.8 };
        const inside = hall.blocks.filter(b => Math.abs(seat.x - b.x) < b.hx && Math.abs(seat.z - b.z) < b.hz);
        assert.equal(inside.length, 0, `seat of desk at ${d.x},${d.z} is free (${JSON.stringify(inside)})`);
    }
    const a = hall.arrival;
    assert.equal(hall.blocks.filter(b => Math.abs(a.x - b.x) < b.hx && Math.abs(a.z - b.z) < b.hz).length, 0, 'arrival is free');
});

test('quality tier from the GPU string', () => {
    const t = s => quality.tierForRenderer(s).tier;
    assert.equal(t('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)'), 'low');
    assert.equal(t('llvmpipe (LLVM 15.0.7, 256 bits)'), 'low');
    assert.equal(t('ANGLE (Intel, Intel(R) HD Graphics 520, OpenGL 4.6)'), 'low');
    assert.equal(t('ANGLE (Intel, Intel(R) UHD Graphics 630, OpenGL 4.1)'), 'medium');
    assert.equal(t('Intel Iris Plus Graphics 655'), 'medium');
    assert.equal(t('Apple M1'), 'medium');
    assert.equal(t('Apple M1 Pro'), 'high');
    assert.equal(t('ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 Ti/PCIe/SSE2, OpenGL 4.5)'), 'high');
    assert.equal(t('AMD Radeon Pro 5500M'), 'high');
    assert.equal(t(''), 'medium');
    const low = quality.qualityFor('low', 'x'), high = quality.qualityFor('high', 'x');
    assert.ok(low.maxPixelRatio < high.maxPixelRatio && !low.bloom && high.bloom && low.instanceShare < 1);
});

test('install script passes instance transforms through (the loader converts axes)', () => {
    assert.deepEqual(instancesOf({ instances: [[5.2, 6.1, 0], [5.2, 6.9, 180]] }), [[5.2, 6.1, 0], [5.2, 6.9, 180]]);
});
