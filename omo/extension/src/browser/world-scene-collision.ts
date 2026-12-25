/**
 * w2:render — walking collision built from a WorldSpec.
 *
 * Every entity has a footprint (an oriented rectangle on the floor). The player is a point; footprints
 * are padded instead. The rules match `advancePlayer` exactly for a v1 room: the room bounds of a
 * 12 x 10 shell are x ±5.5, z -3.8..4.45, and a desk blocks x ±1.8, z -1.1..+0.98 around its centre.
 * Movement slides along each axis separately, so walking into a desk at an angle glides along it.
 */
import type { PlayerPose } from '../common/player-state';
import type { WorldEntity, WorldShell, WorldSpec, DecorKind, Rect, RoomEntity } from '../common/world-model';
import { roomRect, rooms } from '../common/world-model';
import { roomWallRects } from './world-scene-rooms'; // w3:render
import { kitGroupOf, kitGroupRect } from '../common/world-style-kits'; // arrange-kit-furniture
import { deskRoomHome } from '../common/space-footprints'; // r3

/** A rectangle in entity-local floor space, before rotation and decor scale. */
export interface LocalRect { left: number; right: number; front: number; back: number }
/** A footprint in room space: centre, half extents along the entity's own axes, and its rotation. */
export interface Footprint { id: string; x: number; z: number; rotation: number; rect: LocalRect }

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
/** Padding around thin screens so the camera never clips into them. */
const WALL_PAD = 0.3;

/** The local floor rectangle an entity blocks, or undefined when the player may walk over it. */
export function entityRect(entity: WorldEntity): LocalRect | undefined {
    switch (entity.kind) {
        // v1 desk block (player-state deskBlocks): desk, chair and the space between.
        case 'station': return { left: -1.8, right: 1.8, front: -1.1, back: 0.98 };
        case 'monitor-wall': return { left: -entity.width / 2 - 0.1, right: entity.width / 2 + 0.1, front: -WALL_PAD, back: WALL_PAD };
        case 'web-wall': return { left: -entity.width / 2 - 0.11, right: entity.width / 2 + 0.11, front: -WALL_PAD, back: WALL_PAD };
        case 'mirror': return { left: -1.3, right: 1.3, front: -WALL_PAD, back: WALL_PAD };
        case 'review-screen': return { left: -1.08, right: 1.08, front: -WALL_PAD, back: WALL_PAD };
        case 'decor': {
            const group = kitGroupOf(entity); if (group) return kitGroupRect(group); // arrange-kit-furniture: bounds (footprints() uses its parts)
            const rect = DECOR_RECTS[entity.decor]; if (!rect) return undefined;
            const s = entity.scale ?? 1;
            return { left: rect.left * s, right: rect.right * s, front: rect.front * s, back: rect.back * s };
        }
        // foundation:v3 — a floor prop blocks like a plant until catalogue colliders arrive (milestone 3); a raised one (on a shelf / table) does not.
        case 'prop': { if ((entity.y ?? 0) > 0.05) return undefined; const r = 0.42 * (entity.scale ?? 1); return { left: -r, right: r, front: -r, back: r }; }
    }
}
export function footprints(world: WorldSpec): Footprint[] {
    const out: Footprint[] = [];
    for (const entity of world.entities) {
        const group = kitGroupOf(entity, world); // arrange-kit-furniture: a kit group collides with each of its parts (only in its kit's world)
        if (group) { group.parts.forEach((p, i) => out.push({ id: `${entity.id}#${i}`, x: entity.transform.x, z: entity.transform.z, rotation: entity.transform.rotation, rect: { left: p.x - p.hx, right: p.x + p.hx, front: p.z - p.hz, back: p.z + p.hz } })); continue; }
        const rect = entity.kind === 'decor' && entity.kitGroup ? entityRect({ ...entity, kitGroup: undefined }) : entityRect(entity);
        if (rect) out.push({ id: entity.id, x: entity.transform.x, z: entity.transform.z, rotation: entity.transform.rotation, rect });
    }
    return out;
}
/** Room-space point -> entity-local floor point (THREE rotation.y convention). */
function local(f: Footprint, x: number, z: number): { lx: number; lz: number } {
    const dx = x - f.x, dz = z - f.z, c = Math.cos(f.rotation), s = Math.sin(f.rotation);
    return { lx: c * dx - s * dz, lz: s * dx + c * dz };
}
function round8(value: number): number { return Math.round(value * 100000000) / 100000000; }
export function inside(f: Footprint, x: number, z: number, pad = 0): boolean {
    const r = f.rect;
    if (f.rotation === 0) {
        // Exactly the v1 comparison (rounded bounds, strict interior) for unrotated footprints.
        return x > round8(f.x + r.left - pad) && x < round8(f.x + r.right + pad) && z > round8(f.z + r.front - pad) && z < round8(f.z + r.back + pad);
    }
    const { lx, lz } = local(f, x, z);
    return lx > r.left - pad && lx < r.right + pad && lz > r.front - pad && lz < r.back + pad;
}
/** Walkable bounds of a shell. A 12 x 10 shell gives the v1 bounds x ±5.5, z -3.8..4.45. */
export function walkBounds(shell: WorldShell): { minX: number; maxX: number; minZ: number; maxZ: number } {
    if (shell.open) return { minX: -shell.width / 2 + 0.4, maxX: shell.width / 2 - 0.4, minZ: -shell.depth / 2 + 0.4, maxZ: shell.depth / 2 - 0.4 }; // w3:render — open ground: walk to its edge
    return { minX: -shell.width / 2 + 0.5, maxX: shell.width / 2 - 0.5, minZ: -shell.depth / 2 + 1.2, maxZ: shell.depth / 2 - 0.55 };
}
/** Where the player stands on reset in this shell (PLAYER_HOME for a v1 room). */
/**
 * r3 quit reason 5: where the player ARRIVES in a world without a kit or pack (the scene's walker home and Reset view).
 * An open world whose rooms hold desks starts in the desk room facing the desks (deskRoomHome); everything else is
 * worldHome. worldHome itself stays the origin auto-arrange and the space metrics measure from.
 */
export function worldArrival(shell: WorldShell, entities: readonly WorldEntity[] = []): PlayerPose {
    // look7: HQ floors stand 200 m away. The floor with the most desks became "home", so after an arrange you landed there
    // and "Go to HQ" put you back there.
    const floors = entities.filter((e): e is RoomEntity => e.kind === 'room' && e.floor === true);
    const on = (e: WorldEntity): boolean => floors.some(f => f.id === e.id || (Math.abs(e.transform.x - f.transform.x) <= f.width / 2 && Math.abs(e.transform.z - f.transform.z) <= f.depth / 2));
    const ground = floors.length ? entities.filter(e => !on(e)) : entities;
    return deskRoomHome(shell, ground, p => freeSpawn(shell, ground, p)) ?? worldHome(shell, ground);
}
export function worldHome(shell: WorldShell, entities: readonly WorldEntity[] = []): PlayerPose {
    const plaza = shell.open ? openPlazaHome(shell, entities) : undefined; // w3:look (6)
    const home = freeSpawn(shell, entities, plaza ?? { x: 0, z: Math.min(4.1, shell.depth / 2 - 0.9), yaw: 0, pitch: 0 });
    return plaza ? home : deskViewSpawn(shell, entities, home, freeSpawn);
}
/** r2: half the walk view across (65 deg vertical fov on a 16:10 screen), less a small margin so a screen is not on the edge. */
export const DESK_VIEW_HALF = Math.atan(Math.tan(65 / 2 * Math.PI / 180) * 1.6) - 0.05;
/** Desk monitors in view from a pose (the monitor sits 0.1 m behind the desk centre, facing the desk's front). */
export function desksInView(entities: readonly WorldEntity[], pose: { x: number; z: number; yaw: number }): number {
    const fx = -Math.sin(pose.yaw), fz = -Math.cos(pose.yaw);
    return entities.filter(e => {
        if (e.kind !== 'station') return false;
        const r = e.transform.rotation, mx = e.transform.x - 0.1 * Math.sin(r), mz = e.transform.z - 0.1 * Math.cos(r);
        const dx = mx - pose.x, dz = mz - pose.z, d = Math.hypot(dx, dz);
        return d > 1.2 && Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / d))) < DESK_VIEW_HALF;
    }).length;
}
/**
 * r2 (Kaviru: "did not see computer desks much"): in a closed world, step back (towards the back wall, 0.25 m at a
 * time, up to the walk bounds; side lanes too) while that shows more desk monitors, keeping a spawn that freeSpawn accepts unchanged
 * (free, 1.5 m clear ahead). Research library went from 1 to 3 desks in view, Review studio from 0 to 2.
 */
export function deskViewSpawn(shell: WorldShell, entities: readonly WorldEntity[], home: PlayerPose,
    free: (shell: WorldShell, entities: readonly WorldEntity[], home: PlayerPose) => { x: number; z: number }): PlayerPose {
    let best = home, seen = desksInView(entities, home);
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
            const p = { ...home, x, z, yaw: dx ? Math.round(Math.atan2(x - cx, z - cz) * 1000) / 1000 : home.yaw }, f = free(shell, entities, p); // a side lane faces the desks' centre
            if (f.x !== p.x || f.z !== p.z) continue;   // not a good spawn spot as it is
            const n = desksInView(entities, p), d = Math.hypot(dx, z - home.z);
            if (n > seen || (n === seen && n > 0 && best !== home && d < bestD)) { best = p; seen = n; bestD = d; }
        }
    }
    return best;
}
/**
 * space:arrange (A) — never spawn inside furniture: when the home spot is inside a footprint (a sofa on the back
 * row of Research library / Review studio trapped the player at 0% reachable floor), step out to the nearest
 * spot with 0.5 m of clear floor round it, searching rings 0.25 m apart. A free home spot is returned unchanged.
 */
export function freeSpawn(shell: WorldShell, entities: readonly WorldEntity[], home: PlayerPose): PlayerPose {
    const blocks = footprints({ shell, entities } as WorldSpec), walls = roomWalls({ shell, entities } as WorldSpec), b = walkBounds(shell); // r2 bug hunt (persona D blocker): kitGroupOf reads world.shell (TypeError after Auto-arrange)
    const hit = (x: number, z: number, pad: number): boolean => x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ
        || blocks.some(f => inside(f, x, z, pad)) || walls.some(r => x > r.minX - pad && x < r.maxX + pad && z > r.minZ - pad && z < r.maxZ + pad);
    // r2: the first W press must move you. A spot is good when it is free AND the floor straight ahead is clear for
    // SPAWN_AHEAD m (Agent lab's lamp and Jungle's crystal stood 0.2 m in front of the old spot: "it feels stuck").
    const ahead = (x: number, z: number): boolean => { for (let i = 1, d = 0.1; i <= Math.round(SPAWN_AHEAD * 10); i++, d = i / 10) if (hit(x - Math.sin(home.yaw) * d, z - Math.cos(home.yaw) * d, 0)) return false; return true; };
    if (!hit(home.x, home.z, 0) && ahead(home.x, home.z)) return home;
    let fallback: PlayerPose | undefined;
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
/** r2: clear floor (m) a spawn spot needs straight ahead, so the first W press walks. */
export const SPAWN_AHEAD = 1.5;
/**
 * w3:look (6) — open-world spawn: stand ~9 m out from the doorway nearest the world centre, facing into it,
 * so the first view shows a room and its desks (never a blank wall). No rooms: the classic spot.
 */
export function openPlazaHome(shell: WorldShell, entities: readonly WorldEntity[]): PlayerPose | undefined {
    const doors = openDoorways(entities);
    if (!doors.length) return undefined;
    // promise:onboarding — a world with a Home room (the first minute) starts at the Home room's door.
    const homeDoor = doors.find(x => x.room === 'home');
    const d = homeDoor ?? doors.reduce((a, b) => (Math.hypot(a.x, a.z) <= Math.hypot(b.x, b.z) ? a : b));
    const lim = (v: number, h: number): number => Math.max(-h + 0.6, Math.min(h - 0.6, v));
    // 9 m out and 3 m to the side: the doorway, the room's corner and open ground beyond are all in view.
    // promise:onboarding — never inside another room (two rows facing a narrow street): step closer until the spot is free.
    const inRoom = (px: number, pz: number): boolean => rooms({ shell, entities } as WorldSpec).some(r => { const b = roomRect(r); return px > b.minX - 2.5 && px < b.maxX + 2.5 && pz > b.minZ - 2.5 && pz < b.maxZ + 2.5; });
    let x = 0, z = 0;
    search: for (const out of [13, 11, 9, 7, 5.5, 4]) for (const side of [5, 3, 0]) {
        x = lim(d.x + d.nx * out - d.nz * side, shell.width / 2); z = lim(d.z + d.nz * out + d.nx * side, shell.depth / 2);
        if (!inRoom(x, z)) break search;
    }
    // yaw 0 faces -z; forward = (-sin yaw, -cos yaw). Face the doorway itself.
    return { x, z, yaw: Math.atan2(x - d.x, z - d.z), pitch: 0 };
}
/** Doorway centres (world) of every room with their outward normals. */
export function openDoorways(entities: readonly WorldEntity[]): Array<{ x: number; z: number; nx: number; nz: number; room: string }> {
    const out: Array<{ x: number; z: number; nx: number; nz: number; room: string }> = [];
    for (const e of entities) {
        if (e.kind !== 'room') continue;
        const r = e.transform.rotation, c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r));
        const local: Record<string, [number, number, number, number]> = { back: [0, -e.depth / 2, 0, -1], front: [0, e.depth / 2, 0, 1], left: [-e.width / 2, 0, -1, 0], right: [e.width / 2, 0, 1, 0] };
        for (const side of e.doors ?? ['front']) {
            const [lx, lz, lnx, lnz] = local[side];
            out.push({ x: e.transform.x + c * lx + s * lz, z: e.transform.z - s * lx + c * lz, nx: c * lnx + s * lnz, nz: -s * lnx + c * lnz, room: e.id });
        }
    }
    return out;
}

/** A walking function bound to one world: same signature as advancePlayer without the layout. */
export type WorldMover = (player: PlayerPose, input: { forward: number; right: number }, seconds: number) => PlayerPose;
export function worldMover(world: WorldSpec, extra: readonly Footprint[] = []): WorldMover {
    const blocks = [...footprints(world), ...extra], b = walkBounds(world.shell); // sky:merge M1 — extra: baked style-kit furniture
    const walls = roomWalls(world); // w3:render — room walls block, doorways do not (empty for a classic world: exact v1 rules)
    const blocked = (x: number, z: number): boolean => blocks.some(f => inside(f, x, z)) || walls.some(r => x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ);
    return (player, input, seconds) => {
        const length = Math.hypot(input.forward, input.right) || 1;
        const step = 2.7 * Math.max(0, Math.min(seconds, 0.1));
        const dx = (-Math.sin(player.yaw) * input.forward + Math.cos(player.yaw) * input.right) / length * step;
        const dz = (-Math.cos(player.yaw) * input.forward - Math.sin(player.yaw) * input.right) / length * step;
        // r2 (Kaviru: "it feels stuck"): a player already standing inside a footprint (an old spawn spot, furniture
        // moved onto them, a world edit) may walk in any direction until they are out. Before, every step that ended
        // inside was refused, so W/A/S/D all did nothing and the only way out was a reset.
        const trapped = blocked(player.x, player.z);
        const axisMove = (mx: number, mz: number): { x: number; z: number } => {
            let x = Math.max(b.minX, Math.min(b.maxX, player.x + mx));
            if (!trapped && blocked(x, player.z)) x = player.x;
            let z = Math.max(b.minZ, Math.min(b.maxZ, player.z + mz));
            if (!trapped && blocked(x, z)) z = player.z;
            return { x, z };
        };
        let { x, z } = axisMove(dx, dz);
        // r4 (persona l1, 3 min lost, Space station): wedged between the centre console and a turned console, both axis steps
        // ended inside a desk, so W and S did nothing. Then slide: the step turned 45° one way (0.7x). Review r4 S3: only when
        // that step AND the next are free (no shudder in corners), and only when exactly ONE side is free: walking dead-on
        // into a flat wall frees both sides alike, and then you stay put instead of being dragged along the wall.
        if (!trapped && x === player.x && z === player.z && (dx || dz)) {
            const slide = (a: number): { x: number; z: number } | undefined => {
                const c = Math.cos(a), sn = Math.sin(a), sx = (dx * c - dz * sn) * 0.7, sz = (dx * sn + dz * c) * 0.7;
                const ok = (px: number, pz: number): boolean => px >= b.minX && px <= b.maxX && pz >= b.minZ && pz <= b.maxZ && !blocked(px, pz);
                return ok(player.x + sx, player.z + sz) && ok(player.x + 2 * sx, player.z + 2 * sz) ? { x: player.x + sx, z: player.z + sz } : undefined;
            };
            const l = slide(Math.PI / 4), r = slide(-Math.PI / 4);
            const one = l && !r ? l : r && !l ? r : undefined;
            if (one) { x = one.x; z = one.z; }
        }
        return { ...player, x, z };
    };
}
/** Does a circle on the floor (a room prop) touch any footprint? Used to skip ambient props under entities. */
export function circleHits(blocks: readonly Footprint[], x: number, z: number, radius: number): boolean {
    return blocks.some(f => {
        const { lx, lz } = local(f, x, z), r = f.rect;
        const cx = Math.max(r.left, Math.min(r.right, lx)), cz = Math.max(r.front, Math.min(r.back, lz));
        return Math.hypot(lx - cx, lz - cz) < radius;
    });
}

// ----------------------------------------------------------------------------------------------- w3:render
/** The player keeps this far from a room wall (the camera never clips into it). */
export const ROOM_WALL_CLEARANCE = 0.25;
/** Every room wall piece in the world as a padded world rectangle (doorway gaps stay open: 1.6 - 2 x 0.25 = 1.1 m). */
export function roomWalls(world: WorldSpec): Rect[] {
    return rooms(world).flatMap(room => roomWallRects(room, ROOM_WALL_CLEARANCE));
}
/** Room floors as footprints: ambient shell props never grow inside a room. Not used for collision. */
export function roomFootprints(world: WorldSpec): Footprint[] {
    return rooms(world).map(room => {
        const r = roomRect(room), x = (r.minX + r.maxX) / 2, z = (r.minZ + r.maxZ) / 2;
        return { id: room.id, x, z, rotation: 0, rect: { left: r.minX - x - 0.3, right: r.maxX - x + 0.3, front: r.minZ - z - 0.3, back: r.maxZ - z + 0.3 } };
    });
}
