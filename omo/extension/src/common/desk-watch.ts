/**
 * presence v1 — read-only desk watching (Kaviru's go, 22 Dec 2026). The shared contract between the IDE
 * backend (node/remote-room-client.ts), the browser (browser/desk-watch-controller.ts) and the room server
 * (server/src/hub.cjs, vendored as server/vendor/desk-watch.cjs). No imports, so the server can vendor it.
 *
 * Rules (both sides enforce them):
 *  - A desk is shared only by the member whose machine runs it, one desk at a time, off by default.
 *  - Watching is read-only. There is NO message that carries keystrokes, paste or resize from a watcher.
 *  - viewer: may watch. member / builder / owner: may share and watch. Nobody watches their own desk.
 *  - Frames go only to members who chose to watch that desk. Everyone else sees only the desk id and a
 *    closed state word (DESK_STATE_WORDS), never a title, a path or terminal text.
 *  - The sharer always sees who is watching, can remove one watcher, and stops everything with one click.
 *  - Key/token-looking spans are hidden on the sharer's machine before a frame leaves it, and the server
 *    hides them again (defence in depth). Redaction only knows key shapes: the UI says "everything on
 *    this screen is visible".
 */

/** Desk (station) ids are world station ids: lowercase, digits and hyphens. */
export const DESK_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
/** The only desk words other room members ever see. */
export const DESK_STATE_WORDS = ['working', 'idle', 'offline'] as const;
export type DeskStateWord = typeof DESK_STATE_WORDS[number];
/** Grid bounds for a watched desk (the monitor is 80 x 22; a focus view can be larger). */
export const DESK_COLS_MAX = 200;
export const DESK_ROWS_MAX = 60;
/** At most this many frames per second leave the sharer (the spike measured 10 fps = ~58 ms p50 type-to-watcher). */
export const DESK_FRAME_FPS = 10;
/** One frame's encoded lines stay under this, so it fits the server's small-frame limit (24 KiB). */
export const DESK_FRAME_CHUNK_CHARS = 14_000;
/** Most desks one member may share at once. */
export const DESK_SHARES_MAX = 4;
export const DESK_HIDDEN = '[hidden by Omo]';

/** Key and token shapes. Paths stay visible on purpose (prompts show ~/project). */
const KEYISH: RegExp[] = [
    /sk-[A-Za-z0-9_-]{12,}/g, /gh[pousr]_[A-Za-z0-9]{16,}/g, /github_pat_[A-Za-z0-9_]+/gi, /AKIA[0-9A-Z]{12,}/g, /xox[abprs]-[A-Za-z0-9-]+/gi,
    /-----BEGIN[^-]*-----.*/g, /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+)?/g,
    /\bomo1\.[A-Za-z0-9_.-]+/g, /\bomoinv1\.[A-Za-z0-9_.-]+/g
];
/** `password: x`, `API_KEY=x`, `Bearer x`: hide the value, keep the name so the screen still reads. */
const ASSIGN = /\b((?:[A-Za-z0-9]+_)*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)(?:_[A-Za-z0-9]+)*|bearer)\b(\s*[:=]\s*|\s+)("[^"]*"|'[^']*'|\S+)/gi;

const MARK = '\u0001';
/** Hide key/token-looking spans in one terminal line. */
export function redactDeskLine(line: string): string {
    let out = String(line).split(DESK_HIDDEN).join(MARK); // look7: a line hidden once stays as it is
    out = out.replace(ASSIGN, (_m, name: string, sep: string, value: string) => (/^(bearer)$/i.test(name) && /^[a-z]+$/i.test(value) && value.length < 12) || value === MARK ? _m : `${name}${sep}${MARK}`);
    // look7: postgres://user:password@host, up to the LAST @ (a password can contain one). After ASSIGN, which hides more.
    out = out.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:)[^\s/]+(?=@)/gi, `$1${MARK}`);
    for (const re of KEYISH) out = out.replace(re, MARK);
    // Long mixed letter+digit runs (API keys, hashes): one linear scan, no backtracking lookaheads.
    out = out.replace(/[A-Za-z0-9+/_=-]{32,}/g, run => /\d/.test(run) && /[A-Za-z]/.test(run) ? MARK : run);
    out = out.split(MARK).join(DESK_HIDDEN);
    return out;
}
export function deskLineLooksKeyish(line: string): boolean { return redactDeskLine(line) !== line; }

export function isDeskId(value: unknown): value is string { return typeof value === 'string' && DESK_ID_RE.test(value); }
export function deskStateWord(value: unknown): DeskStateWord { return (DESK_STATE_WORDS as readonly unknown[]).includes(value) ? value as DeskStateWord : 'idle'; }

/** One desk-frame body (both directions). `lines` = [row, text] pairs that changed; `full` = the watcher should clear first. */
export interface DeskFrameBody { desk: string; cols: number; rows: number; full: boolean; seq: number; lines: Array<[number, string]> }

/** Validate (and bound) a frame body. Throws a short sentence on anything malformed. */
export function deskFrameBody(input: unknown): DeskFrameBody {
    const f = (input && typeof input === 'object' && !Array.isArray(input)) ? input as Record<string, unknown> : {};
    if (!isDeskId(f.desk)) throw new Error('Invalid desk id.');
    const cols = f.cols, rows = f.rows;
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || (cols as number) < 10 || (cols as number) > DESK_COLS_MAX || (rows as number) < 3 || (rows as number) > DESK_ROWS_MAX) throw new Error('Bad desk size.');
    if (!Array.isArray(f.lines) || f.lines.length > (rows as number)) throw new Error('Bad desk lines.');
    const lines = f.lines.map(l => {
        if (!Array.isArray(l) || !Number.isInteger(l[0]) || l[0] < 0 || l[0] >= (rows as number) || typeof l[1] !== 'string') throw new Error('Bad desk line.');
        return [l[0], String(l[1]).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, (cols as number) * 2)] as [number, string];
    });
    const seq = Number.isInteger(f.seq) && (f.seq as number) >= 0 ? f.seq as number : 0;
    return { desk: f.desk, cols: cols as number, rows: rows as number, full: f.full === true, seq, lines };
}

/**
 * The sharer's side of one desk: turns full screens into small diffs, redacts, and splits big updates
 * into chunks that fit one room frame. Pure (no timers): the caller decides when to call `next`.
 */
export class DeskFrameDiffer {
    private prev: string[] = [];
    private size = '';
    private seq = 0;
    constructor(readonly desk: string) {}
    /** Forget what the watchers have, so the next frame is full (a new watcher joined). */
    reset(): void { this.prev = []; this.size = ''; }
    /** Frames to send for this screen (empty when nothing changed). */
    next(screen: { lines: readonly string[]; cols: number; rows: number }): DeskFrameBody[] {
        const cols = Math.max(10, Math.min(DESK_COLS_MAX, Math.floor(screen.cols) || 80));
        const rows = Math.max(3, Math.min(DESK_ROWS_MAX, Math.floor(screen.rows) || screen.lines.length || 22));
        const lines = Array.from({ length: rows }, (_, i) => redactDeskLine(String(screen.lines[i] ?? '')).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, cols * 2).replace(/\s+$/, ''));
        const size = `${cols}x${rows}`, full = size !== this.size || this.prev.length === 0;
        const changed: Array<[number, string]> = [];
        lines.forEach((l, i) => { if (full || this.prev[i] !== l) changed.push([i, l]); });
        this.prev = lines; this.size = size;
        if (!changed.length) return [];
        const out: DeskFrameBody[] = [];
        let batch: Array<[number, string]> = [], chars = 0;
        const flush = (): void => { if (!batch.length) return; out.push({ desk: this.desk, cols, rows, full: full && out.length === 0, seq: ++this.seq, lines: batch }); batch = []; chars = 0; };
        for (const c of changed) { const n = JSON.stringify(c[1]).length + 8; if (chars + n > DESK_FRAME_CHUNK_CHARS) flush(); batch.push(c); chars += n; }
        flush();
        return out;
    }
}

/** The watcher's side: applies frames to a screen. */
export class DeskScreen {
    lines: string[] = [];
    cols = 80;
    rows = 22;
    seq = 0;
    apply(f: DeskFrameBody): void {
        if (f.full || f.cols !== this.cols || f.rows !== this.rows) { this.lines = Array.from({ length: f.rows }, () => ''); this.cols = f.cols; this.rows = f.rows; }
        while (this.lines.length < this.rows) this.lines.push('');
        for (const [i, text] of f.lines) if (i < this.rows) this.lines[i] = text;
        this.seq++;
    }
}
