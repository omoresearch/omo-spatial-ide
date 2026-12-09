/**
 * space:rooms C — a LARGE HQ floor (common/floor-size.ts): the baked module stays the room's core, standing against
 * the back wall, and the rest of the floor is an open hall built here from world-look materials:
 *   - a herringbone floor plate under the whole room (the module's baked parquet sits on top of it),
 *   - glass on the back wall either side of the module and along both side walls, bronze mullions, a stone plinth,
 *   - a plaster front wall with the 1.6 m doorway and its lintel, a warm ceiling at the module's height (3.4 m).
 * The module's front wall is clipped away (the module becomes an open alcove) and the outside face of its back wall
 * is clipped too (it would cover the city behind the glass). Collision: the module's furniture blocks at the core,
 * plus the module's two side walls (the room's own walls come from roomWalls, the same as every room).
 */
import * as THREE from 'three';
import type { RoomEntity } from '../common/world-model';
import { MODULE_DEPTH, MODULE_WIDTH } from '../common/room-modules';
import type { RoomModule } from '../common/room-modules';
import { coreWalls, isLargeFloor, moduleCore, moduleCoreLocal } from '../common/floor-size';
import type { Footprint } from './world-scene-collision';
import { moduleBlocks } from './world-scene-module-room';
import { slab } from './world-scene-kit';
import { ROOM_DOOR_WIDTH, ROOM_LINTEL_BOTTOM } from './world-scene-rooms';

/** Hall height: the module's ceiling. */
export const HALL_HEIGHT = 3.4;
const GLASS_T = 0.03, MULLION = 0.07, PLINTH = 0.14, PITCH = 2;

/** Walking colliders of a module room: its baked furniture at the module core, plus (large floor) the core's side walls. */
export function moduleRoomFootprints(room: RoomEntity, spec: Pick<RoomModule, 'blocks'>): Footprint[] {
    const core = moduleCore(room);
    const walls: Footprint[] = coreWalls(room).map((w, i) => {
        const c = Math.cos(room.transform.rotation), s = Math.sin(room.transform.rotation), turned = Math.abs(Math.round(s)) === 1;
        const ex = (turned ? w.hz : w.hx) + 0.15, ez = (turned ? w.hx : w.hz) + 0.15;
        return { id: `floor-core:${room.id}:${i}`, x: room.transform.x + w.x * c + w.z * s, z: room.transform.z - w.x * s + w.z * c, rotation: 0, rect: { left: -ex, right: ex, front: -ez, back: ez } };
    });
    return [...moduleBlocks(room.id, core, spec), ...walls];
}

/**
 * Called when a room's baked module has loaded (room-scene.ts). No-op unless the room is a LARGE floor: then the module
 * moves to the back of the room, its front wall and outer back face are clipped away and the hall is built round it.
 */
export function fitLargeFloor(roomRoot: THREE.Object3D, moduleRoot: THREE.Object3D, room: RoomEntity): void {
    if (!isLargeFloor(room)) return;
    const c = moduleCoreLocal(room);
    moduleRoot.position.set(c.x, 0, c.z);
    clipCore(moduleRoot, room);
    const old = roomRoot.getObjectByName('omo-floor-hall'); if (old) roomRoot.remove(old);
    roomRoot.add(buildFloorHall(room));
    roomRoot.userData.floorHall = { width: room.width, depth: room.depth };
}

/** World-space clip planes for the module core: drop its front wall (open alcove) and the outer face of its back wall. */
function clipCore(moduleRoot: THREE.Object3D, room: RoomEntity): void {
    const r = room.transform.rotation, fwd = new THREE.Vector3(Math.sin(r), 0, Math.cos(r));
    const o = fwd.x * room.transform.x + fwd.z * room.transform.z, c = moduleCoreLocal(room);
    const zf = c.z + MODULE_DEPTH / 2, zb = c.z - MODULE_DEPTH / 2;
    const front = new THREE.Plane(fwd.clone().negate(), o + zf - 0.15); // keeps local z < zf - 0.15
    const back = new THREE.Plane(fwd.clone(), -o - zb - 0.02); // keeps local z > zb + 0.02
    const done = new Map<THREE.Material, THREE.Material>();
    moduleRoot.traverse(n => {
        const mesh = n as THREE.Mesh, part = n.userData.part;
        if (!mesh.isMesh || (part !== 'module-arch' && part !== 'module-ext')) return;
        if (part === 'module-ext') mesh.visible = true; // its side faces show from the hall
        const m0 = mesh.material as THREE.Material;
        let m = done.get(m0);
        if (!m) {
            m = m0.clone();
            m.onBeforeCompile = m0.onBeforeCompile; m.customProgramCacheKey = m0.customProgramCacheKey; // clone() drops the baked shader patch
            m.clippingPlanes = [...(m0.clippingPlanes ?? []), front, ...(part === 'module-ext' ? [back] : [])];
            m.userData.lookShared = false; // per room: disposed with it
            done.set(m0, m);
        }
        mesh.material = m;
    });
}

/** The open hall of a large floor, room-local (x right, z toward the door, floor at y = 0). */
export function buildFloorHall(room: Pick<RoomEntity, 'width' | 'depth' | 'floor'>): THREE.Group {
    const g = new THREE.Group(); g.name = 'omo-floor-hall'; g.userData.part = 'floor-hall';
    const W = room.width, D = room.depth, H = HALL_HEIGHT, mw = MODULE_WIDTH / 2;
    const put = (size: [number, number, number], at: [number, number, number], name: Parameters<typeof slab>[3], part: string, shadows = false): THREE.Mesh => {
        const m = slab(g, size, at, name, shadows); m.userData.part = part; m.raycast = (): void => undefined; return m;
    };
    put([W, 0.04, D], [0, -0.025, 0], 'floor.herringbone', 'hall-floor').receiveShadow = true;
    put([W + 0.3, 0.1, D + 0.3], [0, H + 0.05, 0], 'ceiling', 'ceiling');
    // Glass runs: [x0, x1] along x at z, or [z0, z1] along z at x.
    const glassX = (x0: number, x1: number, z: number): void => {
        const len = x1 - x0; if (len < 0.2) return;
        put([len, H - PLINTH, GLASS_T], [(x0 + x1) / 2, PLINTH + (H - PLINTH) / 2, z], 'glass.kit.tint', 'hall-glass').renderOrder = 20;
        put([len, PLINTH, 0.12], [(x0 + x1) / 2, PLINTH / 2, z], 'stone.dark', 'hall-plinth');
        for (let i = 0, n = Math.max(1, Math.round(len / PITCH)); i <= n; i++) put([MULLION, H, MULLION], [x0 + (len * i) / n, H / 2, z], 'metal.bronze', 'hall-mullion');
    };
    const glassZ = (z0: number, z1: number, x: number): void => {
        const len = z1 - z0; if (len < 0.2) return;
        put([GLASS_T, H - PLINTH, len], [x, PLINTH + (H - PLINTH) / 2, (z0 + z1) / 2], 'glass.kit.tint', 'hall-glass').renderOrder = 20;
        put([0.12, PLINTH, len], [x, PLINTH / 2, (z0 + z1) / 2], 'stone.dark', 'hall-plinth');
        for (let i = 0, n = Math.max(1, Math.round(len / PITCH)); i <= n; i++) put([MULLION, H, MULLION], [x, H / 2, z0 + (len * i) / n], 'metal.bronze', 'hall-mullion');
    };
    const bz = -D / 2 + 0.06, fz = D / 2;
    glassX(-W / 2, -mw - 0.1, bz); glassX(mw + 0.1, W / 2, bz);
    glassZ(-D / 2, fz - 0.1, -W / 2 + 0.06); glassZ(-D / 2, fz - 0.1, W / 2 - 0.06);
    // Front wall: plaster either side of the doorway, a lintel over it, a bronze frame round it.
    const dw = ROOM_DOOR_WIDTH / 2, side = W / 2 - dw;
    put([side, H, 0.2], [-(dw + side / 2), H / 2, fz], 'wall', 'hall-wall', true);
    put([side, H, 0.2], [dw + side / 2, H / 2, fz], 'wall', 'hall-wall', true);
    put([ROOM_DOOR_WIDTH, H - ROOM_LINTEL_BOTTOM, 0.2], [0, (H + ROOM_LINTEL_BOTTOM) / 2, fz], 'wall', 'hall-wall', true);
    for (const s of [-1, 1]) put([0.06, ROOM_LINTEL_BOTTOM, 0.24], [s * (dw + 0.03), ROOM_LINTEL_BOTTOM / 2, fz], 'metal.bronze', 'hall-door');
    put([ROOM_DOOR_WIDTH + 0.12, 0.06, 0.24], [0, ROOM_LINTEL_BOTTOM + 0.03, fz], 'metal.bronze', 'hall-door');
    // Warm cove strips along the two long glass walls and the front wall (read as the module's cove light).
    for (const s of [-1, 1]) put([0.06, 0.03, D - 0.6], [s * (W / 2 - 0.35), H - 0.02, 0], 'emissive.cove', 'hall-cove');
    put([W - 0.8, 0.03, 0.06], [0, H - 0.02, fz - 0.35], 'emissive.cove', 'hall-cove');
    return g;
}
