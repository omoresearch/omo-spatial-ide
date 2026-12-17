/**
 * r6 (IDE reset round 2) — editor first, world after.
 *
 * The baked room (45 MB glTF + ~17 MB of EXR lightmaps for the penthouse) used to download and decode while Theia was
 * still showing its loading screen, so the editor appeared only after the world (8 s on a fast PC, ~31 s at 4x CPU).
 * Every heavy kit/module/pack load now waits on this gate. It opens when the person can type (the seated editor is
 * up, or the workbench is revealed with no editor to wait for), or after `maxWaitMs` at the latest, so a page with
 * no editor still gets its world. Until it opens the room draws its light procedural shell.
 */
export interface WorldLoadGateOptions {
    /** Open by itself after this many ms (default 6000). */
    maxWaitMs?: number;
    setTimeout?: (fn: () => void, ms: number) => unknown;
}

export class WorldLoadGate {
    private resolveOpen!: () => void;
    private readonly opened: Promise<void>;
    private timer?: unknown;
    reason?: string;
    constructor(private readonly options: WorldLoadGateOptions = {}) {
        this.opened = new Promise<void>(resolve => { this.resolveOpen = resolve; });
    }
    get isOpen(): boolean { return this.reason !== undefined; }
    /** Resolves once heavy world assets may load. The first call arms the safety timer. */
    whenOpen(): Promise<void> {
        if (!this.isOpen && this.timer === undefined) {
            const set = this.options.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
            this.timer = set(() => this.open('timeout'), this.options.maxWaitMs ?? 6000);
        }
        return this.opened;
    }
    open(reason: string): void {
        if (this.isOpen) return;
        this.reason = reason;
        try { if (typeof document !== 'undefined') document.documentElement.dataset.omoWorldGate = reason; } catch { /* no DOM */ }
        this.resolveOpen();
    }
}

/** The one gate for this page. Tests and the home controller open it; loaders wait on it. */
export const worldLoadGate = new WorldLoadGate();
