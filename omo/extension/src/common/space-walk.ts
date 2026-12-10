/**
 * space:arrange B — a PURE copy of the player's walking rules (browser/world-scene-collision.ts worldMover) and
 * of the walking-room score (browser/space-metrics.ts), on the pure footprints of space-footprints.ts.
 * auto-arrange.ts uses it to choose between candidate layouts; the unit test checks the result with the real
 * browser harness, so this file only has to rank layouts the same way, not match every number.
 */
import type { Rect, WorldSpec } from './world-model';
import type { KitBlock } from './world-style-kits';
import { activeKit, kitBlocksFor } from './world-style-kits';
import { allRoomWalls, entityLocalParts, rotatedAabb, FloorPoint, homeOf, SpawnPose, useSpotAt, walkRect } from './space-footprints';

export interface WalkScore { stuck: number; unreached: number; freedom: number; reachable: number }
type Mover = (p: SpawnPose, forward: number, dt: number) => SpawnPose;

/** Oriented footprint test (collision `inside`). */
interface Fp { x: number; z: number; c: number; s: number; l: number; r: number; f: number; b: number; box: Rect }

export function walkingOf(world: WorldSpec): { mover: Mover; blocked: (x: number, z: number) => boolean; home: SpawnPose; bounds: Rect } {
    const kit = activeKit(world);
    const fps: Fp[] = [];
    for (const e of world.entities) {
        const t = e.transform;
        for (const lr of entityLocalParts(e, world)) fps.push({ x: t.x, z: t.z, c: Math.cos(t.rotation), s: Math.sin(t.rotation), l: lr.left, r: lr.right, f: lr.front, b: lr.back, box: rotatedAabb(t.x, t.z, t.rotation, lr) }); // arrange-kit-furniture: every part
    }
    for (const k of (kit ? kitBlocksFor(kit, world) : []) as KitBlock[]) fps.push({ x: k.x, z: k.z, c: 1, s: 0, l: -k.hx, r: k.hx, f: -k.hz, b: k.hz, box: { minX: k.x - k.hx, maxX: k.x + k.hx, minZ: k.z - k.hz, maxZ: k.z + k.hz } });
    const walls = allRoomWalls(world), b = walkRect(world.shell);
    const hit = (x: number, z: number): boolean => {
        for (const p of fps) {
            if (x <= p.box.minX || x >= p.box.maxX || z <= p.box.minZ || z >= p.box.maxZ) continue;
            const dx = x - p.x, dz = z - p.z, lx = p.c * dx - p.s * dz, lz = p.s * dx + p.c * dz;
            if (lx > p.l && lx < p.r && lz > p.f && lz < p.b) return true;
        }
        for (const r of walls) if (x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ) return true;
        return false;
    };
    const mover: Mover = (p, forward, dt) => {
        const step = 2.7 * Math.max(0, Math.min(dt, 0.1));
        const dx = -Math.sin(p.yaw) * forward * step, dz = -Math.cos(p.yaw) * forward * step;
        let x = Math.max(b.minX, Math.min(b.maxX, p.x + dx));
        if (hit(x, p.z)) x = p.x;
        let z = Math.max(b.minZ, Math.min(b.maxZ, p.z + dz));
        if (hit(x, z)) z = p.z;
        return { ...p, x, z };
    };
    const home = kit ? { x: kit.spawn.x, z: kit.spawn.z, yaw: kit.spawn.yaw, pitch: kit.spawn.pitch ?? 0 } : homeOf(world.shell, world.entities);
    const blocked = (x: number, z: number): boolean => x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ || hit(x, z);
    return { mover, blocked, home, bounds: b };
}

/** Steer straight at `to`; count the times the walker is blocked (space-metrics walkRoute). */
export function walkStraight(mover: Mover, from: SpawnPose, to: FloorPoint, limit = 40): { reached: boolean; stuck: number } {
    const dt = 1 / 60;
    let pose = { ...from }, t = 0, stuck = 0, detour = 0, detourLeft = 0;
    let mark = { x: pose.x, z: pose.z, d: Math.hypot(to.x - pose.x, to.z - pose.z), t: 0 };
    while (t < limit) {
        const dx = to.x - pose.x, dz = to.z - pose.z, d = Math.hypot(dx, dz);
        if (d < 0.7) return { reached: true, stuck };
        let yaw = Math.atan2(-dx, -dz);
        if (detourLeft > 0) { yaw += detour; detourLeft -= dt; }
        const next = mover({ ...pose, yaw }, 1, dt);
        pose = { ...next, yaw: pose.yaw };
        t += dt;
        if (t - mark.t >= 0.4) {
            const nd = Math.hypot(to.x - pose.x, to.z - pose.z);
            if (mark.d - nd < 0.05 && Math.hypot(pose.x - mark.x, pose.z - mark.z) < 0.3) {
                stuck++;
                detour = stuck % 2 ? Math.PI / 2 : -Math.PI / 2; detourLeft = 0.8 + 0.2 * stuck;
            }
            mark = { x: pose.x, z: pose.z, d: nd, t };
        }
    }
    return { reached: false, stuck };
}

/**
 * Walking-room score: stuck points walking from the spawn to every use spot, use spots not reachable, and
 * the share of seeded random reachable pairs a straight walk joins without getting stuck (`pairs` of them).
 */
/** Scores of recent worlds (auto-arrange ranks the same candidate layouts again on every pass). */
const SCORES = new Map<string, WalkScore>();
const scoreKey = (world: WorldSpec, pairs: number): string => `${pairs}|${world.shell.width}x${world.shell.depth}${world.shell.open ? 'o' : ''}|${world.entities.map(e => {
    const t = e.transform; return `${e.id}:${t.x},${t.z},${t.rotation}${e.kind === 'room' ? `,${e.width},${e.depth},${(e.doors ?? []).join('')}` : ''}`;
}).join(';')}`;
export function walkScore(world: WorldSpec, pairs = 200, seed = 12345): WalkScore {
    const key = `${seed}|${scoreKey(world, pairs)}`, hit = SCORES.get(key);
    if (hit) return hit;
    const score = walkScoreOf(world, pairs, seed);
    if (SCORES.size >= 256) SCORES.delete(SCORES.keys().next().value as string);
    SCORES.set(key, score);
    return score;
}
/** `seed`: the random pairs (12345 = the same pairs as space-metrics; arrange-kit-furniture also ranks with other seeds so it does not fit one sample). */
function walkScoreOf(world: WorldSpec, pairs: number, seed0: number): WalkScore {
    const { mover, blocked, home, bounds: b } = walkingOf(world);
    // Same grid as space-metrics measureSpace: 0.25 m cells, coarser on very large worlds.
    const cell = Math.max(0.25, Math.ceil(Math.sqrt((b.maxX - b.minX) * (b.maxZ - b.minZ) / 1e6) * 4) / 4);
    const nx = Math.max(1, Math.floor((b.maxX - b.minX) / cell)), nz = Math.max(1, Math.floor((b.maxZ - b.minZ) / cell));
    const cx = (i: number): number => b.minX + (i + 0.5) * cell, cz = (j: number): number => b.minZ + (j + 0.5) * cell;
    const cellOf = (x: number, z: number): number => Math.min(nz - 1, Math.max(0, Math.floor((z - b.minZ) / cell))) * nx + Math.min(nx - 1, Math.max(0, Math.floor((x - b.minX) / cell)));
    const seen = new Uint8Array(nx * nz), queue: number[] = [];
    const start = cellOf(home.x, home.z);
    if (!blocked(cx(start % nx), cz(Math.floor(start / nx)))) { seen[start] = 1; queue.push(start); }
    const step = (x: number, z: number, tx: number, tz: number): boolean => {
        const p = mover({ x, z, yaw: Math.atan2(-(tx - x), -(tz - z)), pitch: 0 }, 1, cell / 2.7);
        return Math.abs(p.x - tx) < 0.02 && Math.abs(p.z - tz) < 0.02;
    };
    for (let q = 0; q < queue.length; q++) {
        const k = queue[q], i = k % nx, j = (k - i) / nx;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
            const kk = jj * nx + ii; if (seen[kk] || blocked(cx(ii), cz(jj)) || !step(cx(i), cz(j), cx(ii), cz(jj))) continue;
            seen[kk] = 1; queue.push(kk);
        }
    }
    let stuck = 0, unreached = 0;
    for (const e of world.entities) {
        const spot = useSpotAt(e); if (!spot) continue;
        stuck += walkStraight(mover, home, spot).stuck;
        let near = false;
        const r0 = Math.ceil(0.7 / cell), c = cellOf(spot.x, spot.z), ci = c % nx, cj = (c - ci) / nx;
        for (let dj = -r0; dj <= r0 && !near; dj++) for (let di = -r0; di <= r0 && !near; di++) {
            const ii = ci + di, jj = cj + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
            if (seen[jj * nx + ii] && Math.hypot(cx(ii) - spot.x, cz(jj) - spot.z) <= 0.7) near = true;
        }
        if (!near) unreached++;
    }
    // Free movement: the same seeded pairs as space-metrics (cells in grid order).
    const cells: number[] = []; for (let k = 0; k < nx * nz; k++) if (seen[k]) cells.push(k);
    let seed = seed0, clean = 0, tried = 0;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let k = 0; k < pairs && cells.length > 1; k++) {
        const a = cells[Math.floor(rnd() * cells.length)], z = cells[Math.floor(rnd() * cells.length)];
        const from = { x: cx(a % nx), z: cz(Math.floor(a / nx)), yaw: 0, pitch: 0 }, to = { x: cx(z % nx), z: cz(Math.floor(z / nx)) };
        if (Math.hypot(to.x - from.x, to.z - from.z) < 2) continue;
        tried++; const r = walkStraight(mover, from, to, 20); if (r.reached && r.stuck === 0) clean++;
    }
    return { stuck, unreached, freedom: tried ? clean / tried : 0, reachable: cells.length / (nx * nz) };
}
