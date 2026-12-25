/**
 * w2:admin — deterministic, rule-based world planner. No model, no I/O, no randomness except
 * the proposal id (injectable). It reads plain requests like
 *   "add a third desk for Codex and a big monitor wall linked to it"
 *   "add 2 shell desks named Ops", "add a web wall showing github.com", "add some plants"
 *   "move desk two left 2 m", "rename desk one to Build", "lock desk two"
 *   "arrange the desks in a U-shape", "remove the mirror", "link the mirror to the codex desk"
 * and returns WorldOps. Every op is checked against the world with applyWorldOps as it is
 * planned (so later parts of the request can refer to earlier ones: "linked to it"), and the
 * whole list is checked again at the end. Nothing is applied: the caller wraps the ops in a
 * WorldProposal that the user must Apply.
 */
import {
    applyWorldOps, defaultStation, entityRadius, growOpsFor, roomRect, rooms, stations, validateWorld,
    ROOM_MAX, ROOM_MIN, SHELL_MAX, SHELL_MIN, WALL_SIDES, WORLD_ID_RE, WORLD_MAX_ENTITIES, WORLD_MAX_STATIONS
} from './world-model';
import { KIT_PROPS, STYLE_KITS, activeKit, kitArrival, kitForTheme, kitProp as propById, propEntity } from './world-style-kits'; // sky:merge M7
import type { StyleKit, StyleKitProp } from './world-style-kits';
import { WORLD_TEMPLATES } from './world-templates'; // sky:merge M7
import { addFloorOps } from './floor-size'; // look7
import { floorAt } from './world-model'; // look7
import type { WorldTemplate } from './world-templates';
import type {
    DecorKind, EntityKind, RoomEntity, StationConfig, StationEntity, TabKind, Transform, WallSide, WorldEntity, WorldOp, WorldProposal, WorldSpec
} from './world-model';

export interface RulePlanResult {
    ops: WorldOp[];
    steps: string[];
    notes: string[];
    summary: string;
    explanation: string;
    proposal: WorldProposal | null;
}

export interface RulePlanOptions {
    /** look7: new rooms go on open ground even in a finished kit room (code-base arrange). */
    openGround?: boolean;
    /** Proposal id factory (tests pass a fixed one). */
    makeId?: () => string;
    source?: WorldProposal['source'];
    /** promise-agent fix 2: a chosen wall spot for a new web wall (used when it fits, else the free-spot search). */
    wallSpot?: { x: number; z: number; rotation: number; elevation: number };
    /** look7: where the person stands. */
    at?: { x: number; z: number };
}

export const ADMIN_EXAMPLES: readonly string[] = [
    'add a desk for Codex and a big monitor wall linked to it', // t4:polish: no ordinal ('third' was wrong once a world had 4+ desks)
    'add a room for research with 4 desks', // w3:admin
    'add a skyline lounge with 2 desks', // sky:merge M7
    'place a sofa from the kit in the lounge', // sky:merge M7
    'make me a skyline penthouse world', // sky:merge M7
    'make it an open world',
    'add 2 shell desks named Ops',
    'add a web wall showing https://example.com',
    'add a plant and a lamp',
    'move desk two left 2 m',
    'rename desk one to Build',
    'lock desk two',
    'arrange the desks in a U-shape',
    'remove the mirror'
];
/** t4:polish — the admin prompt's empty-box hint. Neutral: it never names an ordinal that can disagree with the room. */
export const ADMIN_PROMPT_PLACEHOLDER = 'Describe a change, e.g. add a desk for Codex';

// ---------------------------------------------------------------------------------------------
// Small text helpers
// ---------------------------------------------------------------------------------------------

const NUMBER_WORDS: Record<string, number> = {
    a: 1, an: 1, one: 1, another: 1, single: 1, two: 2, pair: 2, couple: 2, three: 3, four: 4, five: 5, six: 6,
    seven: 7, eight: 8, nine: 9, ten: 10, some: 2, few: 3, several: 3
};
const ORDINALS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen'];
const ORDINAL_ADJ = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

const DECOR_WORDS: Array<[DecorKind, RegExp]> = [
    ['plant', /\b(plants?|ferns?|trees?)\b/],
    ['lamp', /\b(lamps?|lights?)\b/],
    ['crystal', /\b(crystals?|gems?)\b/],
    ['sofa', /\b(sofas?|couch(?:es)?)\b/],
    ['bookshelf', /\b(bookshel(?:f|ves)|bookcases?|shel(?:f|ves))\b/],
    ['whiteboard', /\b(whiteboards?|white boards?)\b/],
    ['rug', /\b(rugs?|carpets?)\b/],
    ['window', /\b(windows?)\b/]
];
/** look7: words for things (one or many), and the plural ones only: “the sales desk” is one desk. */
const THING_WORD = /\b(?:desks?|stations?|workstations?|terminals?|plants?|ferns?|trees?|lamps?|lights?|crystals?|gems?|sofas?|couch(?:es)?|bookshel(?:f|ves)|bookcases?|shel(?:f|ves)|whiteboards?|rugs?|carpets?|windows?|screens?|monitors?|walls?|mirrors?|decor|decorations?|furniture)\b/;
const MANY_WORD = /\b(?:everything|stuff|things|decor|decorations|furniture|desks|stations|workstations|terminals|plants|ferns|trees|lamps|lights|crystals|gems|sofas|couches|bookshelves|bookcases|shelves|whiteboards|rugs|carpets|windows|screens|monitors|walls|mirrors)\b/;
const KIND_WORDS: Array<[EntityKind, RegExp]> = [
    ['monitor-wall', /\b(monitor ?walls?|walls? of (?:monitors|screens)|screens? ?walls?|video ?walls?|tvs?|televisions?|(?:big|large|huge|giant) screens?|monitor arrays?|(?:big |large |huge )?monitors)\b/],
    ['web-wall', /\b(web ?walls?|browser ?walls?|web ?screens?|browser screens?|websites?|web pages?)\b/],
    ['mirror', /\b(mirrors?)\b/],
    ['review-screen', /\b(code ?review(?: screens?)?|review ?screens?|diff screens?)\b/],
    ['station', /\b(desks?|stations?|workstations?|terminals?|workspaces?)\b/],
    ['room', /\b(rooms?|wings?|lounges?|offices?|labs?)\b/] // w3:admin
];
const KIND_NAME: Record<EntityKind, string> = {
    station: 'desk', 'monitor-wall': 'monitor wall', 'web-wall': 'web wall', mirror: 'mirror', 'review-screen': 'code review screen', decor: 'decor', room: 'room', prop: 'prop' // foundation:v3
};
const AGENT_WORDS: Array<[TabKind, RegExp]> = [
    ['codex', /\bcodex\b/], ['claude', /\bclaude(?: code)?\b/], ['hermes', /\bhermes\b/], ['shell', /\b(shell|bash|terminal only|plain terminal)\b/]
];
const TAB_TITLE: Record<TabKind, string> = { codex: 'Codex', claude: 'Claude', hermes: 'Hermes', shell: 'Shell', dsh: 'DeepSeek Harness' };

const PROFILE_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const round = (n: number): number => Math.round(n * 100) / 100;
const THEME_TITLE: Record<string, string> = { station: 'Space station', jungle: 'Prehistoric jungle', skyline: 'Skyline penthouse' }; // sky:merge M7
const titleCase = (s: string): string => s.replace(/\b\w/g, c => c.toUpperCase());

function slug(text: string): string {
    const s = text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
    return s && /^[a-z0-9]/.test(s) ? s : 'item';
}

function cleanName(raw: string): string {
    // eslint-disable-next-line no-control-regex
    return raw.replace(/[\u0000-\u001f]/g, ' ').replace(/^["'`\s]+|["'`\s.,!?]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
}

function entityName(e: WorldEntity | undefined): string {
    if (!e) return 'it';
    if (e.label) return e.label;
    if (e.kind === 'station') return e.station.name;
    if (e.kind === 'decor') return e.decor;
    return KIND_NAME[e.kind] + ' ' + e.id;
}

// ---------------------------------------------------------------------------------------------
// Op description (also used for Hermes-planned ops)
// ---------------------------------------------------------------------------------------------

/** One readable line per op. `world` is the world BEFORE this op (names are looked up there). */
export function describeOp(world: WorldSpec, op: WorldOp): string {
    const find = (id: string): WorldEntity | undefined => world.entities.find(e => e.id === id);
    const name = (id: string): string => { const e = find(id); return e ? `“${entityName(e)}”` : `“${id}”`; };
    const at = (t: Transform): string => `at x ${round(t.x)} m, z ${round(t.z)} m${Math.abs(t.rotation) > 0.01 ? `, turned ${Math.round(t.rotation * 180 / Math.PI)}°` : ''}`;
    switch (op.op) {
        case 'add': {
            const e = op.entity;
            const label = `“${entityName(e)}”`;
            switch (e.kind) {
                case 'station': return `Add desk ${label} (${e.station.tabs.map(t => t.name).join(' + ')}${e.station.profile ? `, profile ${e.station.profile}` : ''}${e.station.locked ? ', locked' : ''}) ${at(e.transform)}`;
                case 'monitor-wall': return `Add monitor wall ${label} ${round(e.width)} × ${round(e.height)} m${e.link ? `, linked to ${name(e.link)}` : ''} ${at(e.transform)}`;
                case 'web-wall': return `Add web wall ${label} ${round(e.width)} × ${round(e.height)} m${e.home ? `, home ${e.home}` : ''} ${at(e.transform)}`;
                case 'mirror': return `Add mirror ${label} of ${name(e.link)} ${at(e.transform)}`;
                case 'review-screen': return `Add code review screen ${label} ${at(e.transform)}`;
                case 'decor': return `Add ${e.prop ? `${(KIT_PROPS.find(k => k.id === e.prop)?.label ?? e.prop).toLowerCase()} (kit model ${e.prop})` : e.decor}${e.scale && e.scale !== 1 ? ` (size ×${round(e.scale)})` : ''} ${at(e.transform)}`; // sky:merge M7
                case 'room': return `Add room ${label} ${round(e.width)} × ${round(e.depth)} m${e.theme ? `, ${THEME_TITLE[e.theme]} style` : ''}${doorText(e.doors)} ${at(e.transform)}`; // w3:admin; sky:merge M7
            }
            return 'Add something';
        }
        case 'remove': {
            const e = find(op.id);
            const mirrors = world.entities.filter(x => x.kind === 'mirror' && x.link === op.id);
            return `Remove ${name(op.id)}${mirrors.length ? ` (its mirror ${mirrors.map(m => `“${entityName(m)}”`).join(', ')} goes too)` : ''}${e?.kind === 'station' ? '' : ''}`;
        }
        case 'move': {
            const e = find(op.id);
            if (e && Math.abs(e.transform.x - op.transform.x) < 0.005 && Math.abs(e.transform.z - op.transform.z) < 0.005) return `Turn ${name(op.id)} to face ${Math.round(op.transform.rotation * 180 / Math.PI)}°`;
            return `Move ${name(op.id)} ${at(op.transform)}`;
        }
        case 'update-station': {
            const parts: string[] = [];
            if (op.station.locked === true) parts.push('lock it');
            if (op.station.locked === false) parts.push('unlock it');
            if (op.station.name !== undefined) parts.push(`set its name to “${op.station.name}”`);
            if (op.station.kind !== undefined) parts.push(`make it a ${op.station.kind} desk`);
            if (op.station.profile !== undefined) parts.push(`use profile ${op.station.profile}`);
            if (op.station.tabs !== undefined) parts.push(`set its starting tabs to ${op.station.tabs.map(t => t.name).join(' + ')}`);
            return `Desk ${name(op.id)}: ${parts.join(', ') || 'no change'}`;
        }
        case 'resize': return `Resize ${name(op.id)} to ${round(op.width)} × ${round(op.height)} m${op.elevation !== undefined ? `, ${round(op.elevation)} m off the floor` : ''}`;
        case 'link': return op.to ? `Link ${name(op.id)} to ${name(op.to)}` : `Unlink ${name(op.id)}`;
        case 'rename': return `Rename ${name(op.id)} to “${op.label}”`;
        case 'shell': {
            const parts: string[] = [];
            if (op.shell.theme) parts.push(`theme ${THEME_TITLE[op.shell.theme]}`); // sky:merge M7
            if (op.shell.width !== undefined || op.shell.depth !== undefined) parts.push(`size ${round(op.shell.width ?? world.shell.width)} × ${round(op.shell.depth ?? world.shell.depth)} m`);
            if (op.shell.open === true) parts.push('open world (no outer walls)');
            if (op.shell.open === false) parts.push('walled room');
            return `${world.shell.open || op.shell.open ? 'World' : 'Room'}: ${parts.join(', ') || 'no change'}`;
        }
        case 'reshape': return `Resize room ${name(op.id)} to ${round(op.width)} × ${round(op.depth)} m${op.doors ? doorText(op.doors) : ''}`; // w3:admin
        case 'name': return `Rename the world to “${op.name}”`;
        case 'site': return op.site === null ? 'Clear the scenery' : op.site.kit?.startsWith('wd-') ? `Draw the generated world “${op.site.kit.slice(3)}”` : `Site: ${[op.site.kit && `kit ${op.site.kit}`, op.site.time, op.site.weather, op.site.vista].filter(Boolean).join(', ') || 'no change'}`; // World Director
    }
    return 'Unknown change';
}

const SIDE_WORD: Record<WallSide, string> = { back: 'back', front: 'front', left: 'left', right: 'right' };
function doorText(doors: readonly WallSide[] | undefined): string {
    const list = doors ?? ['front'];
    return list.length ? `, door${list.length === 1 ? '' : 's'} on the ${list.map(d => SIDE_WORD[d]).join(' and ')}` : ', no doors';
}

// ---------------------------------------------------------------------------------------------
// Placement
// ---------------------------------------------------------------------------------------------

interface Rect { x: number; z: number; hx: number; hz: number }

function halfSize(e: WorldEntity): [number, number] {
    switch (e.kind) {
        case 'station': return [1.8, 1.05];
        case 'monitor-wall': return [e.width / 2, 0.25];
        case 'web-wall': return [e.width / 2, 0.2];
        case 'mirror': return [0.7, 0.2];
        case 'review-screen': return [0.9, 0.3];
        case 'room': return [e.width / 2, e.depth / 2]; // w3:admin
        case 'decor': {
            const s = e.scale ?? 1;
            const base: Record<DecorKind, [number, number]> = {
                plant: [0.45, 0.45], lamp: [0.35, 0.35], crystal: [0.4, 0.4], sofa: [1.1, 0.5], bookshelf: [0.9, 0.25],
                whiteboard: [1.0, 0.15], rug: [1.2, 0.9], window: [0.9, 0.1]
            };
            const [hx, hz] = base[e.decor];
            return [hx * s, hz * s];
        }
    }
    return [0.5, 0.5];
}

/** look7: does it touch something there? Real sizes: the room's own desks stand 1.1 m back to back, closer than `fits` allows. */
function touches(world: WorldSpec, e: WorldEntity, t: Transform): boolean {
    const real = (x: WorldEntity, at: Transform = x.transform): Rect => { const r = rectOf(x, at); if (x.kind !== 'station') return r; const side = Math.abs(Math.sin(at.rotation)) > 0.7; return { ...r, hx: side ? 0.5 : 0.7, hz: side ? 0.7 : 0.5 }; };
    const mine = real(e, t);
    return world.entities.some(o => o.id !== e.id && o.kind !== 'room' && !isRug(o) && !isRug(e) && isWallThing(o) === isWallThing(e) && overlaps(mine, real(o), 0));
}
function rectOf(e: WorldEntity, t: Transform = e.transform): Rect {
    const [hx, hz] = halfSize(e);
    const sideways = Math.abs(Math.sin(t.rotation)) > 0.7;
    return { x: t.x, z: t.z, hx: sideways ? hz : hx, hz: sideways ? hx : hz };
}

const overlaps = (a: Rect, b: Rect, gap: number): boolean => Math.abs(a.x - b.x) < a.hx + b.hx + gap && Math.abs(a.z - b.z) < a.hz + b.hz + gap;
const isRug = (e: WorldEntity): boolean => e.kind === 'decor' && e.decor === 'rug' && !e.prop; // look7: a kit table is stored as a rug, but it is solid
/** look7: a kit chair is stored as a lamp; “remove all lamps” must not take it. */
function isDecorKind(e: WorldEntity, kind: string): boolean {
    if (e.kind !== 'decor' || e.decor !== kind) return false;
    const prop = propById(e.prop), re = DECOR_WORDS.find(([k]) => k === kind)?.[1];
    return !prop || !re || prop.words.some(w => re.test(w));
}
/** Wall-mounted things hang above the floor: they only clash with other wall things and tall furniture. */
const isWallThing = (e: WorldEntity): boolean => e.kind === 'web-wall' || e.kind === 'monitor-wall' || e.kind === 'mirror' || (e.kind === 'decor' && (e.decor === 'window' || e.decor === 'whiteboard'));

type Placement = 'floor' | 'wall' | 'near';

/** w3:admin — the floor area a placement searches: the whole world or one room's inside. `walls` = its edges are real walls. */
interface Region { minX: number; maxX: number; minZ: number; maxZ: number; walls: boolean }
const WALL_INSET = 0.2;
function worldRegion(world: WorldSpec): Region {
    return { minX: -world.shell.width / 2, maxX: world.shell.width / 2, minZ: -world.shell.depth / 2, maxZ: world.shell.depth / 2, walls: !world.shell.open };
}
function roomRegion(room: RoomEntity): Region {
    const r = roomRect(room);
    return { minX: r.minX + WALL_INSET, maxX: r.maxX - WALL_INSET, minZ: r.minZ + WALL_INSET, maxZ: r.maxZ - WALL_INSET, walls: true };
}
/** Local room side -> world unit vector (same rotation convention as room kits). */
function sideVector(room: RoomEntity, side: WallSide): { x: number; z: number } {
    const local = side === 'back' ? { x: 0, z: -1 } : side === 'front' ? { x: 0, z: 1 } : side === 'left' ? { x: -1, z: 0 } : { x: 1, z: 0 };
    const c = Math.cos(room.transform.rotation), s = Math.sin(room.transform.rotation);
    return { x: Math.round(local.x * c + local.z * s), z: Math.round(-local.x * s + local.z * c) };
}
/** The world side a room's local side faces after its quarter turn. */
function worldSideOf(room: RoomEntity, side: WallSide): WallSide {
    const v = sideVector(room, side);
    return v.z < 0 ? 'back' : v.z > 0 ? 'front' : v.x < 0 ? 'left' : 'right';
}
/** The local side that faces a given world side. */
function localSideFacing(room: RoomEntity, worldSide: WallSide): WallSide {
    return WALL_SIDES.find(s => worldSideOf(room, s) === worldSide) ?? worldSide;
}
/** Keep-clear zones on both sides of every doorway (1.6 m wide, 1.2 m deep). */
function doorZones(room: RoomEntity): Rect[] {
    const r = roomRect(room);
    const out: Rect[] = [];
    for (const side of room.doors ?? ['front']) {
        const v = sideVector(room, side);
        const px = v.x === 0 ? room.transform.x : v.x < 0 ? r.minX : r.maxX;
        const pz = v.z === 0 ? room.transform.z : v.z < 0 ? r.minZ : r.maxZ;
        const along = v.x === 0;
        out.push({ x: px, z: pz, hx: along ? 0.8 : 1.2, hz: along ? 1.2 : 0.8 });
    }
    return out;
}
const within = (a: Rect, b: Rect, inset: number): boolean => a.x - a.hx >= b.x - b.hx + inset && a.x + a.hx <= b.x + b.hx - inset && a.z - a.hz >= b.z - b.hz + inset && a.z + a.hz <= b.z + b.hz - inset;

function fits(world: WorldSpec, cand: WorldEntity, t: Transform, ignore: ReadonlySet<string>): boolean {
    const r = rectOf(cand, t);
    const W = world.shell.width / 2, D = world.shell.depth / 2;
    // look7: HQ floors stand far off the ground, so the ground's edge says nothing about them. Every spot on a floor was
    // refused: "add a plant to the studio" planned 47 resizes and put the plant outside.
    const onFloor = cand.kind !== 'room' && world.entities.some(o => o.kind === 'room' && o.floor === true && within(r, rectOf(o), WALL_INSET));
    if (!onFloor && (Math.abs(r.x) + r.hx > W - 0.1 || Math.abs(r.z) + r.hz > D - 0.1)) return false;
    // Keep the spawn walkway (front centre) free of floor furniture.
    if (!isWallThing(cand) && !isRug(cand) && overlaps(r, { x: 0, z: D - 0.9, hx: 0.7, hz: 0.7 }, 0)) return false;
    const others = world.entities.filter(o => o.id !== cand.id && !ignore.has(o.id));
    if (cand.kind === 'room') {
        // w3:admin — a new room keeps 1 m from other rooms and never swallows or cuts through existing things.
        for (const other of others) if (overlaps(r, rectOf(other), other.kind === 'room' ? 1 : 0.3)) return false;
        return true;
    }
    for (const room of others) {
        if (room.kind !== 'room') continue;
        const rr = rectOf(room);
        if (!isRug(cand) && doorZones(room).some(z => overlaps(r, z, 0))) return false;
        if (within(r, rr, WALL_INSET)) continue; // inside this room
        if (overlaps(r, rr, 0.3)) return false; // across or against its walls
    }
    for (const other of others) {
        if (other.kind === 'room') continue;
        if (isRug(cand) || isRug(other)) continue;
        if (isWallThing(cand) && !isWallThing(other) && other.kind !== 'decor' && other.kind !== 'review-screen') {
            // A wall item may hang behind a desk only if it does not cut through the desk itself.
            if (overlaps(r, rectOf(other), 0)) return false;
            continue;
        }
        if (overlaps(r, rectOf(other), cand.kind === 'station' || other.kind === 'station' ? 0.45 : 0.25)) return false;
    }
    return true;
}

/** Grid step: fine in a classic room, coarser in a big open world so a search stays fast. */
function gridStep(region: Region): number {
    return Math.ceil(Math.max(region.maxX - region.minX, region.maxZ - region.minZ) / 40) * 0.25;
}

function candidates(world: WorldSpec, cand: WorldEntity, mode: Placement, near?: { x: number; z: number }, region: Region = worldRegion(world)): Transform[] {
    const { minX, maxX, minZ, maxZ } = region;
    const out: Array<Transform & { score: number }> = [];
    const [hx, hz] = halfSize(cand);
    const cx = (minX + maxX) / 2;
    const wall = mode === 'wall' && region.walls;
    const prefer = near ?? (wall ? { x: cx, z: minZ } : { x: cx, z: minZ + (maxZ - minZ) / 3 });
    const step = gridStep(region);
    const add = (x: number, z: number, rotation: number): void => {
        out.push({ x: round(x), z: round(z), rotation, score: Math.hypot(x - prefer.x, z - prefer.z) });
    };
    if (wall) {
        const inset = hz + 0.15;
        for (let x = minX + hx + 0.3; x <= maxX - hx - 0.3 + 1e-9; x += step) add(x, minZ + inset, 0);
        for (let z = minZ + hx + 0.3; z <= maxZ - hx - 1.2 + 1e-9; z += step) { add(minX + inset, z, Math.PI / 2); add(maxX - inset, z, -Math.PI / 2); }
    } else {
        for (let x = minX + 0.5; x <= maxX - 0.5 + 1e-9; x += step) for (let z = minZ + 0.5; z <= maxZ - 0.5 + 1e-9; z += step) add(x, z, 0);
    }
    out.sort((a, b) => a.score - b.score || a.x - b.x || a.z - b.z);
    return out.map(({ x, z, rotation }) => ({ x, z, rotation }));
}

// ---------------------------------------------------------------------------------------------
// The planner
// ---------------------------------------------------------------------------------------------

type Intent = 'add' | 'remove' | 'move' | 'rename' | 'name' | 'lock' | 'unlock' | 'arrange' | 'link' | 'unlink' | 'resize' | 'rotate' | 'theme' | 'room-size' | 'open' | 'door';

/** “clear the space next to desk two”: about the space, never about the desk. */
const SPACE_LINE = /^clear\s+(?:up\s+|out\s+)?(?:(?:all|the|whole|entire|some|this|that|my|a|an|more|any|extra|bit of|little|lot of|floor)\s+)*(?:(?:space|area|floor|path|way|spot|corner|wall|room|backlog|history|screen|output)\s+(?:right\s+|just\s+|directly\s+)?(?:next to|near|close to|beside|by|around|behind|in front of|between|under|(?:to the\s+)?(?:left|right) of|where)\b|(?:space|area|path|way|spot|corner|backlog|history|screen|output)\s+(?:to|of|on|at|for|from)\b|(?:space|area|path|way|backlog|history|output)\s*[.!]*$)/;
const HQ_WORD = /\b(?:hq|headquarters|main (?:room|place|floor|office))\b/;
const MAIN_PLACE = /\b(?:in|inside|into|to|at|of|from)\s+(?:the\s+|my\s+)?(?:hq|headquarters|penthouse|main (?:room|place|floor|office))\b/;
class Planner {
    readonly ops: WorldOp[] = [];
    readonly steps: string[] = [];
    readonly notes: string[] = [];
    draft: WorldSpec;
    lastRefs: string[] = [];
    lastScore = 0;
    /** w3:admin — while adding a room's own desks, every new thing goes into this room. */
    targetRoom: string | undefined;
    /** w3:admin — preferred desk spots (a new room's desk grid), used before the free-spot search. */
    slots: Transform[] = [];
    /** promise-agent fix 2: the wall spot Omo chose for a page (one web wall uses it). */
    wallSpot: RulePlanOptions['wallSpot'];
    /** look7: the separate floor the person stands on, if any. */
    hereFloor: string | undefined;
    hereRoom: string | undefined; // look7: also a room that is not a floor
    at: { x: number; z: number } | undefined; // look7: where the person stands
    /** look7 K93: a new thing landed on the person, or on the spot where you arrive. */
    private inTheWay(e: WorldEntity, t: Transform): boolean {
        if (e.kind === 'room' || isRug(e) || isWallThing(e)) return false;
        const kit = activeKit(this.draft);
        return [this.at, kit ? kitArrival(kit) : undefined].some(p => !!p && overlaps(rectOf(e, t), { x: p.x, z: p.z, hx: 0.5, hz: 0.5 }, 0.3));
    }
    private quotes: string[] = [];

    constructor(readonly world: WorldSpec) { this.draft = world; }

    /** Plan one op against the draft; on failure record a readable note. */
    /** look7: a model error names things by id ("Entity terminal-2 is invalid"); a person gets the name and the reason. */
    plainError(error: string): string {
        const m = /^Entity (.+) is invalid\.$/.exec(error) ?? /^Room (.+) does not fit inside the world\.$/.exec(error);
        const e = m && this.draft.entities.find(x => x.id === m[1]);
        return m ? `${e ? `“${entityName(e)}”` : 'something'} would not fit.` : error;
    }
    /** look7: false for the code-base arrange, which lays its areas out on open ground. */
    keepKit = true;
    push(op: WorldOp, extra = ''): boolean {
        const res = applyWorldOps(this.draft, [op]);
        if (!res.ok) { this.notes.push(`Skipped: ${describeOp(this.draft, op)} — ${this.plainError(res.error)}`); return false; }
        this.steps.push(describeOp(this.draft, op) + extra);
        this.ops.push(op);
        this.draft = res.world;
        return true;
    }

    // ----- text --------------------------------------------------------------------------
    protect(text: string): string {
        return text.replace(/[“”]/g, '"').replace(/[‘’]/g, '\'').replace(/"([^"]{1,80})"|'([^']{1,80})'(?=\s|$|[,.;!?])/g, (_m, a, b) => {
            this.quotes.push(String(a ?? b)); return `\u0001${this.quotes.length - 1}\u0001`;
        });
    }
    restore(text: string): string { return text.replace(/\u0001(\d+)\u0001/g, (_m, i) => this.quotes[Number(i)] ?? ''); }

    clauses(prompt: string): string[] {
        const text = this.protect(prompt.trim());
        const sentences = text.split(/[\n;]+|\.(?=\s|$)|\bthen\b|\bafter that\b/i).map(s => s.trim()).filter(Boolean);
        const out: string[] = [];
        for (const sentence of sentences) {
            const parts = sentence.split(/(,\s*(?:and\s+|then\s+)?|\s+and\s+|\s+plus\s+|\s+as well as\s+|\s+also\s+)/i);
            let current = parts[0];
            for (let i = 1; i < parts.length; i += 2) {
                const next = parts[i + 1] ?? '';
                // look7 K150: “desks 1 and 2 face each other” is one request
                const pair = /^(?:(?:desk|station)\s+)?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:to\s+)?fac(?:e|ing)\s+(?:each ?other|one another)\b/i.test(next);
                if (!pair && startsClause(next)) { out.push(current); current = next; } else current += parts[i] + next;
            }
            out.push(current);
        }
        return out.map(s => s.trim()).filter(Boolean);
    }

    // ----- entity lookup ------------------------------------------------------------------
    aliases(e: WorldEntity): Array<[string, number]> {
        const out: Array<[string, number]> = [[e.id, 3], [e.id.replace(/-/g, ' '), 3]];
        if (e.label) out.push([e.label.toLowerCase(), 4]);
        if (e.kind === 'station') {
            out.push([e.station.name.toLowerCase(), 4]);
            // look7 K151: “desk seven” is never a desk of another floor, nor a desk that is called “Desk ten”
            const index = floorAt(this.draft, e.transform) ? -1 : stations(this.draft).filter(s => !floorAt(this.draft, s.transform)).findIndex(s => s.id === e.id);
            const ownNo = /^desk (\d+|[a-z]+)$/.exec(plainWords(entityName(e)))?.[1], own = ownNo === undefined ? 0 : /^\d+$/.test(ownNo) ? Number(ownNo) : ORDINALS.indexOf(ownNo) + 1;
            if (own && own !== index + 1) for (const noun of ['desk', 'station', 'workstation']) out.push([`${noun} ${own}`, 4], [`${noun} ${ORDINALS[own - 1] ?? own}`, 4]); // “desk 7” is “Desk seven”
            if (index >= 0 && index < ORDINALS.length && own && own !== index + 1) {
                if (index < ORDINAL_ADJ.length) for (const noun of ['desk', 'station', 'workstation', 'terminal']) out.push([`${ORDINAL_ADJ[index]} ${noun}`, 3]);
            } else if (index >= 0 && index < ORDINALS.length) {
                for (const noun of ['desk', 'station', 'workstation', 'terminal']) {
                    out.push([`${noun} ${ORDINALS[index]}`, 3], [`${noun} ${index + 1}`, 3]);
                    if (index < ORDINAL_ADJ.length) out.push([`${ORDINAL_ADJ[index]} ${noun}`, 3]);
                }
            }
            for (const t of e.station.tabs) if (t.kind !== 'shell') for (const noun of ['desk', 'station']) out.push([`${t.kind} ${noun}`, 2], [`${noun} for ${t.kind}`, 2]);
            if (e.station.kind === 'shell') out.push(['shell desk', 2]);
            out.push(['desk', 1], ['station', 1], ['workstation', 1]);
        } else if (e.kind === 'decor') {
            if (isDecorKind(e, e.decor)) { out.push([e.decor, 1]); if (e.decor === 'sofa') out.push(['couch', 1]); }
            const prop = propById(e.prop);
            if (prop?.category === 'table') out.push(['table', 1]);
            if (prop?.words.some(w => /chair$/.test(w))) out.push(['chair', 1]);
        } else if (e.kind === 'room') { // w3:admin
            const stem = (e.label ?? e.id).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N} -]+/gu, ' ').replace(/\s+(rooms?|wings?|lounges?|offices?|labs?)$/, '').trim();
            if (stem) for (const noun of ['room', 'wing', 'area', 'lounge', 'office', 'lab']) out.push([`${stem} ${noun}`, 4]);
            if (stem) out.push([stem, 2]);
            out.push(['room', 1], ['wing', 1]);
        } else {
            out.push([KIND_NAME[e.kind], 1]);
            if (e.kind === 'monitor-wall') out.push(['monitors', 1], ['screen wall', 1]);
            if (e.kind === 'web-wall') out.push(['browser', 1], ['web screen', 1]);
            if (e.kind === 'review-screen') out.push(['code review', 1], ['review screen', 1], ['code screen', 1]);
        }
        return out;
    }

    mainSaid = false;
    /** look7 K124: in another room, “desk 2” is desk 2 of that room; it removed a desk in HQ that nobody could see. */
    private localDesk(text: string): WorldEntity | 'none' | undefined {
        const named = rooms(this.draft).filter(r => ` ${plainWords(text)} `.includes(` ${plainWords(entityName(r))} `)).sort((a, b) => entityName(b).length - entityName(a).length)[0];
        if (!named && (!this.hereFloor || this.mainSaid)) return undefined;
        const said = [...text.matchAll(/\b(?:desk|station|workstation|terminal) (\d+|[a-z]+)\b/g)].map(m => /^\d+$/.test(m[1]) ? Number(m[1]) : ORDINALS.indexOf(m[1]) + 1).filter(n => n > 0);
        const adj = ORDINAL_ADJ.findIndex(w => new RegExp(`\\b${w} (?:desk|station|workstation|terminal)\\b`).test(text)) + 1;
        const n = said.length === 1 ? said[0] : !said.length ? adj : 0;
        if (!n || /\b(?:hq|headquarters|main (?:room|place|floor|office))\b/.test(text)) return undefined;
        const plain = (e: WorldEntity): string => plainWords(entityName(e)), short = new RegExp(`^desk (?:${n}|${ORDINALS[n - 1] ?? n})$`);
        if (stations(this.draft).some(e => !short.test(plain(e)) && ` ${plainWords(text)} `.includes(` ${plain(e)} `))) return undefined; // named in full
        const here = stations(this.draft).filter(e => named ? this.roomAt(e.transform)?.id === named.id : floorAt(this.draft, e.transform)?.id === this.hereFloor);
        if (named && !here.length) return undefined;
        const byNumber = here.find(e => new RegExp(`\\bdesk (?:${n}|${ORDINALS[n - 1] ?? n})$`).test(plain(e)));
        if (byNumber) return byNumber;
        const exact = named ? [] : stations(this.draft).filter(e => short.test(plain(e)));
        if (exact.length === 1) return exact[0];
        return here.some(e => /\bdesk (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)$/.test(plain(e))) ? 'none' : here[n - 1] ?? (here.length ? 'none' : undefined);
    }
    /** look7 K135: standing in a room with a lamp, “the lamp” is never one on another floor (unless a place or its own name was said). */
    private awayDecor(text: string): Set<string> {
        const out = new Set<string>(), here = this.hereFloor;
        if (HQ_WORD.test(text)) { // “the HQ sofa”
            for (const [kind, re] of DECOR_WORDS) if (re.test(text)) { const list = this.draft.entities.filter(e => isDecorKind(e, kind)), away = list.filter(e => floorAt(this.draft, e.transform)); if (away.length < list.length) away.forEach(e => out.add(e.id)); }
            return out;
        }
        if (!here || this.mainSaid || rooms(this.draft).some(r => r.id !== here && ` ${plainWords(text)} `.includes(` ${plainWords(entityName(r))} `))) return out;
        for (const [kind, re] of DECOR_WORDS) {
            if (!re.test(text)) continue;
            const list = this.draft.entities.filter(e => isDecorKind(e, kind)), inside = (e: WorldEntity): boolean => floorAt(this.draft, e.transform)?.id === here;
            if (!list.some(inside)) continue;
            for (const e of list) { const name = plainWords(entityName(e)), plain = !name.replace(re, '').replace(/\d+/g, '').trim(); if (!inside(e) && (plain || !` ${plainWords(text)} `.includes(` ${name} `))) out.add(e.id); }
        }
        return out;
    }
    /** Best matches for a reference text. Returns [] if nothing matches; several when ambiguous. */
    lookup(refText: string, filter?: (e: WorldEntity) => boolean): WorldEntity[] {
        const text = ` ${this.restore(refText).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N} -]+/gu, ' ').replace(/\s+/g, ' ')} `;
        if (/\b(it|that|this one|them|those|these|that one)\b/.test(text) && this.lastRefs.length) {
            const refs = this.lastRefs.map(id => this.draft.entities.find(e => e.id === id)).filter((e): e is WorldEntity => !!e && (!filter || filter(e)));
            if (refs.length) return refs;
        }
        const local = this.localDesk(text); if (local === 'none') { this.lastScore = 0; return []; }
        if (local && (!filter || filter(local))) { this.lastScore = 399; return [local]; }
        let best = 0; let found: WorldEntity[] = []; this.lastScore = 0;
        const away = this.awayDecor(text);
        for (const e of this.draft.entities) {
            if (filter && !filter(e) || away.has(e.id)) continue;
            let score = 0;
            for (const [raw, weight] of this.aliases(e)) {
                const alias = raw.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N} -]+/gu, ' ').replace(/\s+/g, ' ').trim(); // look7: “Code · Claude” was not found by its own name
                if (!alias || /^\d+$/.test(alias) && stripVerb(text).trim() !== alias) continue;
                if (alias === 'terminal' && / terminal (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) /.test(text)) continue; // the id of desk one
                if (text.includes(` ${alias} `) || text.includes(` ${alias}s `)) score = Math.max(score, weight * 100 + alias.length);
            }
            if (score > best) { best = score; found = [e]; } else if (score === best && score > 0) found.push(e);
        }
        this.lastScore = best;
        return found;
    }

    private wordNamed(text: string): WorldEntity | undefined { const word = plainWords(this.restore(text)).replace(/^(?:the|my|our) /, '').replace(/ (?:desk|station|terminal)$/, ''); const hit = /^\p{L}[\p{L}\p{N}]+$/u.test(word) && !/^(?:desk|station|terminal|sofa|plant|lamp|rug)s?$/.test(word) ? stations(this.draft).filter(e => plainWords(entityName(e)).split(' ').includes(word)) : [], first = hit.filter(e => !/ copy(?: \d+)?$/.test(plainWords(entityName(e)))); if (hit.length > 1 && first.length === 1) return first[0]; return hit.length === 1 ? hit[0] : undefined; }
    /** look7 K128: two sofas are both “Sofa”: “the second sofa”, “the last sofa”, “the sofa near desk two”. */
    private sameNamed(refText: string, filter?: (e: WorldEntity) => boolean): WorldEntity | undefined {
        const text = ` ${plainWords(this.restore(refText))} `, near = /^(.*?) (?:near|by|beside|next to|closest to) (.+)$/.exec(text.trim());
        const list = this.lookup(near ? near[1] : refText, filter);
        if (list.length === 1 && list[0].kind === 'decor' && (near || / (?:first|last|only) /.test(text) || HQ_WORD.test(text))) return list[0]; // “the sofa near desk 1” is the sofa, never the desk
        if (list.length < 2 || !list.every(e => e.kind === 'decor' && entityName(e) === entityName(list[0]))) return undefined;
        if (near) {
            const to = this.nearRef(` near ${near[2]} `); if (!to) return undefined;
            const far = (e: WorldEntity): number => Math.hypot(e.transform.x - to.x, e.transform.z - to.z);
            return [...list].sort((a, b) => far(a) - far(b))[0];
        }
        if (/ last /.test(text)) return list[list.length - 1];
        const nth = ORDINAL_ADJ.findIndex(w => text.includes(` ${w} `)), num = / (\d+|[a-z]+) $/.exec(text)?.[1] ?? '', at = nth >= 0 ? nth : /^\d+$/.test(num) ? Number(num) - 1 : ORDINALS.indexOf(num);
        return at >= 0 ? list[at] : undefined;
    }
    one(refText: string, what: string, filter?: (e: WorldEntity) => boolean): WorldEntity | undefined {
        const same = this.sameNamed(refText, filter); if (same) return same;
        const found = this.lookup(refText, filter);
        const shown = this.restore(refText).trim();
        if (/^(?:it|that|this one|that one|them)\b/.test(shown) && !this.lastRefs.length) {
            this.notes.push(`Which ${what === 'thing' ? 'one' : what} do you mean? Say it by name (for example “desk two”).`);
            return undefined;
        }
        if (found.length > 1 && found.every(e => e.kind === 'decor' && entityName(e) === entityName(found[0]))) {
            const word = `${this.mainSaid || HQ_WORD.test(refText.toLowerCase()) ? 'HQ ' : ''}${entityName(found[0]).toLowerCase()}`;
            this.notes.push(`There are ${found.length} things called “${entityName(found[0])}”. Say which one: “the first ${word}” (the oldest), “the second ${word}”, “the last ${word}”, or “the ${word} near desk one”.`); return undefined;
        }
        // Only the generic noun matched ("desk five" when there is no desk five): do not guess.
        const generic = this.lastScore > 0 && this.lastScore < 200 && /\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+|first|second|third|fourth|fifth)\b|\S+\s+\S+/.test(shown.replace(/^(?:the|my|our)\s+/, ''));
        if (found.length === 1 && !generic) return found[0];
        const worded = (!found.length || generic) && /\b(?:desk|station|terminal)\b/.test(refText.toLowerCase()) ? this.wordNamed(refText) : undefined; if (worded && (!filter || filter(worded))) return worded; // “move the plan desk left”
        if (found.length > 1 && generic || found.length === 1 && generic) {
            this.notes.push(`I could not find “${shown}”. Here: ${found.slice(0, 8).map(e => `“${entityName(e)}”`).join(', ')}.`);
            return undefined;
        }
        if (found.length > 1) {
            this.notes.push(`“${this.restore(refText).trim()}” could mean ${found.slice(0, 5).map(e => `“${entityName(e)}”`).join(', ')}. Say which ${what} by name.`);
            return undefined;
        }
        this.notes.push(`I could not find ${what === 'thing' ? 'anything' : `a ${what}`} called “${this.restore(refText).trim() || '…'}” in this world.`);
        return undefined;
    }

    locked(e: WorldEntity): boolean {
        if (e.kind === 'station' && e.station.locked) { this.notes.push(`“${entityName(e)}” is locked, so it was not changed. Say “unlock ${entityName(e).toLowerCase()}” first.`); return true; }
        return false;
    }

    uniqueId(base: string): string {
        let id = slug(base);
        if (!WORLD_ID_RE.test(id)) id = 'item';
        const taken = new Set(this.draft.entities.map(e => e.id));
        if (!taken.has(id)) return id;
        for (let i = 2; i < 999; i++) { const c = `${id.slice(0, 44)}-${i}`; if (!taken.has(c)) return c; }
        return `${id.slice(0, 30)}-${Date.now().toString(36)}`;
    }

    /**
     * w3:admin — find a free spot. Search order: the target room (named, or the room holding the related
     * thing, or the room with the most desks), next to `near` / the other desks; then grow that room
     * (reshape, up to ROOM_MAX); then the world itself grows (width and/or depth, via the contract's
     * growOpsFor, up to SHELL_MAX). In a classic world with no rooms the room IS the world: it fills
     * first and grows only when full.
     */
    place(e: WorldEntity, mode: Placement, near?: { x: number; z: number }, roomId?: string): Transform | undefined {
        let room = roomId ?? this.targetRoom ?? (e.kind === 'room' ? undefined : this.defaultRoom(e, near));
        const prefer = near ?? this.relatedPoint(e, room);
        let fellOut: string | undefined;
        const startOps = this.ops.length;
        for (let attempt = 0; attempt < 80; attempt++) {
            const target = room ? this.draft.entities.find((x): x is RoomEntity => x.id === room && x.kind === 'room') : undefined;
            const region = target ? roomRegion(target) : worldRegion(this.draft);
            let spot: Transform | undefined;
            for (const t of candidates(this.draft, e, mode, prefer, region)) { if (spot && this.inTheWay(e, t) || !fits(this.draft, e, t, new Set())) continue; if (!this.inTheWay(e, t)) { spot = t; break; } spot = t; }
            for (const t of spot ? [spot] : []) {
                if (fellOut && !this.roomAt(t)) this.notes.push(`“${fellOut}” is full and cannot grow, so the new ${KIND_NAME[e.kind]} stands just outside it.`);
                return t;
            }
            if (target) {
                if (this.growRoom(target, e)) continue;
                this.rollback(startOps); // look7: resizes that did not make room are not part of the plan
                fellOut = entityName(target);
                room = undefined;
                continue;
            }
            if (this.keepKit && e.kind !== 'room' && activeKit(this.draft)) { // look7 K121: growing the finished room threw its look away without a word
                this.notes.push(`This room is full, and it cannot grow and keep its look. For more space say “add a room called Studio”: it comes as its own floor.`); return undefined;
            }
            if (!this.growWorld(e, prefer)) break;
        }
        this.notes.push(`There is no free spot for the ${KIND_NAME[e.kind]}, even in a ${SHELL_MAX} × ${SHELL_MAX} m world. Remove something first.`);
        return undefined;
    }

    /** The room a new thing goes into when the request does not name one. Undefined = the world itself. */
    defaultRoom(e: WorldEntity, near?: { x: number; z: number }): string | undefined {
        const list = rooms(this.draft);
        if (!list.length) return undefined;
        if (!near && !this.lastRefs.some(id => list.some(r => r.id === id)) && this.hereFloor && list.some(r => r.id === this.hereFloor)) return this.hereFloor; // look7: “add a desk here” went to HQ
        if (!near && list.every(r => r.floor) && !this.lastRefs.some(id => list.some(r => r.id === id))) return undefined; // look7: floors only: an unnamed thing goes in the room you are in, not on another floor
        if (near) return this.roomAt(near)?.id;
        const recent = this.lastRefs.map(id => this.draft.entities.find(x => x.id === id)).find((x): x is RoomEntity => x?.kind === 'room');
        if (recent) return recent.id;
        if (e.kind !== 'station' && e.kind !== 'monitor-wall' && e.kind !== 'web-wall' && e.kind !== 'review-screen' && e.kind !== 'mirror') return undefined;
        let best: RoomEntity | undefined, most = -1;
        for (const r of list.filter(x => !x.floor)) { const n = stations(this.draft).filter(d => this.roomAt(d.transform)?.id === r.id).length; if (n > most) { most = n; best = r; } }
        return best?.id;
    }

    roomAt(p: { x: number; z: number }): RoomEntity | undefined {
        return rooms(this.draft).find(r => { const b = roomRect(r); return p.x > b.minX && p.x < b.maxX && p.z > b.minZ && p.z < b.maxZ; });
    }

    /** Where related things are: other desks for a desk (the middle of their group), else undefined (region default). */
    relatedPoint(e: WorldEntity, roomId?: string): { x: number; z: number } | undefined {
        if (e.kind !== 'station') return undefined;
        const room = roomId ? this.draft.entities.find((x): x is RoomEntity => x.id === roomId && x.kind === 'room') : undefined;
        const desks = stations(this.draft).filter(d => room ? this.roomAt(d.transform)?.id === room.id : !this.roomAt(d.transform));
        if (!desks.length) return undefined;
        return { x: desks.reduce((a, d) => a + d.transform.x, 0) / desks.length, z: desks.reduce((a, d) => a + d.transform.z, 0) / desks.length };
    }

    /** Grow a room by one step (shorter side first; it may shift away from a neighbour). False = it cannot. */
    growRoom(room: RoomEntity, e: WorldEntity): boolean {
        const step = Math.max(2, Math.ceil(Math.max(...halfSize(e)) * 2));
        const sizes: Array<[number, number]> = room.width <= room.depth
            ? [[room.width + step, room.depth], [room.width, room.depth + step]]
            : [[room.width, room.depth + step], [room.width + step, room.depth]];
        for (const [w, d] of sizes) {
            const width = Math.min(ROOM_MAX, w), depth = Math.min(ROOM_MAX, d);
            if (width === room.width && depth === room.depth) continue;
            if (this.resizeRoomOps(room, width, depth, ` — so the new ${KIND_NAME[e.kind]} fits inside`)) return true;
        }
        return false;
    }

    /**
     * Plan the ops that make `room` width x depth: grow the world if needed, and when the room would run into
     * something outside it, try shifting it away (one side stays put). Its contents never end up outside.
     */
    resizeRoomOps(room: RoomEntity, width: number, depth: number, why: string): boolean {
        const contents = this.draft.entities.filter(x => x.kind !== 'room' && this.roomAt(x.transform)?.id === room.id);
        const inside = new Set(contents.map(x => x.id));
        const turned = Math.abs(Math.round(room.transform.rotation / (Math.PI / 2))) % 2 === 1;
        const dx = ((turned ? depth : width) - (turned ? room.depth : room.width)) / 2, dz = ((turned ? width : depth) - (turned ? room.width : room.depth)) / 2;
        const shifts: Array<[number, number]> = [[0, 0], [dx, 0], [-dx, 0], [0, dz], [0, -dz], [dx, dz], [-dx, dz], [dx, -dz], [-dx, -dz]];
        const seen = new Set<string>();
        for (const [sx, sz] of shifts) {
            const key = `${round(sx)},${round(sz)}`; if (seen.has(key)) continue; seen.add(key);
            const transform: Transform = { ...room.transform, x: round(room.transform.x + sx), z: round(room.transform.z + sz) };
            const next: RoomEntity = { ...room, width, depth, transform };
            const r = rectOf(next);
            if (contents.some(x => !within(rectOf(x), r, WALL_INSET))) continue;
            if (this.draft.entities.some(o => o.id !== room.id && !inside.has(o.id) && overlaps(r, rectOf(o), o.kind === 'room' ? 1 : 0.3))) continue;
            const grow = growOpsFor(this.draft, next, transform, 1);
            if (!grow) continue;
            const before = this.ops.length;
            const moved = sx !== 0 || sz !== 0;
            if (grow.every(op => this.push(op, ` — so “${entityName(room)}” can grow`))
                && (!moved || this.push({ op: 'move', id: room.id, transform }, ' — making space on its free side'))
                && this.push({ op: 'reshape', id: room.id, width, depth }, why)) return true;
            this.rollback(before);
        }
        return false;
    }

    /** Grow the world one step (width and/or depth) using the shared growOpsFor rule. False = at SHELL_MAX. */
    growWorld(e: WorldEntity, prefer?: { x: number; z: number }): boolean {
        const { width, depth } = this.draft.shell;
        const reach = entityRadius(e);
        const probe = (axis: 'x' | 'z'): Transform => {
            const size = axis === 'x' ? width : depth;
            const step = Math.max(4, Math.round(size * 0.15));
            const half = (size + step) / 2 - reach - 2;
            const sign = prefer && (axis === 'x' ? prefer.x : prefer.z) < 0 ? -1 : 1;
            return axis === 'x' ? { x: sign * half, z: 0, rotation: 0 } : { x: 0, z: sign * half, rotation: 0 };
        };
        const order: Array<'x' | 'z'> = width <= depth * 1.25 ? ['x', 'z'] : ['z', 'x'];
        for (const axis of order) {
            if ((axis === 'x' ? width : depth) >= SHELL_MAX) continue;
            const ops = e.kind === 'room' ? growOpsFor(this.draft, { ...e, transform: probe(axis) }, probe(axis), 1) : growOpsFor(this.draft, e, probe(axis));
            const clipped = ops ?? [{ op: 'shell', shell: axis === 'x' ? { width: Math.min(SHELL_MAX, width + Math.max(4, Math.round(width * 0.15))) } : { depth: Math.min(SHELL_MAX, depth + Math.max(4, Math.round(depth * 0.15))) } } as WorldOp];
            if (!clipped.length) continue;
            const before = this.ops.length;
            if (clipped.every(op => this.push(op, ` — so the new ${KIND_NAME[e.kind]} fits`))) return true;
            this.rollback(before);
        }
        return false;
    }

    /** Undo planned ops back to `count` (used when a multi-op growth step half fails). */
    rollback(count: number): void {
        while (this.ops.length > count) { this.ops.pop(); this.steps.pop(); }
        const res = this.ops.length ? applyWorldOps(this.world, this.ops) : { ok: true as const, world: this.world };
        if (res.ok) this.draft = res.world;
    }

    // ----- intents ------------------------------------------------------------------------
    run(prompt: string): void {
        let inherited: Intent | undefined, clearing = false, keeping = false;
        for (const raw of this.clauses(prompt)) {
            const spoken = (/\b(?:rename|name|called|named|call)\b/i.test(raw) ? raw.replace(/(?<!\b(?:to|called|named|as|pretty))[\s,]+(?:please|pls|plz)[\s.!]*$/i, '') : raw.replace(/[\s,]+(?:please|pls|plz|thanks|thank you)[\s.!]*$/i, '').replace(/(\shere)\s+(?:right )?now[\s.!]*$/i, '$1')).replace(/^(?:please|pls|can you|could you|would you|will you|let'?s|ok(?:ay)?|now|and|also|then|hermes,?|admin,?)\s+/i, '').replace(/^(?:please)\s+/i, ''), verbFirst = spoken.replace(/^(?:(?:i|we) (?:want|need)|(?:i|we)(?:'|’)?d like)\s+(?:(?:you|u)\s+)?(?:also\s+)?to\s+(?:also\s+)?/i, '');
            const changes = /^(?:remove|delete|get rid of|move|rename|lock|unlock|turn|rotate|swap)\s+(?!(?:a|an|another|some|more|\d+|two|three|four|five|six|seven|eight|nine|ten)\b)/i;
            const takesAway = /^(?:(?:remove|delete|get rid of|take out|throw (?:away|out))\s|clear\s+(?!(?:a|an|some|more|space|room for)\b)|drop\s+(?:the\s+)?(?:desk|station)\s+(?:\d+|[a-z]+)\s*$)/i;
            const clause = verbFirst !== spoken && (changes.test(verbFirst) || takesAway.test(verbFirst)) ? verbFirst : spoken; // “I want you to remove desk 1” added a desk
            let lower = ` ${clause.toLowerCase()} `;
            const call = /^\s*make\s+((?:the|my)\s+.+?)\s+(?:be\s+)?(?:called|named)\s+(.+?)\s*$/.exec(lower), callee = call ? this.lookup(call[1]) : []; // look7 K106: “make the first desk called Captain” added a desk
            if (call && callee.length === 1 && this.lastScore >= 200 && !/\b(?:in|inside|on|from|with|have|has|include|and)\b/.test(call[1]) && (callee[0].kind !== 'room' || this.exactRoom(call[1]) === callee[0])) { inherited = undefined; clearing = false;
                if (/\b(?:bigger|larger|smaller|wider|taller|face|facing|with|in|on|at|by|next|near|to)\b/.test(call[2])) { this.notes.push(`I am not sure where the new name of “${entityName(callee[0])}” ends. Put it in quotes, for example: rename ${call[1]} to "Captain".`); continue; }
                const to = `rename ${call[1]} to ${this.restoreCase(clause, call[2])}`; this.rename(to, ` ${to.toLowerCase()} `); continue; }
            const bareLine = !detectIntent(lower), keeps = /\b(?:keep|leave|not|never|don'?t|like|love|is|are|stays?|nice|touch|except|must|remain|save|ignore|uses?|using|still|need)\b/.test(lower);
            if (!bareLine) keeping = false;
            if (bareLine && (keeping || keeps && inherited === 'remove')) { keeping = true; clearing = false; inherited = undefined; this.notes.push(`I left this part alone: “${this.restore(clause)}”.`); continue; } // “Keep the meeting room” removed it
            if (clearing && bareLine && (this.exactRoom(lower) || /^\s*(?:all\s+)?(?:the\s+|my\s+)?[a-z]+\s+(?:in|from)\s+(?:the\s+|my\s+)?[a-z0-9 -]+$/.test(lower) && MANY_WORD.test(lower))) lower = ` clear${lower}`; // look7: “clear the meeting room, then the studio”
            clearing = /^\s*clear\b/.test(lower);
            const space = SPACE_LINE.exec(verbFirst.toLowerCase());
            if (space && !rooms(this.draft).some(r => plainWords(entityName(r)) === plainWords(verbFirst.replace(/^clear\s+(?:the\s+)?/i, '')))) { // review 20 S1: it planned to remove the desk next to that space
                inherited = undefined; this.notes.push('To make space, say what to move or remove, for example “move desk 2 left” or “remove the sofa”.'); continue;
            }
            const calledCopy = /\s(?:called|named)\s+(.+?)\s*$/i.exec(clause), times = /\s(\d+|two|three|four|five|six|seven|eight) times\s*$/, copyLine = (calledCopy ? lower.replace(/\s(?:called|named)\s+.+$/, ' ') : lower).replace(/\s(?:please|pls|plz|thanks)\s*$/, ' '), nTimes = times.exec(copyLine.trimEnd());
            const copy = /^\s*(?:(?:make|create|add|give me|i want|i need)\s+)?(?:(a|an|one|another|two|three|four|five|six|seven|eight|\d+)\s+)?(?:more\s+)?(?:copy|copies|duplicates?|clones?)\s+of\s+(.+?)\s*$/.exec(copyLine.trimEnd().replace(times, '')) ?? /^\s*(?:copy|duplicate|clone)()\s+(.+?)\s*$/.exec(copyLine.trimEnd().replace(times, '')); // look7 K129
            if (copy) { const n = nTimes?.[1] ?? copy[1]; inherited = undefined; this.copyThing(copy[2], n ? NUMBER_WORDS[n] ?? Number(n) : 1, calledCopy ? this.restore(calledCopy[1]) : undefined); continue; }
            const swap = /^\s*(?:swap|switch|exchange)\s+(?:places of\s+|the places of\s+)?(.+?)\s+(?:and|with)\s+(.+?)(?:\s+(?:around|over|places))?\s*$/.exec(lower); // look7 K117
            if (swap && !/\bto\b/.test(lower)) {
                inherited = undefined; // “the plan desk” is “Plan · Hermes” when only one desk has that word
                const a = this.wordNamed(swap[1]) ?? this.one(swap[1], 'thing'), b = a && (this.wordNamed(swap[2]) ?? this.one(swap[2], 'thing', e => e.id !== a.id));
                if (!a || !b || a.id === b.id || this.locked(a) || this.locked(b)) continue;
                if (a.kind !== b.kind || a.kind === 'room') { this.notes.push('I can swap two things of the same kind, for example two desks.'); continue; }
                const ta = { ...a.transform }, tb = { ...b.transform }; this.push({ op: 'move', id: a.id, transform: tb }); this.push({ op: 'move', id: b.id, transform: ta }); this.lastRefs = [a.id, b.id]; continue;
            }
            if (this.facePair(lower)) { inherited = undefined; continue; } // look7 K150
            if (WHOLE_WORLD_RE.test(lower)) { inherited = undefined; this.wholeWorld(clause, lower); continue; } // sky:merge M7
            const look = detectIntent(lower) === 'add' ? CHANGE_ONE.exec(lower) : null, thing = look ? this.lookup(look[1]) : []; // look7 K88: “make desk five red” added a desk
            if (look && thing.length > 1 && !SIZE_CHANGE.test(look[2]) && thing.every(e => e.kind === 'decor')) { inherited = undefined; this.notes.push(`I cannot change the colour or look of “${entityName(thing[0])}”. I can move, turn, rename or remove it.`); continue; }
            if (look && thing.length > 1 && this.lastScore >= 200) { inherited = undefined; this.notes.push(`${thing.length} things match “${this.restore(look[1]).trim()}”: ${thing.slice(0, 5).map(e => `“${entityName(e)}”`).join(', ')}. Rename one first, then say which one to change.`); continue; }
            if (look && thing.length === 1 && this.lastScore >= 200) {
                if (SIZE_CHANGE.test(look[2]) && !['room', 'monitor-wall', 'web-wall'].includes(thing[0].kind)) { inherited = undefined; this.notes.push(`I cannot change the size of “${entityName(thing[0])}”. I can resize rooms, monitor walls and web walls.`); }
                else if (SIZE_CHANGE.test(look[2])) { inherited = undefined; this.resize(lower); if (!this.ops.length && !this.notes.length) this.notes.push(`I cannot change the size of “${entityName(thing[0])}”.`); }
                else { inherited = undefined; this.notes.push(`I cannot change the colour or look of “${entityName(thing[0])}”. I can move, turn, rename or remove it.`); }
                continue;
            }
            const intent = detectIntent(lower) ?? inherited ?? (hasAddable(lower) ? 'add' : undefined);
            if (!intent) { this.notes.push(`I did not understand “${this.restore(clause)}”.`); continue; }
            inherited = intent === 'arrange' || intent === 'theme' || intent === 'name' || intent === 'room-size' || intent === 'open' || intent === 'door' ? undefined : intent;
            try { this.handle(intent, clause, lower); }
            catch (error) { this.notes.push(`Could not plan “${this.restore(clause)}”: ${error instanceof Error ? error.message : String(error)}`); }
        }
    }

    handle(intent: Intent, clause: string, lower: string): void {
        switch (intent) {
            case 'add': return this.add(clause, lower);
            case 'remove': return this.remove(lower);
            case 'move': return this.move(lower);
            case 'rotate': return this.rotate(lower);
            case 'rename': return this.rename(clause, lower);
            case 'name': return this.nameWorld(clause, lower);
            case 'lock': case 'unlock': return this.lock(lower, intent === 'lock');
            case 'arrange': return this.arrange(lower);
            case 'link': case 'unlink': return this.link(lower, intent === 'link');
            case 'resize': return this.resize(lower);
            case 'theme': return this.theme(lower);
            case 'room-size': return this.roomSize(lower);
            case 'open': return this.openWorld(lower);
            case 'door': return this.door(lower);
        }
    }

    /** look7 K129: real copies, with the same tabs, next to the first one. */
    copyThing(ref: string, wanted: number, called?: string): void {
        const from = this.wordNamed(ref) ?? this.one(ref, 'thing'); if (!from) return;
        if (from.kind === 'room') { this.notes.push('I cannot copy a whole room. Say “add a room called Studio” for one more.'); return; }
        const count = clamp(Math.floor(wanted) || 1, 1, 8), made: string[] = [];
        if (wanted > count) this.notes.push(`I can make at most ${count} copies at a time.`);
        for (let i = 0; i < count; i++) {
            if (from.kind === 'station' && stations(this.draft).length >= WORLD_MAX_STATIONS) { this.notes.push(`A world holds at most ${WORLD_MAX_STATIONS} desks, so ${made.length} of ${count} copies were planned.`); break; }
            const base = called ?? `${entityName(from)} copy`, taken = (t: string): boolean => this.draft.entities.some(x => entityName(x) === t); let no = i + 1; while (count > 1 || taken(base) ? taken(`${base} ${no}`) : false) no++;
            const label = this.labelOr(count > 1 || taken(base) ? `${base} ${no}` : base), e = JSON.parse(JSON.stringify(from)) as WorldEntity;
            e.id = this.uniqueId(label); e.label = label; if (e.kind === 'station') e.station.name = label; if (e.kind === 'decor') delete e.kitGroup;
            const spot = this.place(e, isWallThing(e) ? 'wall' : 'near', { x: from.transform.x, z: from.transform.z }); if (!spot) break;
            e.transform = spot; if (!this.push({ op: 'add', entity: e })) break;
            made.push(e.id);
        }
        if (made.length) this.lastRefs = made;
    }

    /** look7: “in HQ” said on another floor means the main place. */
    add(clause: string, lower: string): void {
        const was = this.hereFloor; if (MAIN_PLACE.test(lower) && !this.roomRefIn(lower)) this.hereFloor = undefined;
        try { this.addHere(clause, lower); } finally { this.hereFloor = was; }
    }
    private addHere(clause: string, lower: string): void {
        let kind = addKind(lower);
        // sky:merge M7 — a style-kit catalogue prop ("an armchair", "a money tree", "a sofa from the kit").
        const kitProp = this.kitPropIn(lower, kind);
        if (kitProp) kind = kitProp.prop.fallback;
        const inRoom = /^(.*?)\s(?:in|inside|into|to|on)\s+(?:the|my|this|that)\s+(.+)$/.exec(lower);
        if (kind === 'room' && inRoom && !/\b(rooms?|wings?|lounges?|offices?|labs?)\b/.test(inRoom[1])) {
            const thing = stripVerb(inRoom[1]).replace(/^\s*(?:a|an|the|some)\s+/, '').trim();
            this.notes.push(`I do not have ${thing ? `“${this.restore(thing)}”` : 'that'} to add. I can add desks, screens, web walls, sofas, plants, lamps, rugs, bookshelves and whiteboards.`); return;
        }
        if (!kind) { this.notes.push(`I could not tell what to add in “${this.restore(clause)}”.`); return; }
        // look7 K113: a desk that is only the place or the subject is not the thing to add (“a cat on desk 2”, “make the desks closer together”)
        if (kind === 'station' && !kitProp) {
            // only the thing itself: without “i want to add”, “give me”, “a”, “two more”
            const said = lower.trim().replace(/^(?:(?:i|we) (?:want|need)|i'?d like)\s+(?:(?:you|u)\s+)?(?:also\s+)?(?:to\s+)?(?:also\s+)?/, '').replace(/^(?:add|have|put|place|get|make|create|build|give(?:\s+(?:me|us))?|install|insert|include|spawn|set ?up)\s+/, '');
            const refuse = (thing: string): void => { this.notes.push(`I do not have “${this.restore(thing).trim()}” to add. I can add desks, screens, web walls, sofas, plants, lamps, rugs, bookshelves and whiteboards.`); };
            const same = /^(?:the|my|our|all|both|these|those)\s+(?:\S+\s+)?(?:desks|stations|workstations|terminals)\b/.test(said) || /^desks?\b.*\b(?:closer|nearer|apart|more space)\b/.test(said);
            const subject = /^\s*make\s+(?:the|my)\s+(\S+(?:\s+\S+)?)\s*$/.exec(lower), there = subject ? this.lookup(subject[1]) : [];
            if (same || subject && !agentsIn(subject[1]) && there.length === 1 && this.lastScore >= 200) { this.notes.push(`I could not tell what to change in “${this.restore(clause)}”.`); return; }
            const given = /^(?:the\s+|my\s+)?(?:desk|station)\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:a|an|some)\s+(.+)$/.exec(said);
            if (given && !addKind(` ${given[1]} `)) { refuse(given[1]); return; }
            const placed = /^(.*?)\s(?:between|on|onto|on top of|next to|near|beside|behind|in front of|under|over|above|around|against|to|by|at|for(?=\s+(?:the\s+|my\s+)?(?:desk|station)\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b))\s/.exec(`${said} `);
            const wanted = placed ? placed[1].replace(/^(?:(?:a|an|the|another|one more|one|some|more|few|new|second|third|extra|next|\d+|two|three|four|five|six|seven|eight)(?:\s+|$))*/, '').trim() : '';
            if (wanted && !/\b(?:at|on|to|by) (?:a|another) (?:new|separate|extra|second) (?:desk|station)\b/.test(said) && !addKind(` ${wanted} `) && !/\u0001/.test(wanted) && !agentsIn(wanted) && !/^(?:work(?:place|space)?|(?:work ?)?place|somewhere|spot|area|seat)$/.test(wanted)) { refuse(wanted); return; }
        }
        if (kitProp?.prop.category === 'table') { const extra = /\swith\s+(.+)$/.exec(lower)?.[1]; if (extra) this.notes.push(`This adds the table only. For the rest, say “add ${this.restore(extra).trim()} next to the table”.`); } // look7: the table was dropped without a word
        const kindIndex = kitProp ? kitProp.index : kindPosition(lower, kind);
        const count = Math.max(1, Math.min(8, countBefore(lower, kindIndex)));
        const name = extractName(lower, clause, this);
        const size = sizeWord(lower);
        if (kind === 'room') return this.addRooms(clause, lower, count, name);
        // w4:big — "add 5 desks to the next room / a new room / another room": a new room holding them.
        if (kind === 'station' && NEW_ROOM_RE.test(lower)) {
            const rest = lower.replace(NEW_ROOM_PHRASE_RE, ' ').trim().replace(/^(?:add|put|place|create|build|make|give me|set up|get)\s+/, '').trim();
            const synth = ` add a room with ${/^\d|^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/.test(rest) ? rest : `${count} ${rest}`} `;
            const id = this.addRoom(clause, synth, name, 0);
            if (id) this.lastRefs = [id];
            return;
        }
        const into = this.roomRefIn(lower);
        const previous = this.targetRoom;
        if (into) this.targetRoom = into.id;
        const own = kind === 'station' && count > 1 ? deskNames(clause, count, this) : [];
        try {
            if (own.length) { const ids: string[] = []; for (const label of own) { const id = this.addOne(kind, lower, label, size, kitProp?.prop); if (!id) break; ids.push(id); } if (ids.length) this.lastRefs = ids; }
            else this.addMany(kind, lower, count, name, size, kitProp?.prop);
        } finally { this.targetRoom = previous; }
    }

    /**
     * sky:merge M7 — the catalogue prop a clause asks for. Used when the clause names the kit ("from the kit"),
     * names a thing only the catalogue has ("armchair", "coffee table"), or the target is a skyline world/room.
     */
    kitPropIn(lower: string, kind: EntityKind | DecorKind | undefined): { prop: StyleKitProp; index: number } | undefined {
        if (kind && !DECOR_WORDS.some(([k]) => k === kind)) return undefined; // desks, walls and rooms are never props
        const head = lower.replace(/\u0001\d+\u0001/g, ' ').split(/\s(?:in|inside|into|within|to|next to|near|beside|by|close to|behind|around|under|opposite|facing|called|named|with)\s/)[0];
        let found = findProp(head);
        const t = head.search(/\btables?\b/), other = (re: RegExp): boolean => { const m = re.exec(head); return !!m && (m.index < t || /^tables?[\s-]+(?:style\s+)?$/.test(head.slice(t, m.index))); };
        if (found?.word === 'table' && DECOR_WORDS.some(([, re]) => other(re))) found = findProp(head.replace(/\btables?\b/g, w => ' '.repeat(w.length))); // look7: “a table lamp” is a lamp
        if (!found) {
            if (kind && KIT_RE.test(lower)) this.notes.push(`The style kit has no ${kind}, so a plain one is used.`);
            return undefined;
        }
        const room = this.roomRefIn(lower);
        const skyline = (room?.theme ?? this.draft.shell.theme) === 'skyline';
        // A catalogue-only word ("armchair") or a specific name ("money tree") picks the model anywhere; a plain decor word ("a plant") only in kit context.
        const specific = /\s/.test(found.word) || !DECOR_WORDS.some(([, re]) => re.test(` ${found.word} `));
        return !kind || specific || KIT_RE.test(lower) || skyline ? { prop: found.prop, index: found.index } : undefined;
    }

    /** sky:merge M7 — "make me a <description> world": the nearest template (style-kit worlds first) replaces the world. */
    wholeWorld(clause: string, lower: string): void {
        const locked = stations(this.draft).filter(e => e.station.locked);
        if (locked.length) { this.notes.push(`A new world would remove locked desks (${locked.map(e => `“${entityName(e)}”`).join(', ')}). Unlock them first.`); return; }
        const pick = nearestTemplate(lower);
        const before = this.ops.length;
        for (const e of [...this.draft.entities]) if (this.draft.entities.some(x => x.id === e.id) && !this.push({ op: 'remove', id: e.id })) { this.rollback(before); return; } // a removed desk takes its mirrors
        const t = pick.template.world.shell;
        if (!this.push({ op: 'shell', shell: { theme: t.theme, width: t.width, depth: t.depth, open: !!t.open } }, ` — from the “${pick.template.label}” template`)) { this.rollback(before); return; }
        for (const e of pick.template.world.entities) if (!this.push({ op: 'add', entity: JSON.parse(JSON.stringify(e)) as WorldEntity })) { this.rollback(before); return; }
        const given = extractName(lower, clause, this);
        this.push({ op: 'name', name: given ?? pick.template.label });
        this.lastRefs = [];
        this.notes.push(`New world from the “${pick.template.label}” template${pick.kit ? ` (the ${pick.kit.label} style kit)` : ''}: it replaces everything in the current world when you press Apply.`);
    }

    addMany(kind: EntityKind | DecorKind, lower: string, count: number, name: string | undefined, size: number, prop?: StyleKitProp): void {
        const added: string[] = [];
        for (let i = 0; i < count; i++) {
            if (this.draft.entities.length >= WORLD_MAX_ENTITIES) { this.notes.push(`A world holds at most ${WORLD_MAX_ENTITIES} things, so ${count - i} were not added.`); break; }
            const label = name ? (count > 1 ? `${name} ${i + 1}` : name) : undefined;
            const id = this.addOne(kind, lower, label, size, prop);
            if (!id) break;
            added.push(id);
        }
        if (added.length) this.lastRefs = added;
    }

    addOne(kind: EntityKind | DecorKind, lower: string, given: string | undefined, size: number, prop?: StyleKitProp): string | undefined {
        if (kind === 'station') {
            if (stations(this.draft).length >= WORLD_MAX_STATIONS) { this.notes.push(`A world holds at most ${WORLD_MAX_STATIONS} desks.`); return undefined; }
            const agents = AGENT_WORDS.filter(([, re]) => re.test(lower)).map(([k]) => k);
            const primary = agents.find(a => a !== 'shell');
            const used = new Set(stations(this.draft).map(s => plainWords(entityName(s))));
            let index = stations(this.draft).length; while (used.has(`desk ${ORDINALS[index] ?? index + 1}`) || used.has(`desk ${index + 1}`)) index++; // look7 K151: “Desk six” twice
            const defaultName = primary && primary !== 'hermes' ? `${TAB_TITLE[primary]} desk` : `Desk ${ORDINALS[index] ?? index + 1}`;
            const name = given ?? (primary ? undefined : deskWord(lower)) ?? defaultName;
            const station: StationConfig = primary === 'hermes' || (!primary && !agents.includes('shell'))
                ? defaultStation(name, 'hermes')
                : primary
                    ? { name, kind: 'shell', tabs: [{ name: TAB_TITLE[primary], kind: primary }, { name: 'Shell', kind: 'shell' }], locked: false }
                    : defaultStation(name, 'shell');
            for (const extra of agents) if (extra !== primary && extra !== 'shell' && !station.tabs.some(t => t.kind === extra) && station.tabs.length < 8) station.tabs.splice(station.tabs.length - 1, 0, { name: TAB_TITLE[extra], kind: extra });
            const profile = extractProfile(lower, this);
            if (profile) station.profile = profile;
            if (/\blocked\b/.test(lower)) station.locked = true;
            const entity: StationEntity = { id: this.uniqueId(name), kind: 'station', label: name, transform: { x: 0, z: 0, rotation: 0 }, station };
            const near = this.nearRef(lower);
            const slot = this.slots.shift();
            const t = (slot && fits(this.draft, entity, slot, new Set()) ? slot : undefined) ?? this.place(entity, near ? 'near' : 'floor', near ?? slot); if (!t) return undefined;
            entity.transform = t;
            return this.push({ op: 'add', entity }) ? entity.id : undefined;
        }
        if (kind === 'monitor-wall') {
            const target = this.linkTarget(lower);
            const dims = dimensions(lower);
            const [width, height] = dims ?? (size > 1.6 ? [6, 3] : size > 1.1 ? [4, 2.25] : size < 0.9 ? [1.6, 0.9] : [2.4, 1.35]);
            const label = this.labelOr(label0(given, target ? `Monitor wall · ${entityName(target)}` : 'Monitor wall'));
            const entity: WorldEntity = { id: this.uniqueId(label), kind: 'monitor-wall', label, width: clamp(width, 0.6, 8), height: clamp(height, 0.4, 4), elevation: round(clamp(3 - clamp(height, 0.4, 4) - 0.15, 0.3, 1.0)), transform: { x: 0, z: 0, rotation: 0 } };
            if (target) entity.link = target.id;
            const near = target ? { x: target.transform.x, z: target.transform.z - 1.5 } : this.nearRef(lower);
            const t = (target && this.behind(entity, target)) || this.place(entity, 'wall', near); if (!t) return undefined;
            entity.transform = t;
            return this.push({ op: 'add', entity }) ? entity.id : undefined;
        }
        if (kind === 'web-wall') {
            const home = extractUrl(this.restore(lower), this);
            const dims = dimensions(lower);
            const [width, height] = dims ?? (size > 1.1 ? [4.8, 2.7] : size < 0.9 ? [1.6, 0.9] : [3.2, 1.8]);
            const label = this.labelOr(label0(given, home ? `Web · ${new URL(home).hostname}` : 'Web wall'));
            const entity: WorldEntity = { id: this.uniqueId(label), kind: 'web-wall', label, width: clamp(width, 0.8, 8), height: clamp(height, 0.6, 4), elevation: round(clamp(3 - clamp(height, 0.6, 4) - 0.15, 0.3, 1.0)), transform: { x: 0, z: 0, rotation: 0 } };
            if (home) entity.home = home;
            // promise-agent fix 2: a page Omo made hangs where Omo chose (a solid wall, eye height), when it fits there.
            const spot = this.wallSpot;
            const chosen: Transform | undefined = spot && !dims && size === 1 ? { x: round(spot.x), z: round(spot.z), rotation: spot.rotation } : undefined;
            if (chosen && spot && fits(this.draft, { ...entity, elevation: round(clamp(spot.elevation, 0.3, 1.6)), transform: chosen }, chosen, new Set())) {
                this.wallSpot = undefined; entity.elevation = round(clamp(spot.elevation, 0.3, 1.6)); entity.transform = chosen;
                return this.push({ op: 'add', entity }) ? entity.id : undefined;
            }
            const t = this.place(entity, 'wall', this.nearRef(lower)); if (!t) return undefined;
            entity.transform = t;
            return this.push({ op: 'add', entity }) ? entity.id : undefined;
        }
        if (kind === 'mirror') {
            const target = this.linkTarget(lower) ?? (stations(this.draft).length === 1 ? stations(this.draft)[0] : undefined);
            if (!target) { this.notes.push('A mirror shows a desk. Say which desk, for example “add a mirror of desk two”.'); return undefined; }
            const label = this.labelOr(label0(given, `Mirror · ${entityName(target)}`));
            const entity: WorldEntity = { id: this.uniqueId(label), kind: 'mirror', label, link: target.id, transform: { x: 0, z: 0, rotation: 0 } };
            const t = this.place(entity, 'wall', { x: target.transform.x, z: target.transform.z }); if (!t) return undefined;
            entity.transform = t;
            return this.push({ op: 'add', entity }) ? entity.id : undefined;
        }
        if (kind === 'review-screen') {
            const label = this.labelOr(label0(given, 'Code review'));
            const entity: WorldEntity = { id: this.uniqueId(label), kind: 'review-screen', label, transform: { x: 0, z: 0, rotation: 0 } };
            const t = this.place(entity, 'wall', this.nearRef(lower)); if (!t) return undefined;
            entity.transform = t;
            return this.push({ op: 'add', entity }) ? entity.id : undefined;
        }
        // decor
        const decor = kind as DecorKind;
        const entity = (prop ? propEntity(this.uniqueId(given ?? prop.label), prop, { x: 0, z: 0, rotation: 0 }, given) : { id: this.uniqueId(given ?? decor), kind: 'decor', decor, transform: { x: 0, z: 0, rotation: 0 } }) as Extract<WorldEntity, { kind: 'decor' }>; // sky:merge M7
        if (given) entity.label = given;
        if (size !== 1) entity.scale = clamp(size * (prop?.scale ?? 1), 0.25, 4);
        const wall = decor === 'window' || decor === 'whiteboard' || decor === 'bookshelf';
        const corner = /\bcorners?\b/.test(lower);
        const W = this.draft.shell.width / 2, D = this.draft.shell.depth / 2;
        const named = this.nearRef(lower);
        // look7: "put a plant here", said on a separate floor, went to a corner of HQ
        const here = !named && !this.targetRoom && !this.lastRefs.some(id => this.draft.entities.some(x => x.id === id && x.kind === 'room')) && this.hereFloor
            ? this.draft.entities.find((x): x is RoomEntity => x.id === this.hereFloor && x.kind === 'room') : undefined;
        if (here) {
            const c = CORNERS(here.width / 2, here.depth / 2)[this.draft.entities.filter(e => e.kind === 'decor').length % 4], cx = here.transform.x, cz = here.transform.z;
            const spot = corner || decor === 'plant' || decor === 'lamp' || decor === 'crystal' ? { x: cx + c.x, z: cz + c.z } : decor === 'rug' ? { x: cx, z: cz + 0.5 } : undefined;
            const t = this.place(entity, wall ? 'wall' : 'floor', spot, here.id); if (!t) return undefined;
            entity.transform = t;
            return this.push({ op: 'add', entity }) ? entity.id : undefined;
        }
        const near = named ?? (corner || decor === 'plant' || decor === 'lamp' || decor === 'crystal'
            ? CORNERS(W, D)[this.draft.entities.filter(e => e.kind === 'decor').length % 4]
            : decor === 'rug' ? { x: 0, z: 0.5 } : decor === 'sofa' ? { x: 0, z: D - 2.2 } : undefined);
        const t = this.place(entity, wall ? 'wall' : 'floor', near); if (!t) return undefined;
        entity.transform = t;
        return this.push({ op: 'add', entity }) ? entity.id : undefined;
    }


    // ----- w3:admin rooms and the open world ----------------------------------------------
    /** "in / inside / into the research room" → that room (only a specific match, never the bare word). */
    roomRefIn(lower: string): RoomEntity | undefined {
        const m = /\b(?:in|inside|into|within|to)\s+(?:the\s+)?(.+)$/.exec(lower); // w4:big: "add 5 desks to the lounge"
        if (!m || !rooms(this.draft).length) return undefined;
        const found = this.lookup(m[1], e => e.kind === 'room');
        if (found.length === 1 && this.lastScore >= 200) return found[0] as RoomEntity;
        if (MAIN_PLACE.test(lower)) return undefined;
        if (found.length === 1 && rooms(this.draft).length === 1) { const only = found[0] as RoomEntity; return only.floor && /\bthis\b/.test(m[1]) && this.hereFloor !== only.id ? undefined : only; } // look7: “this room”, said in HQ, is not the other floor
        return undefined;
    }

    /** look7: the text is exactly one room's name (“the studio”), nothing more. */
    exactRoom(text: string, min = 2): RoomEntity | undefined {
        const said = plainWords(this.restore(text)).replace(/^(?:the|my)\s+/, '').replace(/\s+(?:please|pls|too|as well)$/, '');
        const hit = rooms(this.draft).filter(r => this.aliases(r).some(([a, weight]) => weight >= min && plainWords(a) === said));
        return hit.length === 1 ? hit[0] : undefined;
    }

    /** A specific room named in the text ("the research room", "the lounge"); undefined for just "the room". */
    roomRef(lower: string): RoomEntity | undefined {
        if (!rooms(this.draft).length) return undefined;
        const found = this.lookup(lower, e => e.kind === 'room');
        return found.length === 1 && this.lastScore >= 200 ? found[0] as RoomEntity : undefined;
    }

    /**
     * A classic walled world with no rooms becomes an open world whose old walls are kept as a room
     * ("Main room") of the same size in the same place, so nothing moves and the room looks the same.
     */
    openUp(): boolean {
        const shell = this.draft.shell;
        if (shell.open) return true;
        if (rooms(this.draft).some(r => !r.floor)) return this.push({ op: 'shell', shell: { open: true } }, ' — rooms stay as they are');
        if (shell.width > ROOM_MAX || shell.depth > ROOM_MAX) return this.push({ op: 'shell', shell: { open: true } });
        const before = this.ops.length;
        const main: RoomEntity = { id: this.uniqueId('main-room'), kind: 'room', label: 'Main room', transform: { x: 0, z: 0, rotation: 0 }, width: shell.width, depth: shell.depth, doors: ['front'] };
        if (this.push({ op: 'shell', shell: { open: true } }, ' — the old walls become the “Main room”') && this.push({ op: 'add', entity: main }, ' — the place you had, as a plain room')) return true;
        this.rollback(before);
        return false;
    }

    openWorld(lower: string): void {
        if (/\b(close|closed|walled|walls back)\b/.test(lower) && !/\bopen\b/.test(lower)) { if (this.draft.shell.open) this.push({ op: 'shell', shell: { open: false } }); else this.notes.push('The world already has outer walls.'); return; }
        if (this.draft.shell.open) { this.notes.push('The world is already open. Say “make the world bigger” for more ground.'); return; }
        if (!this.openUp()) return;
        const { width, depth } = this.draft.shell;
        const w = Math.min(SHELL_MAX, Math.max(160, width + 24)), d = Math.min(SHELL_MAX, Math.max(160, depth + 24)); // w4:big (was 60 x 50)
        if (w !== width || d !== depth) this.push({ op: 'shell', shell: { width: w, depth: d } }, ' — open ground around the room');
    }

    /** "add a room for research (with 4 desks)", "add a research wing", "add a lounge", "add a room called Ops". */
    addRooms(clause: string, lower: string, count: number, given: string | undefined): void {
        const list = roomNames(clause, this); // look7 K91: “3 rooms: frontend, backend and design”
        if (count > 1 && list.names.length > count) { this.notes.push(`You asked for ${count} rooms, but I read ${list.names.length} names: ${list.names.map(x => `“${x}”`).join(', ')}. Put each name in quotes.`); return; }
        const n = Math.max(1, Math.min(8, Math.max(count, list.names.length)));
        const added: string[] = [];
        for (let i = 0; i < n; i++) {
            if (this.draft.entities.length >= WORLD_MAX_ENTITIES) { this.notes.push(`A world holds at most ${WORLD_MAX_ENTITIES} things.`); break; }
            const own = list.names[i], text = own ? `add a room called ${own}${list.tail}` : '';
            const id = own ? this.addRoom(text, ` ${text.toLowerCase()} `, own, 0) : this.addRoom(clause, lower, given && !list.names.length ? (n > 1 ? `${given} ${i + 1}` : given) : undefined, n > 1 ? i + 1 : 0);
            if (!id) break;
            added.push(id);
        }
        if (added.length) this.lastRefs = added;
    }

    /** look7: opening up a finished room (penthouse, office hall) to add a second one threw its look away. Add a floor. */
    addRoomAsFloor(label: string, desks: number, lounge: boolean, lower: string): string | undefined {
        const module = lounge ? 'lounge' : /\b(library|reading|books?)\b/.test(lower) ? 'library' : 'studio';
        const ops = addFloorOps(this.draft, module);
        if (!ops.length) { this.notes.push('This place already has the most floors it can hold.'); return undefined; }
        const max = ops.length - 1, things = desks ? [] : DECOR_WORDS.filter(([, re]) => re.test(/\bwith\b(.*)$/.exec(lower)?.[1] ?? '')).map(([k]) => k), keep = desks ? Math.min(desks, max) : module === 'studio' && !things.length ? max : 0;
        const room = (ops[0] as { entity: RoomEntity }).entity;
        if (!this.push({ op: 'add', entity: { ...room, label } }, ' — its own floor, so this room stays as it is')) return undefined;
        ops.slice(1, 1 + keep).forEach((op, i) => {
            const e = (op as { entity: StationEntity }).entity, name = `${label} desk${keep > 1 ? ` ${i + 1}` : ''}`;
            const asked = AGENT_WORDS.filter(([k, re]) => k !== 'shell' && re.test(lower)).sort((a, b) => lower.search(a[1]) - lower.search(b[1])), agent = asked.length ? asked[i % asked.length][0] : undefined; // review S4, R13: the agents that were asked for, in turn
            const station = agent ? { ...e.station, name, kind: 'shell' as const, tabs: [{ name: TAB_TITLE[agent], kind: agent }, { name: 'Shell', kind: 'shell' as TabKind }] } : { ...e.station, name };
            this.push({ op: 'add', entity: { ...e, label: name, station: station as StationEntity['station'] } });
        });
        if (things.length) { const was = this.targetRoom; this.targetRoom = room.id; try { for (const k of things) this.addMany(k, ` add a ${k} `, thingCount(lower, DECOR_WORDS.find(([d]) => d === k)![1]), undefined, 1); } finally { this.targetRoom = was; } } // look7: “a room with a sofa” gave three desks and no sofa
        if (desks > keep) this.notes.push(`A new floor starts with ${keep} desk${keep === 1 ? '' : 's'}.`);
        this.notes.push(`To go there: Ctrl+K, then “Go to ${label}”.`);
        return room.id;
    }
    addRoom(clause: string, lower: string, given: string | undefined, index: number): string | undefined {
        const noun = (/\b(wings?|lounges?|offices?|labs?|rooms?)\b/.exec(lower)?.[1] ?? 'room').replace(/s$/, '');
        const purpose = roomPurpose(lower, noun);
        const label = this.labelOr(given ?? (noun === 'lounge' && !purpose ? `Lounge${index ? ` ${index}` : ''}` : `${titleCase(purpose ?? (rooms(this.draft).length ? `Room ${rooms(this.draft).length + 1}` : 'New'))} ${noun}${index ? ` ${index}` : ''}`.replace(/^(Room \d+) room/, '$1')));
        const desks = deskCountIn(lower);
        const lounge = noun === 'lounge' || /\b(lounge|break|chill|relax)\b/.test(purpose ?? '');
        const dims = roomDims(lower);
        const cols = desks <= 1 ? 1 : desks <= 4 ? 2 : desks <= 9 ? 3 : 4, rows = Math.max(1, Math.ceil(desks / cols));
        const [width, depth] = dims ?? (desks ? [Math.ceil(cols * 4.4 + 2.4), Math.ceil(rows * 3.2 + 4.4)] : lounge ? [9, 7] : [10, 8]);
        const room: RoomEntity = { id: this.uniqueId(label), kind: 'room', label, width: clamp(Math.max(8, width), ROOM_MIN, ROOM_MAX), depth: clamp(Math.max(6, depth), ROOM_MIN, ROOM_MAX), transform: { x: 0, z: 0, rotation: 0 } };
        if (!dims && this.keepKit && activeKit(this.draft)) return this.addRoomAsFloor(label, desks, lounge, lower); // look7
        const kit = kitIn(lower); // sky:merge M7 — "a skyline lounge", "a skyline-penthouse room called X"
        if (kit) room.theme = kit.theme;
        if (dims) { room.width = clamp(dims[0], ROOM_MIN, ROOM_MAX); room.depth = clamp(dims[1], ROOM_MIN, ROOM_MAX); }
        if (!this.openUp()) return undefined;
        const spot = this.placeRoom(room, this.nearRef(lower));
        if (!spot) return undefined;
        room.transform = { x: spot.x, z: spot.z, rotation: 0 };
        room.doors = [spot.door];
        if (!this.push({ op: 'add', entity: room })) return undefined;
        if (spot.neighbour) this.connect(spot.neighbour, room);
        // The room's own things go inside it.
        const previous = this.targetRoom;
        this.targetRoom = room.id;
        try {
            const cx = room.transform.x, minZ = room.transform.z - room.depth / 2;
            this.slots = Array.from({ length: desks }, (_, i): Transform => {
                const r = Math.floor(i / cols), inRow = r === rows - 1 ? desks - r * cols : cols, c = i - r * cols;
                return { x: round(cx + (c - (inRow - 1) / 2) * 4.4), z: round(minZ + 2.85 + r * 3.2), rotation: 0 };
            });
            if (desks) {
                const deskLower = (/\bwith\b(.*)$/.exec(lower)?.[1] ?? lower);
                const base = purpose ? `${titleCase(purpose)} desk` : `${label} desk`;
                this.addMany('station', ` ${deskLower} `, desks, base.slice(0, 50), 1);
                // addMany labels them "<base> 1..n"; a single desk keeps the plain name.
            }
            if (kit && (lounge || !desks)) { // sky:merge M7 — kit furniture from the catalogue
                for (const id of lounge ? KIT_LOUNGE : KIT_ROOM) { const prop = KIT_PROPS.find(k => k.id === id); if (prop) this.addMany(prop.fallback, ' add ', 1, undefined, 1, prop); }
            } else if (lounge && !desks) { this.addMany('sofa', ' add a sofa ', 1, undefined, 1); this.addMany('plant', ' add a plant ', 1, undefined, 1); }
            if (/\bmonitor walls?\b/.test(lower) || /\bscreens?\b/.test(lower)) this.addMany('monitor-wall', ' add a monitor wall ', 1, undefined, 1);
            if (/\bweb walls?\b/.test(lower)) this.addMany('web-wall', ' add a web wall ', 1, undefined, 1);
        } finally { this.targetRoom = previous; this.slots = []; }
        return room.id;
    }

    /**
     * A spot for a new room right next to the existing rooms (or, with none, next to the existing things),
     * 2 m apart, growing the world (width and/or depth, via growOpsFor) when the spot is past its edge.
     * Returns the doorway side facing the nearest existing area.
     */
    placeRoom(room: RoomEntity, near?: { x: number; z: number }): { x: number; z: number; door: WallSide; neighbour?: RoomEntity } | undefined {
        const hw = room.width / 2, hd = room.depth / 2, gap = 2;
        const floors = rooms(this.draft).filter(r => r.floor), list = rooms(this.draft).filter(r => !r.floor); // look7: next to a floor, the world grew to 388 m
        const things = this.draft.entities.filter(e => e.kind !== 'room' && !floors.some(f => within(rectOf(e), rectOf(f), 0)));
        const anchors: Array<{ rect: { minX: number; maxX: number; minZ: number; maxZ: number }; room?: RoomEntity }> = list.map(r => ({ rect: roomRect(r), room: r }));
        if (!anchors.length && things.length) {
            const xs = things.map(e => e.transform.x), zs = things.map(e => e.transform.z);
            anchors.push({ rect: { minX: Math.min(...xs) - 2, maxX: Math.max(...xs) + 2, minZ: Math.min(...zs) - 2, maxZ: Math.max(...zs) + 2 } });
        }
        const spots: Array<{ x: number; z: number; score: number; door: WallSide; neighbour?: RoomEntity }> = [];
        if (!anchors.length) spots.push({ x: 0, z: 0, score: 0, door: 'front' });
        const target = near ?? (() => { const a = anchors.map(x => x.rect); return a.length ? { x: (Math.min(...a.map(r => r.minX)) + Math.max(...a.map(r => r.maxX))) / 2, z: (Math.min(...a.map(r => r.minZ)) + Math.max(...a.map(r => r.maxZ))) / 2 } : { x: 0, z: 0 }; })();
        const ORDER: WallSide[] = ['right', 'left', 'back', 'front'];
        for (const a of anchors) {
            const r = a.rect;
            const cx = (r.minX + r.maxX) / 2, cz = (r.minZ + r.maxZ) / 2;
            ORDER.forEach((side, sideIndex) => {
                const alongX = side === 'back' || side === 'front';
                const span = alongX ? (r.maxX - r.minX) / 2 + hw : (r.maxZ - r.minZ) / 2 + hd;
                for (let off = 0; off <= span; off += 2) for (const sign of off ? [1, -1] : [1]) {
                    const x = alongX ? cx + sign * off : side === 'right' ? r.maxX + gap + hw : r.minX - gap - hw;
                    const z = alongX ? (side === 'front' ? r.maxZ + gap + hd : r.minZ - gap - hd) : cz + sign * off;
                    const door: WallSide = side === 'right' ? 'left' : side === 'left' ? 'right' : side === 'back' ? 'front' : 'back';
                    spots.push({ x: round(x), z: round(z), score: Math.hypot(x - target.x, z - target.z) + off * 0.5 + sideIndex * 0.25 + (side === 'front' ? 6 : 0), door, neighbour: a.room });
                }
            });
        }
        spots.sort((a, b) => a.score - b.score);
        for (const spot of spots.slice(0, 400)) {
            const t: Transform = { x: spot.x, z: spot.z, rotation: 0 };
            // Leave a few metres of open ground around the new room (a slightly bigger probe room).
            const grow = growOpsFor(this.draft, { ...room, width: room.width + 6, depth: room.depth + 6, transform: t }, t, 1);
            if (!grow) continue;
            const sim = grow.length ? applyWorldOps(this.draft, grow) : { ok: true as const, world: this.draft };
            if (!sim.ok || !fits(sim.world, room, t, new Set())) continue;
            if (grow.length && !grow.every(op => this.push(op, ` — so the new ${entityName(room).toLowerCase()} fits`))) return undefined;
            return { x: spot.x, z: spot.z, door: spot.door, neighbour: spot.neighbour };
        }
        this.notes.push(`There is no free spot for “${entityName(room)}”, even in a ${SHELL_MAX} × ${SHELL_MAX} m world.`);
        return undefined;
    }

    /** Give the neighbour a doorway facing the new room too, unless something stands in that doorway. */
    connect(neighbour: RoomEntity, room: RoomEntity): void {
        const current = this.draft.entities.find((e): e is RoomEntity => e.id === neighbour.id && e.kind === 'room');
        if (!current || current.width > ROOM_MAX || current.depth > ROOM_MAX) return;
        const dx = room.transform.x - current.transform.x, dz = room.transform.z - current.transform.z;
        const worldSide: WallSide = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'right' : 'left') : (dz > 0 ? 'front' : 'back');
        const side = localSideFacing(current, worldSide);
        const doors = current.doors ?? ['front'];
        if (doors.includes(side)) return;
        const zone = doorZones({ ...current, doors: [side] })[0];
        if (this.draft.entities.some(e => e.kind !== 'room' && !isRug(e) && overlaps(rectOf(e), zone, 0))) return;
        this.push({ op: 'reshape', id: current.id, width: current.width, depth: current.depth, doors: [...doors, side] }, ` — a doorway towards “${entityName(room)}”`);
    }

    /** "add a door to the left of the research room", "remove the back door of the lounge". */
    door(lower: string): void {
        const list = rooms(this.draft);
        if (!list.length) { this.notes.push('This world has no rooms with doors yet. Say “add a room for …” or “make it an open world” first.'); return; }
        const remove = /^\s*(remove|delete|close|seal|drop|take out|get rid of)\b/.test(lower);
        const sideWord = /\b(back|front|left|right|north|south|east|west|rear)\b/.exec(lower)?.[1];
        const worldSide: WallSide | undefined = sideWord === 'north' || sideWord === 'rear' ? 'back' : sideWord === 'south' ? 'front' : sideWord === 'east' ? 'right' : sideWord === 'west' ? 'left' : sideWord as WallSide | undefined;
        const body = stripVerb(lower).replace(/\b(?:a|an|the|another|new)?\s*(?:doors?|doorways?|openings?)\b/g, ' ').replace(/\b(back|front|left|right|north|south|east|west|rear)\b/g, ' ').replace(/\b(to|on|in|of|at|into|side|wall|from)\b/g, ' ');
        const room = list.length === 1 && !this.roomRef(body) ? list[0] : this.one(body, 'room', e => e.kind === 'room') as RoomEntity | undefined;
        if (!room) return;
        if (!worldSide) { this.notes.push('Say which side: back, front, left or right (for example “add a door to the left of the lounge”).'); return; }
        const side = localSideFacing(room, worldSide);
        const doors = room.doors ?? ['front'];
        if (remove) {
            if (!doors.includes(side)) { this.notes.push(`“${entityName(room)}” has no door on the ${worldSide}.`); return; }
            this.push({ op: 'reshape', id: room.id, width: room.width, depth: room.depth, doors: doors.filter(d => d !== side) });
        } else {
            if (doors.includes(side)) { this.notes.push(`“${entityName(room)}” already has a door on the ${worldSide}.`); return; }
            this.push({ op: 'reshape', id: room.id, width: room.width, depth: room.depth, doors: [...doors, side] });
        }
        this.lastRefs = [room.id];
    }

    /** "resize the research room to 14 x 10", "make the lounge bigger". Grows the world when needed; refuses to cut things out. */
    reshapeRoom(room: RoomEntity, lower: string): void {
        if (room.width > ROOM_MAX || room.depth > ROOM_MAX) { this.notes.push(`“${entityName(room)}” cannot be resized.`); return; }
        const dims = roomDims(lower);
        if (!dims && room.floor && room.module) { // look7 K122: only the empty hall around the furnished part grew, so the room looked smaller
            this.notes.push(`The furnished part of “${entityName(room)}” is built at one size, so it cannot grow or shrink. For more space say “add a room called Studio”.`); return;
        }
        const factor = /\b(smaller|tiny|shrink|narrower)\b/.test(lower) ? 0.8 : /\b(huge|giant|massive|enormous)\b/.test(lower) ? 1.8 : 1.25;
        const [w, d] = dims ?? [Math.round(room.width * factor), Math.round(room.depth * factor)];
        const width = round(clamp(w, ROOM_MIN, ROOM_MAX)), depth = round(clamp(d, ROOM_MIN, ROOM_MAX));
        if (width === room.width && depth === room.depth) { this.notes.push(`“${entityName(room)}” is already ${width} × ${depth} m (rooms are ${ROOM_MIN}–${ROOM_MAX} m each way).`); return; }
        const r = rectOf({ ...room, width, depth });
        const contents = this.draft.entities.filter(e => e.kind !== 'room' && this.roomAt(e.transform)?.id === room.id);
        const outside = contents.filter(e => !within(rectOf(e), r, WALL_INSET));
        if (outside.length && width * depth < room.width * room.depth) { this.notes.push(`${outside.slice(0, 4).map(e => `“${entityName(e)}”`).join(', ')} would end up outside “${entityName(room)}”. Move ${outside.length === 1 ? 'it' : 'them'} first or choose a bigger size.`); return; }
        if (!this.resizeRoomOps(room, width, depth, '')) { this.notes.push(`“${entityName(room)}” cannot be ${width} × ${depth} m here: it would run into something next to it, or the world would pass ${SHELL_MAX} × ${SHELL_MAX} m.`); return; }
        this.lastRefs = [room.id];
    }

    /** A spot just behind a desk, facing the same way (the desk's own big screen). */
    behind(e: WorldEntity, desk: WorldEntity): Transform | undefined {
        const r = desk.transform.rotation;
        for (const d of [1.4, 1.7, 2.1]) {
            const t: Transform = { x: round(desk.transform.x - Math.sin(r) * d), z: round(desk.transform.z - Math.cos(r) * d), rotation: r };
            if (fits(this.draft, e, t, new Set())) return t;
        }
        return undefined;
    }

    labelOr(label: string): string { return cleanName(label) || 'Item'; }

    /** "linked to it / for desk two / of the codex desk / mirroring desk one" → a station. */
    linkTarget(lower: string): StationEntity | undefined {
        const m = /\b(?:linked|connected|attached|hooked up|wired|tied|mirroring|showing|following|that shows|which shows|for|of|to)\s+(?:to\s+)?(.+)$/.exec(lower);
        if (!m) return undefined;
        const ref = m[1].replace(/\b(?:with|using|named|called)\b.*$/, '');
        if (/\b(it|that|this one|that one|them)\b/.test(ref)) {
            const station = this.lastRefs.map(id => this.draft.entities.find(e => e.id === id)).find((e): e is StationEntity => e?.kind === 'station');
            if (station) return station;
        }
        const found = this.lookup(ref, e => e.kind === 'station');
        if (found.length === 1) return found[0] as StationEntity;
        if (found.length > 1 && /\b(desk|station|workstation|terminal|it)\b/.test(ref)) this.notes.push(`Which desk should it link to? ${found.map(e => `“${entityName(e)}”`).join(', ')}.`);
        return undefined;
    }

    nearRef(lower: string): { x: number; z: number } | undefined {
        const m = /\b(?:next to|beside|near|by|close to|behind|in front of|opposite|around|under)\s+(.+)$/.exec(lower);
        if (!m) return undefined;
        if (/^(?:the|this|my|our)\s+(?:room|office|place|floor|space)\s*$/.test(m[1]) && !this.exactRoom(m[1].replace(/^(?:our|this)\s+/, ''), 4)) return undefined; // look7: the place you stand in, not another floor
        const found = this.lookup(m[1]);
        if (found.length === 1) return { x: found[0].transform.x, z: found[0].transform.z };
        if (found.length > 1) { // look7: several match: one in the room you are in, else the first; say which
            const here = found.filter(e => this.roomAt(e.transform)?.id === this.hereRoom), pick = here[0] ?? found[0];
            const text = `There are ${found.length} that match, so I used “${entityName(pick)}”${here.length ? ' in this room' : ''}.`; if (!this.notes.includes(text)) this.notes.push(text);
            return { x: pick.transform.x, z: pick.transform.z };
        }
        // shape: a baked kit has its glass in the shell, not as a window entity: "by the window" means the kit's window spot.
        if (/\b(windows?|glass|the view)\b/.test(m[1])) {
            const floor = this.hereFloor && !this.mainSaid ? this.draft.entities.find((x): x is RoomEntity => x.kind === 'room' && x.id === this.hereFloor) : undefined;
            if (floor) return { x: floor.transform.x, z: floor.transform.z - floor.depth / 2 + 1.5 }; // look7 K140
            const spot = activeKit(this.draft)?.windowSpot; if (spot) return { ...spot }; }
        const thing = /^(?:the|my|our)\s+([a-z][a-z -]*?)\s*$/.exec(m[1])?.[1];
        if (thing && !/\b(windows?|glass|view|walls?|corners?|doors?|entrance)\b/.test(thing)) { const text = `I could not find “${thing}” to place it by, so I chose a free spot.`; if (!this.notes.includes(text)) this.notes.push(text); } // look7
        return undefined;
    }

    remove(lower: string): void {
        lower = lower.replace(/\s(?:over |in |from )?here(?=\s*$)/, ' '); // look7 K135
        const decor = DECOR_WORDS.find(([, re]) => re.test(lower));
        const all = /\b(all|every|each)\b/.test(lower) || /\bboth\b(?!.*\band\b)/.test(lower) && !!decor && this.draft.entities.filter(e => isDecorKind(e, decor[0])).length === 2;
        let targets: WorldEntity[];
        const clear = /^\s*clear\b/.test(lower);
        if (clear) lower = ` ${this.restore(lower).toLowerCase().replace(/["“”]/g, ' ').replace(/[!?.,]+(?=\s|$)/g, ' ').replace(/\b(?:please|pls|plz|whole|entire|completely|totally|fully|right now|now|for me|thanks|thank you)\b/g, ' ').replace(/\s+/g, ' ').trim()} `; // look7: “clear the meeting room please” removed the room too
        let where = /\s(?:in|inside|from|on)\s+(.+)$/.exec(lower); const quiet = this.notes.length;
        let head = where ? lower.slice(0, where.index) : '';
        const bareClear = clear ? this.one(stripVerb((where ? head : lower).replace(/^\s*clear (?:out|up)\b/, 'clear')), 'thing') : undefined; this.notes.length = quiet; // a look only: no notes
        const label = bareClear?.kind === 'room' ? plainWords(bareClear.label ?? bareClear.id) : '', text = ` ${plainWords(where ? head : lower)} `;
        let whole = bareClear?.kind === 'room' && (!where || text.includes(` ${label} `)) ? bareClear : undefined; // “clear” empties a room, it never removes it; “the plants in …” is not the Plant room
        const keys = whole ? this.aliases(whole).map(([a]) => plainWords(a)).filter(Boolean).sort((a, b) => b.length - a.length) : [];
        const key = keys.flatMap(k => [` ${k} `, ` ${k}s `]).find(k => text.includes(k)); // the longest name that was said
        if (whole && !key) { this.notes.push(`I am not sure what to clear. Say for example “clear the ${label}” or “clear the plants in the ${label}”.`); return; }
        if (whole && key) {
            const at = text.indexOf(key), before = text.slice(0, at).replace(/^\s*clear(?: out| up)?\b/, '').replace(/\b(?:the|my|all|every|each)\b/g, ' ').trim(), after = text.slice(at + key.length).replace(/\b(?:out|up|again|first|too)\b/g, ' ').trim();
            if (after || before) {
                const things = `${before} ${after}`.trim();
                if (!THING_WORD.test(after) || !/^(?:[a-z]+ )?(?:[a-z]+)(?: (?:\d+|[a-z]+))?$/.test(things) || /\b(?:except|but|keep|leave|without|apart|so|and|or|not)\b/.test(things)) { this.notes.push(`I can clear “${entityName(whole)}” completely, or one kind of thing in it, for example “clear the plants in the ${label}”. I did not plan this one, so nothing you want to keep is removed.`); return; }
                whole = undefined; lower = ` clear ${things} in the ${label} `; where = /\s(?:in|inside|from|on)\s+(.+)$/.exec(lower); head = ` clear ${things}`; // “the meeting room desks”
            }
        }
        const many = MANY_WORD.test(head) && !/\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten)\b/.test(head);
        const group = all || clear && !!where && many, thisRoom = group && !!where && /^this (?:room|place|floor|office)\b/.test(where[1]);
        const room = group && where ? this.roomRefIn(` in ${where[1]} `) ?? (thisRoom ? this.draft.entities.find((e): e is RoomEntity => e.kind === 'room' && e.id === this.hereRoom) : undefined) : undefined, main = group && !!where && !room && (MAIN_PLACE.test(lower) || thisRoom);
        const within = whole ?? room;
        if (within || main) { // review 4 U6: “all the desks in the meeting room” is the desks, not the room
            const items = this.draft.entities.filter(e => e.kind !== 'room' && (within ? this.roomAt(e.transform)?.id === within.id : thisRoom ? !this.roomAt(e.transform) : !floorAt(this.draft, e.transform)));
            const kinds = DECOR_WORDS.filter(([, re]) => re.test(head)).map(([k]) => k as string), plain = head.replace(/\b(?:web|browser|code ?review|review|diff) ?(?:walls?|screens?)\b/g, ' ');
            const want = (e: WorldEntity): boolean => !!whole || /\b(everything|things?|stuff)\b/.test(head) || e.kind === 'station' && /\b(desks?|stations?|workstations?|terminals?)\b/.test(head) || e.kind === 'mirror' && /\bmirrors?\b/.test(head)
                || e.kind === 'decor' && (kinds.some(k => isDecorKind(e, k)) || /\b(decor|decorations?|furniture)\b/.test(head)) || e.kind === 'monitor-wall' && /\b(monitors?|screens?|monitor walls?)\b/.test(plain)
                || e.kind === 'web-wall' && /\b(?:web|browser) ?(?:walls?|screens?)\b/.test(head) || e.kind === 'review-screen' && /\b(?:code ?review|review|diff) ?screens?\b/.test(head);
            targets = items.filter(want);
            if (!targets.length) { this.notes.push(`Nothing in ${within ? `“${entityName(within)}”` : 'this place'} matched.`); return; }
        } else if (all && decor) targets = this.draft.entities.filter(e => isDecorKind(e, decor[0]));
        else if (all && /\b(decor|decorations?|furniture)\b/.test(lower)) targets = this.draft.entities.filter(e => e.kind === 'decor');
        else if (all) targets = this.lookup(lower);
        else {
            const inside = /^(.*?)\s(?:in|inside|from|on)\s+(.+)$/.exec(stripVerb(lower).trim()), thisOne = !!inside && /^this (?:room|place|floor|office)\b/.test(inside[2]);
            const room = inside ? (thisOne ? this.draft.entities.find((e): e is RoomEntity => e.kind === 'room' && e.id === this.hereRoom) : undefined) ?? this.roomRefIn(` in ${inside[2]} `) : undefined;
            const main = !!inside && !room && (thisOne || MAIN_PLACE.test(` in ${inside[2]} `)), place = !!room || main;
            const digits = (t: string): string => t.toLowerCase().replace(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten)\b/g, n => String(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'].indexOf(n) + 1)).trim();
            const said = place ? digits(this.restore(inside![1])).replace(/^(?:the|my)\s+/, '') : '', here = place ? this.draft.entities.filter(e => e.kind !== 'room' && (room ? this.roomAt(e.transform)?.id === room.id : thisOne ? !this.roomAt(e.transform) : !floorAt(this.draft, e.transform))) : [];
            const ends = /\s\d+$/.test(said) ? here.filter(e => digits(entityName(e)) === said || digits(entityName(e)).endsWith(` ${said}`)) : []; // look7: “desk 1 in the meeting room” is “Meeting room desk 1”
            if (place && /\s\d+$/.test(said) && !ends.length) { const world = this.lookup(inside![1]); if (world.length === 1 && this.lastScore >= 200 && here.includes(world[0]) && !here.some(e => e.kind === 'station' && /\s\d+$/.test(digits(entityName(e))))) ends.push(world[0]); } // “desk one”, when it stands there
            if (place && /\s\d+$/.test(said) && !ends.length) { this.notes.push(`I could not find “${this.restore(inside![1]).trim()}” in ${room ? `“${entityName(room)}”` : 'this place'}. Here: ${here.slice(0, 8).map(e => `“${entityName(e)}”`).join(', ') || 'nothing'}.`); return; } // not the 4th desk of the whole world
            const one = ends.length === 1 ? ends[0] : main && this.exactRoom(inside![1], 4) && (/\b(?:room|wing|lounge|office|lab|area)\b/.test(inside![1]) || !this.lookup(inside![1], e => here.includes(e)).length) ? this.exactRoom(inside![1], 4) : place ? this.one(inside![1], 'thing', e => here.includes(e)) : this.one(stripVerb(lower), 'thing'); targets = one ? [one] : []; // look7: it tried to remove the room
        }
        if (clear && targets.some(e => e.kind === 'room')) { // “clear all rooms” empties them
            const ids = new Set(targets.filter(e => e.kind === 'room').map(e => e.id));
            targets = this.draft.entities.filter(e => e.kind !== 'room' && (targets.includes(e) || ids.has(this.roomAt(e.transform)?.id ?? '')));
            if (!targets.length) { this.notes.push('There is nothing in there to clear.'); return; }
        }
        const mine = all && activeKit(this.draft) ? targets.find(e => e.kind === 'decor' && isDecorKind(e, e.decor)) : undefined;
        if (mine?.kind === 'decor') this.notes.push(`This removes the ${mine.decor === 'bookshelf' ? 'bookshelves' : `${mine.decor}s`} you added. The ones that belong to the room's design stay.`); // look7
        if (!targets.length) { if (all) this.notes.push('Nothing matched to remove.'); return; }
        for (const e of targets) {
            if (!this.draft.entities.some(x => x.id === e.id) || this.locked(e)) continue;
            if (e.kind === 'room' && e.floor) { // look7: a floor stands alone, so its things go with it (the plan lists each one)
                const things = this.draft.entities.filter(x => x.kind !== 'room' && this.roomAt(x.transform)?.id === e.id), stuck = things.find(x => x.kind === 'station' && x.station.locked);
                if (stuck) { this.locked(stuck); continue; }
                for (const x of things) if (this.draft.entities.some(y => y.id === x.id)) this.push({ op: 'remove', id: x.id }, ` — it is in “${entityName(e)}”`);
            }
            const at = floorAt(this.draft, e.transform), away = e.kind !== 'room' && at?.id !== this.hereFloor && this.draft.entities.some(x => x.kind === 'room' && x.floor);
            this.push({ op: 'remove', id: e.id }, away ? ` — it is in “${at ? entityName(at) : 'HQ'}”` : undefined); // look7 K135: say so when it is not where you stand
        }
        this.lastRefs = [];
    }

    move(lower: string): void {
        // Split target from destination at the first destination keyword.
        lower = lower.replace(/\sfrom here(?=\s+(?:to|into)\s)/, ' ').replace(/\sright here\b/, ' here');
        if (this.besideOf(lower)) return;
        const m = /^(.*?)\s(over here|here|to|towards|toward|into|in|next to|beside|near|closer to|by|left|right|forward|forwards|back|backwards|backward|up|down|\d+(?:\.\d+)?\s*(?:m|metres?|meters?))\b(.*)$/.exec(stripVerb(lower).trim() + ' ');
        const far = m && /\s(?:all the way|fully|completely)\s*$/.test(m[1]); // “all the way to the left” is the wall
        const refText = m ? m[1].replace(/\s(?:all the way|fully|completely)\s*$/, '') : stripVerb(lower);
        const dest = m ? `${far ? 'all the way ' : ''}${m[2]}${m[3]}` : '';
        const here = this.hereFloor, intoRoom = this.roomRefIn(` ${dest} `) ?? (here && /\b(?:this (?:room|place|floor|office)|here)\b/.test(dest) ? this.draft.entities.find((e): e is RoomEntity => e.kind === 'room' && e.id === here) : undefined);
        if (m && /\b(?:away|from)$/.test(refText.trim()) && /^(?:over )?here\b/.test(dest)) { this.notes.push('Say where it goes, for example “move desk 2 to HQ” or “move desk 2 left”.'); return; }
        const inHere = !!intoRoom && intoRoom.id === here && /\b(?:middle|cent(?:er|re)|corner|walls?|door|windows?|left|right|front|back|closer|near|next|beside)\b/.test(dest); // a spot in this room, for a thing that is here
        if (intoRoom && intoRoom.id === here && !inHere) this.hereFloor = undefined; // the desk to bring is not one that is already here
        let targets: WorldEntity[];
        try { targets = /\b(them|those|these|all desks|the desks)\b/.test(refText) ? this.lookup(refText) : [this.one(refText, 'thing')].filter((e): e is WorldEntity => !!e); } finally { this.hereFloor = here; }
        // w4:big — "move desk one to the lounge": a free spot inside that room
        for (const e of targets) {
            if (this.locked(e)) continue;
            if (intoRoom && !(inHere && floorAt(this.draft, e.transform)?.id === here) && e.kind !== 'room') {
                if (this.roomAt(e.transform)?.id === intoRoom.id) { this.notes.push(`“${entityName(e)}” is already in “${entityName(intoRoom)}”.`); continue; }
                const before = this.ops.length;
                const by = inHere && !isWallThing(e) ? this.nearRef(` ${dest.replace(/\s(?:in|of|inside)\s+(?:this|the|my|our)\s+(?:room|place|floor|office)\s*$/, '')} `) : undefined;
                const near = by && this.roomAt({ ...e.transform, x: by.x, z: by.z })?.id === intoRoom.id ? by : undefined; // review 20 S4: “here next to desk 1”
                if (inHere && !near) this.notes.push(`I put “${entityName(e)}” on a free spot in “${entityName(intoRoom)}”. Then say for example “move ${entityName(e)} to the back wall”.`);
                const spot = (near && this.place(e, 'near', near)) ?? this.place(e, isWallThing(e) ? 'wall' : 'floor', undefined, intoRoom.id);
                if (spot && this.push({ op: 'move', id: e.id, transform: { ...spot, rotation: isWallThing(e) ? spot.rotation : e.transform.rotation } }, ` — into “${entityName(intoRoom)}”`)) continue;
                this.rollback(before); this.notes.push(`There is no free spot for “${entityName(e)}” in “${entityName(intoRoom)}”.`); continue;
            }
            const t = this.destination(e, ` ${dest} `);
            if (!t) { this.notes.push(`Where should “${entityName(e)}” go? Try “left 2 m”, “to the back wall”, “to the back left corner” or “next to desk one”.`); continue; }
            this.push({ op: 'move', id: e.id, transform: t });
        }
        this.lastRefs = targets.map(e => e.id);
    }

    /** look7 K155: “put X on the left of Y” moved X one metre left and forgot Y. False: no other thing is named. */
    private besideOf(lower: string): boolean {
        const m = /^(.+?)\s+(?:(?:on|to|at)\s+)?(?:the\s+)?(left|right)(?:[- ]hand)?(?:\s+side)?\s+of\s+(.+?)\s*$/.exec(stripVerb(lower).trim());
        if (!m || /^(?:the |this |my |our )?(?:room|world|place|floor|office|wall|door|window|hq)\b/.test(m[3]) || this.exactRoom(m[3])) return false;
        const e = this.wordNamed(m[1]) ?? this.one(m[1], 'thing'); if (!e) return true;
        const y = this.wordNamed(m[3]) ?? this.one(m[3], 'thing', x => x.id !== e.id && x.kind !== 'room'); if (!y || this.locked(e)) return true;
        if (e.id === y.id) { this.notes.push('Say two different things.'); return true; }
        if (e.kind === 'room' || isWallThing(e) || isWallThing(y)) { this.notes.push(`I can only put things that stand on the floor beside each other. Say “move ${entityName(e)} next to ${entityName(y)}”.`); return true; }
        const seat = e.kind === 'station' && y.kind === 'station', turn = y.kind === 'station' ? y.transform.rotation : 0, way = m[2] === 'left' ? -1 : 1; // left and right as seen by the person at that desk
        const gap = halfSize(y)[0] + (seat ? halfSize(e)[0] : Math.max(...halfSize(e))) + 0.5, room = this.roomAt(y.transform)?.id;
        for (const far of [0, 0.25, 0.5, 1, 1.5, 2]) for (const deep of [0, 0.5, -0.5, 1, -1]) {
            const side = way * (gap + far), t: Transform = { x: round(y.transform.x + Math.cos(turn) * side + Math.sin(turn) * deep), z: round(y.transform.z - Math.sin(turn) * side + Math.cos(turn) * deep), rotation: seat ? turn : e.transform.rotation };
            if (this.roomAt(t)?.id === room && fits(this.draft, e, t, new Set([e.id]))) { this.push({ op: 'move', id: e.id, transform: t }, ` — on the ${m[2]} of “${entityName(y)}”`); this.lastRefs = [e.id]; return true; }
        }
        this.notes.push(`There is no free spot on the ${m[2]} of “${entityName(y)}”. Say “move ${entityName(e)} next to ${entityName(y)}” for the nearest free spot, or “swap” with the thing that stands there.`); return true;
    }

    destination(e: WorldEntity, dest: string): Transform | undefined {
        // look7 K110: walls, middle and limits are those of the floor the thing stands on; a desk was thrown 207 m into HQ
        const floor = e.kind === 'room' ? undefined : floorAt(this.draft, e.transform), area = floor && roomRect(floor);
        const W = area ? (area.maxX - area.minX) / 2 : this.draft.shell.width / 2, D = area ? (area.maxZ - area.minZ) / 2 : this.draft.shell.depth / 2;
        const cx = area ? (area.minX + area.maxX) / 2 : 0, cz = area ? (area.minZ + area.maxZ) / 2 : 0;
        const r = rectOf(e);
        const t: Transform = { ...e.transform };
        const dist = /(\d+(?:\.\d+)?)\s*(?:m|metres?|meters?)\b/.exec(dest);
        const d = dist ? Number(dist[1]) : 1;
        const near = /\b(?:next to|beside|near|closer to|by)\s+(.+)$/.exec(dest);
        if (near) {
            const what = near[1].replace(/\s(?:in|of|inside)\s+(?:this|the|my|our)\s+(?:room|place|floor|office)\s*$/, '').replace(/\shere\s*$/, '');
            if (floor && /^(?:the |a )?(?:windows?|glass|view)\s*$/.test(what)) { // the glass side of the room it stands in
                for (const c of candidates(this.draft, e, isWallThing(e) ? 'wall' : 'floor', { x: cx, z: cz - D + 1.5 }, roomRegion(floor))) { const at = { ...c, rotation: isWallThing(e) ? c.rotation : e.transform.rotation }; if (fits(this.draft, e, at, new Set([e.id]))) return at; }
                return undefined;
            }
            const found = this.lookup(what, x => x.id !== e.id && !(x.kind === 'room' && (x.floor || x.id === this.roomAt(e.transform)?.id)));
            if (found.length !== 1) return undefined;
            const by = found[0].kind === 'room' ? undefined : floorAt(this.draft, found[0].transform); // the floor that thing stands on, not HQ
            for (const c of candidates(this.draft, e, isWallThing(e) ? 'wall' : 'floor', { x: found[0].transform.x, z: found[0].transform.z }, by ? roomRegion(by) : worldRegion(this.draft))) {
                if (fits(this.draft, e, { ...c, rotation: isWallThing(e) ? c.rotation : e.transform.rotation }, new Set([e.id]))) return { ...c, rotation: isWallThing(e) ? c.rotation : e.transform.rotation };
            }
            return undefined;
        }
        let changed = false;
        const corner = /\bcorner\b/.test(dest);
        if (/\b(cent(?:er|re)|middle)\b/.test(dest)) { t.x = cx; t.z = cz; changed = true; }
        if (/\b(back|far|rear)\b/.test(dest) && (/\bwall\b/.test(dest) || corner)) { t.z = cz - D + r.hz + 0.2; changed = true; }
        else if (/\bfront\b/.test(dest) && (/\bwall\b/.test(dest) || corner || /\bto the front\b/.test(dest))) { t.z = cz + D - r.hz - 1.6; changed = true; }
        if (/\bleft\b/.test(dest) && /\b(wall|side|corner|all the way)\b/.test(dest)) { t.x = cx - W + r.hx + 0.2; changed = true; }
        else if (/\bright\b/.test(dest) && /\b(wall|side|corner|all the way)\b/.test(dest)) { t.x = cx + W - r.hx - 0.2; changed = true; }
        if (!changed && !dist && /\b(?:left|right)\b/.test(dest) && !/\b(?:back|backwards?|forwards?|front)\b/.test(dest)) { // a little to that side, where nothing stands
            const way = /\bleft\b/.test(dest) ? -1 : 1;
            for (const by of [1, 0.75, 0.5, 1.5, 2, 2.5, 3, 4]) { const spot = { ...t, x: round(t.x + way * by) }; if (Math.abs(spot.x - cx) + r.hx <= W - 0.1 && !touches(this.draft, e, spot)) return spot; }
            this.notes.push(`There is no free spot just ${way < 0 ? 'left' : 'right'} of “${entityName(e)}”.`); return undefined;
        }
        if (!changed) {
            if (/\bleft\b/.test(dest)) { t.x -= d; changed = true; }
            if (/\bright\b/.test(dest)) { t.x += d; changed = true; }
            if (/\b(forwards?|closer|towards? the (?:front|door)|down)\b/.test(dest)) { t.z += d; changed = true; }
            if (/\b(back|backwards?|away|towards? the back|up)\b/.test(dest)) { t.z -= d; changed = true; }
        }
        if (!changed) return undefined;
        t.x = round(clamp(t.x, cx - W + r.hx + 0.1, cx + W - r.hx - 0.1));
        t.z = round(clamp(t.z, cz - D + r.hz + 0.1, cz + D - r.hz - 0.1));
        return t;
    }

    /** look7 K150: “make desk 1 and desk 2 face each other”, “add 2 desks facing each other”. False: the line is about something else. */
    facePair(lower: string): boolean {
        if (!/\bfac(?:e|ing)\s+(?:each ?other|one another)\b|\bface to face\b/.test(lower) || /^\s*(?:remove|delete|get rid of|clear|lock|unlock|rename|name|call|copy|duplicate)\b/.test(lower)) return false;
        if (/\b(?:don'?t|do not|not|never|stop)\b/.test(lower)) { this.notes.push('I left the desks as they are. To turn one, say for example “turn desk one around”.'); return true; }
        lower = lower.replace(/^\s*(?:(?:i|we) (?:want|need)|i'?d like) (?:you )?to\s+/, ' ').replace(/^(\s*(?:make|put|have|turn)\s+)?(.+?)\s+face to face with\s+(.+?)\s*$/, ' make $2 and $3 face each other ');
        const other = (): boolean => { this.notes.push('I can make two desks face each other, not the rest of that line. Say it after this, for example “make desk one and desk two face each other”.'); return false; };
        if (/\b(?:called|named|near|next to|beside|between|room|rooms|sofas?|chairs?)\b/.test(lower) && /^\s*(?:add|create|make|give me|put|place)\s+(?:a|an|\d+|two|three|four|five|six)\b/.test(lower)) return other();
        const m = /^\s*(?:(?:make|have|let|get|turn|rotate|put|place|set|move|add|create|give me|i want|i need)\s+)?(.+?)\s+(?:(?:to|that|which|so they|so that they)\s+)?(?:fac(?:e|ing)\s+(?:each ?other|one another)|face to face)\b/.exec(lower);
        if (!m) return false;
        const what = m[1].trim(), isDesk = (e: WorldEntity): boolean => e.kind === 'station';
        const pairAt = (a: WorldEntity, b: WorldEntity, first: Transform[]): [Transform, Transform] | undefined => {
            const d = halfSize(a)[1] + halfSize(b)[1] + 0.6, both = new Set([a.id, b.id]);
            for (const [i, t] of first.entries()) {
                let turn = t.rotation + Math.PI; if (turn > Math.PI + 1e-3) turn -= 2 * Math.PI;
                const o: Transform = { x: round(t.x - Math.sin(t.rotation) * d), z: round(t.z - Math.cos(t.rotation) * d), rotation: Math.round(turn * 1000) / 1000 + 0 };
                const stays = i === 0 && t.x === a.transform.x && t.z === a.transform.z;
                if ((stays || fits(this.draft, a, t, both) && !this.inTheWay(a, t)) && fits(this.draft, b, o, both) && !this.inTheWay(b, o) && this.roomAt(t)?.id === this.roomAt(o)?.id) return [t, o];
            }
            return undefined;
        };
        const spots = (e: WorldEntity, room: RoomEntity | undefined, near?: { x: number; z: number }): Transform[] => candidates(this.draft, e, 'floor', near, room ? roomRegion(room) : worldRegion(this.draft));
        if (/^(?:(?:a|another) pair of|2|two)\s+(?:new\s+|more\s+|extra\s+)?(?:[a-z]+\s+)?(?:desks|stations|workstations)(?:\s+(?:in|to|into)\s.+)?$/.test(what)) {
            if (stations(this.draft).length + 2 > WORLD_MAX_STATIONS) { this.notes.push(`A world holds at most ${WORLD_MAX_STATIONS} desks.`); return true; }
            const probe = (id: string): StationEntity => ({ id, kind: 'station', label: id, transform: { x: 1e6, z: 1e6, rotation: 0 }, station: defaultStation(id, 'hermes') });
            const a = probe('pair-a'), into = this.roomRefIn(lower)?.id ?? (this.mainSaid || HQ_WORD.test(lower) ? undefined : this.targetRoom ?? this.defaultRoom(a)), room = this.draft.entities.find((x): x is RoomEntity => x.id === into && x.kind === 'room');
            const at = pairAt(a, probe('pair-b'), spots(a, room));
            if (!at) { this.notes.push('There is no free place here for two desks that face each other. Say “add a room called Studio” for more space.'); return true; }
            const was = this.targetRoom; this.targetRoom = into; this.slots = [...at];
            try { this.addMany('station', ` add ${what} `, 2, undefined, 1); } finally { this.targetRoom = was; this.slots = []; }
            this.notes.push('These are two new desks. To turn desks you have, say “make desk one and desk two face each other”.'); return true;
        }
        let pair: Array<WorldEntity | undefined>;
        if (/^(?:them|these|those|both(?: of them)?|(?:(?:the|my|our|both|these|those|all)\s+)*(?:2\s+|two\s+)?(?:desks|stations|workstations))$/.test(what)) {
            const last = this.lastRefs.map(id => this.draft.entities.find(e => e.id === id)).filter((e): e is WorldEntity => !!e && isDesk(e));
            pair = /^(?:them|these|those|both(?: of them)?)$/.test(what) && last.length === 2 ? last : stations(this.draft).filter(e => floorAt(this.draft, e.transform)?.id === this.hereFloor);
            if (pair.length !== 2) { this.notes.push('Say which two desks, for example “make desk one and desk two face each other”.'); return true; }
        } else {
            const no = /^(?:the\s+)?(?:desks?|stations?)\s+(\d+|[a-z]+)\s+(?:and|&)\s+(\d+|[a-z]+)$/.exec(what), two = no ? [what, `desk ${no[1]}`, `desk ${no[2]}`] : /^(.+?)\s+(?:and|&)\s+(.+)$/.exec(what);
            if (!two || /^(?:a|an|another)\s/.test(two[1])) return other();
            const first = this.wordNamed(two[1]) ?? this.one(two[1], 'desk', isDesk); if (!first) return true;
            pair = [first, this.wordNamed(two[2]) ?? this.one(two[2], 'desk', isDesk)];
        }
        const [a, b] = pair; if (!a || !b) return true;
        if (a.id === b.id) { this.notes.push('Say two different desks.'); return true; }
        if (this.locked(a) || this.locked(b)) return true;
        const room = this.roomAt(a.transform);
        if (room?.id !== this.roomAt(b.transform)?.id) { this.notes.push(`“${entityName(a)}” and “${entityName(b)}” are in different rooms. Move one first.`); return true; }
        const q = Math.round(a.transform.rotation / (Math.PI / 2)) * (Math.PI / 2), here: Transform = { ...a.transform, rotation: Math.round(q * 1000) / 1000 + 0 };
        const at = pairAt(a, b, [here, ...spots(a, room, a.transform)]);
        if (!at) { this.notes.push(`There is no free place here where “${entityName(a)}” and “${entityName(b)}” can face each other.`); return true; }
        [a, b].forEach((e, i) => { const t = e.transform, to = at[i]; if (t.x !== to.x || t.z !== to.z || Math.abs(t.rotation - to.rotation) > 0.002) this.push({ op: 'move', id: e.id, transform: to }); });
        if (!this.ops.length) this.notes.push('They already face each other.');
        this.lastRefs = [a.id, b.id]; return true;
    }

    /** Turn a thing towards another thing, or towards the nearest outer wall for “the window”. A person at a desk looks at -z of the desk. */
    face(what: string, where: string): void {
        if (/\b(?:all|both|every|each)\b|\bdesks\b/.test(what)) {
            const decor = DECOR_WORDS.find(([, re]) => re.test(what)), named = this.lookup(what, e => e.kind === 'room'), room = this.lastScore >= 200 && named.length === 1 ? named[0] : undefined;
            const list = this.draft.entities.filter(e => decor ? e.kind === 'decor' && e.decor === decor[0] : e.kind === 'station').filter(e => room ? this.roomAt(e.transform)?.id === room.id : !floorAt(this.draft, e.transform));
            if (!list.length) this.notes.push('Nothing matched to turn.');
            for (const e of list) this.turnTo(e, where); return;
        }
        const target = this.one(what, 'thing'); if (target) this.turnTo(target, where);
    }
    /** Takes the thing itself: a desk called “All hands” or “Each” made a text lookup call itself without end. */
    turnTo(target: WorldEntity, where: string): void {
        if (this.locked(target)) return;
        const t = target.transform; let dx = 0, dz = 0;
        if (/\b(left|right) wall\b/.test(where)) dx = /left/.test(where) ? -1 : 1;
        else if (/^(?:front(?: wall| side| of the room)?|(?:front )?door(?: side)?|entrance)(?: please)?$/.test(where.trim())) dz = 1;
        else if (/\b(window|windows|glass|view|outside|city|back wall)\b/.test(where)) dz = -1; // the glass side is the back (-z) in every built room
        else { const to = this.one(where, 'thing'); if (!to) return; dx = to.transform.x - t.x; dz = to.transform.z - t.z; }
        const seat = target.kind === 'station', q = Math.round((seat ? Math.atan2(-dx, -dz) : Math.atan2(dx, dz)) / (Math.PI / 2)); let rotation = q * Math.PI / 2; if (rotation > Math.PI - 1e-9) rotation -= 2 * Math.PI;
        if (Math.abs(rotation - t.rotation) < 0.01) { this.notes.push(`${entityName(target)} already faces that way.`); return; }
        this.push({ op: 'move', id: target.id, transform: { ...t, rotation: round(rotation * 1000) / 1000 + 0 } }); this.lastRefs = [target.id];
    }
    rotate(lower: string): void {
        const facing = /^\s*(?:(?:make|have|let|turn|rotate|spin)\s+)?(.+?)\s+(?:to\s+)?fac(?:e|ing)\s+(?:the\s+|a\s+)?(.+?)\s*$/.exec(lower); // look7: “make the first desk face the window”
        if (facing && !/^(?:left|right|back|backwards?|around|round|the other way|other way)$/.test(facing[2])) { this.face(facing[1], facing[2]); return; }
        if (facing) lower = ` turn ${facing[1]} ${/left|right/.test(facing[2]) ? facing[2] : 'around'} `;
        const target = this.one(stripVerb(lower).replace(/\b(around|round|by|\d+\s*(?:degrees?|°)|left|right|clockwise|counter-?clockwise|anti-?clockwise|to face.*)\b/g, ' '), 'thing');
        if (!target || this.locked(target)) return;
        const deg = /(\d+)\s*(?:degrees?|°)/.exec(lower);
        let delta = /\b(around|round)\b/.test(lower) ? Math.PI : (deg ? Number(deg[1]) : 90) * Math.PI / 180;
        if (/\b(right|clockwise)\b/.test(lower) && !/\b(counter-?clockwise|anti-?clockwise)\b/.test(lower)) delta = -delta;
        let rotation = target.transform.rotation + delta;
        while (rotation > Math.PI) rotation -= 2 * Math.PI;
        while (rotation < -Math.PI) rotation += 2 * Math.PI;
        { const q = Math.round(rotation / (Math.PI / 2)); if (Math.abs(rotation - q * Math.PI / 2) < 0.01) rotation = q * Math.PI / 2; if (rotation > Math.PI - 1e-9) rotation -= 2 * Math.PI; } // t3:polish2: exact quarters, no drift
        this.push({ op: 'move', id: target.id, transform: { ...target.transform, rotation: round(rotation * 1000) / 1000 + 0 } });
        this.lastRefs = [target.id];
    }

    rename(clause: string, lower: string): void {
        const body = stripVerb(lower);
        const m = /^(.*?)\s+(?:to|as|into)\s+(.+)$/.exec(body) ?? /^(.*?)\s+(\u0001\d+\u0001)\s*$/.exec(body);
        if (!m) { this.notes.push('Say “rename <thing> to <new name>”.'); return; }
        if (/^\s*(?:the |this )?(room|world|space)\s*$/.test(m[1])) { this.nameFrom(this.restoreCase(clause, m[2])); return; }
        const target = this.one(m[1], 'thing'); if (!target || this.locked(target)) return;
        const label = cleanName(this.restoreCase(clause, m[2]));
        if (!label) { this.notes.push('The new name is empty.'); return; }
        this.push({ op: 'rename', id: target.id, label });
        if (target.kind === 'station') this.push({ op: 'update-station', id: target.id, station: { name: label } });
        this.lastRefs = [target.id];
    }

    nameWorld(clause: string, lower: string): void {
        const m = /\b(?:to|as)\s+(.+)$/.exec(lower) ?? /\b(?:room|world|space)\s+(.+)$/.exec(lower);
        if (!m) { this.notes.push('Say “rename the world to <name>”.'); return; }
        const here = /\bthis (?:room|place|office|space)\b/.test(lower) ? this.draft.entities.find(e => e.kind === 'room' && e.id === this.hereRoom) : undefined;
        if (here) { // look7 K99: the room you stand in, not the whole world
            const label = cleanName(this.restoreCase(clause, m[1])); if (!label) { this.notes.push('The new name is empty.'); return; }
            this.push({ op: 'rename', id: here.id, label }); this.lastRefs = [here.id]; return;
        }
        this.nameFrom(this.restoreCase(clause, m[1]));
    }

    nameFrom(raw: string): void {
        const name = cleanName(raw).slice(0, 120);
        if (!name) { this.notes.push('The new world name is empty.'); return; }
        this.push({ op: 'name', name });
    }

    /** Return the original-case text for a lower-cased tail of the clause (names keep their case). */
    restoreCase(clause: string, lowerTail: string): string {
        const original = clause.trim();
        const idx = original.toLowerCase().lastIndexOf(lowerTail.trim());
        return this.restore(idx >= 0 ? original.slice(idx, idx + lowerTail.trim().length) : lowerTail);
    }

    lock(lower: string, lock: boolean): void {
        const body = stripVerb(lower);
        const targets = /\b(all|every|the desks|all desks|everything)\b/.test(body) ? stations(this.draft) : [this.one(body, 'desk', e => e.kind === 'station')].filter((e): e is StationEntity => !!e);
        for (const e of targets) {
            if (e.kind !== 'station') { this.notes.push('Only desks can be locked.'); continue; }
            if (e.station.locked === lock) { this.notes.push(`“${entityName(e)}” is already ${lock ? 'locked' : 'unlocked'}.`); continue; }
            this.push({ op: 'update-station', id: e.id, station: { locked: lock } });
        }
        this.lastRefs = targets.map(e => e.id);
    }

    link(lower: string, link: boolean): void {
        const body = stripVerb(lower);
        if (!link) {
            const target = this.one(body, 'monitor wall', e => e.kind === 'monitor-wall');
            if (target && !this.locked(target)) this.push({ op: 'link', id: target.id });
            return;
        }
        const m = /^(.*?)\s+(?:to|with)\s+(.+)$/.exec(body);
        if (!m) { this.notes.push('Say “link <monitor wall or mirror> to <desk>”.'); return; }
        const source = this.one(m[1], 'monitor wall or mirror', e => e.kind === 'monitor-wall' || e.kind === 'mirror');
        const target = this.one(m[2], 'desk', e => e.kind === 'station');
        if (source && target) this.push({ op: 'link', id: source.id, to: target.id });
    }

    resize(lower: string): void {
        if (!/\b(walls?|monitors?|web|screens?)\b/.test(lower)) { const room = this.roomRef(lower); if (room) return this.reshapeRoom(room, lower); }
        if (/\b(room|world|space|floor)\b/.test(lower) && !/\b(wall|monitor|web)\b/.test(lower)) return this.roomSize(lower);
        const target = this.one(stripVerb(lower).replace(/\b(bigger|larger|smaller|wider|narrower|taller|shorter|huge|giant|tiny|\d+(?:\.\d+)?\s*(?:x|×|by)\s*\d+(?:\.\d+)?\s*(?:m|metres?|meters?)?)\b.*$/, ''), 'monitor wall or web wall', e => e.kind === 'monitor-wall' || e.kind === 'web-wall');
        if (!target || (target.kind !== 'monitor-wall' && target.kind !== 'web-wall')) return;
        const dims = dimensions(lower);
        const factor = /\b(smaller|tiny|shrink)\b/.test(lower) ? 0.7 : /\b(huge|giant|massive)\b/.test(lower) ? 1.8 : 1.4;
        const [w, h] = dims ?? (/\bnarrower\b/.test(lower) ? [target.width * 0.7, target.height] : /\bshorter\b/.test(lower) ? [target.width, target.height * 0.7] : [target.width * factor, target.height * factor]);
        const minW = target.kind === 'monitor-wall' ? 0.6 : 0.8, minH = target.kind === 'monitor-wall' ? 0.4 : 0.6;
        const width = round(clamp(w, minW, 8)), height = round(clamp(h, minH, 4));
        this.push({ op: 'resize', id: target.id, width, height, elevation: round(clamp(Math.min(target.elevation, 3 - height - 0.1), 0, 3)) });
        this.lastRefs = [target.id];
    }

    theme(lower: string): void {
        const theme = /\bjungle\b/.test(lower) ? 'jungle' : KIT_RE.test(lower) ? 'skyline' : /\b(space|station|orbital)\b/.test(lower) ? 'station' : undefined; // sky:merge M7 skyline
        if (!theme) { this.notes.push('The themes are “space station”, “jungle” and “skyline”.'); return; }
        if (this.draft.shell.theme === theme) { this.notes.push(`The world already uses the ${THEME_TITLE[theme].toLowerCase()} theme.`); return; }
        this.push({ op: 'shell', shell: { theme } });
    }

    roomSize(lower: string): void {
        if (!/\bworld\b/.test(lower)) { const room = this.roomRef(lower); if (room) return this.reshapeRoom(room, lower); }
        const dims = dimensions(lower);
        const huge = /\b(huge|giant|massive|enormous|vast|gigantic)\b/.test(lower);
        if (huge && /\bworld\b/.test(lower) && !this.openUp()) return;
        let width = this.draft.shell.width, depth = this.draft.shell.depth;
        if (dims) { [width, depth] = dims; }
        else if (/\b(as big as (?:possible|it gets)|max(?:imum)?(?: size)?|biggest|largest|endless|infinite|minecraft)\b/.test(lower)) { if (!this.openUp()) return; width = SHELL_MAX; depth = SHELL_MAX; } // w4:big
        else if (huge) { width = Math.max(width, 400); depth = Math.max(depth, 400); } // w4:big (was 120)
        else {
            const given = /(\d+(?:\.\d+)?)\s*(?:m|metres?|meters?)\b/.exec(lower)?.[1];
            const much = /\b(much|a lot|way|lots)\b/.test(lower) ? 2 : 1;
            const stepFor = (size: number): number => given ? Number(given) : much * Math.max(4, Math.round(size * 0.25));
            const sign = /\b(smaller|narrower|shorter|shrink)\b/.test(lower) ? -1 : 1;
            if (/\b(wider|narrower)\b/.test(lower)) width += sign * stepFor(width);
            else if (/\b(deeper|longer|shorter)\b/.test(lower)) depth += sign * stepFor(depth);
            else { width += sign * stepFor(width); depth += sign * stepFor(depth); }
        }
        width = round(clamp(width, SHELL_MIN, SHELL_MAX)); depth = round(clamp(depth, SHELL_MIN, SHELL_MAX));
        if (width === this.draft.shell.width && depth === this.draft.shell.depth) { this.notes.push(`The world is already that size (${SHELL_MIN}–${SHELL_MAX} m each way).`); return; }
        const now = this.draft.shell;
        if (!dims && !huge && activeKit(this.draft)) { // look7: another size drops the finished room for a plain box
            this.notes.push('This room is built at one size, so it cannot grow or shrink and keep its look. For more space say “add a room called Studio”: it comes as its own floor.'); return;
        }
        if (width < now.width || depth < now.depth) { // look7: stop at the size where everything still fits
            for (let i = 0; i <= 9; i++) {
                const shell = { width: round(width + (now.width - width) * i / 10), depth: round(depth + (now.depth - depth) * i / 10) };
                if (applyWorldOps(this.draft, [{ op: 'shell', shell }]).ok) { this.push({ op: 'shell', shell }, i ? ' — as small as it goes with everything still inside' : ''); return; }
            }
            this.notes.push('The room cannot get smaller: things stand close to its walls. Say “arrange the desks in a grid” first, then try again.'); return;
        }
        this.push({ op: 'shell', shell: { width, depth } });
    }

    /** look7: rows inside one separate floor. It never grows and nothing leaves it. */
    arrangeFloor(room: RoomEntity, desks: WorldEntity[]): void {
        const r = roomRect(room), w = r.maxX - r.minX, d = r.maxZ - r.minZ, cols = Math.max(1, Math.min(desks.length, Math.floor((w - 2) / 3.2))), rows = Math.ceil(desks.length / cols);
        if (rows * 2.9 > d - 2) { this.notes.push(`“${entityName(room)}” is too small to put ${desks.length} desks in rows.`); return; }
        desks.forEach((e, i) => {
            const c = i % cols, row = Math.floor(i / cols), n = row === rows - 1 ? desks.length - row * cols : cols;
            this.push({ op: 'move', id: e.id, transform: { x: round(room.transform.x + (c - (n - 1) / 2) * 3.2), z: round(room.transform.z + (row - (rows - 1) / 2) * 2.9), rotation: 0 } });
        });
        this.lastRefs = desks.map(e => e.id);
    }
    arrange(lower: string): void {
        const shape: 'row' | 'grid' | 'u' | undefined = /\bu[- ]?shape(?:d)?\b|\bhorseshoe\b|\bu\b/.test(lower) ? 'u' : /\bgrid\b/.test(lower) ? 'grid' : /\b(row|line)\b/.test(lower) ? 'row' : undefined;
        if (!shape) { this.notes.push('I can arrange desks in a row, a grid or a U-shape.'); return; }
        const named = this.lookup(lower.replace(/\b(arrange|rearrange|line up|lay out|layout|organi[sz]e|put|place|move|in|into|as|a|the|row|line|grid|u-shape|u shape|ushape|horseshoe)\b/g, ' '), e => e.kind === 'station');
        const all = stations(this.draft);
        const pick = /\b(all|desks|stations|everything|workstations)\b/.test(lower) || named.length < 2 ? all : named;
        const said = this.roomRefIn(lower), here = said?.floor ? said : MAIN_PLACE.test(lower) ? undefined : this.hereFloor ? this.draft.entities.find((x): x is RoomEntity => x.id === this.hereFloor && x.kind === 'room') : undefined;
        const near = pick === all ? pick.filter(e => here ? floorAt(this.draft, e.transform)?.id === here.id : !floorAt(this.draft, e.transform)) : pick; // look7: “clean this place up” took the desks of every other floor
        const free = near.filter(e => !this.locked(e));
        if (free.length < 1) { this.notes.push('There are no desks to arrange in this place.'); return; }
        if (here && pick === all) { this.arrangeFloor(here, free); return; }
        const n = free.length, SX = 4.2, SZ = 2.9;
        const D = this.draft.shell.depth / 2;
        const slots: Transform[] = [];
        let needWidth = 0, needDepth = 0;
        if (shape === 'row') {
            needWidth = n * SX + 1;
            for (let i = 0; i < n; i++) slots.push({ x: (i - (n - 1) / 2) * SX, z: -D / 3, rotation: 0 });
        } else if (shape === 'grid') {
            const cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
            needWidth = cols * SX + 1; needDepth = rows * SZ + 3;
            for (let i = 0; i < n; i++) { const c = i % cols, r = Math.floor(i / cols); slots.push({ x: (c - (cols - 1) / 2) * SX, z: (r - (rows - 1) / 2) * SZ - 0.6, rotation: 0 }); }
        } else {
            const arm = Math.floor(n / 3), back = n - 2 * arm;
            needWidth = Math.max(back * SX + 1, back > 0 && arm > 0 ? back * SX + 4.6 : 0, arm > 0 ? 10 : 0);
            needDepth = 2.4 + arm * SX + 2.4;
            const width = Math.max(this.draft.shell.width, Math.min(SHELL_MAX, needWidth));
            const depth = Math.max(this.draft.shell.depth, Math.min(SHELL_MAX, needDepth));
            const bz = -depth / 2 + 1.5;
            for (let i = 0; i < back; i++) slots.push({ x: (i - (back - 1) / 2) * SX, z: bz, rotation: 0 });
            for (let i = 0; i < arm; i++) {
                const z = bz + 2.8 + i * SX;
                // Same convention as the v1 mirror (left wall, +π/2) and code screen (right wall, −π/2).
                slots.push({ x: -width / 2 + 1.35, z, rotation: Math.PI / 2 });
                slots.push({ x: width / 2 - 1.35, z, rotation: -Math.PI / 2 });
            }
        }
        const width = Math.min(SHELL_MAX, Math.max(this.draft.shell.width, Math.ceil(needWidth)));
        const depth = Math.min(SHELL_MAX, Math.max(this.draft.shell.depth, Math.ceil(needDepth)));
        if (width !== this.draft.shell.width || depth !== this.draft.shell.depth) this.push({ op: 'shell', shell: { width, depth } }, ' — so the desks fit');
        const W = this.draft.shell.width / 2, DD = this.draft.shell.depth / 2;
        free.forEach((e, i) => {
            const s = slots[i];
            this.push({ op: 'move', id: e.id, transform: { x: round(clamp(s.x, -W + 0.5, W - 0.5)), z: round(clamp(s.z, -DD + 0.5, DD - 0.5)), rotation: round(s.rotation * 1000) / 1000 } });
        });
        this.lastRefs = free.map(e => e.id);
    }
}

const CORNERS = (W: number, D: number): Array<{ x: number; z: number }> => [
    { x: -W + 0.6, z: -D + 0.6 }, { x: W - 0.6, z: -D + 0.6 }, { x: -W + 0.6, z: D - 1.6 }, { x: W - 0.6, z: D - 1.6 }
];

function clamp(n: number, lo: number, hi: number): number { return Math.min(hi, Math.max(lo, n)); }
function label0(label: string | undefined, fallback: string): string { return label ?? fallback; }

const VERB_START = /^\s*(?:please\s+|can you\s+|could you\s+|also\s+|then\s+)?(add|create|build|make|put|place|give|install|set up|setup|spawn|i want|i need|we need|i'd like|id like|remove|delete|drop|get rid of|destroy|take away|take out|move|shift|slide|push|bring|rename|call|name|lock|unlock|arrange|rearrange|line up|organi[sz]e|lay out|layout|link|connect|attach|hook up|unlink|disconnect|detach|resize|turn|rotate|spin|switch|change|use|enlarge|shrink|grow)\b/i;
const NOUN_START = /^\s*(?:a|an|another|one more|some|a few|a couple of|several|\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i;
function startsClause(text: string): boolean { return VERB_START.test(text) || NOUN_START.test(text); }

/** look7: “make <a thing that is there> red / bigger”. */
const SIZE_CHANGE = /^(?:bigger|larger|smaller|wider|narrower|taller|shorter|huge|giant|tiny)$/;
const CHANGE_ONE = /^\s*(?:make|turn|set)\s+(?!(?:a|an|another|some|me|us|new|it|this|that|them|\d+|two|three|four|five|six|seven|eight|nine|ten)\b)(.+?)\s+(?:a (?:bit|little|lot) |much |look )?(bigger|larger|smaller|wider|narrower|taller|shorter|huge|giant|tiny|red|blue|green|yellow|orange|purple|pink|black|white|gr[ae]y|brown|gold|silver|darker|lighter|brighter|nicer|prettier|cooler)\s*[.!]*\s*$/;
function plainWords(text: string): string { return text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N} -]+/gu, ' ').replace(/\s+/g, ' ').trim(); }
function detectIntent(lower: string): Intent | undefined {
    const s = lower.trim();
    if (/^unlock\b/.test(s)) return 'unlock';
    if (/^lock\b/.test(s)) return 'lock';
    if (/^(re-?name)\b/.test(s)) return /^re-?name\s+(?:the |this )?(room|world|space)\b/.test(s) ? 'name' : 'rename';
    if (/^(name|call)\s+(?:the |this |my )?(room|world|space)\b/.test(s)) return 'name';
    if (/^(arrange|rearrange|re-arrange|line up|lay out|layout|organi[sz]e|reorgani[sz]e)\b/.test(s)) return 'arrange';
    if (/^(move|put|place|set)\b.*\b(in|into|as)\s+(?:a\s+)?(row|line|grid|u[- ]?shape|horseshoe)\b/.test(s)) return 'arrange';
    if (/\b(doors?|doorways?)\b/.test(s) && /^(add|put|make|cut|open|give|create|build|remove|delete|close|seal|drop|take out|get rid of)\b/.test(s)) return 'door'; // w3:admin
    if (/\bopen[- ]world\b|^open (?:up )?(?:the |this )?(?:world|room|map)\b|\b(?:remove|drop|take down|knock down) (?:the )?outer walls\b|\bno outer walls\b/.test(s)) return 'open';
    if (/^(unlink|disconnect|detach)\b/.test(s)) return 'unlink';
    if (/^(link|connect|attach|hook up|point)\b/.test(s)) return 'link';
    if (/^(remove|delete|drop|get rid of|destroy|take away|take out|clear)\b/.test(s)) return 'remove';
    if (/^(switch|change|use|make|set|turn)\b.*\b(jungle|space station|space theme|station theme|orbital|skyline|penthouse|skyscraper)\b/.test(s) && !/\b(rooms?|lounges?|wings?|offices?|labs?)\b/.test(s)) return 'theme'; // sky:merge M7 skyline
    if (/^(make|resize|enlarge|shrink|grow|set|expand)\b.*\b(room|world|floor|wing|lounge|office|lab)\b.*\b(bigger|larger|smaller|wider|narrower|deeper|longer|shorter|huge|giant|massive|enormous|vast|gigantic|as big as (?:possible|it gets)|max(?:imum)?|biggest|largest|endless|infinite|minecraft|\d+(?:\.\d+)?\s*(?:x|×|by)\s*\d+)/.test(s) || /^(enlarge|grow|shrink|expand)\s+(?:the |this |my )?(room|world)\b/.test(s)) return 'room-size';
    if (/^(resize|enlarge|shrink)\b/.test(s)) return 'resize';
    if (/^(make|set)\s+(?:the|my|that|this|it|its|both)\b/.test(s) && /\b(bigger|larger|smaller|wider|taller|huge|giant|tiny|\d+(?:\.\d+)?\s*(?:x|×|by)\s*\d+)/.test(s)) return 'resize';
    if (/^(turn|rotate|spin)\b/.test(s) || /^(?:make|have|let)\s+(?!(?<=make\s+)desks\b)(?!(?:a|an|another|some|more|me|us|new|\d+|two|three|four|five|six|seven|eight|nine|ten)\b).+\bfac(?:e|ing)\b/.test(s) || /^(?:make|have|let)\s+(?:all|both|every|each|the|my|this|that)\b.*\bfac(?:e|ing)\b/.test(s)) return 'rotate';
    if (/^(put|place|set)\s+(?:a|an|another|one more|some|a few|\d+|two|three|four|five)\b/.test(s)) return 'add';
    if (/^(move|shift|slide|push|bring|put|place)\b/.test(s)) return 'move';
    if (/^(add|create|build|make|give(?: me| us)?|install|set ?up|spawn|i want|i need|we need|i'?d like|id like|insert|include)\b/.test(s)) return 'add';
    return undefined;
}

function hasAddable(lower: string): boolean { return !!addKind(lower) && NOUN_START.test(lower); }

function addKind(lower: string): EntityKind | DecorKind | undefined {
    let best: { kind: EntityKind | DecorKind; index: number } | undefined;
    const consider = (kind: EntityKind | DecorKind, re: RegExp): void => {
        const m = re.exec(lower.replace(/\u0001\d+\u0001/g, ' '));
        if (m && (!best || m.index < best.index)) best = { kind, index: m.index };
    };
    for (const [kind, re] of KIND_WORDS) consider(kind, re);
    for (const [kind, re] of DECOR_WORDS) consider(kind, re);
    // "a desk with a lamp" adds a desk; "a lamp next to desk two" adds a lamp: the earliest noun wins,
    // except that "next to / near / linked to <desk>" never names the thing being added.
    if (best && best.kind === 'station') {
        const tail = lower.slice(0, best.index);
        if (/\b(next to|beside|near|by|linked to|for|of|close to)\s+(?:the\s+)?$/.test(tail)) {
            const others = [...KIND_WORDS, ...DECOR_WORDS].filter(([k]) => k !== 'station').map(([k, re]) => ({ k, m: re.exec(lower) })).filter(x => x.m);
            if (others.length) return others.sort((a, b) => a.m!.index - b.m!.index)[0].k;
        }
    }
    return best?.kind;
}

function kindPosition(lower: string, kind: EntityKind | DecorKind): number {
    const re = [...KIND_WORDS, ...DECOR_WORDS].find(([k]) => k === kind)?.[1];
    return re ? (re.exec(lower)?.index ?? lower.length) : lower.length;
}

function countBefore(lower: string, index: number): number {
    const head = lower.slice(0, index).trim().split(/\s+/).slice(-4);
    for (let i = head.length - 1; i >= 0; i--) {
        const w = head[i].replace(/[^a-z0-9]/g, '');
        if (/^\d+$/.test(w)) return Number(w);
        if (w in NUMBER_WORDS) return NUMBER_WORDS[w];
    }
    return 1;
}

function sizeWord(lower: string): number {
    if (/\b(huge|giant|massive|enormous|gigantic)\b/.test(lower)) return 1.8;
    if (/\b(big|large|tall|wide)\b/.test(lower)) return 1.4;
    if (/\b(small|little|tiny|mini)\b/.test(lower)) return 0.7;
    return 1;
}

/** w3:admin — a room size "14 x 10", "14 by 10 m" (always metres). */
function roomDims(lower: string): [number, number] | undefined {
    const m = /(\d+(?:\.\d+)?)\s*(?:x|×|by)\s*(\d+(?:\.\d+)?)/.exec(lower);
    return m ? [Number(m[1]), Number(m[2])] : undefined;
}
/** "with 4 desks", "(with twelve codex desks)" → 4 / 12; none → 0. */
/** w4:big — "the next room", "a new room", "another wing", "a separate lab": the request wants a NEW room. */
const NEW_ROOM_RE = /\b(?:next|new|another|separate|second|other|different|extra|fresh)\s+(?:rooms?|wings?|labs?|offices?|spaces?)\b/;
const NEW_ROOM_PHRASE_RE = /\b(?:to|in|into|inside|within|for)?\s*(?:the|a|an)?\s*(?:next|new|another|separate|second|other|different|extra|fresh)\s+(?:rooms?|wings?|labs?|offices?|spaces?)\b/;
/** look7: "a room with 3 plants" -> 3. */
function thingCount(lower: string, noun: RegExp): number {
    const m = new RegExp(`(\\d+|two|three|four|five|six)\\s+(?:[a-z]+\\s+)?${noun.source}`).exec(lower);
    return m ? Math.max(1, Math.min(8, /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]] ?? 1)) : 1;
}
function deskCountIn(lower: string): number {
    const m = /\bwith\s+(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|some|a few|few|several|a couple of|couple of)\s+(?:[a-z]+\s+){0,2}?(?:desks?|stations?|workstations?|seats?)\b/.exec(lower);
    if (!m) return 0;
    const w = m[1].replace(/^a (few|couple of)$/, '$1').replace(/^couple of$/, 'couple');
    const n = /^\d+$/.test(w) ? Number(w) : ({ ...NUMBER_WORDS, eleven: 11, twelve: 12 } as Record<string, number>)[w] ?? 1;
    return Math.max(1, Math.min(WORLD_MAX_STATIONS, n));
}
/** What a new room is for: "a room for research", "a research wing", "an agent lab". */
function roomPurpose(lower: string, noun: string): string | undefined {
    const text = lower.replace(/\u0001\d+\u0001/g, ' ');
    const after = /\b(?:rooms?|wings?|lounges?|offices?|labs?|areas?)\s+(?:for|of)\s+(?:the\s+|our\s+|my\s+)?([a-z][a-z0-9 -]{0,30}?)(?=\s+(?:with|and|next|near|beside|by|to|that|which|in|on)\b|\s*[(),.;]|\s*$)/.exec(text)?.[1];
    if (after && !/^(\d+|a|an|one|two|three|four|five|six)\b/.test(after)) return after.trim().replace(/\s+(desks?|people|agents)$/, m => / agents$/.test(m) ? ' agents' : '').trim() || undefined;
    const re = new RegExp(`\\b(?:a|an|the|another|one more|new|\\d+|two|three|four)\\s+((?:[a-z][a-z-]*\\s+){0,2}?)${noun}s?\\b`);
    const before = re.exec(text)?.[1]?.trim().split(/\s+/).filter(w => w && !/^(big|small|large|huge|tiny|new|second|third|separate|extra|another|bigger|little|open)$/.test(w)).join(' ');
    return before || undefined;
}

/** "3x2", "3 by 2", "4.5 x 2 m". Plain whole numbers ≤ 6 without a unit are screens of 1.2 × 0.7 m. */
function dimensions(lower: string): [number, number] | undefined {
    const m = /(\d+(?:\.\d+)?)\s*(?:x|×|by)\s*(\d+(?:\.\d+)?)\s*(m\b|metres?|meters?)?/.exec(lower);
    if (!m) return undefined;
    const a = Number(m[1]), b = Number(m[2]);
    if (!m[3] && Number.isInteger(a) && Number.isInteger(b) && a <= 6 && b <= 6 && !/\b(room|world|floor)\b/.test(lower)) return [round(a * 1.2), round(b * 0.7)];
    return [a, b];
}

/** look7: an agent name stands for its desk (“claude at a new desk”). */
function agentsIn(text: string): boolean { return /\b(?:codex|claude|hermes|shell|bash|agents?)\b/.test(text); }
function stripVerb(lower: string): string {
    return lower.trim().replace(/^(?:re-?name|rename|remove|delete|drop|get rid of|destroy|take away|take out|clear|move|shift|slide|push|bring|put|place|lock|unlock|link|connect|attach|hook up|point|unlink|disconnect|detach|resize|enlarge|shrink|make|turn|rotate|spin)\s+/, '').replace(/^(?:the|my|our|that|this)\s+/, '');
}

/** look7: "add a test desk" -> "Test desk" (it was "Desk four", and "move the test desk" then found nothing). */
const NOT_A_NAME = new Set('new big small large huge tiny little more extra other another second third nice good cool same single shell bash hermes claude codex locked empty plain standing corner one two three four five six seven eight nine ten few some couple the my your this that for of with and'.split(' '));
function deskWord(lower: string): string | undefined {
    const m = /\b(?:a|an|one|another)\s+(?:new\s+)?([a-z][a-z0-9-]{1,20})\s+(?:desk|station|workstation)\b/.exec(lower);
    return m && !NOT_A_NAME.has(m[1]) ? `${m[1][0].toUpperCase()}${m[1].slice(1)} desk` : undefined;
}
function extractName(lower: string, clause: string, p: Planner): string | undefined {
    const m = /\b(?:named|called|labell?ed|name it|call it|titled)\s+(\u0001\d+\u0001|[a-z0-9][a-z0-9 ._-]{0,58}?)(?=\s+(?:with|using|on|at|in|near|next|beside|linked|connected|for|that|which|showing|and|to)\b|\s*$|[,.!?])/.exec(lower);
    if (!m) return undefined;
    const name = cleanName(p.restoreCase(clause, m[1]));
    return name ? (m[1].startsWith('\u0001') ? name : titleCase(name)) : undefined;
}

/** look7 K96: “3 more desks for frontend, backend and tests” -> one name for each desk. Empty when the names do not fit the number. */
function deskNames(clause: string, count: number, p: Planner): string[] {
    const m = /\b(?:desks|stations|workstations)\s*(?::|\s(for|called|named)\s)\s*(.+)$/i.exec(clause); if (!m) return [];
    const body = m[2].split(/\s(?:with|using|in|inside|on|at|near|next to|beside|by)\s/i)[0].replace(/[\s,]*(?:please|pls)?[\s.!]*$/i, '');
    if (!/,|&|\band\b/i.test(body) || AGENT_WORDS.some(([, re]) => re.test(` ${body.toLowerCase()} `))) return [];
    const split = (re: RegExp): string[] => body.split(re).map(x => cleanName(p.restore(x)).replace(/^(?:a|an|the|my|our)\s+/i, '')).filter(Boolean);
    const list = split(/\s*(?:,\s*(?:and\s+)?|&|\band\b)\s*/i), words = split(/\s*(?:,|&|\band\b|\s)\s*/i), names = list.length === count ? list : words.length === count && !body.includes('\u0001') ? words : [];
    if (!names.length) { p.notes.push(`I could not match those names to ${count} desks, so they have standard names. Rename one with “rename desk two to API”.`); return []; }
    if (names.some(x => /^(?:me|us|you|them|him|her|people|team|agents|work)$/i.test(x))) return [];
    return names.map(x => { const t = x === x.toLowerCase() ? titleCase(x) : x; return /^(?:called|named)$/i.test(m[1] ?? '') || /\bdesk$/i.test(t) ? t : `${t} desk`; });
}
/** look7 K91: the names in “3 rooms: a, b and c” or “two rooms called A and B”, and what follows them (“with 2 desks”). */
function roomNames(clause: string, p: Planner): { names: string[]; tail: string } {
    const m = /\brooms\s*(?::|-\s|,?\s*(?:called|named)\s)\s*(.+)$/i.exec(clause); if (!m) return { names: [], tail: '' };
    const cut = m[1].search(/\s(?:with|using|next to|near|beside|each)\s/i), body = (cut < 0 ? m[1] : m[1].slice(0, cut)).replace(/[\s,]*(?:please|pls|thanks|thank you)[\s.!]*$/i, '').replace(/\s+(?:in|inside|on|at)\s+(?:the |my |this )?(?:hq|headquarters|penthouse|world|place|office|building)[\s.!]*$/i, ''), tail = cut < 0 ? '' : m[1].slice(cut);
    const names = body.split(/\s*(?:,\s*(?:and\s+)?|&|\band\b)\s*/i).map(x => { const name = cleanName(p.restore(x)).replace(/^(?:a|an|the|one)\s+/i, ''); return name && name === name.toLowerCase() ? titleCase(name) : name; }).filter(Boolean);
    return names.length > 1 ? { names: names.slice(0, 8), tail } : { names: [], tail: '' };
}

function extractProfile(lower: string, p: Planner): string | undefined {
    const m = /\bprofile\s+(\u0001\d+\u0001|[a-z0-9][a-z0-9._-]*)/.exec(lower) ?? /\b(?:using|with|on|use)\s+(?:the\s+)?(\u0001\d+\u0001|[a-z0-9][a-z0-9._-]*)\s+profile\b/.exec(lower);
    if (!m) return undefined;
    const value = p.restore(m[1]).trim().toLowerCase();
    if (!PROFILE_RE.test(value)) { p.notes.push(`“${value}” is not a valid Hermes profile name.`); return undefined; }
    return value === 'default' ? undefined : value;
}

const SECRET_QUERY = /(token|key|secret|password|passwd|auth|sig|signature|session|code|credential)/i;
function extractUrl(text: string, p: Planner): string | undefined {
    const m = /\b(https?:\/\/[^\s"'<>]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s"'<>]*)?)/i.exec(text.replace(/\u0001\d+\u0001/g, ' '));
    if (!m) return undefined;
    let raw = m[1].replace(/[),.;!?]+$/, '');
    if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
    try {
        const url = new URL(raw);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
        if (url.username || url.password) { p.notes.push('The web address had a user name or password in it, so it was left out.'); return undefined; }
        let dropped = false;
        for (const key of [...url.searchParams.keys()]) if (SECRET_QUERY.test(key)) { url.searchParams.delete(key); dropped = true; }
        if (dropped) p.notes.push('Parts of the web address that looked like keys or tokens were removed.');
        url.hash = /token|key|secret/i.test(url.hash) ? '' : url.hash;
        const out = url.toString();
        return out.length <= 2048 ? out : undefined;
    } catch { return undefined; }
}

let proposalSeq = 0;
export function newProposalId(prefix = 'admin'): string {
    proposalSeq = (proposalSeq + 1) % 1e6;
    return `${prefix}-${Date.now().toString(36)}-${proposalSeq.toString(36)}`;
}

// ---------------------------------------------------------------------------------------------
// sky:merge M7 — style kits and templates for the planner
// ---------------------------------------------------------------------------------------------
/** Words that name the skyline style kit (or say "from the kit"). */
const KIT_RE = /\b(skyline|penthouse|skyscraper|manhattan|nyc|new york|high-?rise|kit|catalog(?:ue)?)\b/;
const KIT_THEME_RE = /\b(skyline|penthouse|skyscraper|manhattan|nyc|new york|high-?rise)\b/;
/** "make me a cosy skyline world", "build us a new research workspace", "create a jungle world called Camp". */
const WHOLE_WORLD_RE = /^\s*(?:make|build|create|give|set ?up|start|generate|design)\s+(?:me|us)?\s*(?:a|an)\s+(?:new\s+|whole\s+|fresh\s+|starting\s+)?(?:[a-z][a-z'-]*\s+){0,8}?(?:world|workspace)\b(?!\s+(?:bigger|larger|smaller|wider|open))/;
/** Catalogue furniture a kit lounge / an empty kit room starts with. */
const KIT_LOUNGE = ['sofa_02', 'coffee_table_round_01', 'pachira_aquatica_01'];
const KIT_ROOM = ['potted_plant_01'];

/** The style kit a text names: its id or label, else the skyline words. */
export function kitIn(lower: string): StyleKit | undefined {
    return STYLE_KITS.find(k => lower.includes(k.id) || lower.includes(k.label.toLowerCase())) ?? (KIT_THEME_RE.test(lower) ? kitForTheme('skyline') : undefined);
}
/** The catalogue prop a phrase names (longest word wins) and where it starts. */
function findProp(text: string): { prop: StyleKitProp; index: number; word: string } | undefined {
    let best: { prop: StyleKitProp; index: number; len: number; word: string } | undefined;
    for (const prop of KIT_PROPS) for (const w of [prop.id.toLowerCase(), prop.id.toLowerCase().replace(/_/g, ' '), ...prop.words]) {
        const m = new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:s|es)?\\b`).exec(text);
        if (m && (!best || w.length > best.len)) best = { prop, index: m.index, len: w.length, word: w };
    }
    return best && { prop: best.prop, index: best.index, word: best.word };
}
/**
 * The template nearest to a description: a named style kit / theme decides first, then word overlap with the
 * template label, id and description, then the desk count ("with 4 desks"). Always returns one.
 */
export function nearestTemplate(text: string): { template: WorldTemplate; kit?: StyleKit; score: number } {
    const lower = ` ${text.toLowerCase()} `;
    const kit = kitIn(lower);
    const words = new Set(lower.replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.replace(/s$/, '')));
    const want = deskCountIn(lower) || countBefore(lower, (/\b(desks?|stations?)\b/.exec(lower)?.index ?? -1));
    const theme = kit?.theme ?? (/\bjungle|prehistoric|dino/.test(lower) ? 'jungle' : /\b(space|orbital|station)\b/.test(lower) ? 'station' : undefined);
    let best: { template: WorldTemplate; score: number } | undefined;
    for (const t of WORLD_TEMPLATES) {
        let score = 0;
        if (theme && t.world.shell.theme === theme) score += 50;
        const hay = `${t.id} ${t.label} ${t.description}`.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).map(w => w.replace(/s$/, ''));
        for (const w of words) if (hay.includes(w)) score += 4;
        if (/\bopen\b/.test(lower) && t.world.shell.open) score += 10;
        const desks = t.world.entities.filter(e => e.kind === 'station').length;
        if (/\b(desks?|stations?)\b/.test(lower) && want) score -= Math.min(10, Math.abs(desks - want));
        if (!best || score > best.score) best = { template: t, score };
    }
    const template = best?.template ?? WORLD_TEMPLATES[0];
    return { template, kit: kit && template.world.shell.theme === kit.theme ? kit : undefined, score: best?.score ?? 0 };
}
const STOP = new Set(['make', 'build', 'create', 'give', 'world', 'workspace', 'space', 'office', 'with', 'and', 'the', 'for', 'new', 'whole', 'starting', 'fresh', 'please', 'called', 'named', 'some', 'lot', 'lots']);

/** Plan a request against a world. Never throws; never applies anything. */
export function planWithRules(world: WorldSpec, prompt: string, options: RulePlanOptions = {}): RulePlanResult {
    const valid = validateWorld(world);
    if (!valid.ok) return { ops: [], steps: [], notes: [valid.error], summary: '', explanation: `This world could not be read: ${valid.error}`, proposal: null };
    const p = new Planner(world);
    const s = options.wallSpot;
    if (s && [s.x, s.z, s.rotation, s.elevation].every(Number.isFinite)) p.wallSpot = { x: s.x, z: s.z, rotation: s.rotation, elevation: s.elevation };
    p.keepKit = options.openGround !== true; p.mainSaid = MAIN_PLACE.test(prompt.toLowerCase());
    if (options.at && Number.isFinite(options.at.x) && Number.isFinite(options.at.z)) { const r = p.roomAt(options.at); p.hereFloor = r?.floor ? r.id : undefined; p.hereRoom = r?.id; p.at = { x: options.at.x, z: options.at.z }; }
    p.run(String(prompt ?? '').slice(0, 2000));
    const final = p.ops.length ? applyWorldOps(world, p.ops) : undefined;
    if (final && !final.ok) {
        return { ops: [], steps: [], notes: [...p.notes, final.error], summary: '', explanation: `That plan does not fit this world: ${final.error} Nothing was changed.`, proposal: null };
    }
    if (!p.ops.length) {
        const explanation = p.notes.length
            ? `I could not plan a change. ${p.notes.join(' ')}`
            : `I did not understand that. Try, for example: ${ADMIN_EXAMPLES.slice(0, 5).map(e => `“${e}”`).join(', ')}.`;
        return { ops: [], steps: [], notes: p.notes, summary: '', explanation, proposal: null };
    }
    const summary = summarize(p.steps);
    const proposal: WorldProposal = { id: (options.makeId ?? (() => newProposalId()))(), source: options.source ?? 'admin', summary, ops: p.ops, baseRevision: world.revision };
    const explanation = `Here is my plan: ${p.ops.length} change${p.ops.length === 1 ? '' : 's'}. Nothing changes until you press Apply.${p.notes.length ? ` Note: ${p.notes.join(' ')}` : ''}`;
    return { ops: p.ops, steps: p.steps, notes: p.notes, summary, explanation, proposal };
}

export function summarize(steps: string[]): string {
    const short = steps.map(s => s.replace(/\s+at x [-\d.]+ m, z [-\d.]+ m(?:, turned -?\d+°)?/, '').replace(/\s+\((?!size ×).*?\)/, '')); // shape: the size stays for every thing ("big" in the caption)
    const text = short.slice(0, 4).join('; ') + (short.length > 4 ? `; and ${short.length - 4} more` : '');
    return text.length > 240 ? `${text.slice(0, 237)}…` : text;
}

/**
 * promise:share (L7) — plan "replace this world with that one" (a data world or an opened world file) as ONE
 * proposal through the same planner contract: every op is described, the whole list is checked with
 * applyWorldOps, locked desks refuse, and nothing changes until the user presses Apply.
 */
export function planDataWorld(world: WorldSpec, target: WorldSpec, prompt: string, options: RulePlanOptions = {}): RulePlanResult {
    const none = (explanation: string): RulePlanResult => ({ ops: [], steps: [], notes: [explanation], summary: '', explanation, proposal: null });
    const validNow = validateWorld(world), validTarget = validateWorld(target);
    if (!validNow.ok) return none(`This world could not be read: ${validNow.error}`);
    if (!validTarget.ok) return none(`The new world is not valid: ${validTarget.error}`);
    const locked = world.entities.filter((e): e is StationEntity => e.kind === 'station' && e.station.locked);
    if (locked.length) return none(`${locked.map(e => `“${entityName(e)}”`).join(', ')} ${locked.length === 1 ? 'is' : 'are'} locked. Unlock ${locked.length === 1 ? 'it' : 'them'} in Station Setup first. Nothing was changed.`);
    const ops: WorldOp[] = [];
    if (world.name !== target.name) ops.push({ op: 'name', name: target.name });
    ops.push({ op: 'shell', shell: { theme: target.shell.theme, width: target.shell.width, depth: target.shell.depth, open: !!target.shell.open } });
    if (target.site && JSON.stringify(target.site) !== JSON.stringify(world.site)) ops.push({ op: 'site', site: { ...target.site } }); // World Director: a pack world keeps its site (the baked pack draws)
    else if (!target.site && world.site) ops.push({ op: 'site', site: null }); // r4 review: a world without scenery clears the old one (no campus inside the Mars pack)
    // Mirrors go first (removing a desk would take its mirrors with it), then everything else.
    const order = [...world.entities.filter(e => e.kind === 'mirror'), ...world.entities.filter(e => e.kind !== 'mirror')];
    for (const e of order) ops.push({ op: 'remove', id: e.id });
    for (const e of target.entities) ops.push({ op: 'add', entity: JSON.parse(JSON.stringify(e)) as WorldEntity });
    const result = applyWorldOps(world, ops);
    if (!result.ok) return none(`That world does not fit: ${result.error} Nothing was changed.`);
    const steps: string[] = [];
    let draft = world;
    for (const op of ops) { steps.push(describeOp(draft, op)); const next = applyWorldOps(draft, [op]); if (next.ok) draft = next.world; }
    const rooms = target.entities.filter(e => e.kind === 'room').length;
    const summary = `Build “${target.name}”: ${rooms} room${rooms === 1 ? '' : 's'}, ${target.entities.length - rooms} things`;
    const proposal: WorldProposal = { id: (options.makeId ?? (() => newProposalId()))(), source: options.source ?? 'admin', summary, ops, baseRevision: world.revision };
    const notes = ops.length > 64 ? ['A shared room takes at most 64 changes at once: build this in your own room, then share it.'] : [];
    const explanation = `Here is my plan for “${String(prompt).slice(0, 120)}”: ${ops.length} changes that replace this world. Nothing changes until you press Apply.${notes.length ? ` Note: ${notes[0]}` : ''}`;
    return { ops, steps, notes, summary, explanation, proposal };
}
