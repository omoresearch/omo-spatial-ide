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
/**
 * r4 (persona n1 12.5 min; r3 personas C + D, 5 min lost): the World Director bakes desks with TWO monitors side by side
 * (0.92 m apart, same room, same facing). Each screen became its own IDE desk, so two desks overlapped, their monitors hid
 * each other and a click opened the wrong one. Terminal screens closer than PAIR_M in the same room facing the same way are
 * one desk, standing in front of their middle. Screens further apart stay separate desks.
 */
const PAIR_M = 0.95;
const angleGap = (a: number, b: number): number => { const d = a - b; return Math.abs(Math.atan2(Math.sin(d), Math.cos(d))); };
/**
 * r4 review: each kept screen carries `ordinal`, the 1-based number of its FIRST screen among the pack's terminal screens. Desk
 * ids use it, so a merged pack keeps every surviving desk's old id (wd-<pack>-desk-<n>) and the tmux session bound to it: a
 * renumbering would put one desk's live shell on another desk after re-opening the pack.
 */
export function mergeScreenPairs<S extends WorldPack['screens'][number]>(screens: readonly S[]): Array<S & { ordinal: number }> {
    const out: Array<S & { ordinal: number }> = [];
    const used = new Set<number>();
    const ordinal = new Map<number, number>();
    screens.forEach((s, i) => { if (s.kind === 'terminal') ordinal.set(i, ordinal.size + 1); });
    screens.forEach((s, i) => {
        if (used.has(i)) return;
        const o = ordinal.get(i) ?? 0;
        if (s.kind !== 'terminal') { out.push({ ...s, ordinal: o }); return; }
        const j = screens.findIndex((t, k) => k > i && !used.has(k) && t.kind === 'terminal' && t.room === s.room && angleGap(t.rotY, s.rotY) < 0.05
            && Math.hypot(t.pos[0] - s.pos[0], t.pos[2] - s.pos[2]) < PAIR_M);
        if (j < 0) { out.push({ ...s, ordinal: o }); return; }
        used.add(j);
        const t = screens[j];
        out.push({ ...s, ordinal: o, pos: [(s.pos[0] + t.pos[0]) / 2, s.pos[1], (s.pos[2] + t.pos[2]) / 2] as S['pos'] });
    });
    return out;
}

export function worldFromPack(pack: WorldPack, name = pack.prompt.slice(0, 60) || pack.id): WorldSpec {
    const [x0, y0, x1, y1] = pack.bounds;
    const width = Math.ceil(x1 - x0 + 12), depth = Math.ceil(y1 - y0 + 12);
    const entities: WorldEntity[] = [];
    // ids carry the pack id: desks keep their own tmux session per world (a shared 'wd-desk-1' reattached another world's shell)
    const pre = `wd-${pack.id}`.slice(0, 36).replace(/-+$/, '');
    let n = 0;
    // r2 (persona C): two desks in one room both read "Moss Garden Tea Hall" in the palette and the focus switcher.
    // A room with more than one desk numbers them ("... 1", "... 2"), kept inside the 26-char station name.
    const screens = mergeScreenPairs(pack.screens); // r4: a dual-monitor desk is one desk, not two desks 0.92 m apart
    const perRoom = new Map<string, number>(), seenInRoom = new Map<string, number>();
    for (const s of screens) if (s.kind === 'terminal') perRoom.set(s.room, (perRoom.get(s.room) ?? 0) + 1);
    const deskName = (room: string, fallback: string): string => {
        const base = roomName(pack, room, fallback);
        if ((perRoom.get(room) ?? 0) < 2) return base;
        const k = (seenInRoom.get(room) ?? 0) + 1; seenInRoom.set(room, k);
        const tail = ` ${k}`;
        return (base.length + tail.length > 26 ? base.slice(0, 26 - tail.length).trimEnd() : base) + tail;
    };
    for (const s of screens) {
        // three.js pack space -> Blender: x = pos.x, y = -pos.z
        const bx = s.pos[0], by = -s.pos[2];
        const p = packToWorld(pack, bx, by);
        if (s.kind === 'terminal') {
            n++; // label numbering (Desk n) stays by position in the merged list
            // the screen faces into the room along +Z rotated by rotY; the desk stands DESK_STANDOFF in front of it and faces it
            const fx = Math.sin(s.rotY), fz = Math.cos(s.rotY);
            const label = deskName(s.room, `Desk ${n}`);
            const d: StationEntity = { id: `${pre}-desk-${s.ordinal}`, kind: 'station', label, // r4 review: the original desk number
                transform: { x: round(p.x + fx * DESK_STANDOFF), z: round(p.z + fz * DESK_STANDOFF), rotation: round(s.rotY) },
                station: { name: label.slice(0, 26), kind: 'shell', tabs: [{ name: 'Shell', kind: 'shell' }], locked: false } };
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

/** r2: half the walk view across (65 deg vertical fov on a 16:10 screen) less a margin (same as world-scene-collision). */
const VIEW_HALF = Math.atan(Math.tan(65 / 2 * Math.PI / 180) * 1.6) - 0.05;
/** r2: metres of clear floor straight ahead of an arrival spot (the first W press must move you). */
const ARRIVAL_AHEAD = 1.5;

/**
 * r2 (Kaviru: "did not see computer desks much"; persona C: "3 of 4 desks reported visible are behind a wall") — where a
 * generated world starts. The pack's own spawn is the entrance hall, facing a plain wall: no desk in real sight. This picks a
 * spot on the floor of the rooms (0.25 m grid) and a facing (towards each room's desks) that shows the most desk monitors
 * in the walk view WITH a clear line of sight (solid walls block, glass and door gaps do not), with free floor round it and
 * ARRIVAL_AHEAD m clear ahead. Ties: desks about 2.5-3 m away (close enough to read, the reach is 3.2 m), then the nearest
 * spot to the pack's spawn. Pure and deterministic. Returns IDE-space x, z, yaw (radians) and the desks it shows.
 */
export function packArrival(pack: WorldPack): { x: number; z: number; yaw: number; desksInSight: number } {
    const desks = worldFromPack(pack).entities.filter((e): e is StationEntity => e.kind === 'station');
    // the IDE desks block too (station footprint, space-footprints.ts): never arrive inside or right against a desk
    const blocks = [...packBlocks(pack), ...desks.map(e => ({ id: `desk-${e.id}`, x: e.transform.x, z: e.transform.z, rotation: e.transform.rotation, rect: { left: -1.8, right: 1.8, front: -1.1, back: 0.98 } }))];
    const solid = blocks.filter(b => { const m = /^wd-wall-(\d+)-/.exec(b.id); return !!m && pack.walls[Number(m[1])]?.kind !== 'glass'; });
    const inBlock = (b: typeof blocks[number], x: number, z: number, pad: number): boolean => {
        const c = Math.cos(b.rotation), sn = Math.sin(b.rotation), dx = x - b.x, dz = z - b.z, lx = c * dx - sn * dz, lz = sn * dx + c * dz;
        return lx > b.rect.left - pad && lx < b.rect.right + pad && lz > b.rect.front - pad && lz < b.rect.back + pad;
    };
    const free = (x: number, z: number, pad: number): boolean => !blocks.some(b => inBlock(b, x, z, pad));
    const sight = (x0: number, z0: number, x1: number, z1: number): boolean => {
        const d = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(d / 0.1);
        for (let i = 1; i < n; i++) { const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t; if (solid.some(b => inBlock(b, x, z, 0))) return false; }
        return true;
    };
    // a monitor sits 0.1 m behind its desk centre and its screen faces the desk's front (+Z turned by the rotation)
    const monitors = desks.map(e => ({ x: e.transform.x - 0.1 * Math.sin(e.transform.rotation), z: e.transform.z - 0.1 * Math.cos(e.transform.rotation), nx: Math.sin(e.transform.rotation), nz: Math.cos(e.transform.rotation) }));
    const s0 = packToWorld(pack, pack.spawn.x, pack.spawn.y), yaw0 = round(pack.spawn.yaw * Math.PI / 180);
    // facings: towards every desk and towards the middle of each room's desks
    const groups = new Map<string, Array<{ x: number; z: number }>>();
    mergeScreenPairs(pack.screens).filter(s => s.kind === 'terminal') /* r4: same desks as worldFromPack */.forEach((s, i) => { const g = groups.get(s.room) ?? []; g.push(monitors[i]); groups.set(s.room, g); });
    const targets = [...monitors, ...[...groups.values()].map(g => ({ x: g.reduce((a, m) => a + m.x, 0) / g.length, z: g.reduce((a, m) => a + m.z, 0) / g.length }))];
    let best = { x: s0.x, z: s0.z, yaw: yaw0, desksInSight: -1 }, bestKey = [Infinity, Infinity];
    for (const r of pack.rooms) {
        const [rx0, ry0, rx1, ry1] = r.rect;
        for (let bx = rx0 + 0.5; bx <= rx1 - 0.5 + 1e-9; bx += 0.25) for (let by = ry0 + 0.5; by <= ry1 - 0.5 + 1e-9; by += 0.25) {
            const p = packToWorld(pack, bx, by);
            if (!free(p.x, p.z, 0.35)) continue;
            for (const t of targets) {
                const dx = t.x - p.x, dz = t.z - p.z; if (Math.hypot(dx, dz) < 0.5) continue;
                const yaw = round(Math.atan2(-dx, -dz)), fx = -Math.sin(yaw), fz = -Math.cos(yaw);
                const inView = monitors.filter(m => {
                    const mx = m.x - p.x, mz = m.z - p.z, d = Math.hypot(mx, mz);
                    // in the view cone AND the screen turned towards you (within 60 deg): an edge-on or back view is no desk to use
                    return d > 1.2 && d < 9 && Math.acos(Math.max(-1, Math.min(1, (mx * fx + mz * fz) / d))) < VIEW_HALF && (-mx * m.nx - mz * m.nz) / d > 0.5;
                });
                if (!inView.length || inView.length < best.desksInSight) continue; // cheap checks first (this runs at load)
                const seen = inView.filter(m => sight(p.x, p.z, m.x, m.z));
                if (!seen.length || seen.length < best.desksInSight) continue;
                let ahead = true; for (let d = 0.1; d <= ARRIVAL_AHEAD + 1e-9; d += 0.1) if (!free(p.x + fx * d, p.z + fz * d, 0)) { ahead = false; break; }
                if (!ahead) continue;
                const near = Math.min(...seen.map(m => Math.hypot(m.x - p.x, m.z - p.z)));
                const key = [Math.round(Math.abs(near - 2.75) * 4) / 4, Math.hypot(p.x - s0.x, p.z - s0.z)];
                if (seen.length > best.desksInSight || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) {
                    best = { x: round(p.x), z: round(p.z), yaw, desksInSight: seen.length }; bestKey = key;
                }
            }
        }
    }
    return best.desksInSight < 0 ? { x: s0.x, z: s0.z, yaw: yaw0, desksInSight: 0 } : best;
}
