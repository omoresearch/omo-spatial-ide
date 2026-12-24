import * as fs from 'fs';
import * as path from 'path';
import {
    OmoRoomsPersistService, ROOMS_FILE, ROOMS_MAX_FILE_BYTES, ROOMS_MAX_KEYS, ROOMS_VERSION, RoomsChange, RoomsFile, RoomsLoadState, RoomsSaveResult, RoomsSnapshot,
    applyRoomsChange, emptyRoomsFile, parseRoomsFile
} from '../common/rooms-persist-protocol';

/** Keep at most this many `.corrupt-*` copies (oldest removed first). */
const MAX_CORRUPT_COPIES = 3;
/** Refresh the `.bak` copy at most this often (the file is rewritten often; the backup only needs to be recent). */
const BACKUP_EVERY_MS = 60_000;
/** look7: worlds as they were before the first overwrite after a start (newest last). */
export const KEPT_WORLDS_FILE = 'omo-rooms-kept.json';
const KEPT_PER_WORLD = 3, KEPT_MS = 30 * 86_400_000, KEPT_MAX_BYTES = 16 * 1024 * 1024; // every copy for 30 days, then the newest 3 per world
interface KeptWorld { key: string; at: number; value: string }

export interface RoomsStoreOptions { now?: () => number; log?: (m: string) => void; disabled?: boolean; ownerOnly?: boolean }

/**
 * rooms-persist: the rooms file in the app data dir (same code path on Mac and Linux).
 * - Writes are serialized and crash-safe: temp file in the same dir, fsync, rename over the file, fsync the dir.
 *   A recent good copy is kept as `<file>.bak`, so a torn disk still has one good copy.
 * - A change is applied to a copy and only becomes current after it is on disk (a failed write changes nothing).
 * - Load falls back: file -> `.bak` -> empty. A file that does not PARSE is moved aside to `<file>.corrupt-<time>`
 *   (kept for recovery, a few at most) and the app keeps opening with what window storage still has. An I/O error
 *   (permissions, busy disk) never moves the file: the session goes read-only instead.
 * - A file written by a NEWER app version is never overwritten (a downgrade must not wipe it): read-only mode.
 * File mode 0600 (and its dir is created 0700): room layouts include project paths.
 */
export class RoomsPersistStore implements OmoRoomsPersistService {
    private data?: RoomsFile;
    private state: RoomsLoadState = 'new';
    private readOnly = false;
    private chain: Promise<unknown> = Promise.resolve();
    private lastBackup = 0;
    private keptSinceLoad = new Set<string>(); // look7
    private backupFrozen = false; // look7: .bak holds a world that could not be kept elsewhere
    private readonly now: () => number;
    private readonly log: (m: string) => void;

    constructor(private readonly dir: () => string, options: RoomsStoreOptions = {}) {
        this.now = options.now ?? Date.now; this.log = options.log ?? (() => undefined);
        if (options.disabled) { this.state = 'disabled'; this.readOnly = true; this.data = emptyRoomsFile(); }
    }

    file(): string {
        const dir = this.dir();
        if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('The rooms file needs an absolute data directory.');
        return path.join(dir, ROOMS_FILE);
    }

    private async readText(file: string): Promise<string> {
        const stat = await fs.promises.stat(file);
        if (stat.size > ROOMS_MAX_FILE_BYTES) throw Object.assign(new Error('too large'), { code: 'EOMOTOOLARGE' });
        return fs.promises.readFile(file, 'utf8');
    }

    private async keepAside(file: string): Promise<void> {
        const aside = `${file}.corrupt-${this.now()}`;
        try { await fs.promises.rename(file, aside); this.log(`rooms file unreadable; moved aside to ${aside}`); } catch { return; }
        try { // keep only the newest few
            const dir = path.dirname(file), base = path.basename(file) + '.corrupt-';
            const old = (await fs.promises.readdir(dir)).filter(f => f.startsWith(base)).sort().slice(0, -MAX_CORRUPT_COPIES);
            for (const f of old) await fs.promises.rm(path.join(dir, f), { force: true });
        } catch { /* best effort */ }
    }

    private async ensure(): Promise<RoomsFile> {
        if (this.data) return this.data;
        let file: string;
        try { file = this.file(); } catch (e) { this.state = 'unavailable'; this.log(String(e)); return emptyRoomsFile(); /* not cached: retried on the next call */ }
        let text: string | undefined, missing = false;
        try { text = await this.readText(file); } catch (e) {
            const code = (e as NodeJS.ErrnoException).code;
            if (code === 'ENOENT') missing = true;
            else if (code !== 'EOMOTOOLARGE') { this.readOnly = true; this.state = 'io-error-read-only'; this.data = emptyRoomsFile(); this.log(`rooms file could not be read (${code}); read-only this session`); return this.data; }
        }
        let bad = text === undefined && !missing; // too large
        if (text !== undefined) {
            let raw: unknown; try { raw = JSON.parse(text); } catch { bad = true; }
            if (!bad) {
                const parsed = parseRoomsFile(raw);
                if (parsed.ok) {
                    this.data = parsed.file; this.state = parsed.migratedFrom !== undefined ? 'migrated' : 'ok';
                    if (parsed.migratedFrom !== undefined) await this.tryWrite(this.data);
                    return this.data;
                }
                if (parsed.reason === 'newer') { this.readOnly = true; this.state = 'newer-read-only'; this.data = emptyRoomsFile(); this.log(`rooms file is version ${parsed.version} (this app knows ${ROOMS_VERSION}); left untouched`); return this.data; }
                bad = true;
            }
        }
        // Missing or unreadable: try the last good copy.
        let fromBackup: RoomsFile | undefined;
        try { const parsed = parseRoomsFile(JSON.parse(await this.readText(`${file}.bak`))); if (parsed.ok) fromBackup = parsed.file; } catch { /* no backup */ }
        if (bad) { await this.keepAside(file); this.lastBackup = this.now(); /* if moving it aside failed, never copy the bad file over .bak */ }
        if (fromBackup) { this.data = fromBackup; this.state = 'recovered-backup'; this.lastBackup = this.now(); await this.tryWrite(this.data); return this.data; }
        this.data = emptyRoomsFile(this.now()); this.state = bad ? 'corrupt-reset' : 'new';
        return this.data;
    }

    private async tryWrite(next: RoomsFile): Promise<void> {
        try { await this.write(next); } catch (e) { this.log(`rooms file write failed: ${e}`); }
    }

    /** Crash-safe write of `next`. Caller holds the chain. Throws on failure (the caller keeps the old data). */
    private async write(next: RoomsFile): Promise<void> {
        if (this.readOnly) return;
        const file = this.file(), dir = path.dirname(file);
        await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
        const body = JSON.stringify({ ...next, savedAt: this.now() }) + '\n';
        if (Buffer.byteLength(body) > ROOMS_MAX_FILE_BYTES) throw new Error('The rooms file would be too large.');
        // The file on disk was written by this store (a bad one was moved aside at load), so a plain copy is a good backup.
        if (!this.backupFrozen && this.now() - this.lastBackup >= BACKUP_EVERY_MS) {
            const bakTemp = `${file}.bak.${process.pid}.tmp`; // copy then rename: a crash mid-copy never tears the backup
            try { await fs.promises.copyFile(file, bakTemp); await fs.promises.chmod(bakTemp, 0o600).catch(() => undefined); await fs.promises.rename(bakTemp, `${file}.bak`); this.lastBackup = this.now(); }
            catch { await fs.promises.rm(bakTemp, { force: true }).catch(() => undefined); /* nothing to keep yet */ }
        }
        const temp = `${file}.${process.pid}.${this.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
        const handle = await fs.promises.open(temp, 'w', 0o600);
        try { await handle.writeFile(body, 'utf8'); await handle.sync(); } catch (e) { await handle.close().catch(() => undefined); await fs.promises.rm(temp, { force: true }); throw e; }
        await handle.close();
        try { await fs.promises.rename(temp, file); } catch (e) { await fs.promises.rm(temp, { force: true }); throw e; }
        await fs.promises.chmod(file, 0o600).catch(() => undefined);
        try { const d = await fs.promises.open(dir, 'r'); try { await d.sync(); } finally { await d.close(); } } catch { /* some platforms cannot fsync a dir */ }
    }

    /**
     * look7: a stale window copy can carry a higher number than the saved world (a hard kill, a slow load, full window
     * storage), and then replaces it. The saved world is copied to a side file before its first overwrite after each load.
     */
    private async keepWorlds(before: Record<string, string>, after: Record<string, string>): Promise<boolean> {
        const lost = Object.keys(before).filter(k => k.startsWith('omo.world.v2:') && before[k] !== after[k] && !this.keptSinceLoad.has(k));
        if (!lost.length) return true;
        let file = path.join(path.dirname(this.file()), KEPT_WORLDS_FILE); const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
        try {
            let list: KeptWorld[] = [];
            try { const raw = JSON.parse(await this.readText(file)) as { worlds?: unknown }; if (Array.isArray(raw?.worlds)) list = (raw.worlds as KeptWorld[]).filter(w => typeof w?.key === 'string' && typeof w.value === 'string'); } catch (e) { const code = (e as NodeJS.ErrnoException).code; if (code && code !== 'ENOENT') file = file.replace(/\.json$/, `-${this.now()}.json`); /* cannot be read now: never replace it */ }
            for (const key of lost) {
                list = list.filter(w => w.key !== key || w.value !== before[key]);
                list.push({ key, at: this.now(), value: before[key] });
                const mine = list.filter(w => w.key === key); for (const w of mine.slice(0, -KEPT_PER_WORLD)) if (!(this.now() - w.at < KEPT_MS)) list.splice(list.indexOf(w), 1);
            }
            let body = JSON.stringify({ format: 'omo-rooms-kept', version: 1, worlds: list });
            while (Buffer.byteLength(body) > KEPT_MAX_BYTES && list.length > lost.length) {
                const day = (w: KeptWorld): string => `${w.key} ${Math.floor(w.at / 86_400_000)}`, seen = new Set<string>(); // too large: first drop later copies of the same world and day, then the oldest
                const extra = list.slice(0, -lost.length).findIndex(w => { const d = day(w); if (seen.has(d)) return true; seen.add(d); return false; });
                list.splice(extra < 0 ? 0 : extra, 1); body = JSON.stringify({ format: 'omo-rooms-kept', version: 1, worlds: list }); }
            const handle = await fs.promises.open(temp, 'w', 0o600);
            try { await handle.writeFile(body, 'utf8'); await handle.sync(); } finally { await handle.close(); }
            await fs.promises.rename(temp, file);
            for (const key of lost) this.keptSinceLoad.add(key);
        } catch (e) { await fs.promises.rm(temp, { force: true }).catch(() => undefined); this.log(`the earlier world could not be kept: ${e}`); return false; }
        return true;
    }

    private queue<T>(fn: () => Promise<T>): Promise<T> {
        const task = this.chain.then(fn);
        this.chain = task.catch(() => undefined);
        return task;
    }

    load(): Promise<RoomsSnapshot> {
        return this.queue(async () => {
            const data = await this.ensure(); this.keptSinceLoad.clear(); // a window starts: keep again before its first overwrite
            let file: string | undefined; try { file = this.state === 'disabled' ? undefined : this.file(); } catch { file = undefined; }
            return { state: this.state, version: ROOMS_VERSION, file, entries: { ...data.entries }, readOnly: this.readOnly || this.state === 'unavailable' };
        });
    }

    save(change: RoomsChange): Promise<RoomsSaveResult> {
        return this.queue(async () => {
            const data = await this.ensure();
            if (this.readOnly || this.state === 'unavailable') return { ok: false, state: this.state, count: Object.keys(data.entries).length, error: 'read-only' };
            const entries = { ...data.entries };
            const dropped: string[] = [];
            const changed = applyRoomsChange(entries, change, ROOMS_MAX_KEYS, dropped);
            if (dropped.length) this.log(`rooms file is full (${ROOMS_MAX_KEYS} keys); ${dropped.length} new key(s) not saved`);
            const done = { ok: true, state: this.state, count: Object.keys(entries).length, ...(dropped.length ? { dropped } : {}) };
            if (!changed) return done;
            const next: RoomsFile = { ...data, entries };
            const kept = await this.keepWorlds(data.entries, entries); if (!kept && !this.backupFrozen) this.lastBackup = 0; // then .bak takes the earlier world now and stays
            try { await this.write(next); if (!kept) this.backupFrozen = true; this.data = next; return done; }
            catch (e) { this.log(`rooms file write failed: ${e}`); return { ok: false, state: this.state, count: Object.keys(data.entries).length, error: String((e as Error)?.message ?? e) }; }
        });
    }
}
