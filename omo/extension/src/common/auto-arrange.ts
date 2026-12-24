/**
 * space:arrange B — one-click AUTO-ARRANGE for a world: clear walkways, tidy desk rows, screens on walls,
 * decor to the corners and edges. Pure (no DOM, no THREE): the result is a list of WorldOps that
 * `applyWorldOps` validates, so the world store applies it as ONE undo step.
 *
 * Rules
 *   (a) locked stations and `pinned` ids never move (they are fixed obstacles the layout works round);
 *   (b) every blocking footprint (the same rectangles walking collision uses, space-footprints.ts) keeps
 *       `walkway` metres (default 1.4) from every other one, and is either flush against a wall or
 *       `walkway` away from it. Footprints wholly off the walkable floor (in the strip behind a wall line)
 *       only need not to touch;
 *   (c) nothing within 2 m of the spawn point, and nothing in a doorway's clear zone (1.6 m wide, 2.5 m deep,
 *       on both sides of every room doorway);
 *   (d) desks in rows facing the wall that holds the screens; screens on walls; decor to corners, then edges;
 *   (e) when things do not fit, the floor grows (shellToFit) or the room grows (reshape) instead of squeezing;
 *   (f) a style-kit world (activeKit) keeps its shell size and anchors: other things move to free spots, and so do
 *       the kit's movable baked furniture groups and plants (auto-arrange-kit.ts);
 *   (g) idempotent: arranging an arranged world returns no ops.
 */
import type { Rect, RoomEntity, Transform, WallSide, WorldEntity, WorldOp, WorldShell, WorldSpec } from './world-model';
import { applyWorldOps, floorAt, roomRect, rooms, shellToFit, ROOM_MAX, SHELL_MAX } from './world-model';
import { activeKit, kitBlocksFor, kitDeskIndex, kitGroupOf, onKitWebWall, StyleKit } from './world-style-kits';
import { arrangeKitGroups, newKitBudget, type KitBudget } from './auto-arrange-kit'; // arrange-kit-furniture: rule (f) moves the kit's own furniture too
import { walkScore, WalkScore } from './space-walk';
import {
    allRoomWalls, blockRect, doorways, entityLocalRect, FloorPoint, plazaHome, pointRectDistance, rectGap,
    rectsOverlap, rotatedAabb, toWorldPoint, useSpotAt, walkRect
} from './space-footprints';

export interface ArrangeOptions {
    /** Ids the user placed by hand: never moved. */
    pinned?: ReadonlySet<string>;
    /** Minimum clear walkway (metres) between blocking footprints, and between a footprint and a wall. */
    walkway?: number;
}
export type ArrangeResult = { ok: true; world: WorldSpec; ops: WorldOp[]; summary: string } | { ok: false; error: string };

export const DEFAULT_WALKWAY = 1.4;
/** Most ops the room server takes in one change (server/src/world-guard.cjs MAX_OPS). */
export const SHARED_MAX_OPS = 64;
/** Why an arrange cannot be sent to a shared room as one change, or undefined when it can. */
export function sharedRoomRefusal(ops: readonly WorldOp[], shared: boolean): string | undefined {
    return shared && ops.length > SHARED_MAX_OPS ? `This arrange needs ${ops.length} changes, and a shared room takes at most ${SHARED_MAX_OPS} at once. Nothing was changed. Arrange the world before you share it, or pin parts of it and arrange the rest.` : undefined;
}
export const SPAWN_CLEAR = 2;
export const DOOR_ZONE_WIDTH = 1.6;
export const DOOR_ZONE_DEPTH = 2.5;
/** A footprint this close to a wall line counts as standing against the wall. */
const FLUSH = 0.05;
/** Where a person stands to use a desk or screen stays this clear of every footprint. */
const USE_CLEAR = 0.5;
/** Footprints off the walkable floor only need this much air between them. */
const OFF_GAP = 0.1;
const DESK = { halfX: 1.8, front: 1.1, back: 0.98 };
const STEP = 0.25;
/** Free-movement sample pairs when ranking candidate layouts (the full 200 only matter for reporting). */
const RANK_PAIRS = 80;
const DEBUG = typeof process !== 'undefined' && !!process.env?.OMO_ARRANGE_DEBUG;

const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const normA = (a: number): number => { let r = a; while (r > Math.PI + 1e-9) r -= 2 * Math.PI; while (r <= -Math.PI + 1e-9) r += 2 * Math.PI; return Math.abs(r) < 1e-12 ? 0 : r; };
const sameT = (a: Transform, b: Transform): boolean => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.z - b.z) < 1e-6 && Math.abs(normA(a.rotation) - normA(b.rotation)) < 1e-6;
const isScreen = (e: WorldEntity): boolean => e.kind === 'web-wall' || e.kind === 'monitor-wall';
const isSideScreen = (e: WorldEntity): boolean => e.kind === 'mirror' || e.kind === 'review-screen';
/** Same column count rule as the onboarding planner (onboarding-planner.ts deskColumns). */
const deskColumns = (n: number): number => n <= 0 ? 0 : n <= 2 ? n : n <= 4 ? 2 : n <= 9 ? 3 : n <= 20 ? 4 : 6;

/** A thing already standing: its blocked rectangle, whether it is off the walkable floor, and its use spot. */
interface Placed { id: string; rect: Rect; off: boolean; use?: FloorPoint }
/** The rules of one area (a classic shell, a room's inside, or the open ground round rooms). */
interface Ctx {
    /** Walkable floor (world). */
    interior: Rect;
    /** Footprints must stay inside this (world). */
    bounds: Rect;
    fixed: Placed[];
    spawn?: FloorPoint;
    zones: Rect[];
    wk: number;
}
/** Local layout frame of an area: local -z is the screen wall ("back"), x runs left to right along it. */
interface Frame { cx: number; cz: number; rot: number; L: Rect; face: Rect }
interface LocalSpot { lx: number; lz: number; lr: number }

function atFrame(f: Frame, s: LocalSpot): Transform {
    const p = toWorldPoint(f.cx, f.cz, f.rot, s.lx, s.lz);
    return { x: r3(p.x), z: r3(p.z), rotation: normA(f.rot + s.lr) };
}
function frameRect(f: Frame, r: Rect): Rect {
    return rotatedAabb(f.cx, f.cz, f.rot, { left: r.minX, right: r.maxX, front: r.minZ, back: r.maxZ });
}
function offFloor(rect: Rect, floor: Rect): boolean {
    return rect.maxX <= floor.minX + 1e-6 || rect.minX >= floor.maxX - 1e-6 || rect.maxZ <= floor.minZ + 1e-6 || rect.minZ >= floor.maxZ - 1e-6;
}
function placedOf(e: WorldEntity, t: Transform, floor: Rect): Placed | undefined {
    const rect = blockRect(e, t);
    return rect ? { id: e.id, rect, off: offFloor(rect, floor), use: useSpotAt(e, t) } : undefined;
}

/** Does `e` at `t` keep every rule against what already stands? Returns its Placed (or a stub for walk-over things). */
function fits(ctx: Ctx, placed: readonly Placed[], e: WorldEntity, t: Transform): Placed | undefined {
    const p = placedOf(e, t, ctx.interior);
    const use = useSpotAt(e, t);
    const others = [...ctx.fixed, ...placed];
    if (use) {
        const I = ctx.interior;
        if (use.x < I.minX || use.x > I.maxX || use.z < I.minZ || use.z > I.maxZ) return undefined;
        if (others.some(o => pointRectDistance(use, o.rect) < USE_CLEAR)) return undefined;
    }
    if (!p) return { id: e.id, rect: { minX: t.x, maxX: t.x, minZ: t.z, maxZ: t.z }, off: true, use };
    const r = p.rect, B = ctx.bounds, I = ctx.interior;
    if (r.minX < B.minX - FLUSH || r.maxX > B.maxX + FLUSH || r.minZ < B.minZ - FLUSH || r.maxZ > B.maxZ + FLUSH) return undefined;
    if (!p.off) {
        // Against a wall, or a full walkway away from it: never a narrow slot along a wall.
        for (const gap of [r.minX - I.minX, I.maxX - r.maxX, r.minZ - I.minZ, I.maxZ - r.maxZ]) if (gap > FLUSH + 1e-6 && gap < ctx.wk - 1e-6) return undefined;
    }
    for (const o of others) {
        const g = rectGap(r, o.rect);
        if (g < (p.off || o.off ? OFF_GAP : ctx.wk) - 1e-6) return undefined;
        if (o.use && pointRectDistance(o.use, r) < USE_CLEAR) return undefined;
    }
    if (ctx.spawn && pointRectDistance(ctx.spawn, r) < SPAWN_CLEAR) return undefined;
    if (ctx.zones.some(z => rectsOverlap(r, z))) return undefined;
    return p;
}

/** Spots along one wall of a frame, ordered from the two ends inwards (corners first). */
function wallSpots(f: Frame, side: WallSide, halfLen: number, offset: number): Array<LocalSpot & { d: number }> {
    const along = side === 'back' || side === 'front';
    const lo = (along ? f.face.minX : f.face.minZ) + halfLen + FLUSH, hi = (along ? f.face.maxX : f.face.maxZ) - halfLen - FLUSH;
    if (hi < lo) return [];
    const out: Array<LocalSpot & { d: number }> = [];
    const n = Math.floor((hi - lo) / STEP + 1e-9);
    const spot = (v: number): LocalSpot => side === 'back' ? { lx: v, lz: f.face.minZ + offset, lr: 0 }
        : side === 'front' ? { lx: v, lz: f.face.maxZ - offset, lr: Math.PI }
            : side === 'left' ? { lx: f.face.minX + offset, lz: v, lr: Math.PI / 2 } : { lx: f.face.maxX - offset, lz: v, lr: -Math.PI / 2 };
    for (let i = 0; i <= n; i++) {
        const v = lo + i * STEP, d = Math.min(v - lo, hi - v);
        out.push({ ...spot(r3(v)), d });
    }
    return out;
}
/** How far from the wall face a screen's centre stands: the classic 0.88 m, or just inside a room's walking line. */
function screenOffset(f: Frame, side: WallSide): number {
    const inset = side === 'back' ? f.L.minZ - f.face.minZ : side === 'front' ? f.face.maxZ - f.L.maxZ : side === 'left' ? f.L.minX - f.face.minX : f.face.maxX - f.L.maxX;
    return Math.min(0.88, inset + 0.25);
}
const halfLenOf = (e: WorldEntity): number => { const r = entityLocalRect(e); return r ? Math.max(-r.left, r.right) : 0.3; };
const halfDepthOf = (e: WorldEntity): number => { const r = entityLocalRect(e); return r ? -r.front : 0.3; };

interface AreaResult { moves: Map<string, Transform>; failed: WorldEntity[]; placed: Placed[] }

/**
 * Lay out the movable things of one area. `keepFirst`: try the current spot first (kit worlds and open ground:
 * fewest moves). Fixed things are already in ctx.fixed.
 */
interface LayoutOpts { keepFirst: boolean; extraSpots?: (e: WorldEntity) => Transform[]; cols?: number; extra?: number; /** extra clear width (m) down the middle, the spawn's straight line to the screens */ aisle?: number }
function layoutArea(f: Frame, ctx: Ctx, movable: readonly WorldEntity[], opts: LayoutOpts): AreaResult {
    const moves = new Map<string, Transform>(), failed: WorldEntity[] = [], placed: Placed[] = [];
    const tryAt = (e: WorldEntity, candidates: Iterable<Transform>): boolean => {
        if (opts.keepFirst) { const p = fits(ctx, placed, e, e.transform); if (p) { placed.push(p); moves.set(e.id, e.transform); return true; } }
        for (const t of opts.extraSpots?.(e) ?? []) { const p = fits(ctx, placed, e, t); if (p) { placed.push(p); moves.set(e.id, t); return true; } }
        for (const t of candidates) { const p = fits(ctx, placed, e, t); if (p) { placed.push(p); moves.set(e.id, t); return true; } }
        failed.push(e); return false;
    };
    const screens = movable.filter(isScreen), desks = movable.filter(e => e.kind === 'station');
    const sides = movable.filter(isSideScreen), decor = movable.filter(e => !isScreen(e) && e.kind !== 'station' && !isSideScreen(e));
    const sideWalls: WallSide[] = ['left', 'right'];
    // 1) Screens: packed along the back wall, centred; the rest on the side walls from the back.
    const backZ = f.face.minZ + screenOffset(f, 'back');
    const backOff = backZ + 0.3 <= f.L.minZ + 1e-6;
    const gap = backOff ? 0.4 : ctx.wk;
    const room = backOff ? f.face.maxX - f.face.minX - 0.2 : f.L.maxX - f.L.minX - 2 * ctx.wk;
    const onBack: WorldEntity[] = []; let used = 0;
    for (const s of screens) { const w = halfLenOf(s) * 2; const next = used + (onBack.length ? gap : 0) + w; if (next > room + 1e-6) break; onBack.push(s); used = next; }
    let x = -used / 2;
    for (const s of screens) {
        const w = halfLenOf(s) * 2;
        const packed: Transform[] = [];
        if (onBack.includes(s)) { packed.push(atFrame(f, { lx: r3(x + w / 2), lz: backZ, lr: 0 })); x += w + gap; }
        const along = function* (): Generator<Transform> {
            yield* packed;
            for (const side of sideWalls) for (const sp of wallSpots(f, side, w / 2, screenOffset(f, side))) yield atFrame(f, sp);
            for (const sp of wallSpots(f, 'back', w / 2, screenOffset(f, 'back'))) yield atFrame(f, sp);
        };
        tryAt(s, along());
    }
    // 2) Desks: rows facing the back wall, centred, a walkway between every desk; the first row a walkway in front of the screens.
    const front0 = onBack.length ? Math.max(f.L.minZ + ctx.wk, backZ + 0.3 + ctx.wk) : f.L.minZ;
    const extra = opts.extra ?? 0;
    const pitchX = DESK.halfX * 2 + ctx.wk + extra, pitchZ = DESK.front + DESK.back + ctx.wk + extra;
    const sideBand = sides.length ? 0.8 : 0;
    const usable = f.L.maxX - f.L.minX - 2 * (ctx.wk + sideBand);
    const maxCols = Math.max(0, Math.floor((usable + ctx.wk + extra - (opts.aisle ?? 0)) / pitchX + 1e-9));
    if (desks.length) {
        const cols = Math.min(opts.cols ?? deskColumns(desks.length), maxCols);
        // Desks keep their order: back row first, then left to right as the user sees them from the spawn (frame-local).
        const local = (e: WorldEntity): { lx: number; lz: number } => { const dx = e.transform.x - f.cx, dz = e.transform.z - f.cz, c = Math.cos(f.rot), sn = Math.sin(f.rot); return { lx: c * dx - sn * dz, lz: sn * dx + c * dz }; };
        let queue: WorldEntity[] = [...desks].sort((a, b) => { const la = local(a), lb = local(b); return Math.abs(la.lz - lb.lz) > 1.5 ? la.lz - lb.lz : la.lx - lb.lx; });
        for (let row = 0; queue.length && cols > 0 && row < 60; row++) {
            const z = front0 + DESK.front + row * pitchZ;
            if (z + DESK.back > f.L.maxZ) break;
            const k = Math.min(cols, queue.length);
            const rest: WorldEntity[] = [];
            const aisle = opts.aisle ?? 0, nl = Math.ceil(k / 2);
            const xs = aisle > 0 && k > 1
                ? Array.from({ length: k }, (_, c) => c < nl ? -(aisle / 2 + DESK.halfX + ctx.wk / 2 + (nl - 1 - c) * pitchX) : aisle / 2 + DESK.halfX + ctx.wk / 2 + (c - nl) * pitchX)
                : Array.from({ length: k }, (_, c) => (c - (k - 1) / 2) * pitchX);
            const slots = xs.map(lx => atFrame(f, { lx: r3(lx), lz: r3(z), lr: 0 }));
            let si = 0;
            for (const d of queue) {
                let ok = false;
                while (si < slots.length && !ok) { const p = fits(ctx, placed, d, slots[si]); if (p) { placed.push(p); moves.set(d.id, slots[si]); ok = true; } si++; }
                if (!ok) rest.push(d);
            }
            queue = rest;
        }
        for (const d of queue) {
            // No grid slot: the current spot if it keeps the rules, else nothing (the caller grows the area).
            if (opts.keepFirst) { const p = fits(ctx, placed, d, d.transform); if (p) { placed.push(p); moves.set(d.id, d.transform); continue; } }
            failed.push(d);
        }
    }
    // 3) Mirrors and code-review screens: side walls, from the back.
    for (const s of sides) {
        const w = halfLenOf(s);
        const gen = function* (): Generator<Transform> {
            for (const side of sideWalls) for (const sp of wallSpots(f, side, w, screenOffset(f, side))) yield atFrame(f, sp);
            for (const sp of wallSpots(f, 'front', w, screenOffset(f, 'front'))) yield atFrame(f, sp);
        };
        tryAt(s, gen());
    }
    // 4) Decor that blocks: corners first, then along the walls; walk-over decor (rugs, windows) stays put.
    for (const d of decor) {
        if (!entityLocalRect(d)) continue;
        const hl = halfLenOf(d), hd = halfDepthOf(d) + FLUSH;
        const spots = (['back', 'left', 'right', 'front'] as WallSide[]).flatMap((side, wi) => wallSpots(f, side, hl, hd).map(s => ({ ...s, wi })));
        spots.sort((a, b) => a.d - b.d || a.wi - b.wi);
        tryAt(d, spots.map(s => atFrame(f, s)));
    }
    return { moves, failed, placed };
}

/** Classic frame of a whole shell. */
function shellFrame(shell: WorldShell): Frame {
    const w = shell.width / 2, d = shell.depth / 2;
    return { cx: 0, cz: 0, rot: 0, L: walkRect(shell), face: { minX: -w, maxX: w, minZ: -d, maxZ: d } };
}
const shellRect = (shell: WorldShell): Rect => ({ minX: -shell.width / 2, maxX: shell.width / 2, minZ: -shell.depth / 2, maxZ: shell.depth / 2 });
/** The classic spawn spot (worldHome before freeSpawn; arrange keeps it clear so freeSpawn returns it unchanged). */
const classicSpawn = (shell: WorldShell): FloorPoint => ({ x: 0, z: Math.min(4.1, shell.depth / 2 - 0.9) });

/** Door clear zones (inside and outside) of a room, world rects. */
function doorZones(room: RoomEntity, which: 'in' | 'out' | 'both'): Rect[] {
    const out: Rect[] = [];
    for (const d of doorways([room])) {
        const px = -d.nz, pz = d.nx, hw = DOOR_ZONE_WIDTH / 2;
        for (const sign of which === 'both' ? [-1, 1] : which === 'in' ? [-1] : [1]) {
            const ex = d.x + d.nx * DOOR_ZONE_DEPTH * sign, ez = d.z + d.nz * DOOR_ZONE_DEPTH * sign;
            const xs = [d.x + px * hw, d.x - px * hw, ex + px * hw, ex - px * hw], zs = [d.z + pz * hw, d.z - pz * hw, ez + pz * hw, ez - pz * hw];
            out.push({ minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) });
        }
    }
    return out;
}
/** The room-local side holding the screens: the back wall unless it has a doorway. */
function screenSide(room: RoomEntity): WallSide {
    const doors = new Set(room.doors ?? ['front']);
    return (['back', 'left', 'right', 'front'] as WallSide[]).find(s => !doors.has(s)) ?? 'back';
}
/** Quarter turns that bring room-local side `s` to the frame's back. */
const SIDE_TURN: Record<WallSide, number> = { back: 0, left: Math.PI / 2, right: -Math.PI / 2, front: Math.PI };
function roomFrame(room: RoomEntity, width: number, depth: number, side: WallSide, at?: { x: number; z: number }): Frame {
    const turn = SIDE_TURN[side], odd = side === 'left' || side === 'right';
    const hw = (odd ? depth : width) / 2 - 0.1, hd = (odd ? width : depth) / 2 - 0.1, c = 0.25; // inner wall face; walking keeps 0.25 m off it
    return { cx: at?.x ?? room.transform.x, cz: at?.z ?? room.transform.z, rot: room.transform.rotation + turn, face: { minX: -hw, maxX: hw, minZ: -hd, maxZ: hd }, L: { minX: -hw + c, maxX: hw - c, minZ: -hd + c, maxZ: hd - c } };
}

function opsSummary(ops: readonly WorldOp[], before: WorldSpec, after: WorldSpec, left: readonly string[], wk: number): string {
    const moved = ops.filter(o => o.op === 'move' || o.op === 'add').length; // arrange-kit-furniture: a kit group leaving home is an add
    if (!ops.length) return left.length ? `Nothing to move. ${left.length} thing${left.length === 1 ? '' : 's'} could not be cleared: ${left.join(', ')}.` : 'Already tidy: every walkway is clear.';
    const parts = [`Moved ${moved} thing${moved === 1 ? '' : 's'}`];
    if (after.shell.width !== before.shell.width || after.shell.depth !== before.shell.depth) parts.push(`grew the floor to ${after.shell.width} x ${after.shell.depth} m`);
    const reshaped = ops.filter(o => o.op === 'reshape').length;
    if (reshaped) parts.push(`resized ${reshaped} room${reshaped === 1 ? '' : 's'}`);
    let s = `${parts.join(', ')}. Walkways at least ${wk} m.`;
    if (left.length) s += ` Left in place (no free spot): ${left.join(', ')}.`;
    return s;
}

/** One pass of the planner: the arranged world (validated), or an error. */
function arrangeOnce(world: WorldSpec, isFixed: (e: WorldEntity) => boolean, wk: number, pinned: ReadonlySet<string> = new Set(), kitBudget: KitBudget = newKitBudget()): { world: WorldSpec; left: string[] } | { error: string } {
    const kit = activeKit(world);
    const before = walkScore(world, RANK_PAIRS);
    let plan: Plan;
    if (kit) plan = arrangeKit(world, kit, isFixed, wk);
    else if (rooms(world).length) plan = arrangeRooms(world, isFixed, wk, before);
    else plan = arrangeShell(world, isFixed, wk, before.stuck);
    if ('error' in plan) return plan;
    let next = movedWorld(world, plan.shell, plan.moves, plan.reshapes);
    if (kit && kitBudget.left > 0) { // arrange-kit-furniture (f): then the kit's furniture groups, round what now stands (one time budget per arrange)
        const pinnedIds = new Set([...pinned, ...world.entities.filter(isFixed).map(e => e.id)]); // a pinned kit group may have no entity yet (still home)
        const g = arrangeKitGroups(next, kit, pinnedIds, kitBudget);
        if (g.moves.size || g.adds.length) next = { ...next, entities: [...next.entities.map(e => g.moves.has(e.id) ? { ...e, transform: { ...g.moves.get(e.id)! } } as WorldEntity : e), ...g.adds] };
        plan.left.push(...g.left);
    }
    const ops = diffOps(world, next, isFixed);
    if (!ops.length) return { world, left: plan.left };
    const applied = applyWorldOps(world, ops);
    return applied.ok ? { world: { ...applied.world, revision: world.revision }, left: plan.left } : { error: `Auto-arrange made an invalid change: ${applied.error}` };
}

/** Ops that turn `from` into `to` (shell size, room shapes, moves). Fixed things are never touched. */
function diffOps(from: WorldSpec, to: WorldSpec, isFixed: (e: WorldEntity) => boolean): WorldOp[] {
    const ops: WorldOp[] = [];
    if (to.shell.width !== from.shell.width || to.shell.depth !== from.shell.depth) ops.push({ op: 'shell', shell: { width: to.shell.width, depth: to.shell.depth } });
    for (const e of from.entities) {
        if (isFixed(e)) continue;
        const n = to.entities.find(x => x.id === e.id); if (!n) continue;
        if (e.kind === 'room' && n.kind === 'room') {
            const doorsChanged = JSON.stringify(n.doors ?? ['front']) !== JSON.stringify(e.doors ?? ['front']);
            if (n.width !== e.width || n.depth !== e.depth || doorsChanged) ops.push({ op: 'reshape', id: e.id, width: n.width, depth: n.depth, ...(doorsChanged ? { doors: [...(n.doors ?? ['front'])] } : {}) });
        }
        if (!sameT(n.transform, e.transform)) ops.push({ op: 'move', id: e.id, transform: { ...n.transform } });
    }
    // arrange-kit-furniture: a kit group leaving home for the first time is added (undo removes it: back at home).
    for (const n of to.entities) if (kitGroupOf(n) && !from.entities.some(e => e.id === n.id)) ops.push({ op: 'add', entity: JSON.parse(JSON.stringify(n)) });
    return ops;
}

/** One-click auto-arrange. See the file header for the rules. */
export function autoArrange(world: WorldSpec, opts: ArrangeOptions = {}): ArrangeResult {
    const wk = opts.walkway ?? DEFAULT_WALKWAY;
    if (!(wk >= 0 && wk <= 5)) return { ok: false, error: 'The walkway must be between 0 and 5 m.' };
    const pinned = opts.pinned ?? new Set<string>();
    const isFixed = (e: WorldEntity): boolean => pinned.has(e.id) || (e.kind === 'station' && e.station.locked);
    // Arrange until nothing changes (at most 4 passes), so arranging an arranged world is a no-op (rule g).
    // HQ floors (each its own floor far from the HQ, a baked module with fixed anchors) are not part of the ground being
    // arranged: the floor rooms and everything standing on them are left out, so nothing moves on or off a floor.
    const onFloor = (e: WorldEntity): boolean => (e.kind === 'room' && e.floor === true) || (e.kind !== 'room' && !!floorAt(world, e.transform));
    const ground: WorldSpec = world.entities.some(onFloor) ? { ...world, entities: world.entities.filter(e => !onFloor(e)) } : world;
    let cur = ground, left: string[] = [];
    const kitBudget = newKitBudget(); // arrange-kit-furniture: one work budget for every pass
    for (let pass = 0; pass < 4; pass++) {
        const r = arrangeOnce(cur, isFixed, wk, pinned, kitBudget);
        if ('error' in r) { if (pass === 0) return { ok: false, error: r.error }; break; }
        left = r.left;
        if (r.world === cur) break;
        cur = r.world;
    }
    // arrange-kit-furniture: in a kit world the result must walk better than what we started from, else nothing moves
    // (arranging an arranged world must not trade a spot for a worse one; scored on the official sample).
    if (cur !== ground && activeKit(ground)) {
        const was = walkScore(ground, RANK_PAIRS), now = walkScore(cur, RANK_PAIRS);
        if (now.unreached > was.unreached || now.stuck > was.stuck || now.freedom < was.freedom + 0.005) cur = ground;
    }
    const ops = diffOps(ground, cur, isFixed);
    const applied = ops.length ? applyWorldOps(world, ops) : { ok: true as const, world };
    if (!applied.ok) return { ok: false, error: `Auto-arrange made an invalid change: ${applied.error}` };
    return { ok: true, world: applied.world, ops, summary: opsSummary(ops, world, applied.world, left, wk) };
}

type Plan = { shell: WorldShell; moves: Map<string, Transform>; reshapes: Map<string, { width: number; depth: number; doors?: WallSide[] }>; left: string[] } | { error: string };

/** Free-movement target: the share of random straight walks that never get stuck (space-metrics freedom). */
export const FREEDOM_TARGET = 0.86;
interface Scored { shell: WorldShell; moves: Map<string, Transform>; score: WalkScore }
/** Better = everything reachable, then no more stuck points than before, then the free-movement target on the smallest floor. */
function better(a: Scored, b: Scored | undefined, stuckBefore: number): boolean {
    if (!b) return true;
    const key = (c: Scored): number[] => {
        const pass = c.score.unreached === 0 && c.score.stuck <= stuckBefore && c.score.freedom >= FREEDOM_TARGET;
        return [c.score.unreached, c.score.stuck <= stuckBefore ? 0 : 1, pass ? 0 : 1, pass ? c.shell.width * c.shell.depth : -c.score.freedom, -c.score.freedom, c.score.stuck];
    };
    const ka = key(a), kb = key(b);
    for (let i = 0; i < ka.length; i++) if (Math.abs(ka[i] - kb[i]) > 1e-9) return ka[i] < kb[i];
    return false;
}

/** A walled (or open, room-less) shell: tidy rows, growing the shell until everything fits; the best of a few spacings. */
function arrangeShell(world: WorldSpec, isFixed: (e: WorldEntity) => boolean, wk: number, stuckBefore: number): Plan {
    const fixedEntities = world.entities.filter(isFixed);
    const movable = world.entities.filter(e => !isFixed(e) && e.kind !== 'room' && !!entityLocalRect(e));
    const nDesks = movable.filter(e => e.kind === 'station').length;
    const colOptions = [...new Set([deskColumns(nDesks), ...[1, 2, 3, 4, 5, 6].filter(c => c <= nDesks)])].filter(c => c > 0);
    if (!colOptions.length) colOptions.push(1);
    let best: Scored | undefined;
    for (const aisle of [0, 1.6, 3]) for (const extra of [0, 0.6, 1.2, 2, 3]) for (const cols of colOptions) {
        if (aisle && cols < 2) continue;
        const rows = nDesks ? Math.ceil(nDesks / cols) : 0;
        const screensW = movable.filter(isScreen).reduce((s, e) => s + halfLenOf(e) * 2 + 0.4, 0);
        const sideBand = movable.some(isSideScreen) ? 0.8 : 0;
        const needW = Math.max(nDesks ? cols * 3.6 + (cols - 1) * (wk + extra) + aisle + 2 * wk + 2 * sideBand + 1 : 0, screensW + 1);
        const inner = rows ? (movable.some(isScreen) ? 1.38 : 0) + rows * 2.08 + (rows - 1) * (wk + extra) + wk : 0;
        const needD = rows ? Math.max(inner + 4.1, 2 * (inner - 0.9)) : 0;
        let shell: WorldShell = { ...world.shell };
        const grow = (w: number, d: number): boolean => {
            const fit = shellToFit(shell, { x: w / 2, z: d / 2 }, 0);
            if (!fit) return true;
            if (fit.capped) return false;
            shell = { ...shell, width: fit.width + (fit.width % 2), depth: fit.depth + (fit.depth % 2) };
            return shell.width <= SHELL_MAX && shell.depth <= SHELL_MAX;
        };
        if (!grow(needW, needD)) continue;
        for (let attempt = 0; attempt < 40; attempt++) {
            const f = shellFrame(shell), interior = walkRect(shell);
            const fixed = fixedEntities.map(e => placedOf(e, e.transform, interior)).filter((p): p is Placed => !!p);
            const ctx: Ctx = { interior, bounds: shellRect(shell), fixed, spawn: classicSpawn(shell), zones: [], wk };
            const res = layoutArea(f, ctx, movable, { keepFirst: false, cols, extra, aisle });
            if (!res.failed.length) {
                const next = movedWorld(world, shell, res.moves);
                const cand: Scored = { shell, moves: res.moves, score: walkScore(next, RANK_PAIRS) };
                if (better(cand, best, stuckBefore)) best = cand;
                break;
            }
            const ok = attempt % 2 === 0 ? grow(shell.width, shell.depth + 2) : grow(shell.width + 2, shell.depth);
            if (!ok) break;
        }
    }
    if (!best) return { error: 'Not everything fits with clear walkways, even in the largest world.' };
    return { shell: best.shell, moves: best.moves, reshapes: new Map(), left: [] };
}

/** The world with `moves` applied and the shell resized (no validation: only for scoring). */
function movedWorld(world: WorldSpec, shell: WorldShell, moves: ReadonlyMap<string, Transform>, reshapes?: ReadonlyMap<string, { width: number; depth: number; doors?: WallSide[] }>): WorldSpec {
    const grown = !world.shell.open && (shell.width !== world.shell.width || shell.depth !== world.shell.depth);
    return {
        ...world, shell: { ...world.shell, width: shell.width, depth: shell.depth },
        entities: world.entities.map(e => {
            const t = moves.get(e.id) ?? (grown ? onGrownWall(e, world.shell, shell) : undefined), shape = e.kind === 'room' ? reshapes?.get(e.id) : undefined;
            return t || shape ? { ...e, ...(shape ?? {}), transform: t ? { ...t } : e.transform } as WorldEntity : e;
        })
    };
}
/**
 * A thing hung on an outer wall (a window, or a screen that did not move) stays on that wall when the floor grows:
 * the same distance from the wall line, moved out with it. Things not within 0.6 m of a wall stay where they are.
 */
function onGrownWall(e: WorldEntity, from: WorldShell, to: WorldShell): Transform | undefined {
    if (e.kind === 'room' || e.kind === 'station') return undefined;
    const t = e.transform, hw = from.width / 2, hd = from.depth / 2, near = 0.6;
    let x = t.x, z = t.z;
    if (Math.abs(t.x + hw) < near) x = r3(t.x - (to.width - from.width) / 2); else if (Math.abs(t.x - hw) < near) x = r3(t.x + (to.width - from.width) / 2);
    if (Math.abs(t.z + hd) < near) z = r3(t.z - (to.depth - from.depth) / 2); else if (Math.abs(t.z - hd) < near) z = r3(t.z + (to.depth - from.depth) / 2);
    return x !== t.x || z !== t.z ? { ...t, x, z } : undefined;
}

/** A style-kit world: the shell and the kit anchors stay; other things stay put when they keep the rules, else go to the free spot that walks best. */
function arrangeKit(world: WorldSpec, kit: StyleKit, isFixed: (e: WorldEntity) => boolean, wk: number): Plan {
    const anchored = (e: WorldEntity): boolean => (e.kind === 'station' && kitDeskIndex(kit, e.transform) >= 0) || (e.kind === 'web-wall' && onKitWebWall(kit, e.transform));
    const interior = walkRect(world.shell), f = shellFrame(world.shell);
    const fixedEntities = world.entities.filter(e => isFixed(e) || anchored(e) || !!kitGroupOf(e)); // arrange-kit-furniture: groups move in auto-arrange-kit.ts
    const kitBlocks: Placed[] = kitBlocksFor(kit, world).map((b, i) => { const rect = { minX: b.x - b.hx, maxX: b.x + b.hx, minZ: b.z - b.hz, maxZ: b.z + b.hz }; return { id: `kit-${i}`, rect, off: offFloor(rect, interior) }; });
    const fixed = [...fixedEntities.map(e => placedOf(e, e.transform, interior)).filter((p): p is Placed => !!p), ...kitBlocks];
    const movable = world.entities.filter(e => !fixedEntities.includes(e) && !!entityLocalRect(e));
    const ctx: Ctx = { interior, bounds: shellRect(world.shell), fixed, spawn: { x: kit.spawn.x, z: kit.spawn.z }, zones: [], wk };
    const candidates = (e: WorldEntity): Transform[] => {
        const out: Transform[] = [];
        if (e.kind === 'decor') out.push(...kit.decorSlots.map(sl => ({ x: sl.x, z: sl.z, rotation: 0 })));
        const hl = halfLenOf(e), off = e.kind === 'decor' ? halfDepthOf(e) + FLUSH : undefined;
        const spots = (['back', 'left', 'right', 'front'] as WallSide[]).flatMap((side, wi) => wallSpots(f, side, hl, off ?? screenOffset(f, side)).map(sp => ({ ...sp, wi })));
        spots.sort((a, b) => a.d - b.d || a.wi - b.wi);
        out.push(...spots.map(sp => atFrame(f, sp)));
        if (e.kind === 'station') for (let z = interior.minZ + DESK.front; z <= interior.maxZ - DESK.back; z += 0.5) for (let x = interior.minX + DESK.halfX; x <= interior.maxX - DESK.halfX; x += 0.5) out.push({ x: r3(x), z: r3(z), rotation: 0 });
        return out;
    };
    const moves = new Map<string, Transform>(), placed: Placed[] = [], left: string[] = [];
    let cur = world;
    // The kit's own decor slots are free floor its designer chose: decor on one stays when it overlaps nothing.
    const onSlot = (e: WorldEntity, t: Transform): Placed | undefined => {
        if (e.kind !== 'decor' || !kit.decorSlots.some(sl => Math.abs(sl.x - t.x) < 0.05 && Math.abs(sl.z - t.z) < 0.05)) return undefined;
        const p = placedOf(e, t, interior); if (!p) return undefined;
        if ([...fixed, ...placed].some(o => rectGap(p.rect, o.rect) < OFF_GAP || (o.use && pointRectDistance(o.use, p.rect) < USE_CLEAR))) return undefined;
        return pointRectDistance(ctx.spawn!, p.rect) < SPAWN_CLEAR ? undefined : p;
    };
    for (const e of movable) {
        const here = fits(ctx, placed, e, e.transform) ?? onSlot(e, e.transform);
        if (DEBUG) console.log('kit', e.id, here ? 'stays' : 'moves');
        if (here) { placed.push(here); moves.set(e.id, e.transform); continue; }
        // Up to 48 spots that keep the rules; keep the one with the freest walking.
        let best: { t: Transform; p: Placed; score: WalkScore } | undefined;
        let tried = 0;
        for (const t of candidates(e)) {
            const p = fits(ctx, placed, e, t) ?? onSlot(e, t); if (!p) continue;
            const score = walkScore(movedWorld(cur, cur.shell, new Map([[e.id, t]])), RANK_PAIRS);
            if (!best || score.unreached < best.score.unreached || (score.unreached === best.score.unreached && (score.stuck < best.score.stuck || (score.stuck === best.score.stuck && score.freedom > best.score.freedom + 1e-9)))) best = { t, p, score };
            if (++tried >= 48) break;
        }
        if (!best) { left.push(e.id); continue; }
        placed.push(best.p); moves.set(e.id, best.t);
        cur = movedWorld(cur, cur.shell, new Map([[e.id, best.t]]));
    }
    return { shell: world.shell, moves, reshapes: new Map(), left };
}

/** Street layout gap between rooms, and the open ground kept round them (as zonedArrangement). */
const STREET_BACK = -3, STREET_FRONT = 7, ROOM_GAP = 4, OPEN_MARGIN = 10;

/** A world with rooms: each room is laid out inside (growing it when needed), then the open ground round them. */
function arrangeRooms(world: WorldSpec, isFixed: (e: WorldEntity) => boolean, wk: number, before: WalkScore): Plan {
    const list = rooms(world);
    const inRoom = (t: Transform): RoomEntity | undefined => list.find(r => { const b = roomRect(r); return t.x > b.minX && t.x < b.maxX && t.z > b.minZ && t.z < b.maxZ; });
    const contents = new Map<string, WorldEntity[]>(list.map(r => [r.id, []]));
    const plaza: WorldEntity[] = [];
    for (const e of world.entities) { if (e.kind === 'room') continue; const r = inRoom(e.transform); if (r) contents.get(r.id)!.push(e); else plaza.push(e); }
    const roomFixed = (r: RoomEntity): boolean => isFixed(r) || contents.get(r.id)!.some(isFixed);
    const anyFixed = list.some(roomFixed);
    // Doorway options: the room's own doors, or (a free room) extra doors on both sides so people can cut through.
    const sameDoors = (r: RoomEntity): WallSide[] => [...(r.doors ?? ['front'])];
    const sideDoors = (r: RoomEntity): WallSide[] => {
        const own = sameDoors(r), screen = screenSide(r);
        return (['front', 'back', 'left', 'right'] as WallSide[]).filter(d => own.includes(d) || ((d === 'left' || d === 'right') && d !== screen && screen !== 'left' && screen !== 'right'));
    };
    let best: (Scored & { reshapes: Map<string, { width: number; depth: number; doors: WallSide[] }>; left: string[] }) | undefined;
    for (const doorRule of [sameDoors, sideDoors]) {
        const interiors = roomInteriors(list, contents, r => roomFixed(r) ? sameDoors(r) : doorRule(r), isFixed, roomFixed, wk);
        if ('error' in interiors) { if (doorRule === sameDoors) return interiors; continue; }
        const shaped = list.map(r => ({ ...r, ...interiors.dims.get(r.id)!, doors: interiors.doors.get(r.id)! }));
        const layouts: Array<{ rooms: RoomEntity[]; shell: WorldShell }> = [];
        const keep = keepLayout(shaped, world.shell, wk);
        if (keep) layouts.push(keep);
        if (!anyFixed) for (const open of [12, 18, 24]) { const row = rowLayout(shaped, world.shell, open); if (row) layouts.push(row); }
        if (!anyFixed && !keep) { const st = streetLayout(shaped); const g = growShellFor(world.shell, st, OPEN_MARGIN); if (g) layouts.push({ rooms: st, shell: g }); }
        for (const lay of layouts) {
            const plan = placeRooms(world, lay.rooms, lay.shell, interiors.local, plaza, isFixed, wk);
            const reshapes = new Map(lay.rooms.map(r => [r.id, { width: r.width, depth: r.depth, doors: [...(r.doors ?? ['front'])] }]));
            const next = movedWorld(world, lay.shell, plan.moves, reshapes);
            const cand = { shell: lay.shell, moves: plan.moves, score: walkScore(next, RANK_PAIRS), reshapes, left: [...interiors.left, ...plan.left] };
            if (DEBUG) console.log('room layout', doorRule === sameDoors ? 'own doors' : 'side doors', lay.shell.width, lay.shell.depth, JSON.stringify(cand.score), cand.left.join(','));
            if (better(cand, best, before.stuck)) best = cand;
        }
    }
    if (!best) return { error: 'Rooms overlap, and a pinned or locked thing keeps a room from moving.' };
    return { shell: best.shell, moves: best.moves, reshapes: best.reshapes, left: best.left };
}

/** Size every room to its contents and lay them out inside (room-local spots, so the room may move after). */
function roomInteriors(list: readonly RoomEntity[], contents: ReadonlyMap<string, WorldEntity[]>, doorsOf: (r: RoomEntity) => WallSide[], isFixed: (e: WorldEntity) => boolean, roomFixed: (r: RoomEntity) => boolean, wk: number):
    { dims: Map<string, { width: number; depth: number }>; doors: Map<string, WallSide[]>; local: Map<string, Map<string, LocalSpot>>; left: string[] } | { error: string } {
    const dims = new Map<string, { width: number; depth: number }>(), doors = new Map<string, WallSide[]>();
    const local = new Map<string, Map<string, LocalSpot>>();
    const left: string[] = [];
    for (const room0 of list) {
        const room: RoomEntity = { ...room0, doors: doorsOf(room0) };
        doors.set(room.id, room.doors!);
        const items = contents.get(room.id)!, side = screenSide(room), odd = side === 'left' || side === 'right';
        const fixedHere = items.filter(isFixed);
        const movable = items.filter(e => !isFixed(e) && !!entityLocalRect(e));
        const desks = movable.filter(e => e.kind === 'station').length, cols = Math.max(1, deskColumns(desks)), rows = desks ? Math.ceil(desks / cols) : 0;
        const sideBand = movable.some(isSideScreen) ? 0.8 : 0;
        const fw0 = Math.max(desks ? cols * 3.6 + (cols - 1) * wk + 2 * wk + 2 * sideBand + 0.7 : 0, movable.filter(isScreen).reduce((s, e) => s + halfLenOf(e) * 2 + wk, 0) + 0.7);
        const fd0 = rows ? (movable.some(isScreen) ? 0.6 + wk : 0) + rows * 2.08 + (rows - 1) * wk + DOOR_ZONE_DEPTH + 0.7 : 0;
        let fw = Math.max(odd ? room.depth : room.width, Math.ceil(fw0 * 2) / 2), fd = Math.max(odd ? room.width : room.depth, Math.ceil(fd0 * 2) / 2);
        const fixedRoom = roomFixed(room);
        if (fixedRoom) { fw = odd ? room.depth : room.width; fd = odd ? room.width : room.depth; }
        let done = false;
        for (let attempt = 0; attempt < 80 && !done; attempt++) {
            const width = odd ? fd : fw, depth = odd ? fw : fd;
            const probe: RoomEntity = { ...room, width, depth };
            const f = roomFrame(probe, width, depth, side);
            const interior = frameRect(f, f.L);
            const fixed = fixedHere.map(e => placedOf(e, e.transform, interior)).filter((p): p is Placed => !!p);
            const ctx: Ctx = { interior, bounds: frameRect(f, f.face), fixed, zones: doorZones(probe, 'in'), wk };
            const res = layoutArea(f, ctx, movable, { keepFirst: fixedRoom });
            if (!res.failed.length || fixedRoom || (fw >= ROOM_MAX && fd >= ROOM_MAX)) {
                const spots = new Map<string, LocalSpot>();
                const c = Math.cos(room.transform.rotation), s = Math.sin(room.transform.rotation);
                for (const [id, t] of res.moves) { const dx = t.x - room.transform.x, dz = t.z - room.transform.z; spots.set(id, { lx: c * dx - s * dz, lz: s * dx + c * dz, lr: t.rotation - room.transform.rotation }); }
                local.set(room.id, spots);
                left.push(...res.failed.map(e => e.id));
                dims.set(room.id, { width, depth });
                done = true;
            } else if (attempt % 2 === 0) fd = Math.min(ROOM_MAX, fd + 1); else fw = Math.min(ROOM_MAX, fw + 1);
        }
        if (!done) return { error: `Room ${room.label ?? room.id} cannot fit its contents with clear walkways.` };
    }
    return { dims, doors, local, left };
}

/** Rooms clash when they leave the shell, come closer than a walkway, or stand in another room's doorway zone. */
function roomsClash(rs: readonly RoomEntity[], shell: WorldShell, wk: number): boolean {
    const sr = shellRect(shell);
    for (const r of rs) { const b = roomRect(r); if (b.minX < sr.minX + 1 || b.maxX > sr.maxX - 1 || b.minZ < sr.minZ + 1 || b.maxZ > sr.maxZ - 1) return true; }
    for (let i = 0; i < rs.length; i++) for (let j = 0; j < rs.length; j++) {
        if (i === j) continue;
        if (j > i && rectGap(roomRect(rs[i]), roomRect(rs[j])) < wk) return true;
        if (doorZones(rs[i], 'out').some(z => rectsOverlap(z, roomRect(rs[j])))) return true;
    }
    return false;
}
/** Rooms where they stand (the shell grown when they no longer fit), or undefined when they clash. */
function keepLayout(rs: RoomEntity[], shell: WorldShell, wk: number): { rooms: RoomEntity[]; shell: WorldShell } | undefined {
    if (!roomsClash(rs, shell, wk)) return { rooms: rs, shell };
    const grown = growShellFor(shell, rs);
    return grown && !roomsClash(rs, grown, wk) ? { rooms: rs, shell: grown } : undefined;
}
/** Quarter turn that makes room-local side `d` face +z (the open ground in front of a back row). */
const FACE_FRONT: Record<WallSide, number> = { front: 0, back: Math.PI, left: Math.PI / 2, right: -Math.PI / 2 };
/** One row of rooms along the back edge, doorways facing `open` metres of open ground in front. */
function rowLayout(rs: readonly RoomEntity[], shell: WorldShell, open: number): { rooms: RoomEntity[]; shell: WorldShell } | undefined {
    const turned = rs.map(r => { const d = (r.doors ?? ['front'])[0]; return { ...r, transform: { x: 0, z: 0, rotation: FACE_FRONT[d] } }; });
    const sizes = turned.map(r => { const b = roomRect(r); return { w: b.maxX - b.minX, d: b.maxZ - b.minZ }; });
    const total = sizes.reduce((a, s) => a + s.w, 0) + ROOM_GAP * (rs.length - 1), deep = Math.max(...sizes.map(s => s.d));
    const width = Math.ceil((total + 4) / 2) * 2, depth = Math.ceil((deep + open + 2) / 2) * 2;
    if (width > SHELL_MAX || depth > SHELL_MAX) return undefined;
    let x = -total / 2;
    const out = turned.map((r, i) => { const t = { x: r3(x + sizes[i].w / 2), z: r3(-depth / 2 + 1 + sizes[i].d / 2), rotation: r.transform.rotation }; x += sizes[i].w + ROOM_GAP; return { ...r, transform: t }; });
    return { rooms: out, shell: { ...shell, width: Math.max(SHELL_MIN_OPEN, width), depth: Math.max(SHELL_MIN_OPEN, depth) } };
}
const SHELL_MIN_OPEN = 20;

/** Moves for rooms at their new spots, their contents, and the open-ground things (kept or nudged to a free spot). */
function placeRooms(world: WorldSpec, placedRooms: readonly RoomEntity[], shell: WorldShell, local: ReadonlyMap<string, Map<string, LocalSpot>>, plaza: readonly WorldEntity[], isFixed: (e: WorldEntity) => boolean, wk: number): { moves: Map<string, Transform>; left: string[] } {
    const moves = new Map<string, Transform>(), left: string[] = [];
    for (const r of placedRooms) {
        moves.set(r.id, r.transform);
        const c = Math.cos(r.transform.rotation), s = Math.sin(r.transform.rotation);
        const was = rooms(world).find(o => o.id === r.id); // look7: a thing with no footprint (coffee table, pendant) stayed behind when its room moved
        if (was) for (const e of world.entities) {
            if (e.kind === 'room' || isFixed(e) || local.get(r.id)!.has(e.id)) continue;
            const b = roomRect(was); if (e.transform.x <= b.minX || e.transform.x >= b.maxX || e.transform.z <= b.minZ || e.transform.z >= b.maxZ) continue;
            const turn = r.transform.rotation - was.transform.rotation, tc = Math.cos(turn), ts = Math.sin(turn), dx = e.transform.x - was.transform.x, dz = e.transform.z - was.transform.z;
            const t = { x: r3(r.transform.x + tc * dx + ts * dz), z: r3(r.transform.z - ts * dx + tc * dz), rotation: normA(e.transform.rotation + turn) };
            if (Math.abs(t.x - e.transform.x) > 1e-3 || Math.abs(t.z - e.transform.z) > 1e-3) moves.set(e.id, t);
        }
        for (const [id, sp] of local.get(r.id)!) moves.set(id, { x: r3(r.transform.x + c * sp.lx + s * sp.lz), z: r3(r.transform.z - s * sp.lx + c * sp.lz), rotation: normA(sp.lr + r.transform.rotation) });
    }
    const spawn = plazaHome(shell, [...placedRooms, ...plaza]);
    const interior = walkRect(shell);
    const walls: Placed[] = allRoomWalls({ entities: [...placedRooms] }).map((rect, i) => ({ id: `wall-${i}`, rect, off: false }));
    const fixedPlaza = plaza.filter(isFixed).map(e => placedOf(e, e.transform, interior)).filter((p): p is Placed => !!p);
    const ctx: Ctx = { interior, bounds: shellRect(shell), fixed: [...walls, ...fixedPlaza], spawn: spawn ? { x: spawn.x, z: spawn.z } : undefined, zones: placedRooms.flatMap(r => doorZones(r, 'out')), wk };
    const placed: Placed[] = [];
    for (const e of plaza) {
        if (isFixed(e) || !entityLocalRect(e)) continue;
        // Open-ground decor goes to the edge of the ground (it never stands in the middle of the walking area).
        const edge = shellFrame(shell);
        const hl = halfLenOf(e), hd = halfDepthOf(e) + FLUSH;
        const spots = (['front', 'left', 'right', 'back'] as WallSide[]).flatMap((side, wi) => wallSpots(edge, side, hl, hd + (interior.minX - edge.face.minX)).map(sp => ({ ...sp, wi })));
        spots.sort((a, b) => a.d - b.d || a.wi - b.wi);
        let p = fits(ctx, placed, e, e.transform), t = e.transform;
        const onEdge = p && (Math.abs(p.rect.minX - interior.minX) < 0.1 || Math.abs(p.rect.maxX - interior.maxX) < 0.1 || Math.abs(p.rect.minZ - interior.minZ) < 0.1 || Math.abs(p.rect.maxZ - interior.maxZ) < 0.1);
        if (!onEdge) { p = undefined; for (const sp of spots) { const c = atFrame(edge, sp); const q = fits(ctx, placed, e, c); if (q) { p = q; t = c; break; } } }
        if (p) { placed.push(p); moves.set(e.id, t); } else left.push(e.id);
    }
    return { moves, left };
}

function growShellFor(shell: WorldShell, rs: readonly RoomEntity[], margin = 2): WorldShell | undefined {
    let out = { ...shell };
    for (const r of rs) {
        const b = roomRect(r);
        for (const c of [{ x: b.minX, z: b.minZ }, { x: b.maxX, z: b.maxZ }]) {
            const fit = shellToFit(out, c, margin);
            if (!fit) continue;
            if (fit.capped) return undefined;
            out = { ...out, width: fit.width + (fit.width % 2), depth: fit.depth + (fit.depth % 2) };
        }
    }
    return out.width > SHELL_MAX || out.depth > SHELL_MAX ? undefined : out;
}

/** zonedArrangement's street: rooms in up to two rows, row two turned round so every front door faces the street. */
function streetLayout(rs: readonly RoomEntity[]): RoomEntity[] {
    const perRow = rs.length <= 3 ? rs.length : Math.ceil(rs.length / 2);
    const rowsOfRooms = [rs.slice(0, perRow), rs.slice(perRow)].filter(r => r.length);
    const out: RoomEntity[] = [];
    rowsOfRooms.forEach((row, ri) => {
        const total = row.reduce((a, r) => a + r.width, 0) + ROOM_GAP * (row.length - 1);
        let x = -total / 2;
        for (const r of row) {
            const turn = ri === 1 ? Math.PI : 0;
            out.push({ ...r, transform: { x: r3(x + r.width / 2), z: r3(ri === 1 ? STREET_FRONT + r.depth / 2 : STREET_BACK - r.depth / 2), rotation: turn } });
            x += r.width + ROOM_GAP;
        }
    });
    return out;
}
