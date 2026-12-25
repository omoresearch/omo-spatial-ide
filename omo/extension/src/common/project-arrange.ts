/**
 * smart-arrange — "how do u think it should be arranged based on the code base, do it urself".
 *
 * Pure (no I/O, no DOM). The backend reads the project read-only (node/project-facts.ts) into ProjectFacts; either the
 * user's own agent or `layoutFromFacts` turns those facts into a Layout (areas with a reason each); `planLayout` turns a
 * Layout into ONE WorldProposal through the rules planner (rooms, doorways, growth) plus auto-arrange (walkways), so the
 * user previews it and applies it as one undo step. Existing desks keep their ids (their terminals keep running) and
 * their tabs; nothing is removed; locked desks and pinned things never move.
 */
import { activeKit } from './world-style-kits'; // look7
import type { RoomEntity, StationEntity, TabKind, Transform, WorldEntity, WorldOp, WorldProposal, WorldSpec } from './world-model';
import { applyWorldOps, growOpsFor, roomRect, rooms, stations, WORLD_ID_RE } from './world-model';
import { describeOp, newProposalId, planWithRules } from './world-admin-rules';
import { autoArrange, SHARED_MAX_OPS } from './auto-arrange';

// ------------------------------------------------------------------------------------------------ project facts

export type ProjectShape = 'single-app' | 'monorepo' | 'python' | 'other' | 'unknown';
export type PartKind = 'app' | 'service' | 'lib' | 'tests' | 'docs' | 'infra';
export interface ProjectPart {
    /** Relative to the project root ('.' = the root itself). Never absolute. */
    path: string;
    name: string;
    kind: PartKind;
    stack: string[];
    files: number;
    /** Commits touching this part in the last 90 days. */
    recent: number;
    dev?: string; test?: string; build?: string;
}
export interface ProjectFacts {
    name: string;
    shape: ProjectShape;
    parts: ProjectPart[];
    test?: string;
    build?: string;
    readme?: string;
    files: number;
    git: boolean;
}

/** Host paths, keys, tokens, private keys, credentials in URLs: never allowed into a plan or an agent prompt. */
const SECRETISH: RegExp[] = [
    /(?:^|[\s"'=:`(])\/(?:home|Users|root|etc|var|tmp|opt|usr|mnt|private|Volumes)\//i, /\b[A-Za-z]:\\/, /~\/[\w.-]/,
    /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/, /\bsk-(?:live|test|proj|ant)-[A-Za-z0-9_-]{8,}/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bxox[abpr]-[A-Za-z0-9-]{10,}/,
    /\bAKIA[0-9A-Z]{16}\b/, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /\b[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY)\s*=\s*\S+/i,
    /[?&](?:token|key|secret|password|passwd|auth|sig|signature|session|access_token|api_key)=/i, /:\/\/[^/\s:@]+:[^/\s@]+@/,
    /\bid_(?:rsa|dsa|ecdsa|ed25519)\b/, /\.ssh\//
];
export function looksSecret(text: string): boolean { return SECRETISH.some(re => re.test(text)); }

// ------------------------------------------------------------------------------------------------ requests

const ARRANGE_VERB = /\b(re-?arr?ange?|arr?ange?|arrnage|arange|lay(?:\s+\w+){0,2}\s+out|layout|organi[sz]e|reorgani[sz]e|set(?:\s+\w+){0,3}\s+up|setup|plan|sort|structure|design|match|one (?:area|room|zone) (?:per|for each)|(?:rooms?|areas?|zones?) (?:per|for each))\b/i;
const PROJECT_REF = /\b(code ?base|codebase|code-base|repo(?:sitory)?|project|the code|my code|our code|source|folders?|monorepo|(?:each|every|per) (?:app|service|package|part|folder)|parts of the code|apps and services)\b/i;
const SELF_DECIDE = /\b(yourself|your ?self|urself|ur ?self|your call|u decide|you decide|you think|u think|you choose|up to you|do it u|whatever you think)\b/i;
const LAYOUT_SHAPES = /\b(u[- ]?shape|horseshoe|row|line|grid)\b/i;

/** "arrange it based on the code base", "do it urself", "one area per service", with casual spelling. */
export function isSmartArrangeRequest(prompt: string): boolean {
    const s = ` ${String(prompt ?? '').toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ')} `;
    if (/^ (?:(?:pls|please|can you|could you) )*(?:swap|switch|exchange) .+ (?:and|with) /.test(s) && !/\b(?:arrange|organi[sz]e|lay ?out|sort)\b/.test(s)) return false; // look7 K117: “swap the plan desk and the code desk” is two moves, not a new layout
    if (!ARRANGE_VERB.test(s)) return false;
    if (LAYOUT_SHAPES.test(s) && !PROJECT_REF.test(s)) return false; // "arrange the desks in a U-shape" stays a rules command
    return PROJECT_REF.test(s) || SELF_DECIDE.test(s);
}
export function isUndoRequest(prompt: string): boolean {
    return /^\s*(?:pls\s+|please\s+|ok\s+|now\s+)?(?:undo|revert|roll ?back|go back|take (?:that|it) back|put (?:it|everything|them|that) back)\b(?:\s+(?:that|it|this|the last (?:one|change)|please|pls|how it was|to how it was|as it was))*\s*[.!]*\s*$/i.test(String(prompt ?? ''));
}
/** look7 K112: "redo" always; "put that back" / "bring it back" only right after an undo (then it is not one more undo). */
export function redoRequest(prompt: string): 'redo' | 'put-back' | undefined {
    const s = String(prompt ?? '').trim().replace(/^(?:(?:pls|please|ok|okay|no|now|wait)[, ]+)+/i, '').replace(/(?:[, ]+(?:pls|please|again))*\s*[.!]*$/i, '');
    if (/^(?:re-?do|undo (?:the|that|my|last) undo)(?: (?:that|it|this|the last (?:one|change)))?$/i.test(s)) return 'redo';
    return /^put (?:it|that|them|this) back$/i.test(s) ? 'put-back' : undefined;
}
/** "move the tests closer", "bring the api a bit nearer to web". */
export function closerRequest(prompt: string): { what: string; to?: string } | undefined {
    const m = /^\s*(?:pls\s+|please\s+|can you\s+|could you\s+)?(?:move|bring|put|pull|shift|slide)\s+(.+?)\s+(?:a (?:bit|little|lot)\s+|much\s+|way\s+)?(?:closer|nearer)(?:\s+(?:to|towards?)\s+(.+?))?\s*(?:please|pls)?\s*[.!?]*\s*$/i.exec(String(prompt ?? ''));
    if (!m) return undefined;
    return { what: m[1].trim(), to: m[2]?.trim() || undefined };
}

// ------------------------------------------------------------------------------------------------ layouts

export interface ZoneDesk { name: string; tabs: Array<{ name: string; kind: TabKind }>; /** an existing desk id to move here instead of adding one */ existing?: string }
export interface Zone { name: string; why: string; parts?: string[]; desks: ZoneDesk[]; review?: boolean }
export interface Layout { summary: string; zones: Zone[] }
export const MAX_ZONES = 6;
const AGENT_TAB: Record<string, { name: string; kind: TabKind }> = { claude: { name: 'Claude', kind: 'claude' }, codex: { name: 'Codex', kind: 'codex' }, hermes: { name: 'Hermes', kind: 'hermes' } };

const titled = (s: string): string => s.replace(/[-_.]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).replace(/\bApi\b/, 'API').replace(/\bUi\b/, 'UI').trim();
const zoneName = (s: string): string => s.replace(/["“”'`\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 28) || 'Area';
const tabName = (s: string): string => s.replace(/["“”`\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Shell';
const KIND_WORD: Record<PartKind, string> = { app: 'an app', service: 'a service', lib: 'shared code', tests: 'the tests', docs: 'the docs', infra: 'deploy and infra' };

/** The built-in layout: one area per app or service (most active first), shared code next to them, a tests + review area. */
export function layoutFromFacts(facts: ProjectFacts, world: WorldSpec, opts: { agent?: string } = {}): Layout {
    const agentTab = opts.agent ? AGENT_TAB[opts.agent] : undefined;
    const tabsFor = (cmd: string | undefined): ZoneDesk['tabs'] => [...(agentTab ? [agentTab] : []), { name: tabName(cmd ?? 'Shell'), kind: 'shell' }];
    const rank = (a: ProjectPart, b: ProjectPart): number => b.recent - a.recent || b.files - a.files;
    const runnable = facts.parts.filter(p => p.kind === 'app' || p.kind === 'service').sort(rank);
    const libs = facts.parts.filter(p => p.kind === 'lib').sort(rank);
    const zones: Zone[] = [];
    const used = new Set<string>();
    const unique = (n: string): string => { let name = zoneName(n), i = 2; while (used.has(name.toLowerCase())) name = zoneName(`${n} ${i++}`); used.add(name.toLowerCase()); return name; };
    for (const p of runnable.slice(0, facts.shape === 'monorepo' ? 4 : 1)) {
        const stack = p.stack.length ? ` (${p.stack.slice(0, 3).join(', ')})` : '';
        const where = p.path === '.' ? 'The whole project' : `${p.path}`;
        const recent = p.recent ? `, ${p.recent} commit${p.recent === 1 ? '' : 's'} in the last 90 days` : '';
        const sub = facts.shape !== 'monorepo' && libs.length ? ` Its main folders are ${libs.slice(0, 3).map(l => l.path).join(', ')}.` : '';
        zones.push({ name: unique(p.path === '.' ? facts.name : titled(p.name)), parts: [p.path],
            why: `${where} is ${KIND_WORD[p.kind]}${stack}${recent}.${sub} Its desk has ${p.dev ? `“${p.dev}”` : 'a shell'} ready as a tab, not started.`.slice(0, 240),
            desks: [{ name: tabName(`${titled(p.name)} dev`), tabs: tabsFor(p.dev) }] });
    }
    if (facts.shape === 'monorepo' && libs.length) {
        zones.push({ name: unique('Shared code'), parts: libs.slice(0, 4).map(l => l.path),
            why: `${libs.slice(0, 3).map(l => l.path).join(', ')} ${libs.length === 1 ? 'is' : 'are'} shared by the apps, so this area sits next to them.${libs[0].build ? ` “${libs[0].build}” builds it.` : ''}`.slice(0, 240),
            desks: [{ name: 'Shared code', tabs: tabsFor(libs[0].build) }] });
    }
    if (facts.shape === 'python' && libs.length && !runnable.length) {
        const p = libs[0];
        zones.push({ name: unique(titled(p.name)), parts: [p.path], why: `${p.path} is the main Python package (${p.files} files${p.recent ? `, ${p.recent} recent commits` : ''}).${p.dev ? ` Its command “${p.dev}” is a tab here.` : ''}`.slice(0, 240),
            desks: [{ name: tabName(`${titled(p.name)} dev`), tabs: tabsFor(p.dev) }] });
    }
    const tests = facts.parts.find(p => p.kind === 'tests');
    if (facts.test || tests) {
        zones.push({ name: unique('Tests & review'), parts: tests ? [tests.path] : [], review: true,
            why: `Run ${facts.test ? `“${facts.test}”` : `the tests in ${tests!.path}`} here, next to the code review screen, before you commit.`.slice(0, 240),
            desks: [{ name: 'Tests', tabs: tabsFor(facts.test) }] });
    }
    if (!zones.length) zones.push({ name: unique(facts.name || 'Project'), why: 'Omo found no apps, services or tests it could name, so the project gets one work area.', desks: [{ name: 'Work', tabs: tabsFor(undefined) }] });
    // Existing desks (unlocked) go to the busiest areas first, so they keep their terminals and land where the work is.
    const free = stations(world).filter(s => !s.station.locked);
    zones.forEach((z, i) => { const d = free[i]; if (d && z.desks[0]) z.desks[0] = { ...z.desks[0], existing: d.id }; });
    const summary = `${zones.length} area${zones.length === 1 ? '' : 's'} from ${facts.shape === 'monorepo' ? 'the workspace packages' : facts.shape === 'python' ? 'the Python project' : 'the project folders'}: ${zones.map(z => z.name).join(', ')}`;
    return { summary: summary.slice(0, 200), zones: zones.slice(0, MAX_ZONES) };
}

/** Strictly check an agent's layout answer. Throws a readable Error. */
export function checkLayout(answer: unknown, world: WorldSpec): Layout {
    if (!answer || typeof answer !== 'object' || Array.isArray(answer)) throw new Error('The agent did not answer with a JSON object.');
    const a = answer as { summary?: unknown; zones?: unknown };
    if (!Array.isArray(a.zones) || !a.zones.length) throw new Error('The agent did not list any areas.');
    if (a.zones.length > MAX_ZONES) throw new Error(`The agent proposed ${a.zones.length} areas; the limit is ${MAX_ZONES}.`);
    const ids = new Map(stations(world).map(s => [s.id, s] as const));
    const taken = new Set<string>();
    const str = (v: unknown, max: number, what: string): string => {
        if (typeof v !== 'string' || !v.trim()) throw new Error(`${what} is missing.`);
        const s = v.replace(/\s+/g, ' ').trim();
        if (looksSecret(s)) throw new Error(`${what} looks like a file path, password or key, so the layout was rejected.`);
        return s.slice(0, max);
    };
    let reviews = 0;
    const zones: Zone[] = a.zones.map((raw, i) => {
        const z = raw as { name?: unknown; why?: unknown; parts?: unknown; desks?: unknown; review?: unknown };
        if (!z || typeof z !== 'object') throw new Error(`Area ${i + 1} is not an object.`);
        const name = zoneName(str(z.name, 40, `Area ${i + 1}'s name`));
        const why = str(z.why, 240, `Area ${i + 1}'s reason`);
        const parts = Array.isArray(z.parts) ? z.parts.slice(0, 8).map((p, j) => str(p, 80, `Area ${i + 1} part ${j + 1}`)) : undefined;
        if (parts?.some(p => p.startsWith('/') || p.includes('..'))) throw new Error(`Area ${i + 1} names a path outside the project.`);
        const desksRaw = Array.isArray(z.desks) ? z.desks : [];
        if (desksRaw.length > 4) throw new Error(`Area ${i + 1} has ${desksRaw.length} desks; the limit is 4.`);
        const desks: ZoneDesk[] = desksRaw.map((d0, j) => {
            const d = d0 as { name?: unknown; tabs?: unknown; existing?: unknown };
            const tabs = Array.isArray(d?.tabs) ? d.tabs : [];
            if (tabs.length < 1 || tabs.length > 4) throw new Error(`Desk ${j + 1} in area ${i + 1} needs 1 to 4 tabs.`);
            const out: ZoneDesk = { name: tabName(str(d.name, 40, `Desk ${j + 1} in area ${i + 1}`)), tabs: tabs.map((t0, k) => {
                const t = t0 as { name?: unknown; kind?: unknown };
                if (!['shell', 'claude', 'codex', 'hermes'].includes(String(t?.kind))) throw new Error(`Tab ${k + 1} of desk ${j + 1} in area ${i + 1} has an unknown kind.`);
                return { name: tabName(str(t.name, 40, `Tab ${k + 1} of desk ${j + 1}`)), kind: t.kind as TabKind };
            }) };
            if (d.existing !== undefined) {
                const id = String(d.existing);
                const s = ids.get(id);
                if (!s || !WORLD_ID_RE.test(id)) throw new Error(`Area ${i + 1} moves a desk “${id.slice(0, 40)}” that is not in this world.`);
                if (!s.station.locked && !taken.has(id)) { out.existing = id; taken.add(id); }
            }
            return out;
        });
        const review = z.review === true && ++reviews === 1;
        if (!desks.length) desks.push({ name: tabName(name), tabs: [{ name: 'Shell', kind: 'shell' }] }); // an area always has a desk to work at
        return { name, why, ...(parts ? { parts } : {}), desks, ...(review ? { review: true } : {}) };
    });
    const names = new Set<string>();
    for (const z of zones) { if (names.has(z.name.toLowerCase())) throw new Error(`Two areas are both called “${z.name}”.`); names.add(z.name.toLowerCase()); }
    const summary = typeof a.summary === 'string' && !looksSecret(a.summary) ? a.summary.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    return { summary: summary || `${zones.length} areas: ${zones.map(z => z.name).join(', ')}`, zones };
}

// ------------------------------------------------------------------------------------------------ planning

export interface LayoutPlan {
    proposal: WorldProposal | null;
    steps: string[];
    notes: string[];
    /** One line per area: why it is there. */
    reasons: string[];
    explanation: string;
}
export interface LayoutPlanOptions { pinned?: ReadonlySet<string>; makeId?: () => string }

const q = (s: string): string => `"${s.replace(/["“”]/g, '')}"`;
const nameOf = (e: WorldEntity): string => e.label ?? (e.kind === 'station' ? e.station.name : e.id);
const inside = (room: RoomEntity, t: { x: number; z: number }): boolean => { const r = roomRect(room); return t.x > r.minX && t.x < r.maxX && t.z > r.minZ && t.z < r.maxZ; };

/** Turn a Layout into ONE proposal: rooms with doorways (rules planner), desks moved/added with their tabs, then walkways (auto-arrange). */
export function planLayout(world: WorldSpec, layout: Layout, opts: LayoutPlanOptions = {}): LayoutPlan {
    const pinned = opts.pinned ?? new Set<string>();
    const notes: string[] = [];
    const none = (explanation: string): LayoutPlan => ({ proposal: null, steps: [], notes, reasons: [], explanation });
    const movable = (e: WorldEntity | undefined): boolean => !!e && !pinned.has(e.id) && !(e.kind === 'station' && e.station.locked);
    const byId = new Map(world.entities.map(e => [e.id, e] as const));
    const existingRoom = (name: string): RoomEntity | undefined => rooms(world).find(r => (r.label ?? '').toLowerCase() === name.toLowerCase());
    const clauses: string[] = [];
    const wanted = new Map<string, ZoneDesk[]>(); // zone name -> desks still to add
    for (const z of layout.zones) {
        const moves = z.desks.filter(d => d.existing && movable(byId.get(d.existing)));
        let adds = z.desks.filter(d => !d.existing || !movable(byId.get(d.existing)));
        for (const d of z.desks) if (d.existing && !movable(byId.get(d.existing))) notes.push(`“${nameOf(byId.get(d.existing) ?? { id: d.existing } as WorldEntity)}” is locked or pinned, so it stays where it is.`);
        const room = existingRoom(z.name);
        // Asking again never piles up desks: an area that already exists keeps the desks it has.
        if (room) adds = adds.slice(Math.min(adds.length, stations(world).filter(s => inside(room, s.transform) && !moves.some(m => m.existing === s.id)).length));
        wanted.set(z.name.toLowerCase(), adds);
        if (!room) clauses.push(`add a room called ${q(z.name)}${adds.length ? ` with ${adds.length} desk${adds.length === 1 ? '' : 's'}` : ''}`);
        else if (adds.length) clauses.push(`add ${adds.length} desk${adds.length === 1 ? '' : 's'} to ${q(z.name)}`);
        for (const d of moves) { const e = byId.get(d.existing!)!; if (!room || !inside(room, e.transform)) clauses.push(`move ${q(e.id)} to ${q(z.name)}`); }
        if (z.review) {
            const screen = world.entities.find(e => e.kind === 'review-screen');
            if (!screen) clauses.push(`add a code review screen in ${q(z.name)}`);
            else if (movable(screen) && !(room && inside(room, screen.transform))) clauses.push(`move ${q(screen.id)} to ${q(z.name)}`);
        }
    }
    const reasons = layout.zones.map(z => `${z.name}: ${z.why}`);
    if (!clauses.length) return { ...none('The world already follows this layout. Nothing to change.'), reasons };
    const rules = planWithRules(world, clauses.join('. '), { makeId: () => 'tmp', openGround: true });
    notes.push(...rules.notes.filter(n => !/^I did not understand/.test(n)));
    if (!rules.ops.length) return none(`I could not lay out the areas: ${rules.notes.join(' ') || rules.explanation}`);
    const ops: WorldOp[] = [...rules.ops];
    const steps: string[] = [...rules.steps];
    let draft = applyWorldOps(world, ops);
    if (!draft.ok) return none(`The layout does not fit this world: ${draft.error}`);
    // Name the new desks and give them the area's tabs (existing desks keep theirs).
    for (const z of layout.zones) {
        const room = rooms(draft.world).find(r => (r.label ?? '').toLowerCase() === z.name.toLowerCase());
        if (!room) { notes.push(`The area “${z.name}” could not be placed.`); continue; }
        const fresh = stations(draft.world).filter(s => !byId.has(s.id) && inside(room, s.transform) && !ops.some(o => o.op === 'update-station' && o.id === s.id));
        const list = wanted.get(z.name.toLowerCase()) ?? [];
        fresh.slice(0, list.length).forEach((s, i) => {
            const d = list[i];
            for (const op of [{ op: 'update-station', id: s.id, station: { name: d.name, tabs: d.tabs } } as WorldOp, { op: 'rename', id: s.id, label: d.name } as WorldOp]) {
                const next = applyWorldOps(draft.ok ? draft.world : world, [op]);
                if (!next.ok) { notes.push(`Skipped tabs for “${d.name}”: ${next.error}`); continue; }
                steps.push(describeOp(draft.ok ? draft.world : world, op)); ops.push(op); draft = next;
            }
        });
    }
    if (!draft.ok) return none((draft as { error: string }).error);
    // Walkways: auto-arrange tidies the result (pinned and locked stay); its ops join the same proposal.
    const tidy = autoArrange(draft.world, { pinned });
    if (tidy.ok && tidy.ops.length) {
        let w = draft.world;
        for (const op of tidy.ops) { steps.push(`${describeOp(w, op)} — walkway`); const n = applyWorldOps(w, [op]); if (n.ok) w = n.world; }
        ops.push(...tidy.ops);
    } else if (!tidy.ok) notes.push(`Walkways were not tidied: ${tidy.error}`);
    const final = applyWorldOps(world, ops);
    if (!final.ok) return none(`The layout does not fit this world: ${final.error}`);
    if (ops.some(o => o.op === 'remove')) return none('The layout tried to remove something, so it was stopped. Nothing was changed.');
    if (ops.length > SHARED_MAX_OPS) notes.push(`This layout is ${ops.length} changes; a shared room takes at most ${SHARED_MAX_OPS} at once, so apply it before you share the world.`);
    const loses = !!activeKit(world) && !activeKit(final.world); // look7: it dropped the finished room without a word
    if (loses) notes.unshift('This layout needs open ground, so the finished room you have now (its walls, view and furniture) becomes plain rooms. Undo brings it back.');
    const proposal: WorldProposal = { id: (opts.makeId ?? (() => newProposalId('arrange')))(), source: 'admin', summary: layout.summary.slice(0, 240), ops, baseRevision: world.revision };
    const explanation = `${layout.summary}. ${loses ? 'Your finished room becomes plain rooms (Undo brings it back). ' : ''}${ops.length} change${ops.length === 1 ? '' : 's'}; running desks keep running, locked and pinned things stay. Nothing changes until you press Apply, and one Undo puts it all back.`;
    return { proposal, steps, notes, reasons, explanation };
}

/** The room a phrase like "the tests" or "api" means, or undefined. */
export function roomByPhrase(world: WorldSpec, phrase: string): RoomEntity | undefined {
    const stem = (w: string): string => w.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(es|s)$/, '');
    const words = phrase.toLowerCase().replace(/^(?:the|my|our|that|this)\s+/, '').replace(/\b(room|area|zone|desks?)\b/g, ' ').split(/\s+/).map(stem).filter(w => w.length >= 2);
    if (!words.length) return undefined;
    const scored = rooms(world).map(r => {
        const label = (r.label ?? r.id).toLowerCase().split(/[^a-z0-9]+/).map(stem).filter(Boolean);
        return { r, n: words.filter(w => label.some(l => l === w || (w.length >= 3 && l.startsWith(w)) || (l.length >= 3 && w.startsWith(l)))).length };
    }).filter(x => x.n > 0).sort((a, b) => b.n - a.n);
    return scored.length && (scored.length === 1 || scored[0].n > scored[1].n) ? scored[0].r : undefined;
}

/** "move the tests closer (to web)": move a room, with everything in it, right next to its main neighbour. */
export function planCloser(world: WorldSpec, req: { what: string; to?: string }, opts: LayoutPlanOptions = {}): LayoutPlan | undefined {
    const pinned = opts.pinned ?? new Set<string>();
    const room = roomByPhrase(world, req.what);
    if (!room) return undefined;
    const none = (explanation: string): LayoutPlan => ({ proposal: null, steps: [], notes: [], reasons: [], explanation });
    const others = rooms(world).filter(r => r.id !== room.id && !r.floor);
    const deskCount = (r: RoomEntity): number => stations(world).filter(s => inside(r, s.transform)).length;
    const dist = (a: RoomEntity, t: Transform = a.transform): number => Math.hypot(t.x - (0), t.z - (0));
    const anchor = (req.to ? roomByPhrase(world, req.to) : undefined) ?? [...others].sort((a, b) => deskCount(b) - deskCount(a) || Math.hypot(a.transform.x - room.transform.x, a.transform.z - room.transform.z) - Math.hypot(b.transform.x - room.transform.x, b.transform.z - room.transform.z))[0];
    void dist;
    if (!anchor || anchor.id === room.id) return none(`There is no other area to move “${nameOf(room)}” closer to.`);
    const contents = world.entities.filter(e => e.kind !== 'room' && inside(room, e.transform));
    const stuck = contents.filter(e => pinned.has(e.id) || (e.kind === 'station' && e.station.locked));
    if (pinned.has(room.id) || stuck.length) return none(`“${nameOf(stuck[0] ?? room)}” is locked or pinned, so “${nameOf(room)}” stays where it is.`);
    const a = roomRect(anchor), r = roomRect(room);
    const hw = (r.maxX - r.minX) / 2, hd = (r.maxZ - r.minZ) / 2;
    const acx = (a.minX + a.maxX) / 2, acz = (a.minZ + a.maxZ) / 2;
    const gap = 2;
    const d0 = Math.hypot(room.transform.x - acx, room.transform.z - acz);
    const blockers = world.entities.filter(e => e.id !== room.id && e.id !== anchor.id && !contents.includes(e) && !(e.kind !== 'room' && inside(anchor, e.transform)));
    const spots: Transform[] = [];
    for (const off of [0, 2, -2, 4, -4, 6, -6]) {
        spots.push({ x: a.maxX + gap + hw, z: acz + off, rotation: room.transform.rotation }, { x: a.minX - gap - hw, z: acz + off, rotation: room.transform.rotation },
            { x: acx + off, z: a.minZ - gap - hd, rotation: room.transform.rotation }, { x: acx + off, z: a.maxZ + gap + hd, rotation: room.transform.rotation });
    }
    const round2 = (n: number): number => Math.round(n * 100) / 100;
    const ok = spots.map(t => ({ t: { ...t, x: round2(t.x), z: round2(t.z) }, d: Math.hypot(t.x - acx, t.z - acz) })).filter(s => s.d < d0 - 0.5).sort((x, y) => x.d - y.d).find(({ t }) => {
        const nr = { minX: t.x - hw, maxX: t.x + hw, minZ: t.z - hd, maxZ: t.z + hd };
        return !blockers.some(e => {
            if (e.kind === 'room') { const o = roomRect(e); return nr.minX < o.maxX + 1 && nr.maxX > o.minX - 1 && nr.minZ < o.maxZ + 1 && nr.maxZ > o.minZ - 1; }
            return e.transform.x > nr.minX - 1 && e.transform.x < nr.maxX + 1 && e.transform.z > nr.minZ - 1 && e.transform.z < nr.maxZ + 1;
        });
    });
    if (!ok) return none(`“${nameOf(room)}” is already as close to “${nameOf(anchor)}” as it fits.`);
    const t = ok.t, dx = t.x - room.transform.x, dz = t.z - room.transform.z;
    const moved: RoomEntity = { ...room, transform: t };
    const grow = growOpsFor(world, moved, t, 1) ?? [];
    const ops: WorldOp[] = [...grow, { op: 'move', id: room.id, transform: t },
        ...contents.map(e => ({ op: 'move', id: e.id, transform: { ...e.transform, x: round2(e.transform.x + dx), z: round2(e.transform.z + dz) } }) as WorldOp)];
    const res = applyWorldOps(world, ops);
    if (!res.ok) return none(`“${nameOf(room)}” cannot move there: ${res.error}`);
    const steps: string[] = []; let w = world;
    for (const op of ops) { steps.push(describeOp(w, op)); const n = applyWorldOps(w, [op]); if (n.ok) w = n.world; }
    const proposal: WorldProposal = { id: (opts.makeId ?? (() => newProposalId('arrange')))(), source: 'admin', summary: `Move “${nameOf(room)}” next to “${nameOf(anchor)}”`, ops, baseRevision: world.revision };
    return { proposal, steps, notes: [], reasons: [`${nameOf(room)} moves next to ${nameOf(anchor)}, with its ${contents.length} thing${contents.length === 1 ? '' : 's'}; running desks keep running.`],
        explanation: `“${nameOf(room)}” moves next to “${nameOf(anchor)}” (${Math.round(d0)} m → ${Math.round(ok.d)} m), carrying everything inside it. Nothing changes until you press Apply.` };
}

// ------------------------------------------------------------------------------------------------ agent prompt

/** Replace anything that looks like a path, key or token with a placeholder (labels and requests are free text). */
export function scrubText(text: string): string {
    if (!looksSecret(text)) return text;
    return text.split(/(\s+)/).map(w => looksSecret(` ${w}`) || looksSecret(w) ? '[hidden]' : w).join('').replace(/\S*\[hidden\]\S*/g, '[hidden]');
}
/** A copy of the world with every free-text field scrubbed (names, labels, tab names, web wall pages, the plan text). */
export function scrubWorld(world: WorldSpec): WorldSpec {
    const w = JSON.parse(JSON.stringify(world)) as WorldSpec & { plan?: string };
    w.name = scrubText(w.name);
    if (typeof w.plan === 'string') w.plan = scrubText(w.plan);
    for (const e of w.entities as Array<WorldEntity & { home?: string }>) {
        if (e.label) e.label = scrubText(e.label);
        if (e.kind === 'station') { e.station.name = scrubText(e.station.name); for (const t of e.station.tabs) t.name = scrubText(t.name); }
        if (typeof e.home === 'string' && looksSecret(e.home)) delete e.home;
    }
    return w;
}

/** A compact world summary for the agent: ids, names, rooms, what is locked. No positions it does not need. */
export function worldBrief(world: WorldSpec): unknown {
    return {
        rooms: rooms(world).map(r => ({ id: r.id, name: scrubText(r.label ?? r.id) })),
        desks: stations(world).map((s: StationEntity) => ({ id: s.id, name: scrubText(s.station.name), tabs: s.station.tabs.map(t => t.kind), locked: s.station.locked, room: scrubText(rooms(world).find(r => inside(r, s.transform))?.label ?? '') || undefined })),
        reviewScreen: world.entities.some(e => e.kind === 'review-screen')
    };
}

export function buildLayoutPrompt(facts: ProjectFacts, world: WorldSpec, request: string): string {
    return `You are the Omo world planner. Omo is a 3D workspace where each area (a room) holds desks; a desk is a terminal with tabs.
The user asked: ${JSON.stringify(scrubText(request.slice(0, 400)))}
Lay out their world around THEIR PROJECT, using only the facts below (Omo already read the project read-only for you).
Answer with ONE JSON object and NOTHING else (no prose, no markdown, no code fences). You have no tools. Do not ask questions.

Answer shape:
{"summary": string (max 160 chars), "zones": Zone[] (2..${MAX_ZONES})}
Zone = {"name": string (max 28 chars, plain words), "why": string (max 200 chars: the reason, naming the real folders, stack or commands from the facts), "parts": string[] (project paths it covers), "desks": Desk[] (1..3), "review"?: true (at most one zone: the code review screen goes there)}
Desk = {"name": string (max 40), "tabs": [{"name": string (max 40), "kind": "shell"|"claude"|"codex"|"hermes"}] (1..4), "existing"?: string (an existing desk id from WORLD to move here instead of adding a desk; never a locked one)}

Good layouts: one area per app or service (busiest first), shared code next to the apps that use it, a tests area with the real test command next to the code review screen. A shell tab's name is the real command it is for (e.g. "npm run dev"), shown ready but never started.
Never put file contents, secrets, tokens, host names or absolute paths into any field.

PROJECT FACTS (JSON):
${JSON.stringify(facts)}

WORLD (JSON):
${JSON.stringify(worldBrief(world))}

YOUR ANSWER (one JSON object only):`;
}
