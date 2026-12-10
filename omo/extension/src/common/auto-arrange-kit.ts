/**
 * arrange-kit-furniture — auto-arrange rule (f) for style-kit worlds: the kit's MOVABLE baked furniture (dining
 * set, lounge set) and its live plants (StyleKit.groups) move to free spots too, so the floor opens up.
 *
 * A group is a decor entity `kit-<id>` with `kitGroup` (world-style-kits.ts). A world that has never been arranged
 * holds no such entity: its groups stand at home. Arranging adds an entity only for a group it moves, so the change
 * stays small (the room server takes at most 64 ops) and one Undo removes it again (the group is back at home).
 *
 * Rules (on top of auto-arrange's):
 *   - pinned ids (`kit-<id>`) never move; a group already standing elsewhere is kept unless a better spot is found;
 *   - nothing through a wall: every part AND everything drawn (rug, canopy: KitGroup.visual) stays inside the walls,
 *     and clear of the baked pieces that never move (bar, shelves, cabinets, lamps: KIT_KEEP_CLEAR);
 *   - groups keep a walkway from every desk's seat and every screen's use spot, and from the spawn point;
 *   - each group goes to the spot (wall-flush spots first) that walks best: no unreachable desk, no more stuck
 *     points than before, then the most free movement (space-walk walkScore, the same rules as the player);
 *   - idempotent: arranging an arranged world returns no ops (every group already stands on its best spot).
 */
import type { Rect, Transform, WorldEntity, WorldSpec } from './world-model';
import type { KitGroup, StyleKit } from './world-style-kits';
import { kitGroupEntity, kitGroupEntityId, kitGroupOf, kitGroupPlaces } from './world-style-kits';
import { blockRect, entityLocalRect, pointRectDistance, rectGap, useSpotAt, walkRect } from './space-footprints';
import { walkScore, WalkScore } from './space-walk';
/** Mean walking score over SEEDS (unreached and stuck do not depend on the seed). */
let budget: KitBudget | undefined; // the arrange in progress (set by arrangeKitGroups)
function scored(world: WorldSpec, pairs: number, seed: number): WalkScore { if (budget) budget.left -= pairs; return walkScore(world, pairs, seed); }
function rank(world: WorldSpec): WalkScore {
    const all = SEEDS.map(s => scored(world, RANK_PAIRS, s));
    return { ...all[0], freedom: all.reduce((a, b) => a + b.freedom, 0) / all.length };
}

/**
 * Baked pieces that are neither colliders nor movable but must not be covered (world rects): the west cabinets,
 * the reading floor lamp and the bar's back shelf. Measured from the kits v3 room.glb island bounds.
 */
export const KIT_KEEP_CLEAR: Readonly<Record<string, readonly Rect[]>> = {
    'skyline-penthouse': [
        { minX: -9, maxX: -7.7, minZ: 5.5, maxZ: 6 },       // cabinet, south-west corner
        { minX: -9, maxX: -8.3, minZ: -1.25, maxZ: 1.25 },  // sideboard + vases, west wall
        { minX: -8.45, maxX: -7.95, minZ: -3.5, maxZ: -3 }, // floor lamp by the shelves
        { minX: 5.3, maxX: 8.7, minZ: 3.2, maxZ: 6 }        // bar (its colliders) and back shelf
    ]
};
/** Clear walkway a moved group keeps from other things (a bit less than desks need: furniture is walked round). */
const GROUP_GAP = 1.0;
/** ...or stand packed against it (no slot to get stuck in): at most this much air. */
const PACKED = 0.15;
const gapOk = (g: number): boolean => g <= PACKED + 1e-6 && g >= -1e-6 || g >= GROUP_GAP - 1e-6;
/** Everything drawn (rug, chairs, leaves) keeps this much air from the fixed furniture, the desks and the screens (look review: chairs touching the shelves, leaves in the desk lamps). */
const VISUAL_AIR = 0.3;
/** Baked furniture keeps this off the walls and glass (look review: chair backs in the glass). */
const WALL_AIR = 0.25;
const PLANT_AIR = 0.1;
/** Seats and screen use spots stay this clear. */
const USE_GAP = 0.9;
const SPAWN_GAP = 2;
const STEP = 0.25;
const RANK_PAIRS = 200;
/** Ranking seeds: several independent samples of random walks, so a spot is chosen for the room, not for one sample. */
const SEEDS = [101, 202, 303, 404, 505, 606]; // (never the space-metrics sample 12345: the choice must not fit the measurement)
/**
 * Work budget of one arrange (all passes), counted in walk-score pairs, not milliseconds: the result must be the same
 * on every machine (and arranging again must change nothing), while a click still answers in about 1-3 s here (about 5 s in a penthouse cluttered with 10 extra plants).
 */
export const KIT_BUDGET_PAIRS = 60_000;
export interface KitBudget { left: number }
export const newKitBudget = (): KitBudget => ({ left: KIT_BUDGET_PAIRS });
const spent = (b: KitBudget): boolean => b.left <= 0;
const GREEDY_SPOTS = 40;
const TURNS = (typeof process !== 'undefined' && process.env?.OMO_AK_TURNS === '2') ? [0, Math.PI / 2] : [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const PLANT_WALL_ONLY = !((typeof process !== 'undefined' && process.env?.OMO_AK_PLANTGRID) === '1');

/** World rects of a group at `t` (quarter turns): parts, and everything drawn. */
function groupRects(g: KitGroup, t: Transform): { parts: Rect[]; visual: Rect } {
    const c = Math.cos(t.rotation), s = Math.sin(t.rotation); // exact for any turn (the box around the turned rect)
    const box = (x: number, z: number, hx: number, hz: number): Rect => {
        const wx = t.x + c * x + s * z, wz = t.z - s * x + c * z, ex = Math.abs(c) * hx + Math.abs(s) * hz, ez = Math.abs(s) * hx + Math.abs(c) * hz;
        return { minX: wx - ex, maxX: wx + ex, minZ: wz - ez, maxZ: wz + ez };
    };
    return { parts: g.parts.map(p => box(p.x, p.z, p.hx, p.hz)), visual: box(0, 0, g.visual.x, g.visual.z) };
}
const inside = (r: Rect, b: Rect): boolean => r.minX >= b.minX - 1e-6 && r.maxX <= b.maxX + 1e-6 && r.minZ >= b.minZ - 1e-6 && r.maxZ <= b.maxZ + 1e-6;
const overlaps = (a: Rect, b: Rect): boolean => a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;

export interface KitGroupPlan { moves: Map<string, Transform>; adds: WorldEntity[]; left: string[] }

/** The placement rules of one world (everything that is not a kit group stays where it is). */
export interface KitGroupRules {
    /** True when group `g` may stand at `t` with the other groups at `places`. */
    fits(g: KitGroup, t: Transform, places: ReadonlyMap<string, Transform>): boolean;
    /** The world with the groups at `places` (scoring). */
    world(places: ReadonlyMap<string, Transform>): WorldSpec;
    /** Where the groups stand now. */
    places: Map<string, Transform>;
    candidates(g: KitGroup): Transform[];
}
export function kitGroupRules(world: WorldSpec, kit: StyleKit): KitGroupRules {
    const shellBox: Rect = { minX: -world.shell.width / 2, maxX: world.shell.width / 2, minZ: -world.shell.depth / 2, maxZ: world.shell.depth / 2 };
    const walk = walkRect(world.shell);
    const walkPad: Rect = { minX: walk.minX - 0.6, maxX: walk.maxX + 0.6, minZ: walk.minZ - 1.3, maxZ: walk.maxZ + 0.6 };
    const keep = KIT_KEEP_CLEAR[kit.id] ?? [];
    const fixedBlocks: Rect[] = kit.blocks.map(b => ({ minX: b.x - b.hx, maxX: b.x + b.hx, minZ: b.z - b.hz, maxZ: b.z + b.hz }));
    const spawn = { x: kit.spawn.x, z: kit.spawn.z };
    const others = world.entities.filter(e => !kitGroupOf(e));
    const otherRects = others.map(e => blockRect(e)).filter((r): r is Rect => !!r);
    const uses = others.map(e => useSpotAt(e)).filter((p): p is { x: number; z: number } => !!p);
    const fits = (g: KitGroup, t: Transform, places: ReadonlyMap<string, Transform>): boolean => {
        const { parts, visual } = groupRects(g, t);
        // Everything drawn stays inside the walls; baked furniture keeps 0.25 m off them too (no chair back in the glass).
        const wallAir = g.decor === 'plant' || g.id.startsWith('decor:') ? 0 : WALL_AIR;
        if (!inside(visual, { minX: shellBox.minX + wallAir, maxX: shellBox.maxX - wallAir, minZ: shellBox.minZ + wallAir, maxZ: shellBox.maxZ - wallAir })) return false;
        for (const p of parts) {
            if (!inside(p, walkPad)) return false;
            if (pointRectDistance(spawn, p) < SPAWN_GAP) return false;
            if (uses.some(u => pointRectDistance(u, p) < USE_GAP)) return false;
            if (otherRects.some(o => g.id.startsWith('decor:') ? !gapOk(rectGap(p, o)) : rectGap(p, o) < GROUP_GAP - 1e-6)) return false;   // desks and screens: a full walkway (the world's own decor may also stand packed beside one; seats and use spots stay clear)
            if (fixedBlocks.some(o => !gapOk(rectGap(p, o)))) return false;
        }
        if (keep.some(k => overlaps(visual, k))) return false;
        const air = g.decor === 'plant' || g.id.startsWith('decor:') ? PLANT_AIR : VISUAL_AIR; // a plant's leaves (or a world decor box, its real size) may come close to a wall piece; baked furniture (rug, chairs) keeps clear
        if (!g.id.startsWith('decor:') && [...otherRects, ...fixedBlocks, ...keep].some(o => rectGap(visual, o) < air - 1e-6)) return false; // a world decor box is its collider (checked above)
        for (const h of kit.groups) {
            if (h.id === g.id) continue;
            const ht = places.get(h.id); if (!ht) continue;
            const hr = groupRects(h, ht);
            // Plants' leaves may mingle with each other (a planted corner); furniture never overlaps anything.
            const plants = g.decor === 'plant' && h.decor === 'plant';
            if (!plants && rectGap(visual, hr.visual) < VISUAL_AIR - 1e-6) return false;
            for (const p of parts) for (const q of hr.parts) if (plants ? !gapOk(rectGap(p, q)) : rectGap(p, q) < GROUP_GAP - 1e-6) return false;
        }
        return true;
    };
    return { fits, world: places => withGroups(world, kit, places), places: kitGroupPlaces(kit, world), candidates: g => candidates(g, shellBox, g.decor === 'plant') };
}

/** Mean walking score over the ranking seeds; `unreached`/`stuck` from the first. */
export function kitRank(world: WorldSpec): WalkScore { return rank(world); }
const better = (a: WalkScore, b: WalkScore): boolean => a.unreached !== b.unreached ? a.unreached < b.unreached : a.stuck !== b.stuck ? a.stuck < b.stuck : a.freedom > b.freedom + 1e-9;

/**
 * Place the kit's movable groups in `world` (whose other things are already arranged). Returns entity moves for
 * groups that already have an entity, and new entities for groups that leave home for the first time.
 *
 * 1) The kit's curated open layouts (StyleKit.layouts, found offline by scripts/kit-layout-search.cjs): every one
 *    whose spots all keep the rules here is scored, with the current places; the best wins. Fast (a few scores).
 * 2) When no curated layout fits (the user put things in the way), a bounded greedy search: each group in turn to
 *    the free spot that walks best, a few rounds.
 * Pinned groups never move; a layout that would move one is skipped.
 */
export function arrangeKitGroups(world: WorldSpec, kit: StyleKit, pinned: ReadonlySet<string>, kitBudget: KitBudget = newKitBudget()): KitGroupPlan {
    budget = kitBudget;
    try { return arrangeKitGroupsIn(world, kit, pinned); } finally { budget = undefined; }
}
function arrangeKitGroupsIn(world: WorldSpec, kit: StyleKit, pinned: ReadonlySet<string>): KitGroupPlan {
    const moves = new Map<string, Transform>(), adds: WorldEntity[] = [], left: string[] = [];
    if (!kit.groups.length) return { moves, adds, left };
    const rules = kitGroupRules(world, kit);
    const now = rules.places;
    const before = rank(rules.world(now));
    // A group that stays where it is may already break a rule (a plant the user put by a desk): only moved ones must fit.
    const allFit = (places: ReadonlyMap<string, Transform>): boolean => kit.groups.every(g => sameSpot(places.get(g.id)!, now.get(g.id)!) || rules.fits(g, places.get(g.id)!, places));
    let best: { places: Map<string, Transform>; score: WalkScore } | undefined = allFit(now) ? { places: now, score: before } : undefined;
    const ok = (s: WalkScore): boolean => s.unreached <= before.unreached && s.stuck <= before.stuck;
    let curatedFits = false;
    for (const layout of kit.layouts ?? []) {
        const places = new Map(now);
        let skip = false;
        for (const [id, t] of Object.entries(layout)) {
            const g = kit.groups.find(x => x.id === id); if (!g) continue;
            if (pinned.has(kitGroupEntityId(g)) && !sameSpot(now.get(id)!, t)) { skip = true; break; }
            places.set(id, { ...t });
        }
        if (skip || !allFit(places)) continue;
        curatedFits = true;
        const score = rank(rules.world(places));
        if (ok(score) && (!best || better(score, best.score))) best = { places, score };
    }
    if (!curatedFits) { const g = greedy(kit, rules, pinned, before, left); if (g && ok(g.score) && (!best || better(g.score, best.score))) best = g; } // no curated layout fits here (things in the way)
    const placed = best?.places ?? now;
    // Then the world's own free-standing decor (plants, sofas the planner put on the kit's decor slots): each to the
    // wall spot that walks best round the groups' new places (decorMoves). Pinned things stay.
    decorPass(world, kit, placed, pinned, moves);
    for (const g of kit.groups) {
        const t = placed.get(g.id)!, id = kitGroupEntityId(g);
        if (world.entities.some(e => e.id === id)) { moves.set(id, t); continue; }
        if (!sameSpot(t, { x: g.home.x, z: g.home.z, rotation: 0 })) adds.push(kitGroupEntity(g, t));
    }
    return { moves, adds, left };
}
/**
 * Decor pass: every unpinned blocking decor entity (not a kit group) may move to a wall spot (0.5 m steps, facing
 * into the room) that keeps the group rules; it moves only when the room walks clearly better (> 0.5 point).
 */
function decorPass(world: WorldSpec, kit: StyleKit, places: ReadonlyMap<string, Transform>, pinned: ReadonlySet<string>, moves: Map<string, Transform>): void {
    const items = world.entities.filter(e => e.kind === 'decor' && !kitGroupOf(e) && !pinned.has(e.id) && !!entityLocalRect(e));
    if (!items.length) return;
    let cur = world;
    const withAll = (w: WorldSpec): WorldSpec => kitGroupRules(w, kit).world(places);
    const quick = (w: WorldSpec): WalkScore => scored(w, 80, SEEDS[0]); // one cheap score per spot; the move is confirmed with rank()
    let score = rank(withAll(cur));
    for (const e of items) {
        if (budget && spent(budget)) break;
        const r = entityLocalRect(e)!, hx = Math.max(-r.left, r.right), hz = Math.max(-r.front, r.back);
        const pseudo: KitGroup = { id: `decor:${e.id}`, label: e.id, decor: 'plant', home: { x: e.transform.x, z: e.transform.z }, parts: [{ x: 0, z: 0, hx, hz }], visual: { x: hx, z: hz }, decal: { file: '', width: 0, depth: 0 } };
        const without: WorldSpec = { ...cur, entities: cur.entities.filter(x => x.id !== e.id) };
        const rules = kitGroupRules(without, { ...kit, groups: [...kit.groups, pseudo] });
        const pl = new Map(places);
        const shortlist: { t: Transform; s: WalkScore }[] = [];
        for (const t of candidates(pseudo, { minX: -world.shell.width / 2, maxX: world.shell.width / 2, minZ: -world.shell.depth / 2, maxZ: world.shell.depth / 2 }, e.kind === 'decor' && e.decor === 'plant', e.kind === 'decor' && e.decor === 'plant' ? 0.5 : 1)) { // plants by a wall; a sofa may stand free (facing the room)
            if (budget && spent(budget)) break;
            pl.set(pseudo.id, t);
            if (!rules.fits(pseudo, t, pl)) continue;
            const w: WorldSpec = { ...without, entities: [...without.entities, { ...e, transform: { ...t } }] }; // turned with its footprint (a sofa along a side wall)
            const sc = quick(withAll(w));
            if (sc.unreached > score.unreached || sc.stuck > score.stuck) continue;
            shortlist.push({ t, s: sc });
        }
        // The quick score is a small sample: confirm the best few spots on the full one and keep the best of those.
        let best: { t: Transform; s: WalkScore } | undefined;
        for (const c of shortlist.sort((a, b) => b.s.freedom - a.s.freedom).slice(0, 8)) {
            if (budget && spent(budget)) break;
            const w: WorldSpec = { ...without, entities: [...without.entities, { ...e, transform: { ...c.t } }] }; const full = rank(withAll(w));
            if (full.unreached > score.unreached || full.stuck > score.stuck || full.freedom < score.freedom + 0.005) continue;
            if (!best || better(full, best.s)) best = { t: c.t, s: full };
        }
        if (!best) continue;
        const t = { x: best.t.x, z: best.t.z, rotation: best.t.rotation };
        moves.set(e.id, t); cur = { ...cur, entities: cur.entities.map(x => x.id === e.id ? { ...x, transform: t } as WorldEntity : x) }; score = best.s;
    }
}
const sameSpot = (a: Transform, b: Transform): boolean => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.z - b.z) < 1e-6 && Math.abs(a.rotation - b.rotation) < 1e-6;

/** Bounded greedy search (rule 2 above). */
function greedy(kit: StyleKit, rules: KitGroupRules, pinned: ReadonlySet<string>, before: WalkScore, left: string[]): { places: Map<string, Transform>; score: WalkScore } | undefined {
    const order = [...kit.groups].sort((a, b) => (b.visual.x * b.visual.z) - (a.visual.x * a.visual.z));
    const placed = new Map(rules.places);
    const quick = (w: WorldSpec): WalkScore => scored(w, 80, SEEDS[0]);
    let cur = quick(rules.world(placed));
    let improved = true;
    // Bounded (a click must answer in about a second): one cheap score per spot, at most GREEDY_SPOTS spots per group,
    // and the whole search stops after GREEDY_MS (the best found so far is kept).
    for (let round = 0; round < 2 && improved; round++) for (const g of (improved = false, order)) {
        if (pinned.has(kitGroupEntityId(g))) continue;
        if (budget && spent(budget)) break;
        const here = placed.get(g.id)!;
        let best: { t: Transform; score: WalkScore } | undefined = rules.fits(g, here, placed) ? { t: here, score: cur } : undefined;
        const all = rules.candidates(g).filter(t => !sameSpot(t, here) && rules.fits(g, t, placed));
        const stride = Math.max(1, Math.ceil(all.length / GREEDY_SPOTS));
        for (let i = 0; i < all.length; i += stride) {
            const t = all[i];
            if (budget && spent(budget)) break;
            placed.set(g.id, t);
            const score = quick(rules.world(placed));
            placed.set(g.id, here);
            if (score.unreached > before.unreached || score.stuck > before.stuck) continue;
            if (!best || better(score, best.score)) best = { t, score };
        }
        if (!best) { if (!left.includes(kitGroupEntityId(g))) left.push(kitGroupEntityId(g)); continue; }
        if (best.t !== here) improved = true;
        placed.set(g.id, best.t); cur = best.score;
    }
    return { places: placed, score: rank(rules.world(placed)) };
}

/** `world` with every kit group at `places` (entities added for groups away from home; scoring only). */
function withGroups(world: WorldSpec, kit: StyleKit, places: ReadonlyMap<string, Transform>): WorldSpec {
    const entities = world.entities.filter(e => !kitGroupOf(e));
    for (const g of kit.groups) {
        const t = places.get(g.id)!;
        const existing = world.entities.find(e => e.id === kitGroupEntityId(g));
        if (existing || Math.abs(t.x - g.home.x) > 1e-6 || Math.abs(t.z - g.home.z) > 1e-6 || t.rotation !== 0) entities.push(kitGroupEntity(g, t));
    }
    return { ...world, entities };
}

/** Candidate spots: home first, then flush against each wall, both facings; a 0.5 m grid too unless `wallOnly` (plants stand by a wall or the glass, never mid-floor). */
function candidates(g: KitGroup, shell: Rect, wallOnly = false, step = STEP): Transform[] {
    const out: Transform[] = [{ x: g.home.x, z: g.home.z, rotation: 0 }];
    const r3 = (n: number): number => Math.round(n * 1000) / 1000;
    for (const rotation of step > STEP ? TURNS.slice(0, 2) : TURNS) { // the decor pass: a box looks the same turned half round
        const turned = Math.abs(Math.sin(rotation)) > 0.5;
        const vx = turned ? g.visual.z : g.visual.x, vz = turned ? g.visual.x : g.visual.z;
        const lo = { x: shell.minX + vx + 0.05, z: shell.minZ + vz + 0.05 }, hi = { x: shell.maxX - vx - 0.05, z: shell.maxZ - vz - 0.05 };
        if (hi.x < lo.x || hi.z < lo.z) continue;
        for (let x = lo.x; x <= hi.x + 1e-9; x += step) for (let z = lo.z; z <= hi.z + 1e-9; z += step) {
            const flush = Math.abs(x - lo.x) < step / 2 || Math.abs(x - hi.x) < step / 2 || Math.abs(z - lo.z) < step / 2 || Math.abs(z - hi.z) < step / 2;
            const grid = Math.max(0.5, step);
            if (flush || (!wallOnly && Math.round((x - lo.x) / grid) * grid === r3(x - lo.x) && Math.round((z - lo.z) / grid) * grid === r3(z - lo.z))) out.push({ x: r3(x), z: r3(z), rotation });
        }
    }
    return out;
}
