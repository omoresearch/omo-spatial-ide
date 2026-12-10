/**
 * World Director — a world generated from a prompt (omo-sky-lab/world-director: interpret -> layout grammar -> kit build
 * -> hero text-to-3D -> Cycles bake -> critic loop) is shipped as a WORLD PACK: one baked glTF (FLOOR / ARCH / FURN /
 * SHELF / EXTP lightmap groups), Cycles lightmaps + AO, an HDR reflection probe, a vista panorama with depth, live
 * plants (props.json), lamps, the plan (rooms, walls, doors, props) and the screen anchors (terminals + web walls).
 *
 * The pack is DATA (this file has no THREE): `world.json` in the pack is read by the frontend loader
 * (browser/world-scene-director.ts); `worldFromPack` turns the pack into an ordinary validated WorldSpec, so the IDE's own
 * stations (tmux desks) and web walls stand on the generated anchors and every existing runtime path (terminals, web
 * runtime, multiplayer, Shape) works unchanged. Coordinates: packs are Blender metres (x east, y north); the IDE is
 * three.js (x, z = -y). The world is centred on the IDE origin by `offset`.
 */
import type { StationEntity, WebWallEntity, WorldEntity, WorldSpec } from './world-model';
import { WORLD_VERSION } from './world-model';

/** A world pack id: lowercase words (the served folder name under /omo-kits/worlds/). */
export const WORLD_PACK_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

export interface PackScreen {
    id: string;
    kind: 'terminal' | 'web';
    /** three.js world position of the screen centre (pack space) and its facing (rotY turns a +Z plane into the room). */
    pos: [number, number, number];
    rotY: number;
    size: [number, number];
    room: string;
    url?: string;
}
export interface PackRoom { id: string; purpose: string; name: string; rect: [number, number, number, number] }
export interface PackWall { a: [number, number]; b: [number, number]; t: number; kind: 'solid' | 'glass'; openings: Array<{ c: number; w: number }> }
export interface PackProp { id: string; pos: [number, number]; footprint: [number, number]; rot: number; exterior?: boolean }

/** `worlds/<id>/pack.json` — written by director/pack.py from the lab output. */
export interface WorldPack {
    id: string;
    prompt: string;
    kit: string;
    /** Pack bounds in Blender metres [x0, y0, x1, y1] (rooms only, not the garden). */
    bounds: [number, number, number, number];
    ceiling: number;
    /** Panorama centre (Blender metres, z up). */
    panoCentre: [number, number, number];
    /** Baked lightmap groups present in the pack (lm_<g>.exr / ao_<g>.png). */
    groups: string[];
    rooms: PackRoom[];
    walls: PackWall[];
    props: PackProp[];
    screens: PackScreen[];
    glass: Array<{ axis: 'x' | 'y'; at: number; lo: number; hi: number; h: number }>;
    spawn: { x: number; y: number; yaw: number };
    view?: { expo?: number; vistaexp?: number };
    walkable_m2?: number;
}

/** Pack (Blender metres) -> IDE world (three.js metres, centred): x' = x - cx, z' = -(y - cy). */
export function packOffset(pack: Pick<WorldPack, 'bounds'>): { cx: number; cy: number } {
    const [x0, y0, x1, y1] = pack.bounds;
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
export function packToWorld(pack: Pick<WorldPack, 'bounds'>, x: number, y: number): { x: number; z: number } {
    const o = packOffset(pack);
    return { x: round(x - o.cx), z: round(-(y - o.cy)) };
}
const round = (v: number): number => Math.round(v * 1000) / 1000;

/** Station desks stand 1.1 m in front of a terminal wall/panel anchor (the IDE station is a desk with its own monitor). */
const DESK_STANDOFF = 1.1;

/**
 * The WorldSpec for a pack: a closed shell that covers the pack bounds plus a 6 m margin (garden walk round the building
 * is open ground inside it), one station per terminal anchor (desk facing the anchor's wall, so its monitor sits where
 * the generated screen is), one web wall per web anchor. Pure and deterministic: same pack -> same world.
 */
export function worldFromPack(pack: WorldPack, name = pack.prompt.slice(0, 60) || pack.id): WorldSpec {
    const [x0, y0, x1, y1] = pack.bounds;
    const width = Math.ceil(x1 - x0 + 12), depth = Math.ceil(y1 - y0 + 12);
    const entities: WorldEntity[] = [];
    // ids carry the pack id: desks keep their own tmux session per world (a shared 'wd-desk-1' reattached another world's shell)
    const pre = `wd-${pack.id}`.slice(0, 36).replace(/-+$/, '');
    let n = 0;
    for (const s of pack.screens) {
        // three.js pack space -> Blender: x = pos.x, y = -pos.z
        const bx = s.pos[0], by = -s.pos[2];
        const p = packToWorld(pack, bx, by);
        if (s.kind === 'terminal') {
            n++;
            // the screen faces into the room along +Z rotated by rotY; the desk stands DESK_STANDOFF in front of it and faces it
            const fx = Math.sin(s.rotY), fz = Math.cos(s.rotY);
            const d: StationEntity = { id: `${pre}-desk-${n}`, kind: 'station', label: roomName(pack, s.room, `Desk ${n}`),
                transform: { x: round(p.x + fx * DESK_STANDOFF), z: round(p.z + fz * DESK_STANDOFF), rotation: round(s.rotY) },
                station: { name: roomName(pack, s.room, `Desk ${n}`).slice(0, 26), kind: 'shell', tabs: [{ name: 'Shell', kind: 'shell' }], locked: false } };
            entities.push(d);
        } else {
            const w: WebWallEntity = { id: `${pre}-web-${s.id}`.slice(0, 48), kind: 'web-wall', label: roomName(pack, s.room, 'Web'),
                transform: { x: p.x, z: p.z, rotation: round(s.rotY) }, width: round(Math.min(4, s.size[0])), height: round(Math.min(2.4, s.size[1])),
                elevation: round(Math.max(0.3, s.pos[1] - s.size[1] / 2)), ...(s.url && /^https?:\/\//.test(s.url) && s.url.length <= 2048 ? { home: s.url } : {}) }; // lab-local pages (/live/...) are not IDE web homes
            entities.push(w);
        }
    }
    return { version: WORLD_VERSION, name, shell: { theme: 'station', width: Math.max(16, width), depth: Math.max(16, depth) },
        site: { kit: `wd-${pack.id}`.slice(0, 64) }, entities, plan: pack.prompt, revision: 0 };
}
function roomName(pack: WorldPack, id: string, fallback: string): string {
    return pack.rooms.find(r => r.id === id)?.name ?? fallback;
}

/** The pack a world is drawn with: site.kit `wd-<pack id>` (undefined: not a World Director world). */
export function worldPackId(world: Pick<WorldSpec, 'site'>): string | undefined {
    const k = world.site?.kit;
    if (!k || !k.startsWith('wd-')) return undefined;
    const id = k.slice(3);
    return WORLD_PACK_RE.test(id) ? id : undefined;
}
export function worldPackUrl(id: string, file: string): string { return `/omo-kits/worlds/${id}/${file}`; }

/**
 * Walking colliders of a pack in IDE space: every solid wall span (door openings left open) and every non-exterior baked
 * prop footprint (padded 0.15 m). Glass walls block too. Exterior props (court / garden) block as well (rocks, trees).
 */
export function packBlocks(pack: WorldPack): Array<{ id: string; x: number; z: number; rotation: number; rect: { left: number; right: number; front: number; back: number } }> {
    const out: Array<{ id: string; x: number; z: number; rotation: number; rect: { left: number; right: number; front: number; back: number } }> = [];
    pack.walls.forEach((w, i) => {
        const ax = Math.abs(w.a[1] - w.b[1]) < 1e-6 ? 'x' : 'y';
        const lo = Math.min(ax === 'x' ? w.a[0] : w.a[1], ax === 'x' ? w.b[0] : w.b[1]) - w.t / 2;
        const hi = Math.max(ax === 'x' ? w.a[0] : w.a[1], ax === 'x' ? w.b[0] : w.b[1]) + w.t / 2;
        const cuts = [...w.openings].sort((a, b) => a.c - b.c);
        let cur = lo; const spans: Array<[number, number]> = [];
        for (const o of cuts) { spans.push([cur, o.c - o.w / 2]); cur = o.c + o.w / 2; }
        spans.push([cur, hi]);
        spans.forEach(([a, b], k) => {
            if (b - a < 0.05) return;
            const mid = (a + b) / 2, half = (b - a) / 2, ht = w.t / 2 + 0.12;
            const c = ax === 'x' ? packToWorld(pack, mid, w.a[1]) : packToWorld(pack, w.a[0], mid);
            out.push({ id: `wd-wall-${i}-${k}`, x: c.x, z: c.z, rotation: 0, rect: ax === 'x' ? { left: -half, right: half, front: -ht, back: ht } : { left: -ht, right: ht, front: -half, back: half } });
        });
    });
    pack.props.forEach((p, i) => {
        const c = packToWorld(pack, p.pos[0], p.pos[1]);
        if (Math.max(p.footprint[0], p.footprint[1]) < 0.3) return; // small dressing (cups, books) never blocks
        const hw = p.footprint[0] / 2 + 0.15, hd = p.footprint[1] / 2 + 0.15;
        out.push({ id: `wd-prop-${i}`, x: c.x, z: c.z, rotation: round(-p.rot), rect: { left: -hw, right: hw, front: -hd, back: hd } });
    });
    return out;
}

/** Walkable floor area of a pack in m2 (rooms + court as written by the layout grammar). */
export function packWalkable(pack: Pick<WorldPack, 'walkable_m2' | 'rooms'>): number {
    if (pack.walkable_m2) return pack.walkable_m2;
    return Math.round(pack.rooms.reduce((s, r) => s + (r.rect[2] - r.rect[0]) * (r.rect[3] - r.rect[1]), 0));
}
