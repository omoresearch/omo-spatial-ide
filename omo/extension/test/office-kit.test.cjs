// office-proof — Harry's Omo Office dusk-office as an IDE style kit: the Office->IDE anchor conversion, the kit
// entry pinning the real dusk-office numbers, shell-only template desks on the anchors, and activeKit choosing
// the office kit only for its exact 20x12 shell (the skyline kit keeps 18x12).
// Run: node --test extension/test/office-kit.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const typescript = require('typescript');

const originalTs = Module._extensions['.ts'], originalResolve = Module._resolveFilename;
Module._extensions['.ts'] = (module, filename) => module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020, jsx: typescript.JsxEmit.React }, fileName: filename }).outputText, filename);
Module._resolveFilename = function (request, parent, ...rest) { try { return originalResolve.call(this, request, parent, ...rest); } catch (error) { if (request.startsWith('.')) return resolve.call(this, request, parent, ...rest); throw error; } };
const kits = require('../src/common/world-style-kits.ts');
const templates = require('../src/common/world-templates.ts');
const { starterWorldEntries } = require('../src/common/starter-worlds.ts'); // office-next: Ctrl+K starters
Module._extensions['.ts'] = originalTs; Module._resolveFilename = originalResolve;
const { officeToKitAnchors } = require('../../scripts/office-kit-export.cjs');

// One back-to-back desk pair + web wall + spawn, in Office space (mirrors dusk-office's desk0/desk1 numbers).
const layout = {
    room: [20, 12, 3.6],
    desks: [
        { id: 'desk0', pos: [2.2, 5.0], rot: 0 },
        { id: 'desk1', pos: [2.2, 5.8], rot: 180 }
    ],
    screens: [
        { id: 'desk0', pos: [2.2, 5.178, 1.048], size: [0.6, 0.3375] },
        { id: 'desk1', pos: [2.2, 5.622, 1.048], size: [0.6, 0.3375] }
    ],
    webwall: { pos: [19.865, 6.6, 1.55], rotY: -90, size: [3.2, 1.8] },
    spawn: { pos: [1.4, 1.2, 1.6], yaw: -48.0128 }
};

test('office anchors convert to IDE space (centred, z flipped, pair rotations kept)', () => {
    const a = officeToKitAnchors(layout, { scales: { arch: 18.6562 } });
    assert.deepEqual(a.offset, { x: -10, z: 6 });
    assert.deepEqual(a.desks, [
        { x: -7.8, z: 1, rotation: 0, id: 'desk0' },
        { x: -7.8, z: 0.2, rotation: Math.PI, id: 'desk1' }
    ]);
    assert.deepEqual(a.deskScreen, { y: 1.048, z: -0.178, width: 0.6, height: 0.338 });
    assert.deepEqual(a.webWall.transform, { x: 9.865, z: -0.6, rotation: -1.571 });
    assert.equal(a.webWall.elevation, 0.65);
    assert.deepEqual([a.spawn.x, a.spawn.z], [-8.6, 4.8]);
    assert.ok(Math.abs(a.spawn.yaw - (-0.838)) < 0.001, a.spawn.yaw);
});

test('the built-in office-dusk kit pins the real dusk-office anchors', () => {
    const kit = kits.styleKit('office-dusk');
    assert.ok(kit, 'office-dusk kit exists');
    assert.deepEqual([kit.shell.width, kit.shell.depth, kit.shell.ceiling], [20, 12, 3.6]);
    assert.equal(kit.desks.length, 6);
    assert.deepEqual(kit.desks[0], { x: -7.8, z: 1, rotation: 0 });
    assert.equal(kit.desks[1].rotation, Math.PI);
    assert.deepEqual(kit.deskScreen, { y: 1.048, z: -0.178, width: 0.6, height: 0.3375 });
    assert.deepEqual([kit.webWall.transform.x, kit.webWall.transform.z], [9.865, -0.6]);
    assert.equal(kit.officeScales.arch, 18.6562);
});

test('activeKit picks office-dusk only for the exact 20x12 shell; skyline keeps 18x12', () => {
    const at = (w, d) => kits.activeKit({ shell: { theme: 'skyline', width: w, depth: d }, entities: [] });
    assert.equal(at(20, 12)?.id, 'office-dusk');
    assert.equal(at(18, 12)?.id, 'skyline-penthouse');
    assert.equal(at(20, 14), undefined);
});

test('the office-dusk template is six shell-only desks on the anchors plus the web wall', () => {
    const w = templates.instantiateTemplate('office-dusk');
    assert.ok(w, 'template instantiates and validates');
    const kit = kits.styleKit('office-dusk');
    const stations = w.entities.filter(e => e.kind === 'station');
    assert.equal(stations.length, 6);
    for (const s of stations) {
        assert.ok(kits.kitDeskIndex(kit, s.transform) >= 0, `${s.id} stands on a kit anchor`);
        assert.deepEqual(s.station.tabs.map(t => t.kind), ['shell'], `${s.id} is shell-only (Office desks never start an agent)`);
    }
    const wall = w.entities.find(e => e.kind === 'web-wall');
    assert.ok(wall && kits.onKitWebWall(kit, wall.transform), 'web wall on the kit anchor');
    assert.equal(kits.activeKit(w)?.id, 'office-dusk');
});

// office-next (Kaviru): lantern-night (20x12, fits) and oak-tide (18x10, its own shell) kits + templates,
// activeKit disambiguation between the two 20x12 skyline office kits, starter-palette presence, and the
// clean idle monitor (no READY / Click-to-start card).

test('the office-lantern kit pins the lantern-night anchors (r1, the night rev)', () => {
    const kit = kits.styleKit('office-lantern');
    assert.ok(kit, 'office-lantern kit exists');
    assert.deepEqual([kit.shell.width, kit.shell.depth, kit.shell.ceiling], [20, 12, 3.6]);
    assert.equal(kit.desks.length, 4);
    assert.deepEqual(kit.desks[0], { x: -5.9, z: 0.4, rotation: 0 });
    assert.equal(kit.officeScales.arch, 30.8438);
});

test('the office-oak kit pins the oak-tide anchors on its own 18x10 shell', () => {
    const kit = kits.styleKit('office-oak');
    assert.ok(kit, 'office-oak kit exists');
    assert.deepEqual([kit.shell.width, kit.shell.depth, kit.shell.ceiling], [18, 10, 3.4]);
    assert.equal(kit.desks.length, 4);
    assert.deepEqual(kit.desks[0], { x: -5.9, z: 0.4, rotation: 0 });
    assert.equal(kit.officeScales.arch, 31.5156);
});

test('activeKit disambiguates the two 20x12 office kits by anchored stations', () => {
    const worldOf = id => templates.instantiateTemplate(id);
    assert.equal(kits.activeKit(worldOf('office-dusk'))?.id, 'office-dusk');
    assert.equal(kits.activeKit(worldOf('office-lantern'))?.id, 'office-lantern');
    assert.equal(kits.activeKit(worldOf('office-oak'))?.id, 'office-oak');
    // no anchored stations: first exact fit (proof-era behaviour for a bare 20x12 shell)
    assert.equal(kits.activeKit({ shell: { theme: 'skyline', width: 20, depth: 12 }, entities: [] })?.id, 'office-dusk');
});

test('the lantern and oak templates are shell-only desks on their kit anchors plus the web wall', () => {
    for (const [tid, kitId, desks, w, d] of [['office-lantern', 'office-lantern', 4, 20, 12], ['office-oak', 'office-oak', 4, 18, 10]]) {
        const world = templates.instantiateTemplate(tid);
        assert.ok(world, `${tid} instantiates`);
        assert.deepEqual([world.shell.width, world.shell.depth], [w, d]);
        const kit = kits.styleKit(kitId);
        const stations = world.entities.filter(e => e.kind === 'station');
        assert.equal(stations.length, desks, tid);
        for (const s of stations) {
            assert.ok(kits.kitDeskIndex(kit, s.transform) >= 0, `${tid} ${s.id} on a ${kitId} anchor`);
            assert.deepEqual(s.station.tabs.map(t => t.kind), ['shell'], `${tid} ${s.id} shell-only`);
        }
        const wall = world.entities.find(e => e.kind === 'web-wall');
        assert.ok(wall && kits.onKitWebWall(kit, wall.transform), `${tid} web wall on anchor`);
    }
});

test('all three office worlds are Ctrl+K starters and none is the default starter', () => {
    const entries = starterWorldEntries();
    for (const id of ['office-dusk', 'office-lantern', 'office-oak'])
        assert.ok(entries.some(e => e.templateId === id && e.label.startsWith('Open starter world: ')), `${id} in the starter palette`);
    assert.ok(!entries[0].templateId.startsWith('office-'), 'the first/default starter is not an office world');
});

test('the idle monitor paints a clean screen, not the READY / Click-to-start card', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'browser', 'room-scene.ts'), 'utf8');
    const fn = src.slice(src.indexOf('function paintIdleCard'), src.indexOf('function paintIdleCard') + 2000);
    assert.ok(!fn.includes("fillText('READY'"), 'no READY text on the idle card');
    assert.ok(!fn.includes('Click to start'), 'no Click-to-start call to action on the idle card');
});
