/**
 * rooms spike (Kaviru: "a room per project, walk between them") — pure data for the rooms list.
 *
 * Today every project folder already has its own room (world saved per project, desks are tmux workspaces keyed by
 * (station, project), which keep running when you leave the room or quit the app). What was missing is a way to SEE
 * the other rooms and go there. This module keeps the list of rooms this device has visited and turns it, plus the
 * runtime's workspace list, into "Go to room" entries that say what is still running in each room.
 * No Theia imports (unit-tested in extension/test/project-rooms.test.cjs).
 */
export const ROOMS_KEY = 'omo.rooms.v1';
export const MAX_ROOMS = 24;

export interface RoomVisit { path: string; name: string; at: number }
type Store = { getItem(key: string): string | null; setItem?(key: string, value: string): void } | undefined;

function valid(v: unknown): v is RoomVisit {
    const r = v as RoomVisit;
    return !!r && typeof r.path === 'string' && r.path.startsWith('/') && r.path.length < 4096 && typeof r.name === 'string' && typeof r.at === 'number' && Number.isFinite(r.at);
}

/** The rooms this device visited, newest first. Unreadable data = empty list (never throws). */
export function readRooms(storage: Store): RoomVisit[] {
    try {
        const raw = JSON.parse(storage?.getItem(ROOMS_KEY) ?? '[]');
        return Array.isArray(raw) ? raw.filter(valid).sort((a, b) => b.at - a.at).slice(0, MAX_ROOMS) : [];
    } catch { return []; }
}

/** Record a visit (moves the room to the front; one entry per folder). Returns the new list. */
export function recordVisit(storage: Store, path: string, name: string, now: number): RoomVisit[] {
    const clean = path.replace(/\/+$/, '') || '/';
    const next = [{ path: clean, name: (name || clean.split('/').pop() || 'Project').slice(0, 80), at: now }, ...readRooms(storage).filter(r => r.path !== clean)].slice(0, MAX_ROOMS);
    try { storage?.setItem?.(ROOMS_KEY, JSON.stringify(next)); } catch { /* private mode: list stays in memory only */ }
    return next;
}

/** What the runtime says about one workspace (a subset of WorkspaceSummary). */
export interface WorkspaceActivity { projectUri: string; tabs: ReadonlyArray<{ busy: boolean; state: string; kind: string }> }

/** file:///a/b%20c -> /a/b c (no Node url module in the browser). */
export function uriPath(uri: string): string | undefined {
    if (!uri.startsWith('file://')) return undefined;
    try { return decodeURIComponent(uri.slice('file://'.length).replace(/^localhost/, '')).replace(/\/+$/, '') || '/'; } catch { return undefined; }
}

export interface RoomEntry { path: string; name: string; current: boolean; running: number; agents: number; label: string; hint: string }

/**
 * The rooms list: current room first, then the rest newest first. `running` = tabs with a foreground program
 * (a build, a server, an agent) in that project's desks right now; `agents` = how many of those are agents.
 */
export function roomEntries(visits: readonly RoomVisit[], currentPath: string | undefined, workspaces: readonly WorkspaceActivity[], now: number): RoomEntry[] {
    const running = new Map<string, { n: number; agents: number }>();
    for (const w of workspaces) {
        const p = uriPath(w.projectUri); if (!p) continue;
        const r = running.get(p) ?? { n: 0, agents: 0 };
        for (const t of w.tabs) if (t.busy && t.state === 'running') { r.n++; if (t.kind !== 'shell') r.agents++; }
        running.set(p, r);
    }
    const list = [...visits];
    if (currentPath && !list.some(v => v.path === currentPath)) list.unshift({ path: currentPath, name: currentPath.split('/').pop() || 'Project', at: now });
    return list.map(v => {
        const r = running.get(v.path) ?? { n: 0, agents: 0 }, current = v.path === currentPath;
        const what = r.n === 0 ? 'nothing running' : r.agents === r.n ? `${r.n} agent${r.n === 1 ? '' : 's'} working` : r.agents ? `${r.n} running (${r.agents} agent${r.agents === 1 ? '' : 's'})` : `${r.n} running`;
        return { path: v.path, name: v.name, current, running: r.n, agents: r.agents, label: current ? `${v.name} (you are here)` : `Go to room: ${v.name}`, hint: `${what} · last here ${ago(now - v.at)}` };
    }).sort((a, b) => Number(b.current) - Number(a.current));
}

function ago(ms: number): string {
    const m = Math.round(ms / 60000);
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}

/**
 * Generate-a-room: which desk opens its shell by itself when a NEW project's room is made, so you arrive at a live
 * prompt in the project folder instead of idle cards. Only a shell, never an agent (agents still need your click).
 */
export function readyDeskIds(stations: ReadonlyArray<{ id: string }>): string[] { return stations.slice(0, 1).map(s => s.id); }
