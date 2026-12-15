// r5 (persona p1, 3 min): placing a desk in first-person view only counted the screen-centre crosshair;
// looking level, the crosshair aimed at the windows and every click on the visible floor did nothing.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const helpers = require('../lib/browser/builder-helpers.js');
const buildMode = fs.readFileSync(path.join(__dirname, '../src/browser/build-mode.ts'), 'utf8');

test('walkAimFallback puts the aim on the floor ahead of the camera when the crosshair hits no floor', () => {
    assert.deepEqual(helpers.walkAimFallback({ x: 10, z: 20 }, { x: 0, z: -1 }), { x: 10, z: 16 });
    const diag = helpers.walkAimFallback({ x: 0, z: 0 }, { x: 3, z: 4 }, 14);
    assert.ok(Math.abs(Math.hypot(diag.x, diag.z) - 4) < 1e-9, 'the step is 4 m along the flattened direction');
    assert.deepEqual(helpers.walkAimFallback({ x: 0, z: 0 }, { x: 0, z: 0 }), undefined, 'no direction, no aim');
    assert.deepEqual(helpers.walkAimFallback({ x: 0, z: 0 }, { x: 1, z: 0 }, 2), { x: 2, z: 0 }, 'never past the reach');
});

test('walking aim falls back to the floor ahead; overview aiming is unchanged', () => {
    assert.match(buildMode, /walkAimFallback/, 'build-mode uses the fallback');
    const aim = buildMode.slice(buildMode.indexOf('private aim('), buildMode.indexOf('// ------------------------------------------------------------------ w3:build Room tool'));
    assert.match(aim, /navigation === 'walk' \? walkAimFallback/, 'the fallback is walking-only');
    const scene = fs.readFileSync(path.join(__dirname, '../src/browser/build-scene.ts'), 'utf8');
    assert.match(scene, /cameraForward\(camera[^)]*\)[^\n]*getWorldDirection/, 'the look direction comes from the camera itself');
});
