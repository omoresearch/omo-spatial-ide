/**
 * open-loops spike (Kaviru, 22 Dec 2026: the Harj/Astra pattern) — pure logic of the attention layer.
 *
 * An "open loop" is one piece of agent work that is not finished from the human's point of view: a card that runs,
 * waits on a person, is blocked on something else, or finished and wants a look. Loops are grouped into AREAS (one
 * room per area); each area shows only its ONE most important loop at a glance. No Theia, no DOM, no I/O
 * (unit-tested in extension/test/open-loops.test.cjs).
 */
export type LoopState = 'needs-you' | 'blocked' | 'done-check' | 'working' | 'quiet';

/** One card as the source reports it (a subset of a Hermes kanban row; never the body or comments). */
export interface LoopCard {
    id: string; title: string; status: string; blockKind?: string; assignee?: string;
    createdAt: number; startedAt?: number; completedAt?: number; heartbeatAt?: number; blockedAt?: number;
}
export interface Loop { id: string; title: string; state: LoopState; since: number; area: string; stale: boolean; assignee?: string }
export interface AreaRule { area: string; match: RegExp }
export interface AreaView { area: string; state: LoopState; top?: Loop; others: number; counts: Record<LoopState, number>; sign: string; why: string; since: string }

/** Most important first. A person waiting is above everything; quiet work never shouts. */
export const STATE_RANK: Record<LoopState, number> = { 'needs-you': 0, blocked: 1, 'done-check': 2, working: 3, quiet: 4 };
export const STATE_WORD: Record<LoopState, string> = { 'needs-you': 'Needs you', blocked: 'Blocked', 'done-check': 'Done · check me', working: 'Working', quiet: 'Quiet' };
/** A finished card asks for a look for this long, then it is closed (v1: until you open it). */
export const DONE_CHECK_MS = 12 * 3600_000;
/** A running card with no heartbeat for this long is shown as "no sign of life" (still 'working', marked stale). */
export const STALE_MS = 45 * 60_000;

/**
 * Areas for the demo data on this PC (Hermes kanban). First match wins, tested on "assignee title". In the app an area
 * is a project room; a card would carry its project instead of being guessed from words.
 */
export const DEMO_AREAS: AreaRule[] = [
    { area: 'Unreal & Mac', match: /unreal|\bue\b|macbook|\bmac\b/i },
    { area: 'Omo IDE', match: /\bomo\b|\bide\b|look\d|glass|stutter|presence|desk|room|world|follow/i },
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
        const key = `${c.assignee ?? ''} ${c.title}`, area = rules.find(r => r.match.test(key))?.area ?? 'Other';
        const sinceSec = state === 'needs-you' || state === 'blocked' ? (c.blockedAt ?? c.createdAt) : state === 'done-check' ? (c.completedAt ?? c.createdAt) : (c.startedAt ?? c.createdAt);
        const stale = state === 'working' && !!c.heartbeatAt && now - c.heartbeatAt * 1000 > STALE_MS;
        out.push({ id: c.id, title: shortTitle(c.title), state, since: sinceSec * 1000, area, stale, assignee: c.assignee });
    }
    return out;
}

/** Order inside one area: rank, then the person who has waited longest; a finished card newest first. */
export function compareLoops(a: Loop, b: Loop): number {
    const r = STATE_RANK[a.state] - STATE_RANK[b.state]; if (r) return r;
    if (a.state === 'needs-you' || a.state === 'blocked') return a.since - b.since;
    return b.since - a.since;
}

export function ago(ms: number): string {
    const m = Math.max(0, Math.round(ms / 60000));
    return m < 1 ? 'just now' : m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
}

/** One view per area (in `areas` order): its single most important loop, the sign line and a one-line why. */
export function areaViews(areas: readonly string[], loops: readonly Loop[], now: number): AreaView[] {
    return areas.map(area => {
        const mine = loops.filter(l => l.area === area).sort(compareLoops), top = mine[0];
        const counts = { 'needs-you': 0, blocked: 0, 'done-check': 0, working: 0, quiet: 0 } as Record<LoopState, number>;
        for (const l of mine) counts[l.state]++;
        const state: LoopState = top?.state ?? 'quiet';
        const since = top ? (state === 'working' ? `for ${ago(now - top.since)}` : state === 'done-check' ? `${ago(now - top.since)} ago` : `since ${ago(now - top.since)}`) : '';
        const sign = top ? `${STATE_WORD[state]}${top.stale ? ' (no heartbeat)' : ''} · ${top.title}` : 'Quiet · nothing open';
        const why = top ? `${top.id} · ${STATE_WORD[state].toLowerCase()} ${since}${mine.length > 1 ? ` · +${mine.length - 1} more here` : ''}` : 'nothing open';
        return { area, state, top, others: Math.max(0, mine.length - 1), counts, sign, why, since };
    });
}

/** Ctrl+K order: areas that need you first (longest wait first), then blocked, done, working, quiet. */
export function paletteOrder(views: readonly AreaView[]): AreaView[] {
    return [...views].sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || (a.top && b.top ? compareLoops(a.top, b.top) : 0));
}

/** Stable fingerprint, so the renderer only repaints a sign when its words or state changed. */
export function viewKey(v: AreaView): string { return `${v.state}|${v.sign}`; }
