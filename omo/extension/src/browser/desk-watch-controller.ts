/**
 * presence v1 — read-only desk watching, browser side.
 *
 * Sharer: the owner of a desk turns "Share read-only" on for ONE desk at a time (off by default). While
 * someone watches it, this controller hands the desk's current screen (what its own monitor shows) to the
 * IDE backend at most DESK_FRAME_FPS times a second; the backend sends only changed lines, with
 * key-looking spans hidden. The owner sees who watches, can remove one watcher, and Stop ends it at once.
 *
 * Watcher: picks a shared desk from the room list and sees a read-only copy. There is no input path:
 * nothing here (or in the backend, or on the server) can type, paste or resize into someone else's desk.
 *
 * Everyone else in the room sees only "<name> shares <desk> · working|idle|offline". Never screen text.
 */
import type { DeskStateWord } from '../common/desk-watch';
import { DESK_FRAME_FPS } from '../common/desk-watch';
import type { DeskWatchView, OmoRemoteRoomService } from '../common/remote-room-protocol';
import type { RoomRole } from '../common/room-wire-protocol';
import type { RuntimeConsoleState } from './runtime-console-controller';

export interface DeskWatchHost {
    /** Joined to a remote room right now? (Desk watching exists only in remote rooms.) */
    joined(): boolean;
    /** look7 K154: the room connection is down and Omo tries to get it back. */
    paused?(): boolean;
    /** The room is back and these desks are shared again. */
    onResumed?(desks: number): void;
    role(): RoomRole | undefined;
    /** My desks in this world (id + display name). */
    myDesks(): Array<{ id: string; name: string }>;
    deskState(id: string): RuntimeConsoleState;
    onChange(): void;
    /** look7 K132: someone else started to share a desk. Name and desk id only, never screen text. */
    onShared?(memberName: string, desk: string): void;
}

const EMPTY: DeskWatchView = { seq: -1, shares: [], mine: [], watching: [] };

/** The closed word others see for one of my desks. Never a tab name or a command. */
export function deskWord(state: RuntimeConsoleState): DeskStateWord {
    if (state.phase !== 'live') return 'offline';
    const tab = state.workspace?.tabs.find(t => t.id === state.activeTabId);
    return tab?.busy ? 'working' : 'idle';
}

export class DeskWatchController {
    private view: DeskWatchView = EMPTY;
    private error = '';
    private running = false;
    private disposed = false;
    private pushTimer?: ReturnType<typeof setInterval>;
    private sentSeq = new Map<string, string>();
    private sentWord = new Map<string, DeskStateWord>();
    /** Desks the owner just stopped: hidden from the view even if an older poll answer still lists them. */
    private stopping = new Set<string>();
    /** The desk I am looking at in the watch window ("member:desk"). */
    open?: string;

    constructor(private readonly service: OmoRemoteRoomService, private readonly host: DeskWatchHost) {}

    get state(): { view: DeskWatchView; error: string; open?: string } { return { view: this.view, error: this.error, open: this.open }; }

    private wasPaused = false;
    private onlyMine(view: DeskWatchView): DeskWatchView { return { ...EMPTY, mine: view.mine.map(m => ({ ...m, watchers: [] })) }; }
    /** Call when the room connection changes; starts/stops the long poll and the screen pump. */
    sync(): void {
        if (this.disposed) return;
        if (this.host.joined()) {
            if (this.wasPaused) { this.wasPaused = false; if (this.view.mine.length) this.host.onResumed?.(this.view.mine.length); }
            if (!this.running) { this.running = true; void this.loop(); } this.startPump();
        } else if (this.host.paused?.() && (this.wasPaused || this.view.mine.length)) { // still shared when the room is back: keep it visible, with its Stop button
            this.running = false; this.stopPump();
            if (!this.wasPaused) { this.wasPaused = true; this.view = this.onlyMine(this.view); this.open = undefined; this.sentSeq.clear(); this.sentWord.clear(); this.host.onChange(); }
        } else { this.wasPaused = false; this.running = false; this.stopPump(); if (this.view !== EMPTY) { this.view = EMPTY; this.open = undefined; this.sentSeq.clear(); this.sentWord.clear(); this.host.onChange(); } }
    }

    /** Shares already announced: 0 while shared, else when it went away (a short drop is not a new share). */
    private readonly told = new Map<string, number>();
    private tellNewShares(): void {
        const now = new Set(this.view.shares.map(s => `${s.member}:${s.desk}`));
        for (const [key, gone] of this.told) if (!now.has(key) && !gone) this.told.set(key, Date.now());
        for (const s of this.view.shares) { const key = `${s.member}:${s.desk}`; const gone = this.told.get(key); this.told.set(key, 0); if (gone === undefined || gone && Date.now() - gone > 60_000) this.host.onShared?.(s.memberName, s.desk); }
    }
    private async loop(): Promise<void> {
        let seq = this.view.seq;
        while (this.running && !this.disposed) {
            try {
                const next = await this.service.desks(seq, 1500);
                if (!this.running || this.disposed) return;
                if (next.seq !== seq) { seq = next.seq; this.view = this.stopping.size ? { ...next, mine: next.mine.filter(m => !this.stopping.has(m.desk)) } : next; this.tellNewShares(); this.host.onChange(); }
            } catch { await new Promise(r => setTimeout(r, 1000)); }
        }
    }

    private startPump(): void {
        if (this.pushTimer) return;
        this.pushTimer = setInterval(() => this.pump(), Math.round(1000 / DESK_FRAME_FPS));
    }
    private stopPump(): void { if (this.pushTimer) clearInterval(this.pushTimer); this.pushTimer = undefined; }

    /** Sharer pump: only desks I share AND someone watches; only when the screen changed. State words follow the desk. */
    private pump(): void {
        for (const share of this.view.mine) {
            const st = this.host.deskState(share.desk);
            const word = deskWord(st);
            // State-only update: never a share-on, so a Stop in flight cannot be undone by the pump.
            if (word !== share.state && this.sentWord.get(share.desk) !== word) { this.sentWord.set(share.desk, word); void this.service.setDeskState(share.desk, word).catch(() => this.sentWord.delete(share.desk)); }
            if (!share.watchers.length) { this.sentSeq.delete(share.desk); continue; } // look7: the same person watching again needs the screen again
            if (st.phase !== 'live') continue;
            const last = this.sentSeq.get(share.desk);
            const watchersKey = share.watchers.map(w => w.id).join(',');
            const mark = `${st.sequence}|${watchersKey}|${share.wants ?? 0}`; // a new watcher forces one push; the backend's differ then sends the full screen
            if (last === mark) continue;
            this.sentSeq.set(share.desk, mark);
            void this.service.pushDeskScreen(share.desk, { lines: st.lines, cols: st.cols ?? 80, rows: st.rows ?? (st.lines.length || 22) }).catch(() => this.sentSeq.delete(share.desk));
        }
    }

    // ---- sharer actions ----
    async share(desk: string, on: boolean): Promise<void> {
        if (!on) { this.stopping.add(desk); this.view = { ...this.view, mine: this.view.mine.filter(m => m.desk !== desk) }; this.host.onChange(); } // Stop shows at once; the pump forgets it
        else this.stopping.delete(desk);
        await this.run(async () => {
            this.view = await this.service.shareDesk(desk, on, deskWord(this.host.deskState(desk)));
            if (this.wasPaused) this.view = this.onlyMine(this.view);
            this.sentSeq.delete(desk); this.sentWord.delete(desk);
        });
        if (!on) this.stopping.delete(desk); // the backend's view no longer lists it
    }
    /** One click: stop sharing every desk now. */
    async stopAll(): Promise<void> {
        const desks = this.view.mine.map(m => m.desk);
        for (const d of desks) this.stopping.add(d);
        this.view = { ...this.view, mine: [] }; this.host.onChange(); // the panel shows "not shared" at once
        await this.run(async () => { for (const desk of desks) { try { this.view = await this.service.shareDesk(desk, false); } catch { /* the backend already forgot it locally */ } } });
        for (const d of desks) this.stopping.delete(d);
    }
    async removeWatcher(desk: string, member: string): Promise<void> {
        await this.run(async () => { this.view = await this.service.removeDeskWatcher(desk, member); });
    }

    // ---- watcher actions ----
    async watch(member: string, desk: string): Promise<void> {
        await this.run(async () => { this.view = await this.service.watchDesk(member, desk, true); this.open = `${member}:${desk}`; });
    }
    async unwatch(member: string, desk: string): Promise<void> {
        if (this.open === `${member}:${desk}`) this.open = undefined;
        await this.run(async () => { this.view = await this.service.watchDesk(member, desk, false); });
    }

    private async run(fn: () => Promise<void>): Promise<void> {
        try { await fn(); this.error = ''; } catch (error) { this.error = String((error as Error).message ?? error); }
        this.host.onChange();
    }

    dispose(): void { this.disposed = true; this.running = false; this.stopPump(); }
}
