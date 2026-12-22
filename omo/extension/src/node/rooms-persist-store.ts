import * as fs from 'fs';
import * as path from 'path';
import {
    OmoRoomsPersistService, ROOMS_FILE, ROOMS_MAX_FILE_BYTES, ROOMS_VERSION, RoomsChange, RoomsFile, RoomsLoadState, RoomsSaveResult, RoomsSnapshot,
    applyRoomsChange, emptyRoomsFile, parseRoomsFile
} from '../common/rooms-persist-protocol';

/**
 * rooms-persist: the rooms file in the app data dir (same code path on Mac and Linux).
 * - Writes are serialized and crash-safe: temp file in the same dir, fsync, rename over the file, fsync the dir.
 *   The previous good file is kept as `<file>.bak` first, so a torn disk still has one good copy.
 * - Load falls back: file -> `.bak` -> empty. A file that cannot be read is moved aside to `<file>.corrupt-<time>`
 *   (kept for recovery, never deleted) and the app keeps opening with what window storage still has.
 * - A file written by a NEWER app version is never overwritten (a downgrade must not wipe it): read-only mode.
 * File mode 0600 in a 0700 dir: room layouts include project paths.
 */
export class RoomsPersistStore implements OmoRoomsPersistService {
    private data?: RoomsFile;
    private state: RoomsLoadState = 'new';
    private readOnly = false;
    private chain: Promise<unknown> = Promise.resolve();

    constructor(private readonly dir: () => string, private readonly now: () => number = Date.now, private readonly log: (m: string) => void = () => undefined) {}

    file(): string {
        const dir = this.dir();
        if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('The rooms file needs an absolute data directory.');
        return path.join(dir, ROOMS_FILE);
    }

    private async readJson(file: string): Promise<unknown> {
        const stat = await fs.promises.stat(file);
        if (stat.size > ROOMS_MAX_FILE_BYTES) throw new Error('too large');
        return JSON.parse(await fs.promises.readFile(file, 'utf8'));
    }

    private async ensure(): Promise<RoomsFile> {
        if (this.data) return this.data;
        let file: string;
        try { file = this.file(); } catch (e) { this.state = 'unavailable'; this.readOnly = true; this.data = emptyRoomsFile(); this.log(String(e)); return this.data; }
        let main: unknown, mainMissing = false, mainBad = false;
        try { main = await this.readJson(file); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') mainMissing = true; else mainBad = true; }
        if (!mainMissing && !mainBad) {
            const parsed = parseRoomsFile(main);
            if (parsed.ok) { this.data = parsed.file; this.state = parsed.migratedFrom !== undefined ? 'migrated' : 'ok'; if (parsed.migratedFrom !== undefined) await this.write(); return this.data; }
            if (parsed.reason === 'newer') { this.readOnly = true; this.state = 'newer-read-only'; this.data = emptyRoomsFile(); this.log(`rooms file is version ${parsed.version} (this app knows ${ROOMS_VERSION}); left untouched`); return this.data; }
            mainBad = true;
        }
        // Missing or unreadable: try the last good copy.
        let fromBackup: RoomsFile | undefined;
        try { const parsed = parseRoomsFile(await this.readJson(`${file}.bak`)); if (parsed.ok) fromBackup = parsed.file; } catch { /* no backup */ }
        if (mainBad) {
            const aside = `${file}.corrupt-${this.now()}`;
            try { await fs.promises.rename(file, aside); this.log(`rooms file unreadable; moved aside to ${aside}`); } catch { /* keep going */ }
        }
        if (fromBackup) { this.data = fromBackup; this.state = 'recovered-backup'; await this.write(); return this.data; }
        this.data = emptyRoomsFile(this.now()); this.state = mainBad ? 'corrupt-reset' : 'new';
        return this.data;
    }

    /** Crash-safe write of the current data. Caller holds the chain. */
    private async write(): Promise<void> {
        if (this.readOnly || !this.data) return;
        const file = this.file(), dir = path.dirname(file);
        await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
        this.data.savedAt = this.now();
        const body = JSON.stringify(this.data) + '\n';
        if (Buffer.byteLength(body) > ROOMS_MAX_FILE_BYTES) throw new Error('The rooms file would be too large.');
        // keep the previous good file (only if it is valid, so a corrupt file never replaces a good backup)
        try { if (parseRoomsFile(await this.readJson(file)).ok) await fs.promises.copyFile(file, `${file}.bak`); } catch { /* nothing to keep */ }
        const temp = `${file}.${process.pid}.${this.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
        const handle = await fs.promises.open(temp, 'w', 0o600);
        try { await handle.writeFile(body, 'utf8'); await handle.sync(); } finally { await handle.close(); }
        try { await fs.promises.rename(temp, file); } catch (e) { await fs.promises.rm(temp, { force: true }); throw e; }
        await fs.promises.chmod(file, 0o600).catch(() => undefined);
        try { const d = await fs.promises.open(dir, 'r'); try { await d.sync(); } finally { await d.close(); } } catch { /* some platforms cannot fsync a dir */ }
    }

    private queue<T>(fn: () => Promise<T>): Promise<T> {
        const task = this.chain.then(fn);
        this.chain = task.catch(() => undefined);
        return task;
    }

    load(): Promise<RoomsSnapshot> {
        return this.queue(async () => {
            const data = await this.ensure();
            let file: string | undefined; try { file = this.file(); } catch { file = undefined; }
            return { state: this.state, version: ROOMS_VERSION, file, entries: { ...data.entries }, readOnly: this.readOnly };
        });
    }

    save(change: RoomsChange): Promise<RoomsSaveResult> {
        return this.queue(async () => {
            const data = await this.ensure();
            if (this.readOnly) return { ok: false, state: this.state, count: Object.keys(data.entries).length, error: 'read-only' };
            const changed = applyRoomsChange(data.entries, change);
            try { if (changed) await this.write(); return { ok: true, state: this.state, count: Object.keys(data.entries).length }; }
            catch (e) { this.log(`rooms file write failed: ${e}`); return { ok: false, state: this.state, count: Object.keys(data.entries).length, error: String((e as Error)?.message ?? e) }; }
        });
    }
}
