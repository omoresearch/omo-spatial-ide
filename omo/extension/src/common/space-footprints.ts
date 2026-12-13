/**
 * space:arrange B — the walking footprints of a world as PURE data (no THREE, no DOM), so common code
 * (auto-arrange.ts) can reason about the same rectangles the player collides with.
 *
 * Mirrors browser/world-scene-collision.ts (entityRect, walkBounds, worldHome, freeSpawn, openPlazaHome,
 * openDoorways) and browser/world-scene-rooms.ts (roomWallRects). extension/test/auto-arrange.test.cjs checks
 * that both give the same numbers for every starter world, so the two cannot drift apart silently.
 */
import type { DecorKind, Rect, RoomEntity, WallSide, WorldEntity, WorldShell, WorldSpec } from './world-model';
import { roomRect, rooms } from './world-model';
import { kitGroupOf, kitGroupRect } from './world-style-kits';

/** A rectangle in entity-local floor space (before rotation): x from left to right, z from front to back. */
export interface LocalRect { left: number; right: number; front: number; back: number }
export interface FloorPoint { x: number; z: number }
export interface SpawnPose { x: number; z: number; yaw: number; pitch: number }

const DECOR_RECTS: Record<DecorKind, LocalRect | undefined> = {
    plant: { left: -0.42, right: 0.42, front: -0.42, back: 0.42 },
    lamp: { left: -0.28, right: 0.28, front: -0.28, back: 0.28 },
    crystal: { left: -0.5, right: 0.5, front: -0.5, back: 0.5 },
    sofa: { left: -1.3, right: 1.3, front: -0.6, back: 0.6 },
    bookshelf: { left: -0.9, right: 0.9, front: -0.32, back: 0.32 },
    whiteboard: { left: -1, right: 1, front: -0.34, back: 0.34 },
    rug: undefined,
    window: undefined
};
const WALL_PAD = 0.3;
export const ROOM_WALL_THICKNESS = 0.2;
export const ROOM_DOOR_WIDTH = 1.6;
export const ROOM_WALL_CLEARANCE = 0.25;

/** The local floor rectangle an entity blocks (same table as collision), or undefined when it can be walked over. */
export function entityLocalRect(entity: WorldEntity): LocalRect | undefined {
    switch (entity.kind) {
        case 'station': return { left: -1.8, right: 1.8, front: -1.1, back: 0.98 };
        case 'monitor-wall': return { left: -entity.width / 2 - 0.1, right: entity.width / 2 + 0.1, front: -WALL_PAD, back: WALL_PAD };
        case 'web-wall': return { left: -entity.width / 2 - 0.11, right: entity.width / 2 + 0.11, front: -WALL_PAD, back: WALL_PAD };
        case 'mirror': return { left: -1.3, right: 1.3, front: -WALL_PAD, back: WALL_PAD };
        case 'review-screen': return { left: -1.08, right: 1.08, front: -WALL_PAD, back: WALL_PAD };
        case 'decor': {
            const group = kitGroupOf(entity); if (group) return kitGroupRect(group); // arrange-kit-furniture: the group's bounds (its parts collide)
            const rect = DECOR_RECTS[entity.decor]; if (!rect) return undefined;
            const s = entity.scale ?? 1;
            return { left: rect.left * s, right: rect.right * s, front: rect.front * s, back: rect.back * s };
        }
        default: return undefined;
    }
}

/** A decor entity's own rect, ignoring any kit group (the group's kit does not draw this world). */
function plainDecorRect(entity: WorldEntity): LocalRect | undefined { return entity.kind === 'decor' ? entityLocalRect({ ...entity, kitGroup: undefined }) : undefined; }

/** arrange-kit-furniture — the colliders an entity really has (local rects): a kit group's parts, else its one rect. */
export function entityLocalParts(entity: WorldEntity, world?: WorldSpec): LocalRect[] {
    const group = kitGroupOf(entity, world);
    if (group) return group.parts.map(p => ({ left: p.x - p.hx, right: p.x + p.hx, front: p.z - p.hz, back: p.z + p.hz }));
    if (world && entity.kind === 'decor' && entity.kitGroup) { const r = plainDecorRect(entity); return r ? [r] : []; } // not this world's kit: plain decor
    const r = entityLocalRect(entity); return r ? [r] : [];
}

/** Entity-local point -> world point (THREE rotation.y convention, the inverse of collision's `local`). */
export function toWorldPoint(x: number, z: number, rotation: number, lx: number, lz: number): FloorPoint {
    const c = Math.cos(rotation), s = Math.sin(rotation);
    return { x: x + c * lx + s * lz, z: z - s * lx + c * lz };
}

/** World axis-aligned box around a rotated local rectangle (exact for quarter turns). */
export function rotatedAabb(x: number, z: number, rotation: number, r: LocalRect): Rect {
    const pts = [[r.left, r.front], [r.right, r.front], [r.left, r.back], [r.right, r.back]].map(([lx, lz]) => toWorldPoint(x, z, rotation, lx, lz));
    const round = (v: number): number => Math.round(v * 1e6) / 1e6;
    return {
        minX: round(Math.min(...pts.map(p => p.x))), maxX: round(Math.max(...pts.map(p => p.x))),
        minZ: round(Math.min(...pts.map(p => p.z))), maxZ: round(Math.max(...pts.map(p => p.z)))
    };
}

/** The world box an entity blocks at `transform` (default: where it stands), or undefined. */
export function blockRect(entity: WorldEntity, transform = entity.transform): Rect | undefined {
    const r = entityLocalRect(entity);
    return r ? rotatedAabb(transform.x, transform.z, transform.rotation, r) : undefined;
}

/** Where a person stands to use an entity (space-metrics useSpot): 1.6 m in front of a desk, 1.2 m in front of a wall screen. */
export function useSpotAt(entity: WorldEntity, t = entity.transform): FloorPoint | undefined {
    const fx = Math.sin(t.rotation), fz = Math.cos(t.rotation);
    if (entity.kind === 'station') return { x: t.x + fx * 1.6, z: t.z + fz * 1.6 };
    if (entity.kind === 'web-wall' || entity.kind === 'monitor-wall' || entity.kind === 'review-screen' || entity.kind === 'mirror') return { x: t.x + fx * 1.2, z: t.z + fz * 1.2 };
    return undefined;
}

/** Walkable bounds of a shell (same as collision walkBounds). */
export function walkRect(shell: WorldShell): Rect {
    if (shell.open) return { minX: -shell.width / 2 + 0.4, maxX: shell.width / 2 - 0.4, minZ: -shell.depth / 2 + 0.4, maxZ: shell.depth / 2 - 0.4 };
    return { minX: -shell.width / 2 + 0.5, maxX: shell.width / 2 - 0.5, minZ: -shell.depth / 2 + 1.2, maxZ: shell.depth / 2 - 0.55 };
}

/** Room-local wall pieces (centre and size), split round a centred 1.6 m doorway on every door side. */
function wallSegments(room: Pick<RoomEntity, 'width' | 'depth' | 'doors'>): Array<{ x: number; z: number; sx: number; sz: number }> {
    const W = room.width, D = room.depth, t = ROOM_WALL_THICKNESS, doors = new Set<WallSide>(room.doors ?? ['front']);
    const out: Array<{ x: number; z: number; sx: number; sz: number }> = [];
    const run = (side: WallSide, alongX: boolean, length: number, fixed: number): void => {
        const pieces: Array<[number, number]> = doors.has(side) ? [[-length / 2, -ROOM_DOOR_WIDTH / 2], [ROOM_DOOR_WIDTH / 2, length / 2]] : [[-length / 2, length / 2]];
        for (const [a, b] of pieces) {
            if (b - a <= 1e-6) continue;
            const c = (a + b) / 2, len = b - a;
            out.push(alongX ? { x: c, z: fixed, sx: len, sz: t } : { x: fixed, z: c, sx: t, sz: len });
        }
    };
    run('back', true, W + t, -D / 2);
    run('front', true, W + t, D / 2);
    run('left', false, D - t, -W / 2);
    run('right', false, D - t, W / 2);
    return out;
}

/** Room point (room-local, quarter turns) -> world. */
export function roomToWorld(room: Pick<RoomEntity, 'transform'>, lx: number, lz: number): FloorPoint {
    const r = room.transform.rotation, c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r));
    return { x: room.transform.x + c * lx + s * lz, z: room.transform.z - s * lx + c * lz };
}

/** World rectangles of a room's wall pieces grown by `pad` (same as world-scene-rooms roomWallRects). */
export function roomWallBoxes(room: Pick<RoomEntity, 'transform' | 'width' | 'depth' | 'doors'>, pad = 0): Rect[] {
    const turned = Math.abs(Math.round(room.transform.rotation / (Math.PI / 2))) % 2 === 1;
    return wallSegments(room).map(seg => {
        const c = roomToWorld(room, seg.x, seg.z);
        const hx = (turned ? seg.sz : seg.sx) / 2 + pad, hz = (turned ? seg.sx : seg.sz) / 2 + pad;
        return { minX: c.x - hx, maxX: c.x + hx, minZ: c.z - hz, maxZ: c.z + hz };
    });
}
/** Every room wall in the world, padded with the walking clearance (what blocks the player). */
export function allRoomWalls(world: Pick<WorldSpec, 'entities'>): Rect[] {
    return rooms(world as WorldSpec).flatMap(r => roomWallBoxes(r, ROOM_WALL_CLEARANCE));
}

/** Doorway centres (world) of every room with their outward normals (same as collision openDoorways). */
export function doorways(entities: readonly WorldEntity[]): Array<{ x: number; z: number; nx: number; nz: number; room: string; side: WallSide }> {
    const out: Array<{ x: number; z: number; nx: number; nz: number; room: string; side: WallSide }> = [];
    for (const e of entities) {
        if (e.kind !== 'room') continue;
        const r = e.transform.rotation, c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r));
        const local: Record<WallSide, [number, number, number, number]> = { back: [0, -e.depth / 2, 0, -1], front: [0, e.depth / 2, 0, 1], left: [-e.width / 2, 0, -1, 0], right: [e.width / 2, 0, 1, 0] };
        for (const side of e.doors ?? ['front']) {
            const [lx, lz, lnx, lnz] = local[side];
            out.push({ x: e.transform.x + c * lx + s * lz, z: e.transform.z - s * lx + c * lz, nx: c * lnx + s * lnz, nz: -s * lnx + c * lnz, room: e.id, side });
        }
    }
    return out;
}

/**
 * r3 quit reason 5 (persona E: "Open campus starts with 0 of 7 desks on screen"): an open world whose rooms hold desks
 * starts INSIDE the room with the most desks (the Home room when it has desks), standing behind its desk row and facing
 * it, so every desk of that room is in view at once. The plaza spawn faced the doorway nearest the centre (the lounge, no
 * desks) and walled desk rooms hid every monitor. `free` is the caller's spawn check (collision freeSpawn / freeHome):
 * a candidate is used only when it accepts it unchanged. Shared by both spawn copies so they always agree.
 */
/** r3: the scene arrival (collision worldArrival): the desk room when there is one, else homeOf. */
export function arrivalOf(shell: WorldShell, entities: readonly WorldEntity[]): SpawnPose {
    return deskRoomHome(shell, entities, p => freeHome(shell, entities, p)) ?? homeOf(shell, entities);
}
export function deskRoomHome(shell: WorldShell, entities: readonly WorldEntity[], free: (p: SpawnPose) => { x: number; z: number }): SpawnPose | undefined {
    if (!shell.open) return undefined;
    const all = rooms({ shell, entities } as WorldSpec);
    const desksIn = (r: RoomEntity): WorldEntity[] => { const b = roomRect(r); return entities.filter(e => e.kind === 'station' && e.transform.x > b.minX && e.transform.x < b.maxX && e.transform.z > b.minZ && e.transform.z < b.maxZ); };
    const ranked = all.map(r => ({ r, desks: desksIn(r) })).filter(x => x.desks.length)
        .sort((a, b) => (b.r.id === 'home' ? 1 : 0) - (a.r.id === 'home' ? 1 : 0) || b.desks.length - a.desks.length || Math.hypot(a.r.transform.x, a.r.transform.z) - Math.hypot(b.r.transform.x, b.r.transform.z));
    for (const { r, desks } of ranked) {
        const b = roomRect(r), cx = desks.reduce((a, e) => a + e.transform.x, 0) / desks.length, cz = desks.reduce((a, e) => a + e.transform.z, 0) / desks.length;
        // the desks' front (where their users sit): the mean facing of the row
        const fx = desks.reduce((a, e) => a + Math.sin(e.transform.rotation), 0), fz = desks.reduce((a, e) => a + Math.cos(e.transform.rotation), 0), fl = Math.hypot(fx, fz) || 1;
        const span = Math.max(...desks.map(e => Math.hypot(e.transform.x - cx, e.transform.z - cz)));
        for (const back of [span * 1.15 + 2.6, span + 3.2, 4.2, 3.4, 2.8]) for (const side of [0, -0.6, 0.6, -1.2, 1.2]) {
            const x = Math.round((cx + fx / fl * back - fz / fl * side) * 1000) / 1000, z = Math.round((cz + fz / fl * back + fx / fl * side) * 1000) / 1000;
            if (x < b.minX + 0.8 || x > b.maxX - 0.8 || z < b.minZ + 0.8 || z > b.maxZ - 0.8) continue;
            const p = { x, z, yaw: Math.round(Math.atan2(x - cx, z - cz) * 1000) / 1000, pitch: 0 }, f = free(p);
            if (f.x !== p.x || f.z !== p.z) continue;
            const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
            const seen = desks.filter(e => { const dx = e.transform.x - x, dz = e.transform.z - z, d = Math.hypot(dx, dz); return d > 1.2 && Math.acos(Math.max(-1, Math.min(1, (dx * fwdX + dz * fwdZ) / d))) < DESK_VIEW_HALF; }).length;
            if (seen === desks.length) return p;
        }
    }
    return undefined;
}

/** Open-world spawn (same as collision openPlazaHome). */
export function plazaHome(shell: WorldShell, entities: readonly WorldEntity[]): SpawnPose | undefined {
    const doors = doorways(entities);
    if (!doors.length) return undefined;
    const d = doors.find(x => x.room === 'home') ?? doors.reduce((a, b) => (Math.hypot(a.x, a.z) <= Math.hypot(b.x, b.z) ? a : b));
    const lim = (v: number, h: number): number => Math.max(-h + 0.6, Math.min(h - 0.6, v));
    const inRoom = (px: number, pz: number): boolean => rooms({ shell, entities } as WorldSpec).some(r => { const b = roomRect(r); return px > b.minX - 2.5 && px < b.maxX + 2.5 && pz > b.minZ - 2.5 && pz < b.maxZ + 2.5; });
    let x = 0, z = 0;
    search: for (const out of [13, 11, 9, 7, 5.5, 4]) for (const side of [5, 3, 0]) {
        x = lim(d.x + d.nx * out - d.nz * side, shell.width / 2); z = lim(d.z + d.nz * out + d.nx * side, shell.depth / 2);
        if (!inRoom(x, z)) break search;
    }
    return { x, z, yaw: Math.atan2(x - d.x, z - d.z), pitch: 0 };
}

/** Inside a footprint (collision `inside`, without the v1 rounding: arrange only needs the region). */
function insideRect(e: WorldEntity, x: number, z: number, pad: number): boolean {
    const r = entityLocalRect(e); if (!r) return false;
    const dx = x - e.transform.x, dz = z - e.transform.z, c = Math.cos(e.transform.rotation), s = Math.sin(e.transform.rotation);
    const lx = c * dx - s * dz, lz = s * dx + c * dz;
    return lx > r.left - pad && lx < r.right + pad && lz > r.front - pad && lz < r.back + pad;
}

/** Spawn of a world without a style kit (same as collision worldHome + freeSpawn). */
export function homeOf(shell: WorldShell, entities: readonly WorldEntity[]): SpawnPose {
    const plaza = shell.open ? plazaHome(shell, entities) : undefined;
    const spot = freeHome(shell, entities, plaza ?? { x: 0, z: Math.min(4.1, shell.depth / 2 - 0.9), yaw: 0, pitch: 0 });
    return plaza ? spot : deskViewHome(shell, entities, spot);
}
/** r2: = collision DESK_VIEW_HALF / desksInView / deskViewSpawn (step back while that shows more desk monitors). */
const DESK_VIEW_HALF = Math.atan(Math.tan(65 / 2 * Math.PI / 180) * 1.6) - 0.05;
function desksSeen(entities: readonly WorldEntity[], pose: SpawnPose): number {
    const fx = -Math.sin(pose.yaw), fz = -Math.cos(pose.yaw);
    return entities.filter(e => {
        if (e.kind !== 'station') return false;
        const r = e.transform.rotation, mx = e.transform.x - 0.1 * Math.sin(r), mz = e.transform.z - 0.1 * Math.cos(r);
        const dx = mx - pose.x, dz = mz - pose.z, d = Math.hypot(dx, dz);
        return d > 1.2 && Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / d))) < DESK_VIEW_HALF;
    }).length;
}
function deskViewHome(shell: WorldShell, entities: readonly WorldEntity[], home: SpawnPose): SpawnPose {
    let best = home, seen = desksSeen(entities, home);
    const total = entities.filter(e => e.kind === 'station').length;
    if (seen >= total) return home;
    const maxZ = shell.depth / 2 - 0.6;
    const desks = entities.filter(e => e.kind === 'station'), cx = desks.reduce((a, e) => a + e.transform.x, 0) / desks.length, cz = desks.reduce((a, e) => a + e.transform.z, 0) / desks.length;
    // every spot behind the start (0.25 m rows, lanes 0.6 m apart either side) that is a good spawn as it is: the most
    // desks in view wins, then the nearest to the start (so a world that already shows its desks keeps its spot).
    let bestD = 0;
    for (let z = Math.round((home.z + 0.25) * 100) / 100; z <= maxZ + 1e-9; z = Math.round((z + 0.25) * 100) / 100) {
        for (const dx of [0, -0.6, 0.6, -1.2, 1.2, -1.8, 1.8, -2.4, 2.4]) {
            const x = Math.round((home.x + dx) * 1000) / 1000;
            const p = { ...home, x, z, yaw: dx ? Math.round(Math.atan2(x - cx, z - cz) * 1000) / 1000 : home.yaw }, f = freeHome(shell, entities, p); // a side lane faces the desks' centre
            if (f.x !== p.x || f.z !== p.z) continue;   // not a good spawn spot as it is
            const n = desksSeen(entities, p), d = Math.hypot(dx, z - home.z);
            if (n > seen || (n === seen && n > 0 && best !== home && d < bestD)) { best = p; seen = n; bestD = d; }
        }
    }
    return best;
}
/** freeSpawn of collision: the spot, or the nearest free one with clear floor ahead. */
function freeHome(shell: WorldShell, entities: readonly WorldEntity[], home: SpawnPose): SpawnPose {
    const walls = allRoomWalls({ shell, entities } as WorldSpec), b = walkRect(shell);
    const hit = (x: number, z: number, pad: number): boolean => x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ
        || entities.some(e => insideRect(e, x, z, pad)) || walls.some(r => x > r.minX - pad && x < r.maxX + pad && z > r.minZ - pad && z < r.maxZ + pad);
    const ahead = (x: number, z: number): boolean => { for (let i = 1, d = 0.1; i <= 15; i++, d = i / 10) if (hit(x - Math.sin(home.yaw) * d, z - Math.cos(home.yaw) * d, 0)) return false; return true; }; // r2: = collision SPAWN_AHEAD
    if (!hit(home.x, home.z, 0) && ahead(home.x, home.z)) return home;
    let fallback: SpawnPose | undefined;
    for (let ring = 1; ring <= 40; ring++) {
        const r = ring * 0.25, n = Math.max(8, Math.round(2 * Math.PI * r / 0.25));
        for (let i = 0; i < n; i++) {
            const a = (i / n) * 2 * Math.PI, x = Math.round((home.x + Math.sin(a) * r) * 1000) / 1000, z = Math.round((home.z - Math.cos(a) * r) * 1000) / 1000;
            if (hit(x, z, 0.5)) continue;
            if (ahead(x, z)) return { ...home, x, z };
            fallback ??= { ...home, x, z };
        }
    }
    return fallback ?? home;
}

/** Gap between two boxes: negative = overlap depth, else the clear distance (corner to corner when diagonal). */
export function rectGap(a: Rect, b: Rect): number {
    const dx = Math.max(a.minX - b.maxX, b.minX - a.maxX), dz = Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ);
    if (dx < 0 && dz < 0) return Math.max(dx, dz);
    if (dx < 0) return dz;
    if (dz < 0) return dx;
    return Math.hypot(dx, dz);
}
export function rectsOverlap(a: Rect, b: Rect, eps = 1e-6): boolean {
    return a.minX < b.maxX - eps && b.minX < a.maxX - eps && a.minZ < b.maxZ - eps && b.minZ < a.maxZ - eps;
}
/** Distance from a point to a box (0 inside). */
export function pointRectDistance(p: FloorPoint, r: Rect): number {
    const dx = Math.max(r.minX - p.x, 0, p.x - r.maxX), dz = Math.max(r.minZ - p.z, 0, p.z - r.maxZ);
    return Math.hypot(dx, dz);
}
