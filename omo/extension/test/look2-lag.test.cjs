'use strict';
// look2 (Kaviru, own MacBook run of look1: "it just felt laggy in some points, also the movement").
// Measured on the Intel MacBook (UHD 630, Retina DPR 2) on a fixed Bright-hall path (perf/perf-walk + mac steps):
//   - first walk into the hall: one 1012 ms long task (+190, +91): shaders and textures of the parts not yet in view
//     were compiled/uploaded on first sight; the second run of the same path had none (max 18.8 ms).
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

test('a style kit is warmed through the REAL pipeline once it is applied (four quarter-turn frames), then the view is restored', () => {
    const s = src('room-scene.ts');
    const fn = s.slice(s.indexOf('private warmKit(id: string): void'), s.indexOf('/** look-dev — the session'));
    assert.match(fn, /this\.skyFx\.render\(\)/, 'drawn through the composer (real target + tone mapping), not a bare compile');
    assert.match(fn, /k <= 4/);
    assert.match(fn, /cam\.position\.copy\(keep\.p\); cam\.quaternion\.copy\(keep\.q\)/);
    assert.match(fn, /this\.warmed\.has\(id\)/, 'once per kit');
    assert.match(fn, /this\.contextLost/, 'never on a lost context');
    assert.doesNotMatch(s, /compileAsync\(/, 'no off-pipeline compile (it warmed the wrong program variants)');
    const apply = s.slice(s.indexOf('private applyWorld(world: WorldSpec)'), s.indexOf('private applyWorld(world: WorldSpec)') + 6000);
    assert.match(apply, /this\.applyKitView\(\);[\s\S]*this\.warmKit\(id\)/, 'after the view state (AgX, kit env) is applied');
});

// Intel MacBook, Long Animation Frames + a muted A/B: the first W of every session froze ~950 ms — starting the audio
// device for the room tone (AudioContext). Muted: no freeze. The device now starts only after input has been quiet.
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

// Intel MacBook, instrumented draw(): the FIRST STEP of every walk froze 942 ms in applyScale — a still view had sharpened
// to full resolution (350 ms after stopping) and moving dropped it again: two reallocations of every HDR MSAA target.
test('a still view keeps the walking resolution (no sharpen/drop pair of render-target reallocations per walk)', () => {
    const s = src('room-scene.ts');
    assert.match(s, /const SHARPEN_ON_STILL = false;/);
    assert.match(s, /if\(SHARPEN_ON_STILL&&this\.scaleStep&&this\.sharpTimer===undefined\)/);
});
