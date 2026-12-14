/**
 * space:arrange (A) — how roomy a world is to walk in, measured with the SAME walking rules the player uses
 * (`worldMover`, plus the baked kit furniture blocks when the kit draws the shell).
 *
 * - walkable: share of the floor (0.25 m grid inside the walk bounds) where the player may stand.
 * - reachable: share of the floor the player can actually get to from the spawn (4-way flood fill whose steps
 *   are real mover steps, so a gap narrower than the rules allow is closed).
 * - routes: from the spawn, steer straight at each desk seat / wall front with the mover at 60 Hz. A "stuck
 *   point" is each time the player makes < 5 cm of progress for 0.4 s while still > 0.7 m from the target
 *   (the player then turns 90 degrees left or right, like a person would, and keeps trying).
 * - walkway: the narrowest clear gap (metres) on the straight line between the spawn and each target.
 *
 * Pure: no THREE scene, no DOM. Used by the unit test (space-metrics.test.cjs) and scripts/space-measure.cjs.
 */
import type { PlayerPose } from '../common/player-state';
import type { WorldSpec, WorldEntity } from '../common/world-model';
import { activeKit, kitBlocksFor, StyleKit } from '../common/world-style-kits';
import { Footprint, inside, roomWalls, walkBounds, worldHome, worldMover, footprints, WorldMover } from './world-scene-collision';

export interface RouteResult {
    target: string;
    /** A walkable path exists from the spawn to the spot where you use it. */
    reached: boolean;
    /** Times the player was blocked walking straight at it (a person who does not know the way round). */
    stuck: number;
    /** Shortest walkable path / straight-line distance (1 = no detour). */
    detour: number;
    /** Narrowest clear width (m) along the shortest path. */
    walkway: number;
}
export interface SpaceReport {
    world: string;
    floor: number;          // m² inside the walk bounds
    walkable: number;       // 0..1
    reachable: number;      // 0..1 (of the floor)
    routes: RouteResult[];
    stuckTotal: number;
    unreached: number;
    narrowest: number;      // m, narrowest walkway on any shortest path spawn -> target (Infinity when no target)
    roomy: number;          // 0..1 of the reachable floor with >= 1.2 m of clear width (two people pass)
    /** 0..1: of 200 fixed pseudo-random pairs of reachable spots, how many a straight walk joins without getting stuck. */
    freedom: number;
}

/** Kit furniture as footprints (the same list room-scene.ts hands the mover). */
export function kitFootprints(kit: StyleKit | undefined, world?: WorldSpec): Footprint[] {
    return kit ? (world ? kitBlocksFor(kit, world) : kit.blocks).map((b, i) => ({ id: `kit-${i}`, x: b.x, z: b.z, rotation: 0, rect: { left: -b.hx, right: b.hx, front: -b.hz, back: b.hz } })) : [];
}
/** The mover and spawn the scene uses for this world. */
export function sceneWalking(world: WorldSpec): { mover: WorldMover; home: PlayerPose; blocked: (x: number, z: number) => boolean } {
    const kit = activeKit(world), extra = kitFootprints(kit, world); // arrange-kit-furniture: groups without an entity stay at home
    const blocks = [...footprints(world), ...extra], walls = roomWalls(world), b = walkBounds(world.shell);
    const blocked = (x: number, z: number): boolean => x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ
        || blocks.some(f => inside(f, x, z)) || walls.some(r => x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ);
    const home = kit ? { x: kit.spawn.x, z: kit.spawn.z, yaw: kit.spawn.yaw, pitch: kit.spawn.pitch ?? 0 } : worldHome(world.shell, world.entities);
    return { mover: worldMover(world, extra), home, blocked };
}

/** Where a person stands to use an entity: 0.6 m in front of a desk's block, 1.2 m in front of a wall screen. */
export function useSpot(e: WorldEntity): { x: number; z: number } | undefined {
    const t = e.transform, fx = Math.sin(t.rotation), fz = Math.cos(t.rotation); // local +z (the side the user stands on) in world space
    if (e.kind === 'station') return { x: t.x + fx * 1.6, z: t.z + fz * 1.6 };
    if (e.kind === 'web-wall' || e.kind === 'monitor-wall' || e.kind === 'review-screen' || e.kind === 'mirror') return { x: t.x + fx * 1.2, z: t.z + fz * 1.2 };
    return undefined;
}

/** Steer from `from` to `to` with the mover. */
export function walkRoute(mover: WorldMover, from: PlayerPose, to: { x: number; z: number }, limit = 40): { reached: boolean; stuck: number; seconds: number; walked: number } {
    const dt = 1 / 60;
    let pose = { ...from }, t = 0, stuck = 0, walked = 0, detour = 0, detourLeft = 0;
    let mark = { x: pose.x, z: pose.z, d: Math.hypot(to.x - pose.x, to.z - pose.z), t: 0 };
    while (t < limit) {
        const dx = to.x - pose.x, dz = to.z - pose.z, d = Math.hypot(dx, dz);
        if (d < 0.7) return { reached: true, stuck, seconds: t, walked };
        // yaw 0 faces -z; forward = (-sin yaw, -cos yaw)
        let yaw = Math.atan2(-dx, -dz);
        if (detourLeft > 0) { yaw += detour; detourLeft -= dt; }
        const next = mover({ ...pose, yaw }, { forward: 1, right: 0 }, dt);
        walked += Math.hypot(next.x - pose.x, next.z - pose.z);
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
    return { reached: false, stuck, seconds: t, walked };
}

/** Narrowest clear gap across the straight line a->b (sampled every 0.25 m; perpendicular probe up to 3 m each side). */
export function narrowestGap(blocked: (x: number, z: number) => boolean, a: { x: number; z: number }, b: { x: number; z: number }): number {
    const len = Math.hypot(b.x - a.x, b.z - a.z); if (len < 0.5) return Infinity;
    const ux = (b.x - a.x) / len, uz = (b.z - a.z) / len, px = -uz, pz = ux;
    let narrowest = Infinity;
    for (let s = 0.75; s < len - 0.75; s += 0.25) {
        const cx = a.x + ux * s, cz = a.z + uz * s;
        if (blocked(cx, cz)) continue; // the line itself crosses a block: routes measure that
        let l = 0, r = 0;
        while (l < 3 && !blocked(cx + px * (l + 0.05), cz + pz * (l + 0.05))) l += 0.05;
        while (r < 3 && !blocked(cx - px * (r + 0.05), cz - pz * (r + 0.05))) r += 0.05;
        narrowest = Math.min(narrowest, l + r);
    }
    return Math.round(narrowest * 100) / 100;
}

export function measureSpace(world: WorldSpec, cellSize?: number): SpaceReport {
    const { mover, home, blocked } = sceneWalking(world);
    const b = walkBounds(world.shell);
    // 0.25 m cells; coarser on very large open worlds (at most ~1M cells).
    const cell = cellSize ?? Math.max(0.25, Math.ceil(Math.sqrt((b.maxX - b.minX) * (b.maxZ - b.minZ) / 1e6) * 4) / 4);
    const nx = Math.max(1, Math.floor((b.maxX - b.minX) / cell)), nz = Math.max(1, Math.floor((b.maxZ - b.minZ) / cell));
    const cx = (i: number): number => b.minX + (i + 0.5) * cell, cz = (j: number): number => b.minZ + (j + 0.5) * cell;
    const cellOf = (x: number, z: number): number => Math.min(nz - 1, Math.max(0, Math.floor((z - b.minZ) / cell))) * nx + Math.min(nx - 1, Math.max(0, Math.floor((x - b.minX) / cell)));
    const free = new Uint8Array(nx * nz);
    let walkable = 0;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (!blocked(cx(i), cz(j))) { free[j * nx + i] = 1; walkable++; }
    // Clearance: grid distance (m) from each free cell to the nearest blocked cell or the bounds (two-pass chamfer).
    const clear = new Float32Array(nx * nz);
    for (let k = 0; k < nx * nz; k++) clear[k] = free[k] ? 1e9 : 0;
    const D = cell, DD = cell * Math.SQRT2;
    const relax = (k: number, i: number, j: number, di: number, dj: number, w: number): void => {
        const ii = i + di, jj = j + dj; const v = ii < 0 || jj < 0 || ii >= nx || jj >= nz ? cell / 2 : clear[jj * nx + ii] + w;
        if (v < clear[k]) clear[k] = v;
    };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; if (!free[k]) continue; relax(k, i, j, -1, 0, D); relax(k, i, j, 0, -1, D); relax(k, i, j, -1, -1, DD); relax(k, i, j, 1, -1, DD); }
    for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; if (!free[k]) continue; relax(k, i, j, 1, 0, D); relax(k, i, j, 0, 1, D); relax(k, i, j, 1, 1, DD); relax(k, i, j, -1, 1, DD); }
    // BFS from the spawn cell; a step counts only when a real mover step gets there (gaps the rules close stay closed).
    const step = (x: number, z: number, tx: number, tz: number): boolean => {
        const yaw = Math.atan2(-(tx - x), -(tz - z));
        const p = mover({ x, z, yaw, pitch: 0 }, { forward: 1, right: 0 }, cell / 2.7);
        return Math.abs(p.x - tx) < 0.02 && Math.abs(p.z - tz) < 0.02;
    };
    const dist = new Int32Array(nx * nz).fill(-1), prev = new Int32Array(nx * nz).fill(-1);
    const start = cellOf(home.x, home.z), queue: number[] = [];
    if (free[start]) { dist[start] = 0; queue.push(start); }
    let reachable = 0, roomyCells = 0;
    for (let q = 0; q < queue.length; q++) {
        const k = queue[q], i = k % nx, j = (k - i) / nx; reachable++; if (clear[k] * 2 >= 1.2) roomyCells++;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
            const kk = jj * nx + ii; if (dist[kk] >= 0 || !free[kk]) continue;
            if (!step(cx(i), cz(j), cx(ii), cz(jj))) continue;
            dist[kk] = dist[k] + 1; prev[kk] = k; queue.push(kk);
        }
    }
    // Widest path from the spawn: for each cell the best "narrowest clear width" over all walkable paths to it.
    // Cells within 1.2 m of the spawn count as wide (the spawn spot itself may be snug).
    const wide = new Float32Array(nx * nz).fill(-1), heap: number[] = [];
    const push = (k: number): void => { heap.push(k); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (wide[heap[p]] >= wide[heap[c]]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
    const pop = (): number => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < heap.length && wide[heap[l]] > wide[heap[m]]) m = l; if (r < heap.length && wide[heap[r]] > wide[heap[m]]) m = r; if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; } } return top; };
    const nearHome = (k: number): boolean => Math.hypot(cx(k % nx) - home.x, cz(Math.floor(k / nx)) - home.z) <= 1.2;
    if (dist[start] >= 0) { wide[start] = 99; push(start); }
    const done = new Uint8Array(nx * nz);
    while (heap.length) {
        const k = pop(); if (done[k]) continue; done[k] = 1;
        const i = k % nx, j = (k - i) / nx;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
            const kk = jj * nx + ii; if (dist[kk] < 0 || done[kk]) continue;
            const w = Math.min(wide[k], nearHome(kk) ? 99 : clear[kk] * 2);
            if (w > wide[kk]) { wide[kk] = w; push(kk); }
        }
    }
    const routes: RouteResult[] = [];
    let narrowest = Infinity;
    for (const e of world.entities) {
        const spot = useSpot(e); if (!spot) continue;
        // Reached = some BFS cell within 0.7 m of the use spot. Walkway = the widest path to within 1.2 m of it.
        let best = -1, walkway = -1;
        const r0 = Math.ceil(1.2 / cell), c = cellOf(spot.x, spot.z), ci = c % nx, cj = (c - ci) / nx;
        for (let dj = -r0; dj <= r0; dj++) for (let di = -r0; di <= r0; di++) {
            const ii = ci + di, jj = cj + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
            const kk = jj * nx + ii; if (dist[kk] < 0) continue;
            const d = Math.hypot(cx(ii) - spot.x, cz(jj) - spot.z);
            if (d <= 1.2) walkway = Math.max(walkway, wide[kk]);
            if (d <= 0.7 && (best < 0 || dist[kk] < dist[best])) best = kk;
        }
        const greedy = walkRoute(mover, home, spot);
        if (best < 0) { routes.push({ target: e.id, reached: false, stuck: greedy.stuck, detour: Infinity, walkway: 0 }); continue; }
        const straight = Math.max(cell, Math.hypot(spot.x - home.x, spot.z - home.z));
        const detour = Math.max(1, dist[best] * cell / straight / 1.15); // 4-way grid steps overstate diagonals ~15-27 %
        walkway = Math.round(Math.min(walkway, 6) * 100) / 100;
        narrowest = Math.min(narrowest, walkway);
        routes.push({ target: e.id, reached: true, stuck: greedy.stuck, detour: Math.round(detour * 100) / 100, walkway });
    }
    // Free movement: walk straight between seeded random reachable spots (what 'I can move around freely' feels like).
    const cells: number[] = []; for (let k = 0; k < nx * nz; k++) if (dist[k] >= 0) cells.push(k);
    let seed = 12345, clean = 0, pairs = 0;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let n = 0; n < 200 && cells.length > 1; n++) {
        const a = cells[Math.floor(rnd() * cells.length)], z = cells[Math.floor(rnd() * cells.length)];
        const from = { x: cx(a % nx), z: cz(Math.floor(a / nx)), yaw: 0, pitch: 0 }, to = { x: cx(z % nx), z: cz(Math.floor(z / nx)) };
        if (Math.hypot(to.x - from.x, to.z - from.z) < 2) continue;
        pairs++; const r = walkRoute(mover, from, to, 20); if (r.reached && r.stuck === 0) clean++;
    }
    const total = nx * nz;
    return {
        world: world.name, floor: Math.round((b.maxX - b.minX) * (b.maxZ - b.minZ)),
        walkable: Math.round(walkable / total * 1000) / 1000, reachable: Math.round(reachable / total * 1000) / 1000,
        routes, stuckTotal: routes.reduce((s, r) => s + r.stuck, 0), unreached: routes.filter(r => !r.reached).length, narrowest,
        roomy: reachable ? Math.round(roomyCells / reachable * 1000) / 1000 : 0,
        freedom: pairs ? Math.round(clean / pairs * 1000) / 1000 : 0
    };
}
