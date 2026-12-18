'use strict';
// look2 (Kaviru, own MacBook run of look1: "it just felt laggy in some points, also the movement").
// Measured on the Intel MacBook (UHD 630, Retina DPR 2) on a fixed Bright-hall path (perf/perf-walk + mac steps):
//   - first move in the hall: one ~1 s frame, in look1 and look2 alike; the main thread is idle during it (GPU process).
//     Tried and measured without effect, so not shipped: kit pre-warm (compile + full draw), no sharpen, muted audio.
//   - the hall's "calm" camera: 317 ms to 90 % walking speed and 36 cm of slide after releasing W (elsewhere 250 ms /
//     24 cm) — the camera trails the body, which reads as laggy movement.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = f => fs.readFileSync(path.join(__dirname, '../src/browser', f), 'utf8');
const { WalkVelocity, PoseSmoother } = require('../lib/browser/movement-smoothing.js');

function response(times, dt) {
    const v = new WalkVelocity(), s = new PoseSmoother(times); let pose = { x: 0, z: 0, yaw: 0, pitch: 0 }; s.snap(pose);
    let prev = 0, t90; for (let t = 0; t < 1.5; t += dt) { const sp = v.step(1, 0, dt); pose = { ...pose, z: pose.z - 2.7 * dt * sp }; const d = s.step(pose, dt); const vel = (prev - d.z) / dt; prev = d.z; if (t90 === undefined && vel >= 2.43) t90 = t; }
    const z0 = s.step(pose, 0).z; for (let t = 0; t < 1; t += dt) { const sp = v.step(0, 0, dt); pose = { ...pose, z: pose.z - 2.7 * dt * sp }; s.step(pose, dt); }
    return { t90: t90 * 1000, slide: (z0 - s.step(pose, 0).z) * 100 };
}

test('the hall camera follows the body as tightly as everywhere else (<= 250 ms to speed, <= 25 cm slide), at 60 and 30 fps', () => {
    const m = src('room-scene.ts').match(/const CALM_SMOOTHING = \{ move: ([\d.]+), look: ([\d.]+) \};/);
    assert.ok(m, 'CALM_SMOOTHING');
    const times = { move: +m[1], look: +m[2] };
    for (const dt of [1 / 60, 1 / 30]) {
        const r = response(times, dt);
        assert.ok(r.t90 <= 250, `t90 ${r.t90.toFixed(0)} ms at ${Math.round(1 / dt)} fps`);
        assert.ok(r.slide <= 25, `slide ${r.slide.toFixed(0)} cm at ${Math.round(1 / dt)} fps`);
    }
    assert.ok(times.look <= 0.035, 'mouse look lag no longer than the default');
});

test('walking speed does not depend on frame rate (same distance in 1 s at 30, 60 and 120 fps)', () => {
    const dist = dt => { const v = new WalkVelocity(), s = new PoseSmoother({ move: 0.045, look: 0.03 }); let p = { x: 0, z: 0, yaw: 0, pitch: 0 }; s.snap(p); for (let t = 0; t < 1; t += dt) { const sp = v.step(1, 0, dt); p = { ...p, z: p.z - 2.7 * dt * sp }; s.step(p, dt); } return -p.z; };
    const a = dist(1 / 30), b = dist(1 / 60), c = dist(1 / 120);
    assert.ok(Math.abs(a - b) < 0.1 && Math.abs(c - b) < 0.1, `${a.toFixed(2)} / ${b.toFixed(2)} / ${c.toFixed(2)} m`);
});

// Intel MacBook, Long Animation Frames: the first key ran ~190 ms of audio-graph building (AudioContext + 4 s of room
// noise) inside the event. It now runs after input has been quiet, never inside a key or click.
test('the audio device never starts while keys/clicks keep coming; it starts after input is quiet (and never in the event)', () => {
    const { WorldMagicSound, QUIET_MS } = require('../lib/browser/world-magic-sound.js');
    const { worldMagicSettings } = require('../lib/browser/world-magic-settings.js');
    assert.ok(QUIET_MS >= 2000);
    const old = { window: global.window, setTimeout: global.setTimeout, clearTimeout: global.clearTimeout };
    const listeners = {}; let built = 0; let timers = []; let id = 0;
    class AC { constructor() { built++; this.state = 'running'; this.sampleRate = 48000; this.currentTime = 0; this.destination = {}; }
        createGain() { return { gain: { value: 0, setTargetAtTime() {} }, connect() {} }; } createBuffer(c, n) { return { getChannelData: () => new Float32Array(n) }; }
        createBufferSource() { return { connect() {}, start() {} }; } createBiquadFilter() { return { frequency: {}, Q: {}, connect() {} }; }
        createOscillator() { return { frequency: { value: 0 }, connect() {}, start() {}, stop() {} }; } resume() { return Promise.resolve(); } close() { return Promise.resolve(); } }
    global.window = { AudioContext: AC, addEventListener: (n, fn) => { listeners[n] = fn; }, removeEventListener() {} };
    global.setTimeout = (fn, ms) => { const t = { id: ++id, fn, ms }; timers.push(t); return t.id; };
    global.clearTimeout = tid => { timers = timers.filter(t => t.id !== tid); };
    try {
        Object.assign(worldMagicSettings, { enabled: true, muted: false, volume: 0.5 });
        const s = new WorldMagicSound(true);
        listeners.keydown({}); listeners.keydown({}); listeners.pointerdown({});
        assert.equal(built, 0, 'nothing started inside input events');
        assert.equal(timers.length, 1, 'one pending quiet start, re-armed by each input');
        assert.equal(timers[0].ms, QUIET_MS);
        timers.shift().fn();
        assert.equal(built, 1, 'started once input was quiet');
        s.dispose();
    } finally { global.window = old.window; global.setTimeout = old.setTimeout; global.clearTimeout = old.clearTimeout; }
});

// Intel MacBook (UHD 630, Retina), the same Bright-hall path, 2 runs each: at 1.5x pixel ratio a walk had 46-116 frames
// over 20 ms; at 1x 42-48 and frames over 33 ms 18-42 -> 3-7. The high tier draws at 1x on Retina.
test('the high tier draws at 1x pixel ratio (Retina walk frames over 33 ms: 18-42 -> 3-7 on the Intel Mac)', () => {
    const { qualityFor } = require('../lib/browser/world-quality.js');
    assert.equal(qualityFor('high', 't').maxPixelRatio, 1);
    assert.ok(qualityFor('low', 't').maxPixelRatio < 1);
});
