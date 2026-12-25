/**
 * space:rooms C — bigger HQ floors and more of them (HQ-FLOORS.md, ROOM-MODULES.md; Kaviru: "much larger worlds and
 * rooms as Harry imagined").
 *
 * LARGE floors: a floor room may be bigger than its baked module (8 x 6 m). The size lives in the RoomEntity's own
 * width / depth (no new WorldSpec field). The baked module stays the room's core: it stands centred against the BACK
 * wall (its glass is the floor's glass), its front wall is opened up (the module becomes an alcove), and the rest of
 * the floor is an open hall with glass on three sides and the door in the front wall. New floors are LARGE (16 x 12).
 *
 * More floors: up to MAX_FLOORS floors per HQ, each at floorSpot(i) (60 m apart: no floor sees another).
 *
 * Pure data, shared by the renderer (world-scene-floor-hall.ts), the walker and the unit tests.
 */
import type { RoomEntity, StationEntity, Transform, WorldEntity, WorldOp, WorldSpec } from './world-model';
import { defaultStation, floorRooms } from './world-model';
import type { RoomModuleId } from './room-modules';
import { FLOOR_PITCH, MODULE_DEPTH, MODULE_WIDTH, MODULES, floorSpot, toWorld } from './room-modules';

/** The size a new floor gets: 2 x 2 module footprints of floor (192 m² against the module's 48 m²). */
export const LARGE_FLOOR = { width: 16, depth: 12 } as const;
/** Most floors one HQ holds (the rail's Ctrl/Cmd+1..9). */
export const MAX_FLOORS = 9;
/** Thickness of the module's side walls that stand inside a large floor (collision). */
export const CORE_WALL = 0.2;

/** True when a floor room is bigger than its baked module (the module then sits at the back of an open hall). */
export function isLargeFloor(room: Pick<RoomEntity, 'width' | 'depth' | 'floor'>): boolean {
    return room.floor === true && (room.width > MODULE_WIDTH + 1e-6 || room.depth > MODULE_DEPTH + 1e-6);
}

/** Room-local centre of the baked module: centred on x, its back wall on the room's back wall. */
export function moduleCoreLocal(room: Pick<RoomEntity, 'width' | 'depth' | 'floor'>): { x: number; z: number } {
    return isLargeFloor(room) ? { x: 0, z: r3(-(room.depth - MODULE_DEPTH) / 2) } : { x: 0, z: 0 };
}

/** World transform of the baked module's centre (equal to the room's transform for a module-sized room). */
export function moduleCore(room: Pick<RoomEntity, 'width' | 'depth' | 'floor' | 'transform'>): Transform {
    const c = moduleCoreLocal(room);
    return toWorld(room.transform, { x: c.x, z: c.z, rotation: 0 });
}

/**
 * The module's own walls that stand INSIDE a large floor (room-local centre + half extents): its left and right walls
 * (its back wall is the floor's back wall; its front wall is opened up). Empty for a module-sized room.
 */
export function coreWalls(room: Pick<RoomEntity, 'width' | 'depth' | 'floor'>): Array<{ x: number; z: number; hx: number; hz: number }> {
    if (!isLargeFloor(room)) return [];
    const c = moduleCoreLocal(room), half = CORE_WALL / 2;
    return [-1, 1].map(s => ({ x: r3(c.x + s * (MODULE_WIDTH / 2 - half + 0.1)), z: c.z, hx: half, hz: MODULE_DEPTH / 2 }));
}

/** Where the walker lands on a floor: 1.2 m inside its door (front wall), on the door line, facing the glass. */
export function floorEntry(room: Pick<RoomEntity, 'depth' | 'transform'>): { x: number; z: number; yaw: number } {
    const p = toWorld(room.transform, { x: 0, z: room.depth / 2 - 1.2, rotation: 0 });
    return { x: p.x, z: p.z, yaw: p.rotation };
}

/** A floor room of `module` at floor slot `i` (LARGE unless `size` says otherwise). */
export function floorRoom(id: string, label: string, module: RoomModuleId, i: number, size: { width: number; depth: number } = LARGE_FLOOR): RoomEntity {
    return { id, kind: 'room', label, transform: floorSpot(i), width: size.width, depth: size.depth, theme: 'skyline', doors: ['front'], module, floor: true };
}

/** Desk stations on a floor's module desk anchors (studio: up to 3 live shells). */
export function floorDesks(room: RoomEntity, module: RoomModuleId, count: number, taken: ReadonlySet<string> = new Set()): WorldEntity[] {
    const core = moduleCore(room), label = room.label ?? MODULES[module].label;
    return MODULES[module].desks.slice(0, count).flatMap((d, i): WorldEntity[] => {
        const id = `${room.id}-desk-${i + 1}`;
        if (taken.has(id)) return [];
        const station: StationEntity = { id, kind: 'station', label: `${label} desk ${i + 1}`, transform: toWorld(core, d), station: defaultStation(`${label} desk ${i + 1}`, 'shell') };
        return [station];
    });
}

/** look7 K127: true when a desk stands at one of the room's built-in seats (the table is part of the room there). */
export function onModuleSeat(room: RoomEntity, module: RoomModuleId, t: Transform): boolean {
    const core = moduleCore(room);
    return MODULES[module].desks.some(d => { const a = toWorld(core, d); return Math.hypot(a.x - t.x, a.z - t.z) < 0.15 && Math.cos(a.rotation - t.rotation) > 0.98; });
}

/** The first floor slot no floor stands on (a deleted floor's slot is reused), or -1 when the HQ is full. */
export function nextFloorSlot(world: Pick<WorldSpec, 'entities'>): number {
    const floors = floorRooms(world);
    if (floors.length >= MAX_FLOORS) return -1;
    for (let i = 0; i < MAX_FLOORS + floors.length; i++) {
        const at = floorSpot(i);
        if (!floors.some(f => Math.abs(f.transform.x - at.x) < FLOOR_PITCH / 2 && Math.abs(f.transform.z - at.z) < FLOOR_PITCH / 2)) return i;
    }
    return -1;
}

/**
 * 'Add floor: <module>': ops for one more LARGE floor of `module` at the next free floorSpot, named '<Module> <n>'
 * (n counts floors of that module), with the studio's 3 live shell desks. Empty when the HQ already has MAX_FLOORS.
 */
export function addFloorOps(world: WorldSpec, module: RoomModuleId): WorldOp[] {
    const slot = nextFloorSlot(world);
    if (slot < 0) return [];
    const ids = new Set(world.entities.map(e => e.id));
    let n = floorRooms(world).filter(f => f.module === module).length + 1;
    while (ids.has(`floor-${module}-${n}`) || (n === 1 && ids.has(`floor-${module}`))) n++;
    const id = n === 1 ? `floor-${module}` : `floor-${module}-${n}`, label = n === 1 ? MODULES[module].label : `${MODULES[module].label} ${n}`;
    const room = floorRoom(id, label, module, slot);
    return [{ op: 'add', entity: room }, ...floorDesks(room, module, MODULES[module].desks.length, ids).map((entity): WorldOp => ({ op: 'add', entity }))];
}

/**
 * Ctrl/Cmd + digit on the rail (HQ-FLOORS.md: "⌘1–9 jump to floors"): 1..9 = floor 1..9, 0 = the HQ. `entries` is
 * the rail (HQ first). Undefined when there is no such entry.
 */
export function railKeyTarget(entries: ReadonlyArray<{ id: string }>, key: string): string | undefined {
    if (!/^[0-9]$/.test(key) || !entries.length) return undefined;
    return entries[Number(key)]?.id;
}

function r3(v: number): number { const r = Math.round(v * 1000) / 1000; return r === 0 ? 0 : r; }
