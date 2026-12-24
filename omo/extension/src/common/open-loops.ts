/**
 * open loops v1 (Kaviru's go, 22 Dec 2026: the Harj/Astra pattern) — pure logic of the attention layer.
 *
 * An "open loop" is one piece of agent work that is not finished from the human's point of view: a card or desk agent
 * that runs, waits on a person, is blocked on something else, or finished and wants a look. Loops are grouped into
 * AREAS (one room per area); each area shows only its ONE most important loop at a glance (the door sign), and Ctrl+K
 * lists every loop that needs you, oldest first. No Theia, no DOM, no I/O (unit-tested in test/open-loops.test.cjs).
 *
 * Calm by design: no red, no blinking, no HUD. A sign repaints only when its words change (`viewKey`).
 */
export type LoopState = 'needs-you' | 'blocked' | 'done-check' | 'working' | 'quiet';

/**
 * One loop as a SOURCE reports it. This is the per-project source shape: any project's own agents (a kanban board,
 * the desk agents in a room, or a `.omo/loops.json` written by a project's tooling) produce these. Status words follow
 * the Hermes kanban (`blocked`+`blockKind`, `triage`, `review`, `running`, `ready`/`todo`, `done`); `area` names the
 * project room the loop belongs to (when unset, demo rules guess it from words). Never a body, comment or result.
 * Times are unix SECONDS.
 */
export interface LoopCard {
    id: string; title: string; status: string; blockKind?: string; assignee?: string; area?: string;
    /** what kind of thing this is, for the one-line why ('card' = a task card, 'desk' = a desk agent) */
    kind?: 'card' | 'desk';
    createdAt: number; startedAt?: number; completedAt?: number; heartbeatAt?: number; blockedAt?: number;
}
/**
 * A source document: what GET /omo-loops.json returns and what a project's `.omo/loops.json` holds. `at` (ms) is the
 * source's heartbeat: a live board answers with "now" (signs grey after SOURCE_STALE_MS without a good answer); a
 * project file's age is min(`at`, file mtime) and greys after PROJECT_SOURCE_STALE_MS (rewrite the file, or just its
 * `at`, at least that often while its agents run).
 */
export interface LoopSourceDoc { format: 'omo-loops'; version: 1; at: number; source: string; cards: LoopCard[] }
export const LOOP_SOURCE_FORMAT = 'omo-loops';

export interface Loop { id: string; title: string; state: LoopState; since: number; area: string; stale: boolean; why: string; assignee?: string; kind: 'card' | 'desk' }
export interface AreaRule { area: string; match: RegExp }
export interface AreaView {
    area: string; state: LoopState; top?: Loop; others: number; counts: Record<LoopState, number>;
    /** the sign's second line (state word, and the loop title unless the room is shared) */
    sign: string; why: string; since: string;
    /** the sign's parts: the state word (with any stale note) and the title ('' in a shared room or a quiet room) */
    word: string; title: string;
    /** grey the band: the top loop lost its heartbeat, or the source itself is old */
    grey: boolean;
}

/** Most important first. A person waiting is above everything; quiet work never shouts. */
export const STATE_RANK: Record<LoopState, number> = { 'needs-you': 0, blocked: 1, 'done-check': 2, working: 3, quiet: 4 };
export const STATE_WORD: Record<LoopState, string> = { 'needs-you': 'Needs you', blocked: 'Blocked', 'done-check': 'Done · check me', working: 'Working', quiet: 'Quiet' };
/** A finished card asks for a look for this long (or until it is acknowledged), then it is closed. */
export const DONE_CHECK_MS = 12 * 3600_000;
/** A running card with no heartbeat for this long is greyed and says "no heartbeat" (still 'working', never hidden). */
export const STALE_MS = 45 * 60_000;
/** The whole source is greyed when its last good answer is older than this (a dead source never looks live). */
export const SOURCE_STALE_MS = 5 * 60_000;
/** A project's own loops file is written when something changes, not polled: it greys only after this long. */
export const PROJECT_SOURCE_STALE_MS = 6 * 3600_000;
/** Acknowledgements older than this are dropped from the rooms file (the done-check window is shorter). */
export const ACK_KEEP_MS = 48 * 3600_000;
/** Window-storage key for done-check acknowledgements; tracked by rooms-persist, so it lives in omo-rooms.json. */
export const LOOPS_ACK_KEY = 'omo.loops.ack.v1';
export const ACK_MAX = 500;

/**
 * Areas for the demo data on this PC (Hermes kanban). First match wins, tested on "assignee title". A card that carries
 * its own `area` (a project's source) is never guessed.
 */
export const DEMO_AREAS: AreaRule[] = [
    { area: 'Unreal & Mac', match: /unreal|\bue\b|macbook|\bmac\b/i },
    { area: 'Omo IDE', match: /\bomo\b|\bide\b|look\d|glass|stutter|presence|desk|room|world|follow|loops?\b/i },
    { area: 'PhonicsMaker', match: /phonics|book|teacher|trial|referral|school|merge \d{3}|#\d{3}|^(developer|shared-tracking) /i },
    { area: 'Agents & ops', match: /./ }
];

export function loopState(card: LoopCard, now: number): LoopState | undefined {
    switch (card.status) {
        case 'blocked': return card.blockKind === 'dependency' || card.blockKind === 'transient' ? 'blocked' : 'needs-you';
        case 'triage': case 'review': return 'needs-you';
        case 'running': return 'working';
        case 'ready': case 'todo': case 'scheduled': return 'quiet';
        case 'done': return card.completedAt && now - card.completedAt * 1000 <= DONE_CHECK_MS ? 'done-check' : undefined;
        default: return undefined; // archived and unknown words are not open loops
    }
}

/** The one-line why for a loop (Ctrl+K hint): what the person is being asked for, in plain words. */
export function loopWhy(card: LoopCard, state: LoopState): string {
    if (card.kind === 'desk') return state === 'needs-you' ? 'the agent asks you to approve' : state === 'working' ? 'the agent is working' : state === 'done-check' ? 'the agent finished' : 'desk agent';
    switch (state) {
        case 'needs-you': return card.status === 'review' ? 'ready for your review' : card.status === 'triage' ? 'needs a decision to start' : 'waiting on your answer';
        case 'blocked': return card.blockKind === 'transient' ? 'paused on a flaky failure' : 'waiting on another task';
        case 'done-check': return 'finished, check the result';
        case 'working': return 'running';
        default: return 'queued';
    }
}

/** "/goal Kaviru's go \"1\": fix the stutter (85-185 ms …" -> "fix the stutter (85-185 ms …", at most `max` chars. */
export function shortTitle(title: string, max = 54): string {
    let t = title.replace(/\s+/g, ' ').replace(/^\/goal\s+/i, '').trim();
    t = t.replace(/^(I want|Kaviru'?s?( go| send yes| picked)?( "[^"]{0,24}")?|Kaviru)\s*:?\s*/i, '').trim() || t;
    return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

export function toLoops(cards: readonly LoopCard[], rules: readonly AreaRule[], now: number): Loop[] {
    const out: Loop[] = [];
    for (const c of cards) {
        const state = loopState(c, now); if (!state) continue;
        const area = c.area || rules.find(r => r.match.test(`${c.assignee ?? ''} ${c.title}`))?.area || 'Other';
        const sinceSec = state === 'needs-you' || state === 'blocked' ? (c.blockedAt ?? c.createdAt) : state === 'done-check' ? (c.completedAt ?? c.createdAt) : (c.startedAt ?? c.createdAt);
        const stale = state === 'working' && !!c.heartbeatAt && now - c.heartbeatAt * 1000 > STALE_MS;
        out.push({ id: c.id, title: shortTitle(c.title), state, since: sinceSec * 1000, area, stale, why: loopWhy(c, state), assignee: c.assignee, kind: c.kind ?? 'card' });
    }
    return out;
}

// ------------------------------------------------------------------------------------------------ desk agents
/** One desk agent's merged status (agent-status-signals `mergeStatus`), with the room it stands in. Times in ms. */
export interface DeskAgentInput { desk: string; deskName: string; tabId: string; agent: string; status: string; at: number; since?: number; area: string }

/**
 * Desk agents as loop cards: waiting for approval = needs you; working = working. Idle and exited agents are not
 * open loops (their run is reported by the card that asked for it). `at` is the reading time: a working reading
 * older than STALE_MS greys the sign instead of looking live.
 */
export function deskLoopCards(desks: readonly DeskAgentInput[]): LoopCard[] {
    const out: LoopCard[] = [];
    for (const d of desks) {
        const status = d.status === 'waiting-approval' ? 'blocked' : d.status === 'working' ? 'running' : undefined;
        if (!status) continue;
        const sec = Math.floor((d.since ?? d.at) / 1000);
        out.push({ id: `desk:${d.desk}:${d.tabId}`, kind: 'desk', title: d.agent && d.agent.toLowerCase() !== d.deskName.toLowerCase() ? `${d.deskName} · ${d.agent}` : d.deskName, status, blockKind: status === 'blocked' ? 'needs_input' : undefined, area: d.area,
            createdAt: sec, startedAt: sec, blockedAt: status === 'blocked' ? sec : undefined, heartbeatAt: Math.floor(d.at / 1000) });
    }
    return out;
}

/**
 * shared room areas — the room server's areas as loop cards: one card per area with only its state (no title: it repeats
 * the area name). Everyone in the room then reads the same door signs, whatever their own computer knows.
 */
export function areaLoopCards(areas: ReadonlyArray<{ name: string; state: LoopState; since: number }>): LoopCard[] {
    return areas.map(a => {
        const at = Math.floor(a.since / 1000), waits = a.state === 'needs-you' || a.state === 'blocked';
        return { id: `area:${a.name.toLowerCase()}`, title: a.name, area: a.name, createdAt: at, startedAt: at,
            status: waits ? 'blocked' : a.state === 'working' ? 'running' : a.state === 'done-check' ? 'done' : 'todo',
            blockKind: a.state === 'blocked' ? 'dependency' : undefined, blockedAt: waits ? at : undefined, completedAt: a.state === 'done-check' ? at : undefined };
    });
}

/** Accept a source document from disk/network: keeps only well-formed cards, caps sizes. */
export function parseLoopSource(raw: unknown, now: number): LoopSourceDoc | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const r = raw as Record<string, unknown>;
    if (r.format !== LOOP_SOURCE_FORMAT || r.version !== 1 || !Array.isArray(r.cards)) return undefined;
    const str = (v: unknown, max: number): string | undefined => typeof v === 'string' && v.length ? v.slice(0, max) : undefined;
    const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
    const cards: LoopCard[] = [];
    for (const c of r.cards.slice(0, 500) as Array<Record<string, unknown>>) {
        if (!c || typeof c !== 'object') continue;
        const id = str(c.id, 80), status = str(c.status, 20), createdAt = num(c.createdAt);
        if (!id || !status || createdAt === undefined) continue;
        cards.push({ id, status, createdAt, title: str(c.title, 300) ?? id, blockKind: str(c.blockKind, 20), assignee: str(c.assignee, 60), area: str(c.area, 60),
            kind: c.kind === 'desk' ? 'desk' : 'card', startedAt: num(c.startedAt), completedAt: num(c.completedAt), heartbeatAt: num(c.heartbeatAt), blockedAt: num(c.blockedAt) });
    }
    return { format: LOOP_SOURCE_FORMAT, version: 1, at: num(r.at) ?? now, source: str(r.source, 40) ?? 'unknown', cards };
}

// ------------------------------------------------------------------------------------------- acknowledgements
/** loop id -> acknowledged at (ms). A done-check loop acknowledged after it finished is closed. */
export type LoopAcks = Record<string, number>;

export function readAcks(raw: string | null | undefined): LoopAcks {
    if (!raw) return {};
    try {
        const v = JSON.parse(raw) as unknown; if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
        const out: LoopAcks = {};
        for (const [k, t] of Object.entries(v as Record<string, unknown>)) if (k.length <= 120 && typeof t === 'number' && Number.isFinite(t)) out[k] = t;
        return out;
    } catch { return {}; }
}

/** Record acknowledgements for `ids` at `now`; drops entries older than ACK_KEEP_MS and keeps at most ACK_MAX. */
export function addAcks(acks: LoopAcks, ids: readonly string[], now: number): LoopAcks {
    const next: LoopAcks = {};
    for (const [k, t] of Object.entries(acks)) if (now - t <= ACK_KEEP_MS) next[k] = t;
    for (const id of ids) next[id] = now;
    const keys = Object.keys(next).sort((a, b) => next[b] - next[a]).slice(0, ACK_MAX);
    return Object.fromEntries(keys.map(k => [k, next[k]]));
}

/** Done-check loops that were acknowledged after they finished are closed (removed); everything else stays. */
export function applyAcks(loops: readonly Loop[], acks: LoopAcks): Loop[] {
    return loops.filter(l => !(l.state === 'done-check' && acks[l.id] !== undefined && acks[l.id] >= l.since));
}

/** The done-check loops of one area (what walking into that room acknowledges). */
export function doneCheckIds(loops: readonly Loop[], area: string): string[] {
    return loops.filter(l => l.state === 'done-check' && l.area.toLowerCase() === area.toLowerCase()).map(l => l.id);
}

// ----------------------------------------------------------------------------------------------------- views
/** Order inside one area: rank, then the person who has waited longest; a finished card newest first. */
export function compareLoops(a: Loop, b: Loop): number {
    const r = STATE_RANK[a.state] - STATE_RANK[b.state]; if (r) return r;
    if (a.state === 'needs-you' || a.state === 'blocked') return a.since - b.since || a.id.localeCompare(b.id);
    return b.since - a.since || a.id.localeCompare(b.id);
}

export function ago(ms: number): string {
    const m = Math.max(0, Math.round(ms / 60000));
    return m < 1 ? 'just now' : m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
}

export interface ViewOptions {
    /** a shared room: the sign says the state word only, never a title (titles can name customers or money) */
    shared?: boolean;
    /** age of the source's last good answer (ms); over `staleMs` (default SOURCE_STALE_MS) greys every sign */
    sourceAgeMs?: number;
    staleMs?: number;
}

/** One view per area (in `areas` order): its single most important loop, the sign line and a one-line why. */
export function areaViews(areas: readonly string[], loops: readonly Loop[], now: number, opts: ViewOptions = {}): AreaView[] {
    const sourceOld = (opts.sourceAgeMs ?? 0) > (opts.staleMs ?? SOURCE_STALE_MS);
    return areas.map(area => {
        const mine = loops.filter(l => l.area.toLowerCase() === area.toLowerCase()).sort(compareLoops), top = mine[0];
        const counts = { 'needs-you': 0, blocked: 0, 'done-check': 0, working: 0, quiet: 0 } as Record<LoopState, number>;
        for (const l of mine) counts[l.state]++;
        const state: LoopState = top?.state ?? 'quiet';
        const since = top ? (state === 'working' ? `for ${ago(now - top.since)}` : state === 'done-check' ? `${ago(now - top.since)} ago` : `since ${ago(now - top.since)}`) : '';
        const word = `${STATE_WORD[state]}${top?.stale ? ' (no heartbeat)' : ''}${sourceOld ? ' (not updating)' : ''}`;
        const title = top && !opts.shared ? top.title : '';
        const sign = !top ? (sourceOld ? 'Quiet (not updating)' : 'Quiet · nothing open') : title ? `${word} · ${title}` : word;
        const why = top ? `${top.id} · ${top.why} · ${STATE_WORD[state].toLowerCase()} ${since}${mine.length > 1 ? ` · +${mine.length - 1} more here` : ''}` : 'nothing open';
        return { area, state, top, others: Math.max(0, mine.length - 1), counts, sign, why, since, grey: !!top?.stale || sourceOld, word: top ? word : (sourceOld ? 'Quiet (not updating)' : 'Quiet'), title };
    });
}

/** Ctrl+K order of the area rows: needs you first (longest wait first), then blocked, done, working, quiet. */
export function paletteOrder(views: readonly AreaView[]): AreaView[] {
    return [...views].sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || (a.top && b.top ? compareLoops(a.top, b.top) : 0));
}

/** Every loop that needs you, across all areas, oldest wait first (the Ctrl+K "Needs you" list). */
export function needsYouList(loops: readonly Loop[]): Loop[] {
    return loops.filter(l => l.state === 'needs-you').sort(compareLoops);
}

/** One Ctrl+K row for an open loop (look5: built here so the shared-room privacy rule is tested). */
export interface PaletteLoopRow { id: string; group: 'Needs you' | 'Open loops'; label: string; hint: string; loop: Loop }

/**
 * The Ctrl+K loop rows. Private room: every needs-you loop (oldest first, title + id + why + age), then each
 * other area's one loop. Shared room: one row per non-quiet area with the state word only, never a title,
 * card id or why (titles can name customers or money; same rule as the door signs).
 */
export function paletteLoopRows(loops: readonly Loop[], views: readonly AreaView[], shared: boolean, now: number): PaletteLoopRow[] {
    const out: PaletteLoopRow[] = [];
    if (shared) {
        for (const v of paletteOrder(views)) { if (!v.top || v.state === 'quiet') continue;
            out.push({ id: `loop-${v.area}`, group: v.state === 'needs-you' ? 'Needs you' : 'Open loops', label: `${v.area} · ${STATE_WORD[v.state]}`, hint: 'Shared room: titles hidden', loop: v.top }); }
        return out;
    }
    for (const l of needsYouList(loops)) out.push({ id: `needs-${l.id}`, group: 'Needs you', label: `${l.area} · ${shortTitle(l.title, 48)}`, hint: `${l.id} · ${l.why} · since ${ago(now - l.since)}`, loop: l });
    for (const v of paletteOrder(views)) { if (!v.top || v.state === 'needs-you') continue; const top = v.top;
        out.push({ id: `loop-${v.area}`, group: 'Open loops', label: `${v.area} · ${shortTitle(top.title, 48)}`, hint: `${top.id} · ${STATE_WORD[v.state].toLowerCase()}${top.stale ? ' (no heartbeat)' : ''} ${v.since}${v.others ? ` · +${v.others} more` : ''}`, loop: top }); }
    return out;
}

/** Stable fingerprint, so the renderer only repaints a sign when its words, state or greying changed. */
export function viewKey(v: AreaView): string { return `${v.state}|${v.grey ? 'g' : ''}|${v.sign}`; }
