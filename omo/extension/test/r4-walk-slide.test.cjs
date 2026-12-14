// r4 (persona l1 31.5 min, 3 min lost): in Space station, standing against the turned Science / Engineering console at
// x = ±1.61, z = -0.42, W and S both did nothing (each axis step ended inside the turned desk).
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../lib/browser/world-scene-collision.js'), T = require('../lib/common/world-templates.js');

test('Space station: from the turned-console edge (x ±1.61, z -0.42) S walks out (l1: W and S both did nothing); no pockets; never into a desk', () => {
    const w = T.instantiateTemplate('space-station'), mv = C.worldMover(w), fp = C.footprints(w);
    const walk = (x0, yaw) => { let p = { x: x0, z: -0.419, yaw, pitch: 0 }; for (let i = 0; i < 30; i++) { p = mv(p, { forward: 1, right: 0 }, 0.05); assert.ok(!fp.some(f => C.inside(f, p.x, p.z)), `inside a desk at ${p.x},${p.z}`); } return Math.hypot(p.x - x0, p.z + 0.419); };
    for (const x0 of [-1.61, 1.61]) assert.ok(walk(x0, Math.PI) > 2, `S from ${x0}`); // l1: S moved 0.0 m
    // W from there is dead-on into the flat centre console: it stops, like a wall (review r4 S3), and S is the way out.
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

const walk = (mv, p, yaw, frames = 180) => { let q = { ...p, yaw, pitch: 0 }; const tr = []; for (let i = 0; i < frames; i++) { q = mv(q, { forward: 1, right: 0 }, 1 / 60); tr.push(q); } return tr; };
test('review S3: W diagonally into an empty corner stops still (no jitter); W dead-on into a wall does not drag you sideways', () => {
    const empty = { ...T.instantiateTemplate('agent-lab'), entities: [] }, mv = C.worldMover(empty), b = C.walkBounds(empty.shell);
    const corner = walk(mv, { x: b.maxX - 1, z: b.minZ + 1 }, -Math.PI / 4); // towards +x, -z
    const tail = corner.slice(-40), path = tail.slice(1).reduce((a, q, i) => a + Math.hypot(q.x - tail[i].x, q.z - tail[i].z), 0);
    assert.ok(path < 1e-9, `corner jitter path ${path}`);
    const wall = walk(mv, { x: 0, z: b.minZ + 1 }, 0);
    assert.ok(Math.abs(wall.at(-1).x) < 0.01, `slid ${wall.at(-1).x} m along the wall`);
});

test('review S3: no shudder anywhere — 5 s W-walks in every template either move on or stand still', () => {
    for (const t of T.WORLD_TEMPLATES) {
        const w = T.instantiateTemplate(t.id), mv = C.worldMover(w), b = C.walkBounds(w.shell);
        let shudder = 0, runs = 0;
        for (let x = b.minX + 0.5; x < b.maxX; x += 1.3) for (let z = b.minZ + 0.5; z < b.maxZ; z += 1.3) for (const yaw of [0, 0.7, 1.9, 3.1, -2.3]) {
            const tr = walk(mv, { x, z }, yaw, 300), tail = tr.slice(-40); runs++;
            const path = tail.slice(1).reduce((a, q, i) => a + Math.hypot(q.x - tail[i].x, q.z - tail[i].z), 0);
            const net = Math.hypot(tail.at(-1).x - tail[0].x, tail.at(-1).z - tail[0].z);
            if (path > 0.3 && net < 0.05) shudder++;
        }
        assert.equal(shudder, 0, `${t.id}: ${shudder}/${runs} runs shudder in place`);
    }
});
