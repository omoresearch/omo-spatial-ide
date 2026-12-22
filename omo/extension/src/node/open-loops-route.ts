/**
 * open-loops spike — a READ-ONLY view of a Hermes kanban board as open-loop cards, at GET /omo-loops.json.
 *
 * Off unless OMO_LOOPS_KANBAN names a kanban.db (the spike's demo data source). The file is opened read-only
 * (`mode=ro`), only status/title/timestamps are read (never bodies, comments or results), and each request opens and
 * closes its own handle so a board being written by Hermes is never locked. The loopback guard runs before this route.
 */
import * as fs from 'node:fs';
import type { Application, Request, Response } from 'express';
import type { BackendApplicationContribution } from '@theia/core/lib/node/backend-application';
import { injectable } from '@theia/core/shared/inversify';
import type { LoopCard } from '../common/open-loops';

type Db = { prepare(sql: string): { all(...p: unknown[]): Array<Record<string, unknown>> }; close(): void };
const num = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** Open loops from a kanban.db: everything not archived, plus cards done in the last day. Read-only. */
export function readKanbanLoops(file: string, nowSec: number): LoopCard[] {
    if (!fs.existsSync(file)) return [];
    const sqlite = require('node:sqlite') as { DatabaseSync: new (l: string, o?: { uri?: boolean; readOnly?: boolean }) => Db };
    const db = new sqlite.DatabaseSync(`file:${file}?mode=ro`, { uri: true });
    try {
        const rows = db.prepare(`SELECT t.id, t.title, t.status, t.block_kind, t.assignee, t.created_at, t.started_at, t.completed_at, t.last_heartbeat_at,
                (SELECT MAX(e.created_at) FROM task_events e WHERE e.task_id = t.id AND e.kind = 'blocked') AS blocked_at
            FROM tasks t WHERE t.status NOT IN ('archived', 'done') OR (t.status = 'done' AND t.completed_at > ?)
            ORDER BY t.created_at DESC LIMIT 200`).all(nowSec - 86400);
        return rows.filter(r => typeof r.id === 'string' && typeof r.status === 'string').map(r => ({
            id: r.id as string, title: String(r.title ?? '').slice(0, 300), status: r.status as string,
            blockKind: typeof r.block_kind === 'string' ? r.block_kind : undefined, assignee: typeof r.assignee === 'string' ? r.assignee : undefined,
            createdAt: num(r.created_at) ?? nowSec, startedAt: num(r.started_at), completedAt: num(r.completed_at), heartbeatAt: num(r.last_heartbeat_at), blockedAt: num(r.blocked_at)
        }));
    } finally { db.close(); }
}

@injectable()
export class OpenLoopsRoute implements BackendApplicationContribution {
    configure(app: Application): void {
        app.get('/omo-loops.json', (_q: Request, res: Response) => {
            const file = process.env.OMO_LOOPS_KANBAN;
            if (!file) { res.status(404).type('text/plain').send('open loops off'); return; }
            try { res.set('Cache-Control', 'no-store').type('application/json').send(JSON.stringify({ at: Date.now(), cards: readKanbanLoops(file, Date.now() / 1000) })); }
            catch (e) { res.status(503).type('application/json').send(JSON.stringify({ error: String(e instanceof Error ? e.message : e).slice(0, 200) })); }
        });
    }
}
