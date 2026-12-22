/**
 * open loops v1 — the per-project loop SOURCE, at GET /omo-loops.json (a `LoopSourceDoc`, see common/open-loops.ts).
 *
 * Sources, first one present wins:
 *  1. `OMO_LOOPS_KANBAN` names a Hermes kanban.db (the demo source on this PC). Opened read-only (`mode=ro`); only
 *     status/title/timestamps are read (never bodies, comments or results); each request opens and closes its own
 *     handle, so a board being written by Hermes is never locked.
 *  2. `<project>/.omo/loops.json` — any project's own tooling or agents write their loops there in the same shape.
 * With neither, the route answers 404 and the app uses only the desk agents in the room (frontend). In team mode the
 * route is off: guests share this backend and card titles can name customers or money. The loopback guard runs first.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Application, Request, Response } from 'express';
import type { BackendApplicationContribution } from '@theia/core/lib/node/backend-application';
import { LOOP_SOURCE_FORMAT, parseLoopSource, type LoopCard, type LoopSourceDoc } from '../common/open-loops';

type Db = { prepare(sql: string): { all(...p: unknown[]): Array<Record<string, unknown>> }; close(): void };
const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined;
export const PROJECT_LOOPS_FILE = path.join('.omo', 'loops.json');
const MAX_PROJECT_FILE = 2 * 1024 * 1024;

/** Open loops from a kanban.db: everything not archived, plus cards done in the last day. Read-only. */
export function readKanbanLoops(file: string, nowSec: number): LoopCard[] {
    if (!fs.existsSync(file)) return [];
    const sqlite = require('node:sqlite') as { DatabaseSync: new (l: string, o?: { uri?: boolean; readOnly?: boolean }) => Db };
    const db = new sqlite.DatabaseSync(`file:${file}?mode=ro`, { uri: true });
    try {
        const rows = db.prepare(`SELECT t.id, t.title, t.status, t.block_kind, t.assignee, t.created_at, t.started_at, t.completed_at, t.last_heartbeat_at,
                (SELECT MAX(e.created_at) FROM task_events e WHERE e.task_id = t.id AND e.kind = 'blocked') AS blocked_at
            FROM tasks t WHERE t.status NOT IN ('archived', 'done') OR (t.status = 'done' AND t.completed_at > ?)
            ORDER BY CASE WHEN t.status IN ('blocked', 'triage', 'review') THEN 0 WHEN t.status = 'running' THEN 1 WHEN t.status = 'done' THEN 2 ELSE 3 END, t.created_at ASC
            LIMIT 500`).all(nowSec - 86400); // a person waiting is never cut: needs-you first, oldest first (500 = the frontend parse cap)
        return rows.filter(r => typeof r.id === 'string' && typeof r.status === 'string').map(r => ({
            id: r.id as string, kind: 'card' as const, title: String(r.title ?? '').slice(0, 300), status: r.status as string,
            blockKind: typeof r.block_kind === 'string' ? r.block_kind : undefined, assignee: typeof r.assignee === 'string' ? r.assignee : undefined,
            createdAt: num(r.created_at) ?? nowSec, startedAt: num(r.started_at), completedAt: num(r.completed_at), heartbeatAt: num(r.last_heartbeat_at), blockedAt: num(r.blocked_at)
        }));
    } finally { db.close(); }
}

/** A project's own loops file, or undefined when it is missing/invalid (never throws for a bad file). */
export function readProjectLoops(root: string | undefined, now: number): LoopSourceDoc | undefined {
    if (!root) return undefined;
    const file = path.join(root, PROJECT_LOOPS_FILE);
    try {
        const st = fs.statSync(file); if (!st.isFile() || st.size > MAX_PROJECT_FILE) return undefined;
        const doc = parseLoopSource(JSON.parse(fs.readFileSync(file, 'utf8')), now);
        return doc ? { ...doc, at: Math.min(doc.at, st.mtimeMs, now), source: `project:${doc.source}` } : undefined;
    } catch { return undefined; }
}

export interface OpenLoopsOptions {
    /** The project folder the ASKING window has open (its `?root=` query), only if this backend knows it as a workspace. */
    projectRoot(requested: string | undefined): Promise<string | undefined>;
    env?: NodeJS.ProcessEnv; now?: () => number;
}
/** Polls from several windows share one board read for this long (the kanban read is synchronous). */
export const KANBAN_CACHE_MS = 1500;

/** One answer of the source (also the unit-test entry): the doc, or undefined when no source is set up. */
export async function loopSource(opts: OpenLoopsOptions, requested?: string, cache?: { at: number; doc?: LoopSourceDoc }): Promise<LoopSourceDoc | undefined> {
    const env = opts.env ?? process.env, now = (opts.now ?? Date.now)();
    if (env.OMO_SPATIAL_TEAM_MODE === '1' || env.OMO_SPATIAL_MODE === 'team') return undefined;
    if (env.OMO_LOOPS_KANBAN) {
        if (cache?.doc && now - cache.at < KANBAN_CACHE_MS) return cache.doc;
        const doc: LoopSourceDoc = { format: LOOP_SOURCE_FORMAT, version: 1, at: now, source: 'kanban', cards: readKanbanLoops(env.OMO_LOOPS_KANBAN, now / 1000) };
        if (cache) { cache.at = now; cache.doc = doc; }
        return doc;
    }
    return readProjectLoops(await opts.projectRoot(requested).catch(() => undefined), now);
}

export class OpenLoopsRoute implements BackendApplicationContribution {
    private cache: { at: number; doc?: LoopSourceDoc } = { at: 0 };
    constructor(private readonly opts: OpenLoopsOptions) {}
    configure(app: Application): void {
        app.get('/omo-loops.json', (q: Request, res: Response) => {
            const root = typeof q.query.root === 'string' && q.query.root.length <= 4096 ? q.query.root : undefined;
            void loopSource(this.opts, root, this.cache).then(doc => {
                if (!doc) { res.status(404).set('Cache-Control', 'no-store').type('text/plain').send('no loop source'); return; }
                res.set('Cache-Control', 'no-store').type('application/json').send(JSON.stringify(doc));
            }, e => { res.status(503).type('application/json').send(JSON.stringify({ error: String(e instanceof Error ? e.message : e).slice(0, 200) })); });
        });
    }
}
