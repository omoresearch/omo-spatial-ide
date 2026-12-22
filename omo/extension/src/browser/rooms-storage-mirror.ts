/* rooms-persist (frontend, no Theia imports: unit-tested in extension/test/rooms-persist.test.cjs). */
import { OmoRoomsPersistService, ROOMS_DIRTY_KEY, ROOMS_PERSIST_PREF, RoomsSnapshot, mergeOnStart, tracksKey } from '../common/rooms-persist-protocol';

/** How long start-up waits for the rooms file before it opens with window storage alone (a late reply still merges). */
export const LOAD_TIMEOUT_MS = 1500;
/** Write delay for layout/pointer changes; the "where you were" record (rewritten every few seconds) waits longer. */
export const FLUSH_MS = 1000;
export const SLOW_FLUSH_MS = 30_000;
const SLOW_PREFIXES = ['omo.return.v1:'];
const RETRY_MAX_MS = 60_000;

export interface RoomsMirrorStatus { state: string; restored: number; uploaded: number; removed: number; file?: string; readOnly: boolean; pending: number; lastSave?: { ok: boolean; error?: string }; late?: boolean }

type RawStorage = { setItem: (this: Storage, k: string, v: string) => void; removeItem: (this: Storage, k: string) => void };

/**
 * rooms-persist (frontend): fills window storage from the rooms file before the world opens, then mirrors every
 * write/remove of a tracked key back to the file.
 * - Values are read from window storage at flush time, so the newest value always wins (also across windows).
 * - Changed keys are journaled in window storage (`omo.rooms.dirty.v1`) until the file has them, so a quit inside the
 *   flush delay, a failed save, or a remove is not undone by the next start.
 * - `localStorage.clear()` is deliberately NOT mirrored: clearing the window profile must never wipe the rooms on disk.
 * Status is on `window.__omoRooms` for tests.
 */
export class RoomsStorageMirror {
    private pending = new Set<string>();
    private timer: ReturnType<typeof setTimeout> | undefined;
    private timerAt = 0;
    private flushing: Promise<void> = Promise.resolve();
    private started = false;
    private retryMs = FLUSH_MS;
    private raw?: RawStorage;
    readonly status: RoomsMirrorStatus = { state: 'starting', restored: 0, uploaded: 0, removed: 0, readOnly: false, pending: 0 };

    constructor(private readonly service: Pick<OmoRoomsPersistService, 'load' | 'save'>, private readonly storage: Storage | undefined) {}

    private get(k: string): string | null { try { return this.storage?.getItem(k) ?? null; } catch { return null; } }
    private rawSet(k: string, v: string): void { if (this.storage && this.raw) this.raw.setItem.call(this.storage, k, v); }
    private rawRemove(k: string): void { if (this.storage && this.raw) this.raw.removeItem.call(this.storage, k); }
    private localEntries(): Record<string, string> {
        const out: Record<string, string> = {}; const s = this.storage; if (!s) return out;
        try { for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k && tracksKey(k)) { const v = s.getItem(k); if (v !== null) out[k] = v; } } } catch { /* unavailable */ }
        return out;
    }
    private dirty(): string[] { try { const v = JSON.parse(this.get(ROOMS_DIRTY_KEY) ?? '[]'); return Array.isArray(v) ? v.filter(tracksKey) : []; } catch { return []; } }
    private setDirty(keys: Iterable<string>): void {
        const list = [...new Set(keys)];
        try { if (list.length) this.rawSet(ROOMS_DIRTY_KEY, JSON.stringify(list)); else this.rawRemove(ROOMS_DIRTY_KEY); } catch { /* journal is best effort */ }
    }

    /** Restore, migrate, then mirror. Never throws: a broken file or backend leaves the app on window storage. */
    async start(timeoutMs = LOAD_TIMEOUT_MS): Promise<void> {
        if (this.get(ROOMS_PERSIST_PREF) === 'off') { this.status.state = 'off'; return; }
        this.hook(); // before the wait, so nothing written meanwhile is missed (journaled, flushed after the merge)
        let timer: ReturnType<typeof setTimeout> | undefined;
        const loading = this.service.load();
        let snap: RoomsSnapshot | undefined;
        try { snap = await Promise.race([loading, new Promise<undefined>(r => { timer = setTimeout(() => r(undefined), timeoutMs); })]); }
        catch (e) { this.status.state = 'unavailable'; console.warn('[omo] rooms file unavailable; using window storage only', e); }
        finally { if (timer) clearTimeout(timer); }
        if (snap) this.merge(snap, false);
        else if (this.status.state === 'starting') {
            this.status.state = 'timeout';
            void loading.then(late => { this.status.late = true; this.merge(late, true); }, () => undefined);
        }
        this.started = true;
        if (this.pending.size) this.schedule(FLUSH_MS);
    }

    private merge(snap: RoomsSnapshot, late: boolean): void {
        this.status.state = snap.state; this.status.file = snap.file; this.status.readOnly = snap.readOnly;
        const dirty = [...new Set([...this.dirty(), ...this.pending])];
        const { restore, upload, remove } = mergeOnStart(this.localEntries(), snap.entries, dirty);
        for (const [k, v] of Object.entries(restore)) {
            if (late && this.get(k) !== null) continue; // the app already runs on its own value: a late reply only fills gaps
            try { this.rawSet(k, v); this.status.restored++; } catch { /* quota: stays on disk */ }
        }
        if (snap.readOnly) return;
        for (const k of [...Object.keys(upload), ...remove]) this.pending.add(k);
        this.status.uploaded = Object.keys(upload).length; this.status.removed = remove.length;
        this.setDirty([...dirty, ...this.pending]);
        this.status.pending = this.pending.size;
        if (late && this.pending.size) this.schedule(FLUSH_MS);
    }

    private hook(): void {
        const s = this.storage; if (!s) return;
        type Proto = Storage & { __omoRoomsRaw?: RawStorage; __omoRoomsMirrors?: Map<Storage, RoomsStorageMirror> };
        const proto = Object.getPrototypeOf(s) as Proto;
        if (!proto.__omoRoomsRaw) {
            const raw: RawStorage = { setItem: proto.setItem, removeItem: proto.removeItem };
            const mirrors = new Map<Storage, RoomsStorageMirror>();
            Object.defineProperty(proto, '__omoRoomsRaw', { value: raw, enumerable: false });
            Object.defineProperty(proto, '__omoRoomsMirrors', { value: mirrors, enumerable: false });
            proto.setItem = function (this: Storage, key: string, value: string): void { raw.setItem.call(this, key, value); mirrors.get(this)?.touch(String(key)); };
            proto.removeItem = function (this: Storage, key: string): void { raw.removeItem.call(this, key); mirrors.get(this)?.touch(String(key)); };
        }
        this.raw = proto.__omoRoomsRaw;
        proto.__omoRoomsMirrors!.set(s, this);
        (globalThis as { addEventListener?: (t: string, f: () => void) => void }).addEventListener?.('pagehide', () => { void this.flush(); });
    }

    /** A tracked key changed in window storage: journal it and schedule a write. */
    touch(key: string): void {
        if (!tracksKey(key) || this.status.readOnly) return;
        if (!this.pending.has(key)) { this.pending.add(key); const d = this.dirty(); if (!d.includes(key)) this.setDirty([...d, key]); }
        this.status.pending = this.pending.size;
        if (this.started) this.schedule([...this.pending].every(k => SLOW_PREFIXES.some(p => k.startsWith(p))) ? SLOW_FLUSH_MS : FLUSH_MS);
    }

    private schedule(ms: number): void {
        const at = Date.now() + ms;
        if (this.timer && this.timerAt <= at) return;
        if (this.timer) clearTimeout(this.timer);
        this.timerAt = at; this.timer = setTimeout(() => { this.timer = undefined; void this.flush(); }, ms);
    }

    /** Send what is pending (values read now). Resolves when the backend has written the file. */
    flush(): Promise<void> {
        if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
        if (!this.started || this.status.readOnly || !this.pending.size) return this.flushing;
        const keys = [...this.pending]; this.pending.clear(); this.status.pending = 0;
        this.flushing = this.flushing.then(async () => {
            const set: Record<string, string> = {}, remove: string[] = [];
            for (const k of keys) { const v = this.get(k); if (v === null) remove.push(k); else set[k] = v; }
            let ok = false;
            try { const r = await this.service.save({ set, remove }); ok = r.ok; this.status.lastSave = { ok: r.ok, error: r.error }; if (r.error === 'read-only') this.status.readOnly = true; }
            catch (e) { this.status.lastSave = { ok: false, error: String(e) }; }
            if (ok) {
                this.retryMs = FLUSH_MS;
                this.setDirty(this.dirty().filter(k => !keys.includes(k) || this.pending.has(k)));
            } else if (!this.status.readOnly) {
                for (const k of keys) this.pending.add(k); // still journaled; retried with backoff
                this.status.pending = this.pending.size;
                this.schedule(this.retryMs); this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS);
            }
        });
        return this.flushing;
    }
}
