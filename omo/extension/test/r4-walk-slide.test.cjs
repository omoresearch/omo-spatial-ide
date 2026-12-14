// r4 (persona l1 31.5 min, 3 min lost): in Space station, standing against the turned Science / Engineering console at
// x = ±1.61, z = -0.42, W and S both did nothing (each axis step ended inside the turned desk).
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../lib/browser/world-scene-collision.js'), T = require('../lib/common/world-templates.js');

test('Space station: from the turned-console edge (x ±1.61, z -0.42) S walks out and W slides along where there is room; never into a desk', () => {
    const w = T.instantiateTemplate('space-station'), mv = C.worldMover(w), fp = C.footprints(w);
    const walk = (x0, yaw) => { let p = { x: x0, z: -0.419, yaw, pitch: 0 }; for (let i = 0; i < 30; i++) { p = mv(p, { forward: 1, right: 0 }, 0.05); assert.ok(!fp.some(f => C.inside(f, p.x, p.z)), `inside a desk at ${p.x},${p.z}`); } return Math.hypot(p.x - x0, p.z + 0.419); };
    for (const x0 of [-1.61, 1.61]) assert.ok(walk(x0, Math.PI) > 2, `S from ${x0}`); // l1: S moved 0.0 m
    assert.ok(walk(-1.61, 0) > 1, 'W from -1.61 slides along the centre console (l1: 0.0 m)');
    // pocket scan: no free spot in the room where BOTH W and S are blocked
    const b = C.walkBounds(w.shell), step = (x, z, yaw) => { let p = { x, z, yaw, pitch: 0 }; for (let i = 0; i < 6; i++) p = mv(p, { forward: 1, right: 0 }, 0.05); return Math.hypot(p.x - x, p.z - z); };
    for (let x = b.minX + 0.3; x <= b.maxX - 0.3; x += 0.05) for (let z = b.minZ + 0.3; z <= b.maxZ - 0.3; z += 0.05) {
        if (fp.some(f => C.inside(f, x, z))) continue;
        assert.ok(step(x, z, 0) > 0.05 || step(x, z, Math.PI) > 0.05, `pocket at ${x.toFixed(2)},${z.toFixed(2)}`);
    }
});

test('a plain step that fits is unchanged (no slide), and walls still stop you', () => {
    const w = T.instantiateTemplate('space-station'), mv = C.worldMover(w);
    const p = mv({ x: 0, z: 3, yaw: 0, pitch: 0 }, { forward: 1, right: 0 }, 0.1);
    assert.equal(p.x, 0); assert.ok(Math.abs(p.z - (3 - 0.27)) < 1e-9);
    let q = { x: 0, z: 3, yaw: Math.PI, pitch: 0 }; for (let i = 0; i < 100; i++) q = mv(q, { forward: 1, right: 0 }, 0.1);
    assert.ok(q.z <= C.walkBounds(w.shell).maxZ + 1e-9);
});
