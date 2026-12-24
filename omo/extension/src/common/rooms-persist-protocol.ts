/**
 * rooms-persist (Kaviru's go "1 yes", 22 Dec 2026): the room list, room layouts and per-room desk/agent pointers
 * are kept in a normal app data file on disk, not only in the window's browser storage.
 *
 * The app keeps reading and writing window storage exactly as before (many modules read it synchronously). The
 * frontend mirrors every write of a tracked key to the backend, which saves one versioned JSON file with crash-safe
 * writes (temp file + fsync + rename, previous good copy kept as `.bak`). On start the frontend fills any tracked key
 * missing from window storage from the file, so a wiped/new window profile gets its rooms back, and keys that only
 * exist in window storage (an upgrade from an older build) are written to the file (migration, nothing lost).
 *
 * Pure logic only (no Node or Theia imports): unit-tested in extension/test/rooms-persist.test.cjs.
 */
export const OMO_ROOMS_PERSIST_PATH = '/services/omo-rooms-persist';
export const OmoRoomsPersistService = Symbol('OmoRoomsPersistService');
export const ROOMS_FILE = 'omo-rooms.json';
export const ROOMS_FORMAT = 'omo-rooms';
/** Current file format. Older versions are migrated by `parseRoomsFile`; newer ones are left untouched (read-only). */
export const ROOMS_VERSION = 1;
/** Limits that keep one bad value from filling the disk. */
export const ROOMS_MAX_VALUE_BYTES = 4 * 1024 * 1024;
export const ROOMS_MAX_FILE_BYTES = 32 * 1024 * 1024;
export const ROOMS_MAX_KEY_LENGTH = 8192;
export const ROOMS_MAX_KEYS = 5000;
/** Window-storage journal of tracked keys changed here and not yet on disk (survives a quit; wiped with the profile). */
export const ROOMS_DIRTY_KEY = 'omo.rooms.dirty.v1';
/** TEST-ONLY opt-out for this window profile ('1'): no restore, no writes (changes are still journaled). Legacy shared-server tests use it. */
export const ROOMS_PERSIST_PREF = 'omo.test.roomsPersistOff';

/**
 * Window-storage keys that hold rooms and their layouts, and what each room's desks are attached to.
 * look7: the few choices a person would notice losing are kept too (window storage belongs to the port, so one crash that
 * moved the port reset them). Quality, voice and typed drafts are still NOT persisted here.
 */
export const TRACKED_PREFIXES: readonly string[] = [
    'omo.rooms.v1',              // the rooms list (every project room this device visited)
    'omo.world.v2:',             // a room's world/layout (per project)
    'omo.room.v1:',              // the older v1 room (per project, migrated into v2 on use)
    'omo.runtime.v1:',           // desk -> tmux workspace/tab pointer (so desks re-attach to running work)
    'omo.station-setup.v1:',     // per-desk setup
    'omo.station-recipes.v1:',   // per-desk recipes
    'omo.station-locks.v1:',     // per-desk locks
    'omo.station-links.v1:',     // desk links
    'omo.agent-task-run.v1:',    // running agent task (loop) pointers
    'omo.agent-task-handoff.v1:',
    'omo.webwall.v1:',           // a room's web wall
    'omo.pins.v1:',              // pins in a room
    'omo.return.v1:',            // where you were standing in a room
    'omo.home.last',             // the last project opened
    'omo.loops.ack.v1',          // open loops v1: done-check acknowledgements (loop id -> when)
    'omo.worldLook', 'omo.displayName', 'omo.seated', 'omo.coach.v1', 'omo.walkTipSeen', 'omo.admin.agent.v1' // look7: choices
];

export function tracksKey(key: unknown): key is string {
    return typeof key === 'string' && key.length > 0 && key.length <= ROOMS_MAX_KEY_LENGTH
        && TRACKED_PREFIXES.some(p => p.endsWith(':') ? key.startsWith(p) && key.length > p.length : key === p);
}

export interface RoomsFileV1 { format: typeof ROOMS_FORMAT; version: 1; savedAt: number; entries: Record<string, string> }
export type RoomsFile = RoomsFileV1;

/** How the backend loaded the file (shown to tests and logs; never contains values). */
export type RoomsLoadState = 'new' | 'ok' | 'migrated' | 'recovered-backup' | 'corrupt-reset' | 'newer-read-only' | 'io-error-read-only' | 'unavailable' | 'disabled';

export interface RoomsSnapshot { state: RoomsLoadState; version: number; file?: string; entries: Record<string, string>; readOnly: boolean }
export interface RoomsChange { set?: Record<string, string>; remove?: string[] }
export interface RoomsSaveResult { ok: boolean; state: RoomsLoadState; count: number; error?: string; dropped?: string[] }

export interface OmoRoomsPersistService {
    load(): Promise<RoomsSnapshot>;
    save(change: RoomsChange): Promise<RoomsSaveResult>;
}

export function emptyRoomsFile(now = 0): RoomsFile { return { format: ROOMS_FORMAT, version: ROOMS_VERSION, savedAt: now, entries: {} }; }

function byteLength(s: string): number { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); n += c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c < 0xdc00) ? (i++, 4) : 3; } return n; }

/** Keep only tracked keys with string values within the limits. */
export function cleanEntries(raw: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (tracksKey(k) && typeof v === 'string' && byteLength(v) <= ROOMS_MAX_VALUE_BYTES) out[k] = v;
    }
    return out;
}

export type ParseResult =
    | { ok: true; file: RoomsFile; migratedFrom?: number }
    | { ok: false; reason: 'corrupt' | 'newer'; version?: number };

/**
 * Validate and migrate a parsed file to the current version.
 * - version 0 (a bare `{ key: value }` object, the pre-format shape) migrates to v1;
 * - version 1 is current;
 * - a newer version is reported as `newer` so the caller keeps it untouched (a downgrade must not wipe it).
 */
export function parseRoomsFile(raw: unknown): ParseResult {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'corrupt' };
    const r = raw as Partial<RoomsFile> & Record<string, unknown>;
    if (r.format === undefined && r.version === undefined) {
        const entries = cleanEntries(r);
        return Object.keys(entries).length || !Object.keys(r).length ? { ok: true, file: { ...emptyRoomsFile(), entries }, migratedFrom: 0 } : { ok: false, reason: 'corrupt' };
    }
    if (r.format !== ROOMS_FORMAT || typeof r.version !== 'number' || !Number.isInteger(r.version) || r.version < 1) return { ok: false, reason: 'corrupt' };
    if (r.version > ROOMS_VERSION) return { ok: false, reason: 'newer', version: r.version };
    if (!r.entries || typeof r.entries !== 'object' || Array.isArray(r.entries)) return { ok: false, reason: 'corrupt' };
    return { ok: true, file: { format: ROOMS_FORMAT, version: ROOMS_VERSION, savedAt: typeof r.savedAt === 'number' ? r.savedAt : 0, entries: cleanEntries(r.entries) } };
}

/**
 * Apply one change set; untracked keys and oversized values are ignored. Removes and updates to existing keys always
 * apply; NEW keys past `maxKeys` are dropped (returned) so the cap never blocks other saves. Returns the change count.
 */
export function applyRoomsChange(entries: Record<string, string>, change: RoomsChange, maxKeys = Infinity, dropped: string[] = []): number {
    let changed = 0;
    for (const k of Array.isArray(change?.remove) ? change.remove : []) {
        if (tracksKey(k) && Object.prototype.hasOwnProperty.call(entries, k)) { delete entries[k]; changed++; }
    }
    let count = Object.keys(entries).length;
    for (const [k, v] of Object.entries(change?.set ?? {})) {
        if (!tracksKey(k) || typeof v !== 'string' || byteLength(v) > ROOMS_MAX_VALUE_BYTES || entries[k] === v) continue;
        const isNew = !Object.prototype.hasOwnProperty.call(entries, k);
        if (isNew && count >= maxKeys) { dropped.push(k); continue; }
        entries[k] = v; changed++; if (isNew) count++;
    }
    return changed;
}

/** The rooms list (`omo.rooms.v1`) from two places: one entry per folder, newest visit wins, newest first, capped. */
export const ROOMS_LIST_KEY = 'omo.rooms.v1';
export function unionRoomLists(a: string | undefined, b: string | undefined, cap = 24): string | undefined {
    const rows = (v: string | undefined): Array<{ path: string; at: number }> => { try { const x = JSON.parse(v ?? '[]'); return Array.isArray(x) ? x.filter(r => r && typeof r.path === 'string' && typeof r.at === 'number') : []; } catch { return []; } };
    const ra = rows(a), rb = rows(b);
    if (!ra.length && !rb.length) return a ?? b;
    const by = new Map<string, { path: string; at: number }>();
    for (const r of [...ra, ...rb]) { const o = by.get(r.path); if (!o || r.at > o.at) by.set(r.path, r); }
    return JSON.stringify([...by.values()].sort((x, y) => y.at - x.at).slice(0, cap));
}

/**
 * look7 K101: true when the file holds a later revision of this world than the window copy. The browser writes window
 * storage to disk late, so after a hard kill it can come back with an old world that is still marked "not saved".
 */
export function fileWorldIsNewer(key: string, disk: string | undefined, local: string | null | undefined): boolean {
    if (!key.startsWith('omo.world.v2:') || !disk || !local) return false;
    const revision = (text: string): number => { try { const v = (JSON.parse(text) as { revision?: unknown } | null)?.revision; return typeof v === 'number' && Number.isInteger(v) ? v : -1; } catch { return -1; } };
    const mine = revision(local); return mine >= 0 && revision(disk) > mine;
}

/**
 * Start-up merge between window storage and the file.
 * - `dirty` keys (changed in this window profile and not yet confirmed on disk, e.g. a quit inside the flush delay)
 *   are authoritative locally: their current value is uploaded, or removed from the file when absent locally.
 *   Exception (look7): a world with a later revision in the file wins, see `fileWorldIsNewer`.
 * - Every other tracked key on disk is restored when window storage lacks it (wiped profile, new window) or
 *   differs (another window/profile saved a newer value since: each local write is journaled, so a clean key that
 *   differs is older than the file).
 * - Keys only in window storage go to the file (migration from builds that kept rooms only in window storage).
 * - The rooms list is the union of both sides, so no merge can drop a room.
 */
export function mergeOnStart(local: Record<string, string>, disk: Record<string, string>, dirty: readonly string[] = []): { restore: Record<string, string>; upload: Record<string, string>; remove: string[] } {
    const restore: Record<string, string> = {}, upload: Record<string, string> = {}, remove: string[] = [];
    const isDirty = new Set(dirty.filter(k => tracksKey(k) && !fileWorldIsNewer(k, disk[k], local[k])));
    const has = (o: Record<string, string>, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
    for (const k of isDirty) { if (k === ROOMS_LIST_KEY) continue; if (has(local, k)) { if (disk[k] !== local[k]) upload[k] = local[k]; } else if (has(disk, k)) remove.push(k); }
    for (const [k, v] of Object.entries(disk)) if (tracksKey(k) && k !== ROOMS_LIST_KEY && !isDirty.has(k) && local[k] !== v) restore[k] = v;
    for (const [k, v] of Object.entries(local)) if (tracksKey(k) && k !== ROOMS_LIST_KEY && !isDirty.has(k) && !has(disk, k)) upload[k] = v;
    // the rooms list is never shrunk by a merge: both sides' rooms are kept (newest visit wins)
    const list = has(local, ROOMS_LIST_KEY) || has(disk, ROOMS_LIST_KEY) ? unionRoomLists(local[ROOMS_LIST_KEY], disk[ROOMS_LIST_KEY]) : undefined;
    if (list !== undefined) { if (list !== local[ROOMS_LIST_KEY]) restore[ROOMS_LIST_KEY] = list; if (list !== disk[ROOMS_LIST_KEY]) upload[ROOMS_LIST_KEY] = list; }
    return { restore, upload, remove };
}
