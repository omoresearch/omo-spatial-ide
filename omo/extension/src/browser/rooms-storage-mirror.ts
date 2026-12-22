/* rooms-persist (frontend, no Theia imports: unit-tested in extension/test/rooms-persist.test.cjs). */
import { OmoRoomsPersistService, RoomsChange, RoomsSnapshot, mergeOnStart, tracksKey } from '../common/rooms-persist-protocol';

/** How long start-up waits for the rooms file before it opens with window storage alone. */
export const LOAD_TIMEOUT_MS = 4000;
const FLUSH_MS = 250;

export interface RoomsMirrorStatus { state: string; restored: number; uploaded: number; file?: string; readOnly: boolean; pending: number; lastSave?: { ok: boolean; error?: string } }

/**
 * rooms-persist (frontend): fills window storage from the rooms file before the world opens, then mirrors every
 * write/remove of a tracked key back to the file. `localStorage.clear()` is deliberately NOT mirrored: clearing the
 * window profile must never wipe the rooms on disk. Status is on `window.__omoRooms` for tests.
 */
export class RoomsStorageMirror {
    private pending: RoomsChange = { set: {}, remove: [] };
    private timer: ReturnType<typeof setTimeout> | undefined;
    private flushing: Promise<void> = Promise.resolve();
    readonly status: RoomsMirrorStatus = { state: 'starting', restored: 0, uploaded: 0, readOnly: false, pending: 0 };

    constructor(private readonly service: Pick<OmoRoomsPersistService, 'load' | 'save'>, private readonly storage: Storage | undefined) {}

    private localEntries(): Record<string, string> {
        const out: Record<string, string> = {}; const s = this.storage; if (!s) return out;
        for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k && tracksKey(k)) { const v = s.getItem(k); if (v !== null) out[k] = v; } }
        return out;
    }

    /** Restore, migrate, then start mirroring. Never throws: a broken file or backend leaves the app on window storage. */
    async start(timeoutMs = LOAD_TIMEOUT_MS): Promise<void> {
        let snap: RoomsSnapshot | undefined;
        try { snap = await Promise.race([this.service.load(), new Promise<undefined>(r => setTimeout(() => r(undefined), timeoutMs))]); }
        catch (e) { this.status.state = 'unavailable'; console.warn('[omo] rooms file unavailable; using window storage only', e); }
        if (!snap && this.status.state === 'starting') this.status.state = 'timeout';
        if (snap) {
            this.status.state = snap.state; this.status.file = snap.file; this.status.readOnly = snap.readOnly;
            const { restore, upload } = mergeOnStart(this.localEntries(), snap.entries);
            for (const [k, v] of Object.entries(restore)) { try { this.storage?.setItem(k, v); this.status.restored++; } catch { /* quota: stays on disk */ } }
            if (!snap.readOnly && Object.keys(upload).length) { this.status.uploaded = Object.keys(upload).length; this.queue({ set: upload }); }
        }
        this.hook();
    }

    private hook(): void {
        const s = this.storage; if (!s || (s as unknown as { __omoRoomsHooked?: boolean }).__omoRoomsHooked) return;
        const proto = Object.getPrototypeOf(s) as Storage, mirror = this;
        const setItem = proto.setItem, removeItem = proto.removeItem;
        proto.setItem = function (this: Storage, key: string, value: string): void {
            setItem.call(this, key, value);
            if (this === s && tracksKey(String(key))) mirror.queue({ set: { [String(key)]: String(value) } });
        };
        proto.removeItem = function (this: Storage, key: string): void {
            removeItem.call(this, key);
            if (this === s && tracksKey(String(key))) mirror.queue({ remove: [String(key)] });
        };
        Object.defineProperty(s, '__omoRoomsHooked', { value: true, enumerable: false });
        (globalThis as { addEventListener?: (t: string, f: () => void) => void }).addEventListener?.('pagehide', () => { void this.flush(); });
    }

    queue(change: RoomsChange): void {
        if (this.status.readOnly) return;
        for (const [k, v] of Object.entries(change.set ?? {})) { this.pending.set![k] = v; this.pending.remove = this.pending.remove!.filter(r => r !== k); }
        for (const k of change.remove ?? []) { delete this.pending.set![k]; if (!this.pending.remove!.includes(k)) this.pending.remove!.push(k); }
        this.status.pending = Object.keys(this.pending.set!).length + this.pending.remove!.length;
        if (!this.timer) this.timer = setTimeout(() => { void this.flush(); }, FLUSH_MS);
    }

    /** Send what is pending. Resolves when the backend has written the file. */
    flush(): Promise<void> {
        if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
        const change = this.pending; this.pending = { set: {}, remove: [] }; this.status.pending = 0;
        if (!Object.keys(change.set!).length && !change.remove!.length) return this.flushing;
        this.flushing = this.flushing.then(async () => {
            try { const r = await this.service.save(change); this.status.lastSave = { ok: r.ok, error: r.error }; }
            catch (e) { this.status.lastSave = { ok: false, error: String(e) }; this.queue(change); /* backend gone (quit): retry on the next write */ }
        });
        return this.flushing;
    }
}

