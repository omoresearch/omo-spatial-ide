'use strict';
// look2b (Kaviru: "the 1-second freeze on the first step in the bright hall").
// Intel MacBook, packaged app: any move after >= ~5 s with no GPU work cost one ~1 s frame (idle 1-5 s: worst 22-60 ms;
// 6-12 s: 996-1103 ms). No shader compile, upload or allocation happened in that frame; a 1x1 clear + flush every 2 s
// removed it. These tests pin the keep-awake rules, its wiring and that it never disturbs three.js's GL state.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { GpuKeepAwake, shouldTick, installGpuKeepAwake, KEEP_AWAKE_MS, KEEP_AWAKE_INPUT_MS } = require('../lib/browser/gpu-keep-awake.js');

const host = (o = {}) => ({ active: () => o.active ?? true, sinceLastFrame: () => o.frame ?? 10000, sinceInput: () => o.input ?? 1000 });

test('ticks only while the world is on screen, idle for a period, and someone used the keyboard/mouse recently', () => {
    assert.ok(2 * KEEP_AWAKE_MS <= 2500, 'worst gap between pokes (~2 periods) stays well inside the ~5 s power-down');
    assert.equal(shouldTick(host()), true);
    assert.equal(shouldTick(host({ frame: 300 })), false, 'a frame was just drawn: the GPU is awake anyway');
    assert.equal(shouldTick(host({ active: false })), false, 'hidden / no size / lost context: no work');
    assert.equal(shouldTick(host({ input: KEEP_AWAKE_INPUT_MS + 1 })), false, 'nobody there for minutes: let the GPU sleep');
});

function fakeGl() {
    const st = { fb: 'SCENE_FB', rb: 'SCENE_RB', cc: new Float32Array([0.1, 0.2, 0.3, 0.4]), mask: [true, false, true, false], scissor: true, lost: false, live: new Set(), bindFails: false };
    const log = []; let n = 0;
    const gl = {
        FRAMEBUFFER: 1, RENDERBUFFER: 2, RGBA8: 3, COLOR_ATTACHMENT0: 4, FRAMEBUFFER_BINDING: 5, RENDERBUFFER_BINDING: 6, COLOR_CLEAR_VALUE: 7, COLOR_WRITEMASK: 8, SCISSOR_TEST: 9, COLOR_BUFFER_BIT: 10,
        isContextLost: () => st.lost,
        getParameter: p => ({ 5: st.fb, 6: st.rb, 7: new Float32Array(st.cc), 8: [...st.mask] })[p],
        isEnabled: () => st.scissor, enable: () => { st.scissor = true; }, disable: () => { st.scissor = false; },
        isFramebuffer: f => st.live.has(f),
        createFramebuffer: () => { const f = `KA_FB${++n}`; st.live.add(f); return f; }, createRenderbuffer: () => `KA_RB${n + 1}`,
        bindFramebuffer: (_, f) => { if (st.bindFails && f && f !== 'SCENE_FB') return; st.fb = f; }, bindRenderbuffer: (_, r) => { st.rb = r; },
        renderbufferStorage: (...a) => log.push(['storage', ...a.slice(2)]), framebufferRenderbuffer: () => {},
        colorMask: (...m) => { st.mask = m; }, clearColor: (...c) => { st.cc = new Float32Array(c); },
        clear: () => log.push(['clear', st.fb, st.scissor, [...st.mask]]), flush: () => log.push(['flush']),
        deleteFramebuffer: () => log.push(['delFb']), deleteRenderbuffer: () => log.push(['delRb'])
    };
    return { gl, st, log };
}
const sceneStateIntact = st => {
    assert.equal(st.fb, 'SCENE_FB'); assert.equal(st.rb, 'SCENE_RB'); assert.equal(st.scissor, true);
    assert.deepEqual([...st.cc].map(v => +v.toFixed(2)), [0.1, 0.2, 0.3, 0.4]); assert.deepEqual(st.mask, [true, false, true, false]);
};

test('a poke clears only its own 1x1 target, flushes, and restores framebuffer, renderbuffer, clear colour, mask and scissor', () => {
    const { gl, st, log } = fakeGl();
    const k = new GpuKeepAwake(gl, host());
    k.poke(); k.poke();
    assert.deepEqual(log.filter(l => l[0] === 'storage'), [['storage', 1, 1]], 'one 1x1 target, made once');
    const clears = log.filter(l => l[0] === 'clear');
    assert.equal(clears.length, 2);
    for (const c of clears) { assert.match(c[1], /^KA_FB/, 'never clears the scene framebuffer'); assert.equal(c[2], false, 'scissor off for the clear'); assert.deepEqual(c[3], [true, true, true, true]); }
    assert.equal(log.filter(l => l[0] === 'flush').length, 2, 'flushed so the GPU actually runs it');
    sceneStateIntact(st);
    k.dispose(); assert.ok(log.some(l => l[0] === 'delFb') && log.some(l => l[0] === 'delRb'));
});

test('a lost context is left alone; after a restore the target is made again, and a failed bind never clears the scene', () => {
    const { gl, st, log } = fakeGl();
    const k = new GpuKeepAwake(gl, host());
    k.poke();
    st.lost = true; k.poke(); assert.equal(log.filter(l => l[0] === 'clear').length, 1, 'no work while lost');
    st.lost = false; st.live.clear(); // restored: old objects are invalid
    k.poke();
    assert.equal(log.filter(l => l[0] === 'storage').length, 2, 'a new target after the restore');
    assert.equal(log.filter(l => l[0] === 'clear')[1][1], 'KA_FB2');
    st.bindFails = true; st.live.clear();
    k.poke();
    assert.equal(log.filter(l => l[0] === 'clear').length, 2, 'bind did not take: no clear at all');
    sceneStateIntact(st);
});

function fakeTarget() {
    const ls = new Map();
    const on = (n, fn) => { (ls.get(n) || ls.set(n, new Set()).get(n)).add(fn); };
    const off = (n, fn) => ls.get(n)?.delete(fn);
    const fire = n => [...(ls.get(n) || [])].forEach(fn => fn({}));
    const count = () => [...ls.values()].reduce((a, s) => a + s.size, 0);
    return { addEventListener: on, removeEventListener: off, fire, count };
}

test('wiring: pokes every period while idle and displayed, never while drawing, hidden or sizeless; focus wakes it; dispose removes everything', t => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const { gl, st, log } = fakeGl();
    const win = fakeTarget();
    const canvas = Object.assign(fakeTarget(), { isConnected: true, clientWidth: 800, clientHeight: 600 });
    const doc = { visibilityState: 'visible' };
    let lastDrawn = performance.now() - 5000; let alive = true; const counts = [];
    const { dispose } = installGpuKeepAwake(gl, canvas, win, doc, { lastDrawnAt: () => lastDrawn, alive: () => alive, onPoke: n => counts.push(n) }, 1000);
    const clears = () => log.filter(l => l[0] === 'clear').length;
    t.mock.timers.tick(3000); assert.equal(clears(), 3, 'one poke per idle second');
    lastDrawn = performance.now() + 1e9; t.mock.timers.tick(3000); assert.equal(clears(), 3, 'drawing frames: no pokes');
    lastDrawn = performance.now() - 5000;
    doc.visibilityState = 'hidden'; t.mock.timers.tick(2000); assert.equal(clears(), 3, 'page hidden: no pokes');
    doc.visibilityState = 'visible'; canvas.clientWidth = 0; t.mock.timers.tick(2000); assert.equal(clears(), 3, 'world tab hidden (no size): no pokes');
    win.fire('focus'); assert.equal(clears(), 3, 'focus while the world is not displayed: no poke');
    canvas.clientWidth = 800; win.fire('focus'); assert.equal(clears(), 4, 'focus with the world displayed: wakes the GPU at once');
    canvas.fire('webglcontextlost'); st.live.clear(); alive = false; t.mock.timers.tick(2000); assert.equal(clears(), 4, 'lost: no pokes');
    alive = true; t.mock.timers.tick(1000); assert.equal(clears(), 5, 'restored: pokes again on a new target');
    assert.deepEqual(counts.slice(0, 2), [1, 2]);
    sceneStateIntact(st);
    assert.ok(win.count() >= 5 && canvas.count() === 1);
    dispose();
    assert.equal(win.count(), 0, 'every window listener removed'); assert.equal(canvas.count(), 0, 'canvas listener removed');
    t.mock.timers.tick(5000); assert.equal(clears(), 5, 'no timer after dispose');
});

test('wiring: stops after 3 minutes with no input, and the next key/mouse input starts it again', t => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const { gl, log } = fakeGl(); const win = fakeTarget(); const canvas = Object.assign(fakeTarget(), { isConnected: true, clientWidth: 1, clientHeight: 1 });
    let now = 0; const realNow = performance.now; performance.now = () => now;
    try {
        const { dispose } = installGpuKeepAwake(gl, canvas, win, { visibilityState: 'visible' }, { lastDrawnAt: () => -1e6, alive: () => true }, 1000);
        const clears = () => log.filter(l => l[0] === 'clear').length;
        const step = ms => { for (let i = 0; i < ms; i += 1000) { now += 1000; t.mock.timers.tick(1000); } };
        step(2000); assert.equal(clears(), 2);
        step(KEEP_AWAKE_INPUT_MS); const at = clears();
        step(5000); assert.equal(clears(), at, 'nobody there: no pokes');
        win.fire('keydown'); step(2000); assert.equal(clears(), at + 2, 'a key: pokes again');
        dispose();
    } finally { performance.now = realNow; }
});

test('the scene wires it: stamps each drawn frame, opt-out pref, disposed with the scene; the module never draws the scene', () => {
    const s = fs.readFileSync(path.join(__dirname, '../src/browser/room-scene.ts'), 'utf8');
    assert.match(s, /this\.renders\+\+;this\.lastDrawnAt=now;/);
    assert.match(s, /keepAwakeEnabled\(\)/);
    assert.match(s, /installGpuKeepAwake\(gl, canvas, window, document,/);
    assert.match(s, /this\.cleanup\.push\(ka\.dispose\)/);
    const k = fs.readFileSync(path.join(__dirname, '../src/browser/gpu-keep-awake.ts'), 'utf8');
    assert.match(k, /omo\.gpuKeepAwake/);
    assert.doesNotMatch(k, /hasFocus/, 'window focus must not gate it (Intel Mac: an unfocused visible world still froze)');
    assert.doesNotMatch(k, /\.render\(|drawElements|drawArrays/, 'never draws the scene');
});
