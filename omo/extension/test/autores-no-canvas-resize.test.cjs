'use strict';
// autores (Kaviru's go "1"): on the Intel MacBook with the GPU busy, each dynamic-resolution step made 83-185 ms
// frames. Measured: the canvas drawing-buffer realloc (renderer.setSize) took 82-92 ms per step (PC 83-107 ms);
// the post chain's targets 0.2 ms. The step now scales only the chain while a chain draws, and the canvas keeps the
// tier's ratio. These tests drive the real sizing code with a fake renderer and chain and count reallocations.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { resolutionPlan, applyResolution, SizeKey } = require('../lib/browser/world-resolution.js');
const STEPS = [1, 0.85, 0.72, 0.6, 0.5], MIN = 0.75;

function fakeCanvas(ratio) {
    const c = { ratio, reallocs: 0, getPixelRatio: () => c.ratio, setPixelRatio: r => { c.ratio = r; }, setSize: () => { c.reallocs++; } };
    return c;
}
function fakeChain() { const key = new SizeKey(); const ch = { ratio: undefined, reallocs: 0, setSize: r => { if (!key.changed(1440, 900, r)) return false; ch.ratio = r; ch.reallocs++; return true; } }; return ch; }

test('with a post chain, a walk through every step down and back up never reallocates the canvas', () => {
    const canvas = fakeCanvas(1), chain = fakeChain();
    applyResolution(canvas, chain, resolutionPlan(1, 1, MIN, true), 1440, 900); // initial sizing
    const c0 = canvas.reallocs, ch0 = chain.reallocs;
    const path = [1, 2, 3, 4, 3, 2, 1, 0, 2, 0];
    for (const s of path) {
        applyResolution(canvas, chain, resolutionPlan(1, STEPS[s], MIN, true), 1440, 900);
        assert.equal(canvas.ratio, 1, `step ${STEPS[s]}: canvas keeps the tier ratio`);
        assert.equal(chain.ratio, Math.max(MIN, STEPS[s]), `step ${STEPS[s]}: chain follows the step, floor ${MIN}`);
    }
    assert.equal(canvas.reallocs - c0, 0, 'no canvas realloc on any step');
    assert.ok(chain.reallocs - ch0 > 0 && chain.reallocs - ch0 <= path.length, 'the chain resizes (cheap) instead');
});

test('a repeated request for the same size reallocates nothing', () => {
    const canvas = fakeCanvas(1), chain = fakeChain(), plan = resolutionPlan(1, 0.6, MIN, true);
    assert.equal(applyResolution(canvas, chain, plan, 1440, 900), true);
    assert.equal(applyResolution(canvas, chain, plan, 1440, 900), false);
    assert.equal(canvas.reallocs + chain.reallocs, 1);
});

test('without a chain the canvas itself scales, as before; a tier change still resizes the canvas once', () => {
    const canvas = fakeCanvas(1);
    applyResolution(canvas, undefined, resolutionPlan(1, 0.6, MIN, false), 1440, 900);
    assert.equal(canvas.ratio, 0.75); assert.equal(canvas.reallocs, 1);
    applyResolution(canvas, undefined, resolutionPlan(1.5, 0.6, MIN, false), 1440, 900);
    assert.ok(Math.abs(canvas.ratio - 0.9) < 1e-9); assert.equal(canvas.reallocs, 2);
    const withChain = fakeCanvas(1), chain = fakeChain();
    applyResolution(withChain, chain, resolutionPlan(2, 0.5, MIN, true), 1440, 900); // Retina tier cap 2
    assert.equal(withChain.ratio, 2); assert.equal(chain.ratio, 1); assert.equal(withChain.reallocs, 1, 'one realloc for the tier change itself');
    assert.deepEqual(resolutionPlan(0.75, 0.5, MIN, true), { canvas: 0.75, chain: 0.75 }, 'low tier: already at the floor');
});

test('room-scene routes every step, resize and chain change through applyResolution', () => {
    const scene = fs.readFileSync(path.join(__dirname, '../src/browser/room-scene.ts'), 'utf8');
    const body = name => { const i = scene.indexOf(`private ${name}(`); return scene.slice(i, scene.indexOf('\n    }', i)); };
    assert.doesNotMatch(body('applyScale'), /renderer\.set(Size|PixelRatio)/);
    assert.match(body('applyScale'), /this\.syncResolution\(\)/);
    assert.match(body('resize'), /this\.syncResolution\(\)/, 'a window/DPR resize re-plans both ratios');
    assert.match(body('syncResolution'), /applyResolution\(this\.renderer, this\.skyFx, this\.resolution\(\)/);
    assert.equal((scene.match(/renderer\.setPixelRatio\(/g) || []).length, 1, 'only the initial setup sets the ratio directly');
});
