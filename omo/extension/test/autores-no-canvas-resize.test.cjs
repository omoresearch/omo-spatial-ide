'use strict';
// autores (Kaviru's go "1"): on the Intel MacBook with the GPU busy, each dynamic-resolution step made 83-185 ms
// frames. Measured: the canvas drawing-buffer realloc (renderer.setSize) took 82-92 ms per step; the post chain's
// targets 0.2 ms. The step now scales only the chain while a chain draws, and the canvas keeps the tier's ratio.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = f => fs.readFileSync(path.join(__dirname, '../src/browser', f), 'utf8');

test('with a post chain the canvas keeps the full ratio for every step; only the chain scales', () => {
    const { resolutionPlan } = require('../lib/browser/world-resolution.js');
    for (const s of [1, 0.85, 0.72, 0.6, 0.5]) {
        const p = resolutionPlan(1, s, 0.75, true);
        assert.equal(p.canvas, 1, `step ${s}: canvas unchanged`);
        assert.equal(p.chain, Math.max(0.75, s), `step ${s}: chain scaled, never below the floor`);
    }
    assert.deepEqual(resolutionPlan(2, 0.5, 0.75, true), { canvas: 2, chain: 1 }, 'Retina cap 2: chain halves, canvas stays');
});

test('without a post chain the canvas itself scales (as before), with the same floor', () => {
    const { resolutionPlan } = require('../lib/browser/world-resolution.js');
    assert.deepEqual(resolutionPlan(1, 0.6, 0.75, false), { canvas: 0.75, chain: 0.75 });
    const r = resolutionPlan(1.5, 0.6, 0.75, false); assert.ok(Math.abs(r.canvas - 0.9) < 1e-9 && r.canvas === r.chain);
    assert.deepEqual(resolutionPlan(0.75, 0.5, 0.75, true), { canvas: 0.75, chain: 0.75 }, 'low tier: already at the floor, nothing moves');
});

test('a resolution step never reallocates the canvas while the chain draws', () => {
    const scene = src('room-scene.ts');
    const apply = scene.slice(scene.indexOf('private applyScale('), scene.indexOf('\n    }', scene.indexOf('private applyScale(')));
    assert.doesNotMatch(apply, /renderer\.setSize|renderer\.setPixelRatio/, 'applyScale goes through syncResolution only');
    const sync = scene.slice(scene.indexOf('private syncResolution('), scene.indexOf('\n    }', scene.indexOf('private syncResolution(')));
    assert.match(sync, /plan\.canvas !== this\.renderer\.getPixelRatio\(\)\)\s*\{\s*this\.renderer\.setPixelRatio/, 'the canvas is resized only when its own ratio changes');
    assert.match(sync, /skyFx\?\.setSize\(plan\.chain\)/, 'the chain takes the scaled ratio');
});

test('the chain resize is idempotent (no realloc when nothing changed)', () => {
    const fx = src('world-scene-skyline-fx.ts');
    assert.match(fx, /setSize\(ratio = this\.renderer\.getPixelRatio\(\)\): boolean/);
    assert.match(fx, /if \(key === this\.sized\) return false;/);
});
