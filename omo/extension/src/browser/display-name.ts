/**
 * r3 quit reason 4 (persona B): a page reload reset "Your name" to Builder, so "Rooms you joined before" rejoined
 * as Builder (Mate-B2 left / Builder joined) and a host whose teammate was already Builder got "Name already used".
 * The last name you used is kept on this device (overall and per room), and every name field and rejoin starts from it.
 * Only a display name is stored; never a token, code or server secret.
 */
export const DISPLAY_NAME_KEY = 'omo.displayName';
export const ROOM_NAMES_KEY = 'omo.roomNames';
export const DEFAULT_DISPLAY_NAME = 'Builder';
const MAX = 32, MAX_ROOMS = 40;

interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }
function store(): Store | undefined { try { return typeof localStorage !== 'undefined' ? localStorage : undefined; } catch { return undefined; } }
const clean = (name: unknown): string => typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX) : '';
const roomKey = (server: string, roomId: string): string => `${server.trim().toLowerCase()}|${roomId.trim().toLowerCase()}`;

function rooms(s: Store): Record<string, string> {
    try { const v = JSON.parse(s.getItem(ROOM_NAMES_KEY) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}

/** The name to show in a name field: the last one used on this device, else Builder. */
export function readDisplayName(): string { const s = store(); return (s && clean(s.getItem(DISPLAY_NAME_KEY))) || DEFAULT_DISPLAY_NAME; }

/** The name last used in this room on this device (for rejoin), else the device name. */
export function nameForRoom(server: string | undefined, roomId: string | undefined): string {
    const s = store(); if (!s || !server || !roomId) return readDisplayName();
    return clean(rooms(s)[roomKey(server, roomId)]) || readDisplayName();
}

/** Remember the name you joined with (and for which room). Empty names are ignored. */
export function rememberDisplayName(name: string, server?: string, roomId?: string): void {
    const s = store(), n = clean(name); if (!s || !n) return;
    try {
        s.setItem(DISPLAY_NAME_KEY, n);
        if (server && roomId) {
            const all = rooms(s); delete all[roomKey(server, roomId)]; all[roomKey(server, roomId)] = n;
            const keys = Object.keys(all); for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ROOMS))) delete all[k];
            s.setItem(ROOM_NAMES_KEY, JSON.stringify(all));
        }
    } catch { /* storage full or blocked: this session only */ }
}
