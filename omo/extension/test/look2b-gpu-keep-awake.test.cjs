'use strict';
// look2b (Kaviru: "the 1-second freeze on the first step in the bright hall").
// Intel MacBook, packaged app: any move after >= ~5 s with no GPU work cost one ~1 s frame (idle 1-5 s: worst 22-60 ms;
// 6-12 s: 996-1103 ms). No shader compile, upload or allocation happened in that frame; a 1x1 clear + flush every 2 s
// removed it. These tests pin the keep-awake rules and that it never disturbs three.js's GL state.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { GpuKeepAwake, shouldTick, KEEP_AWAKE_MS, KEEP_AWAKE_INPUT_MS } = require('../lib/browser/gpu-keep-awake.js');

const host = (o = {}) => ({ active: () => o.active ?? true, sinceLastFrame: () => o.frame ?? 10000, sinceInput: () => o.input ?? 1000 });

test('ticks only while the world is on screen, idle >= ~2 s, and someone used the keyboard/mouse recently', () => {
    assert.ok(KEEP_AWAKE_MS <= 3000, 'well inside the ~5 s power-down measured on the Intel Mac');
    assert.equal(shouldTick(host()), true);
    assert.equal(shouldTick(host({ frame: 500 })), false, 'a frame was just drawn: the GPU is awake anyway');
    assert.equal(shouldTick(host({ active: false })), false, 'hidden / not displayed / lost context: no work');
    assert.equal(shouldTick(host({ input: KEEP_AWAKE_INPUT_MS + 1 })), false, 'nobody there for minutes: let the GPU sleep');
});

function fakeGl() {
    const st = { fb: 'SCENE_FB', rb: 'SCENE_RB', cc: new Float32Array([0.1, 0.2, 0.3, 0.4]), mask: [true, false, true, false], scissor: true, lost: false };
    const log = [];
    const gl = {
        FRAMEBUFFER: 1, RENDERBUFFER: 2, RGBA8: 3, COLOR_ATTACHMENT0: 4, FRAMEBUFFER_BINDING: 5, RENDERBUFFER_BINDING: 6, COLOR_CLEAR_VALUE: 7, COLOR_WRITEMASK: 8, SCISSOR_TEST: 9, COLOR_BUFFER_BIT: 10,
        isContextLost: () => st.lost,
        getParameter: p => ({ 5: st.fb, 6: st.rb, 7: new Float32Array(st.cc), 8: [...st.mask] })[p],
        isEnabled: () => st.scissor, enable: () => { st.scissor = true; }, disable: () => { st.scissor = false; },
        createFramebuffer: () => 'KA_FB', createRenderbuffer: () => 'KA_RB',
        bindFramebuffer: (_, f) => { st.fb = f; }, bindRenderbuffer: (_, r) => { st.rb = r; },
        renderbufferStorage: (...a) => log.push(['storage', ...a.slice(2)]), framebufferRenderbuffer: () => {},
        colorMask: (...m) => { st.mask = m; }, clearColor: (...c) => { st.cc = new Float32Array(c); },
        clear: () => log.push(['clear', st.fb, st.scissor, [...st.mask]]), flush: () => log.push(['flush']),
        deleteFramebuffer: () => log.push(['delFb']), deleteRenderbuffer: () => log.push(['delRb'])
    };
    return { gl, st, log };
}

test('a poke clears only its own 1x1 target, flushes, and restores framebuffer, clear colour, mask and scissor', () => {
    const { gl, st, log } = fakeGl();
    const k = new GpuKeepAwake(gl, host());
    k.poke(); k.poke();
    assert.deepEqual(log.filter(l => l[0] === 'storage'), [['storage', 1, 1]], 'one 1x1 target, made once');
    const clears = log.filter(l => l[0] === 'clear');
    assert.equal(clears.length, 2);
    for (const c of clears) { assert.equal(c[1], 'KA_FB', 'never clears the scene framebuffer'); assert.equal(c[2], false, 'scissor off for the clear'); assert.deepEqual(c[3], [true, true, true, true]); }
    assert.equal(log.filter(l => l[0] === 'flush').length, 2, 'flushed so the GPU actually runs it');
    assert.equal(st.fb, 'SCENE_FB'); assert.equal(st.rb, 'SCENE_RB'); assert.equal(st.scissor, true);
    assert.deepEqual([...st.cc].map(v => +v.toFixed(2)), [0.1, 0.2, 0.3, 0.4]); assert.deepEqual(st.mask, [true, false, true, false]);
    k.dispose(); assert.ok(log.some(l => l[0] === 'delFb') && log.some(l => l[0] === 'delRb'));
});

test('a lost context is left alone', () => {
    const { gl, st, log } = fakeGl(); st.lost = true;
    new GpuKeepAwake(gl, host()).poke();
    assert.equal(log.length, 0);
});

test('the scene wires it: stamps each drawn frame, opt-out pref, paused when hidden, disposed with the scene', () => {
    const s = fs.readFileSync(path.join(__dirname, '../src/browser/room-scene.ts'), 'utf8');
    assert.match(s, /this\.renders\+\+;this\.lastDrawnAt=now;/);
    assert.match(s, /keepAwakeEnabled\(\)/);
    assert.match(s, /document\.visibilityState === 'visible' && canvas\.isConnected && canvas\.offsetParent !== null/);
    assert.match(s, /this\.keepAwake\?\.dispose\(\)/);
    const k = fs.readFileSync(path.join(__dirname, '../src/browser/gpu-keep-awake.ts'), 'utf8');
    assert.match(k, /omo\.gpuKeepAwake/);
    assert.doesNotMatch(k, /\.render\(|drawElements|drawArrays/, 'never draws the scene');
});
