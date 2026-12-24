// GENERATED from omo/extension/src/common/desk-watch.ts (sha256 c43eb65b3b124c34145ccc071ddc9d097e48ff4cfe45519b07e73cbb6b7fc149). Do not edit.
"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.DeskScreen = exports.DeskFrameDiffer = exports.DESK_HIDDEN = exports.DESK_SHARES_MAX = exports.DESK_FRAME_CHUNK_CHARS = exports.DESK_FRAME_FPS = exports.DESK_ROWS_MAX = exports.DESK_COLS_MAX = exports.DESK_STATE_WORDS = exports.DESK_ID_RE = void 0;
exports.redactDeskLine = redactDeskLine;
exports.deskLineLooksKeyish = deskLineLooksKeyish;
exports.isDeskId = isDeskId;
exports.deskStateWord = deskStateWord;
exports.deskFrameBody = deskFrameBody;
/** Desk (station) ids are world station ids: lowercase, digits and hyphens. */
exports.DESK_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
/** The only desk words other room members ever see. */
exports.DESK_STATE_WORDS = ['working', 'idle', 'offline'];
/** Grid bounds for a watched desk (the monitor is 80 x 22; a focus view can be larger). */
exports.DESK_COLS_MAX = 200;
exports.DESK_ROWS_MAX = 60;
/** At most this many frames per second leave the sharer (the spike measured 10 fps = ~58 ms p50 type-to-watcher). */
exports.DESK_FRAME_FPS = 10;
/** One frame's encoded lines stay under this, so it fits the server's small-frame limit (24 KiB). */
exports.DESK_FRAME_CHUNK_CHARS = 14000;
/** Most desks one member may share at once. */
exports.DESK_SHARES_MAX = 4;
exports.DESK_HIDDEN = '[hidden by Omo]';
/** Key and token shapes. Paths stay visible on purpose (prompts show ~/project). */
const KEYISH = [
    /sk-[A-Za-z0-9_-]{12,}/g, /gh[pousr]_[A-Za-z0-9]{16,}/g, /github_pat_[A-Za-z0-9_]+/gi, /AKIA[0-9A-Z]{12,}/g, /xox[abprs]-[A-Za-z0-9-]+/gi,
    /-----BEGIN[^-]*-----.*/g, /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+)?/g,
    /\bomo1\.[A-Za-z0-9_.-]+/g, /\bomoinv1\.[A-Za-z0-9_.-]+/g
];
/** `password: x`, `API_KEY=x`, `Bearer x`: hide the value, keep the name so the screen still reads. */
const ASSIGN = /\b((?:[A-Za-z0-9]+_)*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)(?:_[A-Za-z0-9]+)*|bearer)\b(\s*[:=]\s*|\s+)("[^"]*"|'[^']*'|\S+)/gi;
const MARK = '\u0001';
/** Hide key/token-looking spans in one terminal line. */
function redactDeskLine(line) {
    let out = String(line).split(exports.DESK_HIDDEN).join(MARK); // look7: a line hidden once stays as it is
    out = out.replace(ASSIGN, (_m, name, sep, value) => (/^(bearer)$/i.test(name) && /^[a-z]+$/i.test(value) && value.length < 12) || value === MARK ? _m : `${name}${sep}${MARK}`);
    // look7: postgres://user:password@host, up to the LAST @ (a password can contain one). After ASSIGN, which hides more.
    out = out.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:)[^\s/]+(?=@)/gi, `$1${MARK}`);
    for (const re of KEYISH) out = out.replace(re, MARK);
    // Long mixed letter+digit runs (API keys, hashes): one linear scan, no backtracking lookaheads.
    out = out.replace(/[A-Za-z0-9+/_=-]{32,}/g, run => /\d/.test(run) && /[A-Za-z]/.test(run) ? MARK : run);
    out = out.split(MARK).join(exports.DESK_HIDDEN);
    return out;
}
function deskLineLooksKeyish(line) { return redactDeskLine(line) !== line; }
function isDeskId(value) { return typeof value === 'string' && exports.DESK_ID_RE.test(value); }
function deskStateWord(value) { return exports.DESK_STATE_WORDS.includes(value) ? value : 'idle'; }
/** Validate (and bound) a frame body. Throws a short sentence on anything malformed. */
function deskFrameBody(input) {
    const f = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {};
    if (!isDeskId(f.desk))
        throw new Error('Invalid desk id.');
    const cols = f.cols, rows = f.rows;
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 10 || cols > exports.DESK_COLS_MAX || rows < 3 || rows > exports.DESK_ROWS_MAX)
        throw new Error('Bad desk size.');
    if (!Array.isArray(f.lines) || f.lines.length > rows)
        throw new Error('Bad desk lines.');
    const lines = f.lines.map(l => {
        if (!Array.isArray(l) || !Number.isInteger(l[0]) || l[0] < 0 || l[0] >= rows || typeof l[1] !== 'string')
            throw new Error('Bad desk line.');
        return [l[0], String(l[1]).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, cols * 2)];
    });
    const seq = Number.isInteger(f.seq) && f.seq >= 0 ? f.seq : 0;
    return { desk: f.desk, cols: cols, rows: rows, full: f.full === true, seq, lines };
}
/**
 * The sharer's side of one desk: turns full screens into small diffs, redacts, and splits big updates
 * into chunks that fit one room frame. Pure (no timers): the caller decides when to call `next`.
 */
class DeskFrameDiffer {
    constructor(desk) {
        this.desk = desk;
        this.prev = [];
        this.size = '';
        this.seq = 0;
    }
    /** Forget what the watchers have, so the next frame is full (a new watcher joined). */
    reset() { this.prev = []; this.size = ''; }
    /** Frames to send for this screen (empty when nothing changed). */
    next(screen) {
        const cols = Math.max(10, Math.min(exports.DESK_COLS_MAX, Math.floor(screen.cols) || 80));
        const rows = Math.max(3, Math.min(exports.DESK_ROWS_MAX, Math.floor(screen.rows) || screen.lines.length || 22));
        const lines = Array.from({ length: rows }, (_, i) => redactDeskLine(String(screen.lines[i] ?? '')).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, cols * 2).replace(/\s+$/, ''));
        const size = `${cols}x${rows}`, full = size !== this.size || this.prev.length === 0;
        const changed = [];
        lines.forEach((l, i) => { if (full || this.prev[i] !== l)
            changed.push([i, l]); });
        this.prev = lines;
        this.size = size;
        if (!changed.length)
            return [];
        const out = [];
        let batch = [], chars = 0;
        const flush = () => { if (!batch.length)
            return; out.push({ desk: this.desk, cols, rows, full: full && out.length === 0, seq: ++this.seq, lines: batch }); batch = []; chars = 0; };
        for (const c of changed) {
            const n = JSON.stringify(c[1]).length + 8;
            if (chars + n > exports.DESK_FRAME_CHUNK_CHARS)
                flush();
            batch.push(c);
            chars += n;
        }
        flush();
        return out;
    }
}
exports.DeskFrameDiffer = DeskFrameDiffer;
/** The watcher's side: applies frames to a screen. */
class DeskScreen {
    constructor() {
        this.lines = [];
        this.cols = 80;
        this.rows = 22;
        this.seq = 0;
    }
    apply(f) {
        if (f.full || f.cols !== this.cols || f.rows !== this.rows) {
            this.lines = Array.from({ length: f.rows }, () => '');
            this.cols = f.cols;
            this.rows = f.rows;
        }
        while (this.lines.length < this.rows)
            this.lines.push('');
        for (const [i, text] of f.lines)
            if (i < this.rows)
                this.lines[i] = text;
        this.seq++;
    }
}
exports.DeskScreen = DeskScreen;
