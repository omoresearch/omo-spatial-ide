/* rooms-persist (frontend, no Theia imports: unit-tested in extension/test/rooms-persist.test.cjs). */
import { OmoRoomsPersistService, ROOMS_DIRTY_KEY, ROOMS_LIST_KEY, ROOMS_PERSIST_PREF, RoomsSnapshot, fileWorldIsNewer, mergeOnStart, tracksKey, unionRoomLists } from '../common/rooms-persist-protocol';

/** How long start-up waits for the rooms file before it opens with window storage alone (a late reply still merges). */
export const LOAD_TIMEOUT_MS = 1500;
/** A wiped/new window profile has nothing to run on, so it waits much longer for the file. */
export const EMPTY_PROFILE_TIMEOUT_MS = 30_000;
/** Write delay for layout/pointer changes; the "where you were" record (rewritten every few seconds) waits longer. */
export const FLUSH_MS = 1000;
export const SLOW_FLUSH_MS = 30_000;
const SLOW_PREFIXES = ['omo.return.v1:'];
const RETRY_MAX_MS = 60_000;

export interface RoomsMirrorStatus {
    state: string; restored: number; uploaded: number; removed: number; file?: string; readOnly: boolean; pending: number;
    merged: boolean; lastSave?: { ok: boolean; error?: string; dropped?: number }; late?: boolean; reloadSuggested?: boolean;
}

type RawStorage = { setItem: (this: Storage, k: string, v: string) => void; removeItem: (this: Storage, k: string) => void };

/**
 * rooms-persist (frontend): fills window storage from the rooms file before the world opens, then mirrors every
 * write/remove of a tracked key back to the file.
 * - Nothing is written to the file before the file's own contents were merged (a slow or failed load can never let
 *   this window's fresh defaults overwrite saved rooms). A load that fails is retried with backoff.
 * - Values are read from window storage at flush time, so the newest value always wins (also across windows).
 * - Changed keys are journaled in window storage (`omo.rooms.dirty.v1`) until the file has them, so a quit inside the
 *   flush delay, a failed or read-only save, or a remove is not undone by the next start.
 * - The rooms list is merged as a union: no merge drops a room.
 * - `localStorage.clear()` is deliberately NOT mirrored: clearing the window profile must never wipe the rooms on disk.
 * Status is on `window.__omoRooms` for tests.
 */
export class RoomsStorageMirror {
    private pending = new Set<string>();
    private sessionWrites = new Set<string>(); // keys written by this window before the file was merged
    private timer: ReturnType<typeof setTimeout> | undefined;
    private timerAt = 0;
    private flushing: Promise<void> = Promise.resolve();
    private off = false;
    private disposed = false;
    private frozen = false;
    private restoredKeys = new Set<string>(); // frozen: writes to these come from views still holding old defaults
    /** Called once when a late reply restored values into window storage (the app reloads the window). */
    onLateRestore?: () => void;
    private retryMs = FLUSH_MS;
    private loadRetryMs = 2000;
    private startLocal: Record<string, string> = {};
    private startDirty: string[] = [];
    private raw?: RawStorage;
    readonly status: RoomsMirrorStatus = { state: 'starting', restored: 0, uploaded: 0, removed: 0, readOnly: false, pending: 0, merged: false };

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
    async start(timeoutMs = LOAD_TIMEOUT_MS, emptyTimeoutMs = EMPTY_PROFILE_TIMEOUT_MS): Promise<void> {
        this.startLocal = this.localEntries(); this.startDirty = this.dirty();
        this.hook(); // before the wait: every change is journaled, and written only after the merge
        if (this.get(ROOMS_PERSIST_PREF) === '1') { this.off = true; this.status.state = 'off'; return; } // test-only
        const wait = Object.keys(this.startLocal).length ? timeoutMs : emptyTimeoutMs;
        await this.tryLoad(wait);
    }

    private async tryLoad(waitMs: number): Promise<void> {
        let timer: ReturnType<typeof setTimeout> | undefined, failed = false;
        const loading = this.service.load();
        let snap: RoomsSnapshot | undefined;
        try { snap = await Promise.race([loading, new Promise<undefined>(r => { timer = setTimeout(() => r(undefined), waitMs); })]); }
        catch (e) { failed = true; this.status.state = 'unavailable'; console.warn('[omo] rooms file unavailable; using window storage only', e); }
        finally { if (timer) clearTimeout(timer); }
        if (snap) { this.merge(snap, false); return; }
        if (this.disposed) return;
        if (failed) { const ms = this.loadRetryMs; this.loadRetryMs = Math.min(ms * 2, RETRY_MAX_MS); setTimeout(() => { void this.tryLoad(waitMs); }, ms); return; }
        this.status.state = 'timeout';
        void loading.then(late => { this.status.late = true; this.merge(late, true); }, () => { this.status.state = 'unavailable'; if (!this.disposed) setTimeout(() => { void this.tryLoad(waitMs); }, this.loadRetryMs); });
    }

    /** Stop retries and timers (tests; the app keeps one mirror for its lifetime). */
    dispose(): void { this.disposed = true; if (this.timer) clearTimeout(this.timer); this.timer = undefined; }

    /** look7: the world that lost a merge stays readable under its own key (one per project). */
    private keepCopy(key: string, value: string): void {
        if (!key.startsWith('omo.world.v2:')) return;
        try { this.rawSet(key.replace('omo.world.v2:', 'omo.world.kept.v1:'), value); } catch { /* storage full: best effort */ }
    }
    private dropCopy(key: string): void { if (key.startsWith('omo.world.v2:')) try { this.rawRemove(key.replace('omo.world.v2:', 'omo.world.kept.v1:')); } catch { /* best effort */ } }
    private merge(snap: RoomsSnapshot, late: boolean): void {
        if (this.status.merged || this.disposed) return;
        this.status.state = snap.state; this.status.file = snap.file; this.status.readOnly = snap.readOnly;
        const disk = snap.entries;
        // 1. the normal start-up merge, on what window storage held when this window started
        const { restore, upload, remove } = mergeOnStart(this.startLocal, disk, this.startDirty);
        // 2. keys this window wrote before the merge: the saved file wins (they are fresh defaults written while the
        //    file was still loading); the rooms list keeps both sides; keys the file lacks are uploaded
        //    except for keys journaled at start (changed here and never saved): their current local value is newer
        const ownedAtStart = (k: string): boolean => (k in this.startLocal && this.startLocal[k] === disk[k]) || this.startDirty.includes(k) && !fileWorldIsNewer(k, disk[k], this.startLocal[k]); // look7: changes made on a stale start copy are a side branch: the file wins and the branch is kept
        // // changed here last session and never saved
        for (const k of this.sessionWrites) {
            delete restore[k]; delete upload[k];
            const now = this.get(k), has = Object.prototype.hasOwnProperty.call(disk, k);
            if (k === ROOMS_LIST_KEY) { const u = unionRoomLists(now ?? undefined, disk[k]); if (u !== undefined) { if (u !== now) restore[k] = u; if (u !== disk[k]) upload[k] = u; } }
            else if (ownedAtStart(k)) { if (now === null) { if (has) remove.push(k); } else if (now !== disk[k]) upload[k] = now; }
            else if (has && now !== disk[k]) restore[k] = disk[k];
            else if (!has && now !== null) upload[k] = now;
        }
        for (const [k, v] of Object.entries(restore)) {
            const now = this.get(k);
            if (now === v) continue;
            const otherWindow = now !== this.startLocal[k] && !this.sessionWrites.has(k); // a window that had already read the file
            if (now !== null && k in this.startLocal && (otherWindow || snap.state === 'recovered-backup') && fileWorldIsNewer(k, now, v)) { this.keepCopy(k, v); delete restore[k]; upload[k] = now; continue; }
            const put = (): boolean => { try { this.rawSet(k, v); return true; } catch { return false; } };
            if (!put()) { const copy = this.get(k.replace('omo.world.v2:', 'omo.world.kept.v1:')); this.dropCopy(k); if (!put()) { if (copy !== null) this.keepCopy(k, copy); continue; } /* storage full: stays on disk */ }
            this.status.restored++; if (late) this.status.reloadSuggested = true;
            if (now !== null) this.keepCopy(k, now); // after the restore, so the copy never takes its space
        }
        // a late restore changed what the open views hold in memory: stop writing (their next save would carry the
        // old defaults over the restored rooms) and let the app reload once so every view reads the restored values
        if (this.status.reloadSuggested) {
            this.status.merged = true; this.frozen = true;
            for (const k of Object.keys(restore)) this.restoredKeys.add(k);
            this.setDirty(this.dirty().filter(k => !this.restoredKeys.has(k))); // restored keys now match the file
            this.sessionWrites.clear();
            this.onLateRestore?.(); return;
        }
        for (const [k, v] of Object.entries(upload)) if (disk[k] !== undefined && disk[k] !== v && !fileWorldIsNewer(k, v, disk[k])) this.keepCopy(k, disk[k]); // same number, other world
        this.status.merged = true;
        const keys = [...Object.keys(upload), ...remove];
        this.status.uploaded = Object.keys(upload).length; this.status.removed = remove.length;
        // the journal keeps what the file still lacks; restored keys now match the file
        const journal = new Set([...this.dirty(), ...keys]);
        for (const k of Object.keys(restore)) if (!keys.includes(k)) journal.delete(k);
        this.setDirty(journal);
        this.sessionWrites.clear();
        if (snap.readOnly) return;
        for (const k of keys) this.pending.add(k);
        this.status.pending = this.pending.size;
        if (this.pending.size) this.schedule(FLUSH_MS);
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

    /** A tracked key changed in window storage: journal it (always, even read-only/off) and schedule a write. */
    touch(key: string): void {
        if (!tracksKey(key)) return;
        if (this.frozen && this.restoredKeys.has(key)) return; // never journal a stale view's re-save over a restored value
        const d = this.dirty(); if (!d.includes(key)) this.setDirty([...d, key]);
        if (this.off) return;
        if (!this.status.merged) { this.sessionWrites.add(key); return; }
        if (this.status.readOnly) return;
        this.pending.add(key); this.status.pending = this.pending.size;
        this.schedule([...this.pending].every(k => SLOW_PREFIXES.some(p => k.startsWith(p))) ? SLOW_FLUSH_MS : FLUSH_MS);
    }

    private schedule(ms: number): void {
        if (this.disposed) return;
        const at = Date.now() + ms;
        if (this.timer && this.timerAt <= at) return;
        if (this.timer) clearTimeout(this.timer);
        this.timerAt = at; this.timer = setTimeout(() => { this.timer = undefined; void this.flush(); }, ms);
    }

    /** Send what is pending (values read now). Resolves when the backend has written the file. */
    flush(): Promise<void> {
        if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
        if (!this.status.merged || this.off || this.frozen || this.status.readOnly || !this.pending.size) return this.flushing;
        const keys = [...this.pending]; this.pending.clear(); this.status.pending = 0;
        this.flushing = this.flushing.then(async () => {
            const set: Record<string, string> = {}, remove: string[] = [];
            for (const k of keys) { const v = this.get(k); if (v === null) remove.push(k); else set[k] = v; }
            let ok = false, dropped: string[] = [];
            try {
                const r = await this.service.save({ set, remove }); ok = r.ok; dropped = r.dropped ?? [];
                this.status.lastSave = { ok: r.ok, error: r.error, ...(dropped.length ? { dropped: dropped.length } : {}) };
                if (r.error === 'read-only') this.status.readOnly = true;
            } catch (e) { this.status.lastSave = { ok: false, error: String(e) }; }
            if (ok) {
                this.retryMs = FLUSH_MS;
                // clear a key from the shared journal only if window storage still holds what was saved (another
                // window may have written it since) - dropped keys (file full) are not retried
                const saved = (k: string): boolean => dropped.includes(k) || (k in set ? this.get(k) === set[k] : this.get(k) === null);
                this.setDirty(this.dirty().filter(k => !keys.includes(k) || this.pending.has(k) || !saved(k)));
            } else if (!this.status.readOnly) {
                for (const k of keys) this.pending.add(k); // still journaled; retried with backoff
                this.status.pending = this.pending.size;
                this.schedule(this.retryMs); this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS);
            }
        });
        return this.flushing;
    }
}
