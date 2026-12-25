/**
 * w2:admin — backend for the in-world Hermes admin.
 *
 * plan() always returns a WorldProposal (or a readable refusal). It never applies anything and
 * never touches a saved world: the frontend sends the world it shows, and the user must press
 * Apply in the Admin panel.
 *
 * Planners:
 *  - rules  (default) deterministic, in-process, no model (common/world-admin-rules.ts).
 *  - hermes only with `useHermes: true` AND `confirmedHermes: true` (the user turned on
 *           "Use Hermes" in the panel and confirmed). One non-interactive call of the user's
 *           local Hermes CLI:
 *             hermes -p <profile> -z <prompt> -t bot_room --ignore-rules
 *           - argv only, never a shell; stdin closed; cwd = a fresh empty temp folder;
 *           - `-t bot_room` is a built-in toolset with no tools and matches no MCP server, so the
 *             model gets no terminal, no file, no web and no MCP tools;
 *           - `--ignore-rules` skips AGENTS.md / SOUL.md / memory / preloaded skills;
 *           - the environment is the sanitised runtime environment (no HERMES_* / OMO_* leaks)
 *             plus HERMES_HOME pinned to the same root the lease guard reads;
 *           - the profile must not hold a live Hermes turn lease (hermes-profile-lease.ts);
 *           - one Hermes call at a time, hard timeout, whole process group killed on timeout;
 *           - the answer must be JSON {summary, explanation, ops}; ops are checked with
 *             applyWorldOps against the sent world plus a no-secrets / no-host-paths scan.
 */
import { planRequest } from '../common/casual-admin'; // look7
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { applyWorldOps, readWorld, validateWorld, ROOM_MAX, ROOM_MIN, SHELL_MAX, SHELL_MIN, WORLD_MAX_ENTITIES, WORLD_MAX_STATIONS } from '../common/world-model';
import type { WorldEntity, WorldOp, WorldProposal, WorldSpec } from '../common/world-model';
import {
    WORLD_ADMIN_PROFILE_RE, WORLD_ADMIN_PROMPT_MAX
} from '../common/world-admin-protocol';
import type {
    WorldAdminHermesStatus, WorldAdminPlan, WorldAdminRequest, WorldAdminService
} from '../common/world-admin-protocol';
import { describeOp, newProposalId, planWithRules, summarize } from '../common/world-admin-rules';
import { KIT_PROPS, STYLE_KITS, kitProp } from '../common/world-style-kits'; // sky:merge M7
import { WORLD_TEMPLATES } from '../common/world-templates'; // sky:merge M7
import { assertHermesProfileTurnLeaseFree, inspectHermesProfileTurnLeases } from './hermes-profile-lease';
import type { LocalAgentId, WorldAdminConsent } from '../common/world-admin-protocol';
import { LOCAL_AGENT_IDS, LOCAL_AGENT_TITLE } from '../common/world-admin-protocol';
import { activeKit } from '../common/world-style-kits';
import { LARGE_FLOOR, nextFloorSlot } from '../common/floor-size';
import { FLOOR_PITCH, floorSpot, isRoomModule, MODULE_DEPTH, pickModule } from '../common/room-modules';
import type { Layout, LayoutPlan, ProjectFacts } from '../common/project-arrange';
import { roomRect, type RoomEntity } from '../common/world-model'; // look7
import { buildLayoutPrompt, checkLayout, closerRequest, isSmartArrangeRequest, isUndoRequest, redoRequest, layoutFromFacts, planCloser, planLayout, scrubText, scrubWorld } from '../common/project-arrange'; // smart-arrange
import { readProjectFacts } from './project-facts'; // smart-arrange
import { AGENT_PLAN_TIMEOUT_MS, agentArgv, agentFailure, findLocalAgent, installedAgents, spawnAgent, tempCwd, unknownCodexFeature } from './local-agents'; // smart-arrange
import type { AgentRunner, AgentRunResult } from './local-agents';
import { isExecutable, sanitizedEnv, which } from './runtime-discovery';

export const HERMES_PLAN_TIMEOUT_MS = 90_000;
const HERMES_OUTPUT_MAX = 256 * 1024;
const HERMES_PROMPT_MAX = 110 * 1024;
const OP_NAMES = new Set(['add', 'remove', 'move', 'update-station', 'resize', 'link', 'rename', 'shell', 'reshape', 'name']); // w3:admin: + reshape

export interface HermesRunResult { stdout: string; stderr: string; code: number | null; timedOut: boolean }
/** Runs Hermes with exact argv (no shell). Replaceable in tests with a fake. */
export type HermesRunner = (executable: string, argv: string[], options: { env: NodeJS.ProcessEnv; cwd: string; timeoutMs: number }) => Promise<HermesRunResult>;

export interface WorldAdminBackendOptions {
    env?: NodeJS.ProcessEnv;
    /** Only the lease-location inputs (HOME, USERPROFILE, OMO_SPATIAL_HERMES_ROOT). */
    leaseEnv?: () => NodeJS.ProcessEnv;
    runner?: HermesRunner;
    timeoutMs?: number;
    /** Resolve the Hermes executable; undefined = not installed. */
    findHermes?: () => string | undefined;
    /** smart-arrange — map the window's project URI to a folder this backend knows (undefined = never read). */
    projectRoot?: (uri: string) => Promise<string | undefined>;
    /** smart-arrange — replaceable in tests. */
    agentRunner?: AgentRunner;
    agentTimeoutMs?: number;
}

/**
 * Same binary the runtime host pins for Hermes tabs: OMO_SPATIAL_HERMES_BIN (what the launcher
 * sets; runtime-host.ts passes it on as OMO_HERMES_BIN), then OMO_HERMES_BIN, else `hermes` on PATH.
 */
export function findHermesExecutable(env: NodeJS.ProcessEnv = process.env): string | undefined {
    const configured = (env.OMO_SPATIAL_HERMES_BIN || env.OMO_HERMES_BIN || 'hermes').trim();
    const candidate = path.isAbsolute(configured) ? configured : which(configured, env.PATH);
    if (!isExecutable(candidate)) return undefined;
    try { return fs.realpathSync(candidate); } catch { return undefined; }
}

export function hermesRoot(env: NodeJS.ProcessEnv): string {
    return path.resolve(env.OMO_SPATIAL_HERMES_ROOT || path.join(env.HOME || env.USERPROFILE || os.homedir(), '.hermes'));
}

/** Default runner: spawn without a shell, own process group, hard kill on timeout, bounded output. */
export const spawnHermes: HermesRunner = (executable, argv, options) => new Promise(resolve => {
    let stdout = '', stderr = '', timedOut = false, settled = false;
    const child = cp.spawn(executable, argv, {
        cwd: options.cwd, env: options.env, shell: false, stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32', windowsHide: true
    });
    const kill = (): void => {
        try { if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); }
        catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, options.timeoutMs);
    const take = (chunk: Buffer, which: 'out' | 'err'): void => {
        if (which === 'out') stdout += chunk.toString('utf8'); else stderr += chunk.toString('utf8');
        if (stdout.length > HERMES_OUTPUT_MAX || stderr.length > HERMES_OUTPUT_MAX) kill();
    };
    child.stdout.on('data', chunk => take(chunk, 'out'));
    child.stderr.on('data', chunk => take(chunk, 'err'));
    const done = (code: number | null): void => {
        if (settled) return; settled = true; clearTimeout(timer);
        resolve({ stdout: stdout.slice(0, HERMES_OUTPUT_MAX), stderr: stderr.slice(-4000), code, timedOut });
    };
    child.on('error', error => { stderr += String(error); done(null); });
    child.on('close', code => done(code));
});

// ---------------------------------------------------------------------------------------------
// The strict JSON-only instruction for Hermes
// ---------------------------------------------------------------------------------------------

export const HERMES_ADMIN_SYSTEM = `You are the Omo world admin. You turn a user's request into a JSON patch for their 3D workspace world.
Answer with ONE JSON object and NOTHING else: no prose, no markdown, no code fences.
You have no tools. Do not ask questions. Do not run commands. If the request cannot be done, return {"summary":"","explanation":"<why, one sentence>","ops":[]}.

Answer shape:
{"summary": string (max 200 chars, what will change), "explanation": string (max 400 chars, plain words), "ops": WorldOp[] (max 32)}

WorldOp is one of:
{"op":"add","entity":WorldEntity}
{"op":"remove","id":string}
{"op":"move","id":string,"transform":Transform}
{"op":"update-station","id":string,"station":Partial<StationConfig>}
{"op":"resize","id":string,"width":number,"height":number,"elevation"?:number}
{"op":"link","id":string,"to"?:string}          (monitor-wall or mirror -> a station id; omit "to" to unlink a monitor wall)
{"op":"rename","id":string,"label":string}
{"op":"shell","shell":{"theme"?:"station"|"jungle"|"skyline","width"?:number,"depth"?:number,"open"?:boolean}}   (world ${SHELL_MIN}..${SHELL_MAX} m each way; "open":true = open world, no outer walls)
{"op":"reshape","id":roomId,"width":number,"depth":number,"doors"?:WallSide[],"theme"?:"station"|"jungle"|"skyline"}   (resize a room ${ROOM_MIN}..${ROOM_MAX} m and/or set its doorways)
{"op":"name","name":string}

Transform = {"x":number,"z":number,"rotation":number}  metres; x right (-width/2..width/2), z towards the front (-depth/2..depth/2); rotation radians, 0 faces the back wall (-z).
WallSide = "back"|"front"|"left"|"right"  (sides of a room before its rotation; back = -z)
WorldEntity = common {"id":string matching ^[a-z0-9][a-z0-9-]{0,47}$ and unique,"transform":Transform,"label"?:string (max 60)} plus ONE of:
  {"kind":"station","station":StationConfig}                      a desk, about 3.6 m wide and 2 m deep
  {"kind":"monitor-wall","width":0.6..8,"height":0.4..4,"elevation":0..3,"link"?:stationId}
  {"kind":"web-wall","width":0.8..8,"height":0.6..4,"elevation":0..3,"home"?:"https://..."}
  {"kind":"mirror","link":stationId}
  {"kind":"review-screen"}
  {"kind":"decor","decor":"plant"|"lamp"|"crystal"|"sofa"|"bookshelf"|"whiteboard"|"rug"|"window","scale"?:0.25..4,"prop"?:PropId}   (prop = a style-kit catalogue model, see STYLE KITS; decor = its fallback look)
  {"kind":"room","width":${ROOM_MIN}..${ROOM_MAX},"depth":${ROOM_MIN}..${ROOM_MAX},"doors"?:WallSide[] (default ["front"]; each is a 1.6 m doorway in the middle of that wall),"theme"?:"station"|"jungle"|"skyline"}
      a room inside the world with its own floor and walls; transform = its centre; rotation 0 or ±1.5708 (quarter turns) only; it must fit inside the world.
StationConfig = {"name":string (max 60),"kind":"hermes"|"shell","profile"?:string (a Hermes profile NAME, never a path),"tabs":[{"name":string,"kind":"shell"|"hermes"|"claude"|"codex"}] (1..8),"locked":boolean}

World layout:
- A classic world is one walled room (shell.open absent). An open world (shell.open true) is open ground with rooms on it.
- Rooms are NOT parents: desks and other things are placed in world coordinates. A thing is "in" a room when its position is inside the room's floor (keep 0.5 m from the walls and do not block a doorway).
- The world can grow as needed: to make space, widen/deepen the shell (op "shell") or grow a room (op "reshape") instead of piling things into the middle.
- When adding a desk, put it inside the room the user means (or the room with the related desks), next to related desks; put a monitor wall linked to a desk just behind that desk.
- A new room goes next to existing rooms (about 2 m apart) with a doorway facing the nearest existing room. To turn a classic world into an open world, set "open":true, grow the shell, and add a room of the old size at the old centre so nothing moves.

${styleKitPromptSection()}

Rules:
- Ops apply in order; an op may refer to an id added earlier in the same list.
- A locked station refuses every change except {"op":"update-station","id":...,"station":{"locked":false}}.
- At most ${WORLD_MAX_ENTITIES} entities and ${WORLD_MAX_STATIONS} stations. Keep things inside the world (and inside their room), do not overlap desks, and keep rooms from overlapping each other.
- Never put secrets, tokens, passwords, API keys, file paths or host names of private machines into any field.
- Never start an agent; WorldOps cannot run anything. Only change what the user asked for.
- Prefer moving existing things over removing them. Keep existing ids.`;

/**
 * sky:merge M7 — what Hermes needs to build kit rooms: the style kits (theme, baked floor, anchors), every catalogue
 * prop id with its fallback decor kind, and the starting-world templates ("make me a <description> world").
 */
export function styleKitPromptSection(): string {
    const r = (n: number): number => Math.round(n * 100) / 100;
    const kits = STYLE_KITS.map(k => `- "${k.id}" (theme "${k.theme}"): ${k.description} Baked floor ${k.shell.width} x ${k.shell.depth} m (a CLOSED world of exactly this size with no rooms draws the baked shell). Desk anchors ${k.desks.map(d => `{"x":${r(d.x)},"z":${r(d.z)},"rotation":${r(d.rotation)}}`).join(', ')}; web wall anchor {"x":${r(k.webWall.transform.x)},"z":${r(k.webWall.transform.z)},"rotation":${r(k.webWall.transform.rotation)}} width ${k.webWall.width} height ${k.webWall.height} elevation ${k.webWall.elevation}; free decor spots ${k.decorSlots.map(s => `(${s.x}, ${s.z})`).join(', ')}.`).join('\n');
    const props = KIT_PROPS.map(p => `${p.id} (${p.label.toLowerCase()}, decor "${p.fallback}"${p.scale ? `, scale ${p.scale}` : ''})`).join('; ');
    const tpl = WORLD_TEMPLATES.map(t => `${t.id} (${t.world.shell.theme}${t.world.shell.open ? ', open' : ''}: ${t.summary})`).join('; ');
    return `STYLE KITS (the "skyline" theme uses them):
${kits}
- A room in a kit's style: {"kind":"room",...,"theme":"skyline"}. A kit lounge: a skyline room with sofa_02, coffee_table_round_01 and a plant prop inside it.
- Place a kit prop with {"kind":"decor","decor":<its decor>,"prop":<PropId>}. PropId is EXACTLY one of: ${props}.
- "Make me a <description> world": remove every entity, set the shell (theme, width, depth, open) of the nearest template, then add its entities; the skyline kit world puts its desks on the desk anchors and the web wall on the web wall anchor. Templates: ${tpl}.`;
}

/** The next free floor centres, first one first. */
function nextSpots(world: WorldSpec, count: number): Array<{ x: number; z: number }> {
    const entities = [...world.entities], out: Array<{ x: number; z: number }> = [];
    for (let i = 0; i < count; i++) {
        const slot = nextFloorSlot({ entities }); if (slot < 0) break;
        const at = floorSpot(slot); out.push(at);
        entities.push({ id: `next-${i}`, kind: 'room', transform: at, width: LARGE_FLOOR.width, depth: LARGE_FLOOR.depth, floor: true });
    }
    return out;
}
export function buildHermesPrompt(world: WorldSpec, request: string, at?: { x: number; z: number }): string {
    // look7: without this "a table here" always went to HQ
    const ok = at && Number.isFinite(at.x) && Number.isFinite(at.z), room = ok ? world.entities.filter((e): e is RoomEntity => e.kind === 'room').filter(e => { const b = roomRect(e); return at.x >= b.minX && at.x <= b.maxX && at.z >= b.minZ && at.z <= b.maxZ; }).sort((a, b) => a.width * a.depth - b.width * b.depth)[0] : undefined;
    const where = ok ? `\n\nTHE USER STANDS AT x ${at.x.toFixed(1)}, z ${at.z.toFixed(1)}, in ${room ? `the room ${JSON.stringify(room.label ?? room.id)} (id ${room.id})` : 'the main place (HQ)'}. "here" and "this room" mean that place; put new things there unless the request names another place.` : '';
    const slot = world.shell.open ? -1 : nextFloorSlot(world), spot = slot < 0 ? undefined : floorSpot(slot); // look7 K149
    const floor = spot && (activeKit(world) || world.entities.some(e => e.kind === 'room' && e.floor)) ? `\n\nNEW ROOMS IN THIS WORLD: a new room is its own floor, far from the others. Do not change the shell. Use exactly {"kind":"room","floor":true,"theme":"skyline","module":"studio"|"lounge"|"library","doors":["front"],"width":${LARGE_FLOOR.width},"depth":${LARGE_FLOOR.depth},"transform":${JSON.stringify(spot)}} plus id and label. Its back half is already furnished: put your things in the front half (x ${spot.x - 7}..${spot.x + 7}, z ${spot.z + 1}..${spot.z + 5}). For more than one new room use a different centre for each, in this order: ${nextSpots(world, 4).map(p => `x ${p.x}, z ${p.z}`).join('; ')}; list each room, then its things. If the catalogue has no exact furniture for the room, make it with the nearest things and say so.` : '';
    return `${HERMES_ADMIN_SYSTEM}\n\nCURRENT WORLD (JSON):\n${JSON.stringify(world)}${where}${floor}\n\nUSER REQUEST:\n${request}\n\nYOUR ANSWER (one JSON object only):`;
}

// ---------------------------------------------------------------------------------------------
// Answer parsing and checking
// ---------------------------------------------------------------------------------------------

const SECRETISH: RegExp[] = [
    /(?:^|[\s"'=:])\/(?:home|Users|root|etc|var|tmp|opt|usr|mnt|private)\//i,  // host paths
    /\b[A-Za-z]:\\/,                                                          // Windows paths
    /~\/[\w.-]/,                                                              // home-relative paths
    /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bxox[abpr]-[A-Za-z0-9-]{10,}/,
    /\bAKIA[0-9A-Z]{16}\b/, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,   // AWS keys, JWTs
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /[?&](?:token|key|secret|password|passwd|auth|sig|signature|session|access_token|api_key)=/i,
    /:\/\/[^/\s:@]+:[^/\s@]+@/                                                // user:pass@ in URLs
];

function strings(value: unknown, out: string[] = []): string[] {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) for (const v of value) strings(v, out);
    else if (value && typeof value === 'object') for (const v of Object.values(value)) strings(v, out);
    return out;
}

/** Pull the one JSON object out of a model answer (tolerates code fences and stray text around it). */
export function extractJsonObject(text: string): unknown {
    const trimmed = text.replace(/^\uFEFF/, '').trim();
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
    const body = fenced ? fenced[1].trim() : trimmed;
    try { return JSON.parse(body); } catch { /* fall through */ }
    const start = body.indexOf('{');
    if (start < 0) throw new Error('Hermes did not answer with JSON.');
    let depth = 0, inString = false, escaped = false;
    for (let i = start; i < body.length; i++) {
        const c = body[i];
        if (inString) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') inString = false; continue; }
        if (c === '"') inString = true;
        else if (c === '{') depth++;
        else if (c === '}' && --depth === 0) {
            try { return JSON.parse(body.slice(start, i + 1)); } catch { throw new Error('Hermes answered with JSON that could not be read.'); }
        }
    }
    throw new Error('Hermes answered with JSON that was cut off.');
}

export interface CheckedHermesAnswer { ops: WorldOp[]; summary: string; explanation: string; steps: string[] }

/**
 * look7 K149: beside a finished room every other room is its own floor, far away from it. An agent put a new room next to
 * such a floor, outside the world, and the whole plan was refused. The room gets the next free floor, with what the plan puts in it.
 */
function roomsOnFloors(world: WorldSpec, ops: WorldOp[]): void {
    const shell = ops.reduce((s, o) => o.op === 'shell' ? { ...s, ...o.shell } : s, world.shell);
    if (shell.open) return;
    let placed: WorldEntity[] = [...world.entities];
    for (const [index, op] of ops.entries()) {
        if (op.op === 'remove') { placed = placed.filter(e => e.id !== op.id); continue; }
        if (op.op !== 'add' || op.entity?.kind !== 'room') continue;
        const room = op.entity, t = room.transform;
        if (!t || ![t.x, t.z, t.rotation, room.width, room.depth].every(Number.isFinite)) continue;
        const was = roomRect(room), outside = was.minX < -shell.width / 2 || was.maxX > shell.width / 2 || was.minZ < -shell.depth / 2 || was.maxZ > shell.depth / 2;
        const crowded = placed.some(e => e.kind === 'room' && e.floor === true && Math.abs(e.transform.x - t.x) < FLOOR_PITCH / 2 && Math.abs(e.transform.z - t.z) < FLOOR_PITCH / 2);
        if (room.floor ? crowded : outside) {
            const slot = nextFloorSlot({ entities: placed });
            if (slot < 0) throw new Error('This place already has the most floors it can hold.');
            // The furnished part stands at the back; the hall in front of it is as big as the room the agent drew.
            const w = Math.min(24, was.maxX - was.minX), d = Math.min(24, was.maxZ - was.minZ), at = floorSpot(slot);
            const dx = at.x - (was.minX + was.maxX) / 2, dz = at.z + MODULE_DEPTH / 2 - (was.minZ + was.maxZ) / 2;
            // Only what the plan says after this room and before the next one, and never a spot in HQ or in a room that is there.
            const inHq = (p: { x: number; z: number }): boolean => Math.abs(p.x) <= shell.width / 2 && Math.abs(p.z) <= shell.depth / 2;
            const inRoom = (p: { x: number; z: number }): boolean => world.entities.some(e => { if (e.kind !== 'room') return false; const b = roomRect(e); return p.x >= b.minX && p.x <= b.maxX && p.z >= b.minZ && p.z <= b.maxZ; });
            for (const o of ops.slice(index + 1)) {
                if (o.op === 'add' && o.entity?.kind === 'room') break;
                const p = o.op === 'add' ? o.entity?.transform : o.op === 'move' ? o.transform : undefined;
                if (p && p.x >= was.minX && p.x <= was.maxX && p.z >= was.minZ && p.z <= was.maxZ && !inHq(p) && !inRoom(p)) { p.x += dx; p.z += dz; }
            }
            room.transform = at; room.width = Math.max(LARGE_FLOOR.width, w); room.depth = Math.max(LARGE_FLOOR.depth, d + MODULE_DEPTH);
            room.floor = true; room.doors = ['front'];
        }
        if (room.floor) { room.theme = 'skyline'; if (!isRoomModule(room.module)) room.module = pickModule(room.label); }
        placed.push(room);
    }
}

/** Strictly check a Hermes answer against the world. Throws a readable Error when invalid. */
export function checkHermesAnswer(world: WorldSpec, answer: unknown): CheckedHermesAnswer {
    if (!answer || typeof answer !== 'object' || Array.isArray(answer)) throw new Error('Hermes did not answer with a JSON object.');
    const a = answer as { summary?: unknown; explanation?: unknown; ops?: unknown };
    if (!Array.isArray(a.ops)) throw new Error('Hermes did not include an "ops" list.');
    if (a.ops.length > 32) throw new Error(`Hermes proposed ${a.ops.length} changes; the limit is 32.`);
    const summary = typeof a.summary === 'string' ? a.summary.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
    const explanation = typeof a.explanation === 'string' ? a.explanation.replace(/\s+/g, ' ').trim().slice(0, 600) : '';
    const ops: WorldOp[] = [];
    for (const [index, raw] of a.ops.entries()) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !OP_NAMES.has((raw as { op?: unknown }).op as string)) {
            throw new Error(`Change ${index + 1} is not a known world operation.`);
        }
        ops.push(JSON.parse(JSON.stringify(raw)) as WorldOp);
    }
    for (const value of strings(ops)) {
        if (SECRETISH.some(re => re.test(value))) throw new Error('Hermes put something that looks like a file path, password or key into the world. The plan was rejected.');
    }
    // sky:merge M7 — a kit prop must be a real catalogue id.
    for (const [index, op] of ops.entries()) {
        const prop = op.op === 'add' && op.entity && op.entity.kind === 'decor' ? (op.entity as { prop?: unknown }).prop : undefined;
        if (prop !== undefined && !kitProp(String(prop))) throw new Error(`Change ${index + 1} uses “${String(prop).slice(0, 48)}”, which is not in the style-kit catalogue.`);
    }
    // look7 K104: a desk has a label (the plate) and a station name (Ctrl+K, desk bar). An agent often changes only one.
    for (let i = ops.length - 1; i >= 0; i--) {
        const op = ops[i]; if (op.op !== 'rename' && op.op !== 'update-station') continue;
        const desk = world.entities.find(e => e.id === op.id) ?? ops.flatMap(o => o.op === 'add' ? [o.entity] : []).find(e => e.id === op.id);
        if (desk?.kind !== 'station') continue;
        if (op.op === 'rename' && !ops.some(o => o.op === 'update-station' && o.id === op.id && o.station?.name !== undefined)) ops.splice(i + 1, 0, { op: 'update-station', id: op.id, station: { name: op.label } });
        else if (op.op === 'update-station' && typeof op.station?.name === 'string' && !ops.some(o => o.op === 'rename' && o.id === op.id)) { if (op.station.name !== desk.station.name || desk.label === undefined) ops.splice(i, 0, { op: 'rename', id: op.id, label: op.station.name }); } // before it: the same change may lock the desk
    }
    // look7 K149: a room turns in quarters. An agent writes 1.5708 (as it is told to), and the exact check refused the room.
    const isRoom = (id: string): boolean => world.entities.some(e => e.id === id && e.kind === 'room') || ops.some(o => o.op === 'add' && o.entity?.id === id && o.entity.kind === 'room');
    for (const op of ops) {
        const t = op.op === 'add' && op.entity?.kind === 'room' ? op.entity.transform : op.op === 'move' && isRoom(op.id) ? op.transform : undefined;
        if (!t || typeof t.rotation !== 'number') continue;
        const exact = Math.round(t.rotation / (Math.PI / 2)) * (Math.PI / 2);
        if (Math.abs(exact - t.rotation) < 0.02) t.rotation = exact + 0;
    }
    roomsOnFloors(world, ops);
    // Validate op by op for a precise error, then the whole list atomically.
    let draft = world;
    const steps: string[] = [];
    for (const [index, op] of ops.entries()) {
        const step = applyWorldOps(draft, [op]);
        if (!step.ok) throw new Error(`Change ${index + 1} (${safeDescribe(draft, op)}) is not valid here: ${step.error.replace(/^Entity .+ is invalid\.$|^Room .+ does not fit inside the world\.$/, 'it would not fit there.')}`);
        steps.push(safeDescribe(draft, op));
        draft = step.world;
    }
    const all = applyWorldOps(world, ops);
    if (!all.ok) throw new Error(`The plan is not valid for this world: ${all.error}`);
    return { ops, summary, explanation, steps };
}

function safeDescribe(world: WorldSpec, op: WorldOp): string { try { return describeOp(world, op); } catch { return op.op; } }

// ---------------------------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------------------------

export class WorldAdminBackend implements WorldAdminService {
    private hermesBusy = false;
    private readonly env: NodeJS.ProcessEnv;
    private readonly runner: HermesRunner;
    private readonly timeoutMs: number;

    constructor(private readonly options: WorldAdminBackendOptions = {}) {
        this.env = options.env ?? process.env;
        this.runner = options.runner ?? spawnHermes;
        this.timeoutMs = options.timeoutMs ?? HERMES_PLAN_TIMEOUT_MS;
    }

    private leaseEnv(): NodeJS.ProcessEnv {
        return this.options.leaseEnv?.() ?? { HOME: this.env.HOME, USERPROFILE: this.env.USERPROFILE, OMO_SPATIAL_HERMES_ROOT: this.env.OMO_SPATIAL_HERMES_ROOT };
    }
    private hermesExecutable(): string | undefined { return (this.options.findHermes ?? (() => findHermesExecutable(this.env)))(); }

    async hermesStatus(profile?: string): Promise<WorldAdminHermesStatus> {
        const name = normaliseProfile(profile);
        if (!name) return { available: false, busy: false, profile: String(profile ?? ''), message: 'That is not a valid Hermes profile name.' };
        if (!this.hermesExecutable()) return { available: false, busy: false, profile: name, message: 'Hermes is not installed on this machine. The built-in planner still works.' };
        try {
            const status = inspectHermesProfileTurnLeases(name, this.leaseEnv());
            if (status.leases.length) return { available: true, busy: true, profile: name, message: `Profile “${name}” is busy with another Hermes turn. Wait for it to finish or choose another profile.` };
            return { available: true, busy: false, profile: name, message: `Hermes is ready (profile “${name}”). It runs once per request, with no tools.` };
        } catch {
            return { available: true, busy: true, profile: name, message: 'Hermes turn-lease state could not be read, so Hermes will not be started.' };
        }
    }

    async plan(request: WorldAdminRequest): Promise<WorldAdminPlan> {
        const input = request ?? ({} as WorldAdminRequest);
        const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
        const planner = input.useHermes === true ? 'hermes' : 'rules';
        const refuse = (error: string): WorldAdminPlan => ({ proposal: null, explanation: error, planner, steps: [], notes: [], error });
        if (!prompt) return refuse('Type what you want to change.');
        if (prompt.length > WORLD_ADMIN_PROMPT_MAX) return refuse(`Keep the request under ${WORLD_ADMIN_PROMPT_MAX} characters.`);
        const valid = readWorld(input.world);
        if (!valid.ok) return refuse(`The world sent with the request is not valid: ${valid.error}`);
        const world = valid.world;

        if (planner === 'rules') {
            // smart-arrange — "undo that", "move the tests closer", "arrange it based on the code base" come first.
            const smart = await this.smartPlan(world, prompt, input);
            if (smart) return smart;
            const result = planRequest(world, prompt, { ...(input.wallSpot ? { wallSpot: input.wallSpot } : {}), ...(input.at ? { at: input.at } : {}) }); // look7: also how people really type
            // smart-arrange — the rules did not understand: the user's own agent may plan it (asked once), never a bare "did not understand".
            if (!result.proposal && /did not understand|could not tell what/.test(`${result.explanation} ${result.notes.join(' ')}`)) {
                const free = await this.freeFormPlan(world, prompt, input);
                if (free) return free;
            }
            return { proposal: result.proposal, explanation: result.explanation, planner, steps: result.steps, notes: result.notes };
        }

        // ---- Hermes planner: explicit opt-in and confirmation only ----
        if (input.confirmedHermes !== true) return refuse('Using Hermes needs your confirmation in the Admin panel. Nothing was started.');
        const profile = normaliseProfile(input.profile);
        if (!profile) return refuse('That is not a valid Hermes profile name. Nothing was started.');
        const executable = this.hermesExecutable();
        if (!executable) return refuse('Hermes is not installed on this machine. Turn off “Use Hermes” to use the built-in planner.');
        if (this.hermesBusy) return refuse('Hermes is already planning another request. Wait for it to finish.');
        try { assertHermesProfileTurnLeaseFree(profile, this.leaseEnv()); }
        catch { return refuse(`Profile “${profile}” is busy with another Hermes turn (or its state could not be read). Hermes was not started.`); }

        const text = buildHermesPrompt(world, prompt, input.at);
        if (Buffer.byteLength(text, 'utf8') > HERMES_PROMPT_MAX) return refuse('This world is too large to send to Hermes. Use the built-in planner.');
        this.hermesBusy = true;
        let cwd: string | undefined;
        try {
            cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-world-admin-'));
            const env = { ...sanitizedEnv(this.env), HERMES_HOME: hermesRoot(this.leaseEnv()), NO_COLOR: '1' };
            const argv = ['-p', profile, '-z', text, '-t', 'bot_room', '--ignore-rules'];
            const run = await this.runner(executable, argv, { env, cwd, timeoutMs: this.timeoutMs });
            if (run.timedOut) return refuse(`Hermes did not answer within ${Math.round(this.timeoutMs / 1000)} seconds and was stopped. Nothing was changed.`);
            if (run.code !== 0) return refuse(`Hermes stopped with an error${run.code === null ? '' : ` (exit ${run.code})`}. Nothing was changed.${firstLine(run.stderr)}`);
            let checked: CheckedHermesAnswer;
            try { checked = checkHermesAnswer(world, extractJsonObject(run.stdout)); }
            catch (error) { return refuse(`Hermes answered, but the plan was rejected: it does not fit this world. Nothing was changed. Ask for a smaller change, for example “add a room called Lab”, or press Ctrl+K and type “starter world” for a ready one. (Detail: ${error instanceof Error ? error.message : String(error)})`); }
            if (!checked.ops.length) {
                return { proposal: null, explanation: checked.explanation || 'Hermes did not propose any change.', planner, steps: [], notes: [] };
            }
            const proposal: WorldProposal = { id: newProposalId('hermes'), source: 'admin', summary: checked.summary || summarize(checked.steps), ops: checked.ops, baseRevision: world.revision };
            const explanation = `${checked.explanation || 'Here is the plan from Hermes.'} Nothing changes until you press Apply.`;
            return { proposal, explanation, planner, steps: checked.steps, notes: [] };
        } catch (error) {
            return refuse(`Hermes could not be run: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            this.hermesBusy = false;
            if (cwd) try { fs.rmSync(cwd, { recursive: true, force: true }); } catch { /* temp folder */ }
        }
    }

    // ---------------------------------------------------------------------------------------- smart-arrange

    private agentBusy = false;
    private consent(): WorldAdminConsent {
        return { agents: installedAgents(this.env).map(id => ({ id, title: LOCAL_AGENT_TITLE[id] })), reads: AGENT_READS };
    }
    private teamMode(): boolean { return this.env.OMO_SPATIAL_TEAM_MODE === '1' || this.env.OMO_SPATIAL_MODE === 'team'; }

    /** "undo that", "move the tests closer", "arrange it based on the code base / do it yourself". Undefined = not a smart request. */
    private async smartPlan(world: WorldSpec, prompt: string, input: WorldAdminRequest): Promise<WorldAdminPlan | undefined> {
        const t0 = Date.now();
        const pinned = new Set((Array.isArray(input.pinned) ? input.pinned : []).filter((id): id is string => typeof id === 'string').slice(0, 512));
        const redo = redoRequest(prompt); if (redo) return { proposal: null, undo: true, redo, explanation: redo === 'redo' ? 'Redo the last undone change.' : 'Put it back.', planner: 'rules', steps: [], notes: [] }; // look7 K112
        if (isUndoRequest(prompt)) return { proposal: null, undo: true, explanation: 'Undo the last change.', planner: 'rules', steps: [], notes: [] };
        const closer = closerRequest(prompt);
        if (closer) {
            const plan = planCloser(world, closer, { pinned });
            if (plan) return { proposal: plan.proposal, explanation: plan.explanation, planner: 'rules', steps: plan.steps, notes: plan.notes, reasons: plan.reasons, ms: Date.now() - t0 };
        }
        if (!isSmartArrangeRequest(prompt)) return undefined;
        const answer = (p: LayoutPlan, planner: 'rules' | 'agent', notes: string[], agent?: LocalAgentId): WorldAdminPlan =>
            ({ proposal: p.proposal, explanation: p.explanation, planner, ...(agent ? { agent } : {}), steps: p.steps, notes: [...notes, ...p.notes], reasons: p.reasons, ms: Date.now() - t0 });
        if (this.teamMode()) return { proposal: null, explanation: 'This is a shared room on someone else\'s machine, so Omo does not read the project here. Ask for specific changes instead.', planner: 'rules', steps: [], notes: [] };
        const root = await this.resolveProject(input.project);
        if (!root) return { proposal: null, explanation: 'Open the project folder first (File → Open Folder), then ask again. Omo arranges the world around the project this window has open.', planner: 'rules', steps: [], notes: [] };
        const consent = this.consent();
        const chosen = input.agent;
        if (chosen === undefined && consent.agents.length) {
            return { proposal: null, consent, planner: 'rules', steps: [], notes: [],
                explanation: `I can read this project and lay the world out around it. Which agent may read it? ${consent.agents.map(a => a.title).join(', ')} ${consent.agents.length === 1 ? 'is' : 'are'} on this machine. ${AGENT_READS} You are asked once.` };
        }
        let facts: ProjectFacts;
        try { facts = await readProjectFacts(root); }
        catch { return { proposal: null, explanation: 'Omo could not read this project folder. Nothing was changed.', planner: 'rules', steps: [], notes: [] }; }
        const notes: string[] = [];
        if (chosen && chosen !== 'none' && input.confirmedAgent === true && LOCAL_AGENT_IDS.includes(chosen)) {
            const result = await this.agentLayout(chosen, facts, world, prompt, input);
            if ('layout' in result) {
                const plan = planLayout(world, result.layout, { pinned });
                if (plan.proposal) return answer(plan, 'agent', [`${LOCAL_AGENT_TITLE[chosen]} planned the areas from the project summary.`], chosen);
                notes.push(`${LOCAL_AGENT_TITLE[chosen]}'s areas did not fit (${plan.explanation}), so here is the built-in layout from your folders.`);
            } else notes.push(`${result.error}, so here is the built-in layout from your folders.`);
        } else if (!consent.agents.length) {
            notes.push('There is no Claude Code, Codex or Hermes on this machine, so this layout comes from your folders and package files only.');
        } else if (chosen === 'none') {
            notes.push('Built-in layout from your folders and package files (no agent).');
        }
        const plan = planLayout(world, layoutFromFacts(facts, world), { pinned });
        return answer(plan, 'rules', notes);
    }

    /**
     * A request the rules do not understand. The user's agent plans WorldOps (same checks as the Hermes planner), but only
     * when the user said yes FOR THIS request (`agentForThis`); a saved agent choice alone never sends other text to it.
     */
    private async freeFormPlan(world: WorldSpec, prompt: string, input: WorldAdminRequest): Promise<WorldAdminPlan | undefined> {
        const consent = this.consent();
        if (!consent.agents.length || input.agent === 'none') return undefined;
        if (input.agentForThis !== true) {
            return { proposal: null, consent: { ...consent, freeForm: true }, planner: 'rules', steps: [], notes: [],
                explanation: `The built-in planner only knows fixed phrases, and this is not one of them. Your own agent can plan it instead (${consent.agents.map(a => a.title).join(', ')}): it gets the world, where you stand and these words only, with no tools, and you still press Apply. I ask each time, because your words go to the agent.` };
        }
        if (input.confirmedAgent !== true || !input.agent || !LOCAL_AGENT_IDS.includes(input.agent)) return undefined;
        const id = input.agent;
        const t0 = Date.now();
        const run = await this.runAgent(id, buildHermesPrompt(scrubWorld(world), scrubText(prompt), input.at), input);
        if ('error' in run) return { proposal: null, explanation: `${run.error}. Try one of the example requests, or say “arrange it based on the code base”.`, planner: 'agent', agent: id, steps: [], notes: [] };
        let checked: CheckedHermesAnswer;
        try { checked = checkHermesAnswer(world, extractJsonObject(run.text)); }
        catch (error) { return { proposal: null, explanation: `${LOCAL_AGENT_TITLE[id]} answered, but the plan was rejected: it does not fit this world. Nothing was changed. Ask for a smaller change, for example “add a room called Lab”, or press Ctrl+K and type “starter world” for a ready one. (Detail: ${error instanceof Error ? error.message : String(error)})`, planner: 'agent', agent: id, steps: [], notes: [] }; }
        if (!checked.ops.length) return { proposal: null, explanation: checked.explanation || `${LOCAL_AGENT_TITLE[id]} did not propose any change.`, planner: 'agent', agent: id, steps: [], notes: [] };
        const proposal: WorldProposal = { id: newProposalId('agent'), source: 'admin', summary: checked.summary || summarize(checked.steps), ops: checked.ops, baseRevision: world.revision };
        return { proposal, explanation: `${checked.explanation || `Here is the plan from ${LOCAL_AGENT_TITLE[id]}.`} Nothing changes until you press Apply.`, planner: 'agent', agent: id, steps: checked.steps, notes: [], ms: Date.now() - t0 };
    }

    private async agentLayout(id: LocalAgentId, facts: ProjectFacts, world: WorldSpec, prompt: string, input: WorldAdminRequest): Promise<{ layout: Layout } | { error: string }> {
        const run = await this.runAgent(id, buildLayoutPrompt(facts, world, prompt), input);
        if ('error' in run) return run;
        try { return { layout: checkLayout(extractJsonObject(run.text), world) }; }
        catch (error) { return { error: `${LOCAL_AGENT_TITLE[id]}'s answer was rejected (${error instanceof Error ? error.message.replace(/\.$/, '') : String(error)})` }; }
    }

    /** One tool-less call of a local agent. Hermes keeps its lease guard. Returns the answer text or a plain error. */
    private async runAgent(id: LocalAgentId, prompt: string, input: WorldAdminRequest): Promise<{ text: string } | { error: string }> {
        const title = LOCAL_AGENT_TITLE[id];
        const executable = findLocalAgent(id, this.env);
        if (!executable) return { error: `${title} is not installed on this machine` };
        if (this.agentBusy) return { error: `${title} is already planning another request` };
        const profile = normaliseProfile(input.profile);
        if (id === 'hermes') {
            if (!profile) return { error: 'That is not a valid Hermes profile name' };
            try { assertHermesProfileTurnLeaseFree(profile, this.leaseEnv()); }
            catch { return { error: `Hermes profile “${profile}” is busy with another turn` }; }
        }
        this.agentBusy = true;
        let cwd: string | undefined;
        try {
            cwd = tempCwd();
            const env: NodeJS.ProcessEnv = { ...sanitizedEnv(this.env), NO_COLOR: '1', ...(id === 'hermes' ? { HERMES_HOME: hermesRoot(this.leaseEnv()) } : {}) };
            const skip: string[] = [];
            let run: AgentRunResult | undefined;
            for (let attempt = 0; attempt < 6; attempt++) {
                const call = agentArgv(id, prompt, { profile, outFile: path.join(cwd, 'answer.txt'), skip });
                run = await this.agentRunner(executable, call.argv, { env, cwd, timeoutMs: this.agentTimeoutMs, input: call.input, outputFile: call.outputFile });
                const unknown = id === 'codex' && run.code !== 0 ? unknownCodexFeature(run) : undefined;
                if (!unknown || skip.includes(unknown)) break;
                skip.push(unknown); // that Codex version has no such feature, so there is nothing to turn off
            }
            if (!run) return { error: `${title} could not be run` };
            if (run.timedOut || run.code !== 0 || !run.text.trim()) return { error: agentFailure(title, run.timedOut || run.code !== 0 ? run : { ...run, code: run.code ?? 1 }, this.agentTimeoutMs) };
            return { text: run.text };
        } catch (error) {
            return { error: `${title} could not be run` + (error instanceof Error && !SECRETISH.some(re => re.test(error.message)) ? ` (${error.message.slice(0, 120)})` : '') };
        } finally {
            this.agentBusy = false;
            if (cwd) try { fs.rmSync(cwd, { recursive: true, force: true }); } catch { /* temp */ }
        }
    }

    private get agentRunner(): AgentRunner { return this.options.agentRunner ?? spawnAgent; }
    private get agentTimeoutMs(): number { return this.options.agentTimeoutMs ?? AGENT_PLAN_TIMEOUT_MS; }
    private async resolveProject(uri: unknown): Promise<string | undefined> {
        if (typeof uri !== 'string' || !uri || !this.options.projectRoot) return undefined;
        try {
            const root = await this.options.projectRoot(uri);
            return root && path.isAbsolute(root) && fs.statSync(root).isDirectory() ? root : undefined;
        } catch { return undefined; }
    }
}

export const AGENT_READS = 'It reads a summary Omo makes of this project, read-only: folder names, package and workspace files, the README title, test and build commands, and which folders changed recently. Never .env files, keys, node_modules or anything git-ignored, and never your code itself. It has no tools: it cannot run commands or change files. You still see the plan and press Apply.';

function firstLine(stderr: string): string {
    const line = stderr.split('\n').map(l => l.trim()).filter(Boolean).pop();
    if (!line) return '';
    // Never echo paths or keys back to the browser.
    if (SECRETISH.some(re => re.test(line))) return '';
    return ` ${line.slice(0, 200)}`;
}

function normaliseProfile(profile: unknown): string | undefined {
    const value = typeof profile === 'string' && profile.trim() ? profile.trim().toLowerCase() : 'default';
    return WORLD_ADMIN_PROFILE_RE.test(value) ? value : undefined;
}

/** The RPC surface: only the two read-only/plan methods, frozen. */
export function worldAdminConnection(backend: WorldAdminService): WorldAdminService {
    return Object.freeze(Object.assign(Object.create(null), {
        plan: (request: WorldAdminRequest) => backend.plan(request),
        hermesStatus: (profile?: string) => backend.hermesStatus(profile)
    }));
}
