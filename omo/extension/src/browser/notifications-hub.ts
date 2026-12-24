import type { SessionTab } from '../common/runtime-protocol';
import type { RuntimeConsoleState } from './runtime-console-controller';
import type { AgentPresence, DeskId } from './agent-avatars';
import { agentLabel } from './agent-avatars';
import { DESKS, DESK_NAME } from './chat-mentions';
import type { AgentStatus, AgentStatusReading } from '../common/agent-status-signals';
import { mergeStatus } from '../common/agent-status-signals';

/**
 * Agent notifications: the HUD version of the mod pack's Status Lamp and bell.
 * Read-only. It watches desk metadata and the visible screen; it never types, starts,
 * wakes or approves anything. w2:agents: when a real signal exists (Claude hook event, Hermes turn
 * lease, process tree) it decides; otherwise "needs approval" is a screen-text hint, said as a hint.
 */
export type NoticeKind = 'finished' | 'approval' | 'bell' | 'interrupted' | 'ended';
export interface AgentNotice { id: string; kind: NoticeKind; desk: DeskId; tabId?: string; label: string; text: string; at: number; read: boolean }
export interface NoticeInputs {
    desk(desk: DeskId): RuntimeConsoleState;
    agents(): AgentPresence[];
    /** The desk the user is typing into / attached to right now (no notice for what you are watching). */
    watching(): DeskId | undefined;
    now(): number;
    /** w2:agents: real readings (hook, lease, process) for one agent key; the screen text stays the fallback. */
    signals?(key: string): AgentStatusReading[];
    /** t2:agents: false until the first real-signal poll answered; screen-text approval hints wait for it. */
    signalsReady?(): boolean;
}

const SOURCE_TEXT: Record<AgentStatusReading['source'], string> = { hook: 'reported by the agent', lease: 'Hermes turn state', process: 'process ended', screen: 'check the screen' };

/**
 * w2:agents: the real status of one agent, or undefined when only the screen hint is known.
 * The process tree saying 'exited' always wins; otherwise the strongest fresh signal.
 */
export function realAgentStatus(readings: AgentStatusReading[], screenApproval: boolean, now: number): AgentStatusReading | undefined {
    if (!readings.length) return undefined;
    const merged = mergeStatus([...readings, ...(screenApproval ? [{ status: 'waiting-approval' as AgentStatus, source: 'screen' as const, at: now }] : [])], now);
    return merged.source === 'screen' || merged.status === 'unknown' ? undefined : merged;
}

export const NOTICE_MAX = 30;
/** A run must last this long before its end counts as "finished" (typing echoes are shorter). */
export const FINISH_MIN_MS = 4000;
/** look7: the desk id used for the Claude side panel in notices and loops. */
export const CLAUDE_PANEL_DESK: string = 'claude-panel';
const BELL_GAP_MS = 5000;
const APPROVAL = /(do you want to (proceed|make this edit|run|create|allow)|allow (this|command|once|always)|approve (this|the|command)|\(y\/n\)|\[y\/n\]|\[Y\/n\]|yes, (and )?don'?t ask|press enter to (confirm|approve)|requires? (your )?approval|waiting for (your )?approval|dangerous command)/i;
export const NOTICE_TEXT: Record<NoticeKind, string> = { finished: 'finished', approval: 'may need your approval', bell: 'rang the bell', interrupted: 'was interrupted', ended: 'ended' };

/** True when the last visible lines of an agent screen look like an approval prompt. */
export function looksLikeApproval(lines: string[]): boolean {
    return APPROVAL.test(lines.slice(-12).join('\n'));
}

interface Track { /** look7: when this turn began (working or waiting for an answer), by the real signal. */ busySince?: number; activity?: AgentPresence['activity']; since: number; approval: boolean; state?: SessionTab['state']; real?: AgentStatus; realSince?: number; ready?: boolean; idleSeen?: boolean /* t2:agents */ }

let seq = 0;

export class NotificationsHub {
    items: AgentNotice[] = [];
    private tracks = new Map<string, Track>();
    // w2:runtime — one bell track per station, created on first sight (any number of stations).
    private bells: Record<string, { count: number; at: number }> = { terminal: { count: 0, at: 0 }, 'terminal-2': { count: 0, at: 0 } };
    private primed = false;
    constructor(private inputs: NoticeInputs, private onNotice: (notice: AgentNotice) => void) {}

    get unread(): number { return this.items.filter(item => !item.read).length; }
    markRead(id?: string): void { this.items = this.items.map(item => (!id || item.id === id) ? { ...item, read: true } : item); }
    clear(): void { this.items = []; }

    private add(kind: NoticeKind, desk: DeskId, label: string, tabId?: string, detail?: string): void {
        const notice: AgentNotice = { id: `n${++seq}`, kind, desk, tabId, label, text: `${label} ${NOTICE_TEXT[kind]}${detail ? ` · ${detail}` : ''}`, at: this.inputs.now(), read: false };
        // One live notice per (desk, tab, kind): a newer one replaces the older.
        this.items = [notice, ...this.items.filter(item => !(item.desk === desk && item.tabId === tabId && item.kind === kind))].slice(0, NOTICE_MAX);
        this.onNotice(notice);
    }

    /** look7: the Claude side panel is not a desk; it starts or stops waiting for an answer. */
    panelWaiting(on: boolean): void {
        if (on) this.add('approval', CLAUDE_PANEL_DESK as DeskId, 'Claude in the side panel');
        else this.items = this.items.map(i => i.desk === CLAUDE_PANEL_DESK ? { ...i, read: true } : i);
    }

    /** Call often (4 Hz). Compares with the previous call only. */
    tick(): void {
        const now = this.inputs.now();
        const watching = this.inputs.watching();
        const agents = this.inputs.agents();
        const seen = new Set<string>();
        for (const agent of agents) {
            seen.add(agent.key);
            const state = this.inputs.desk(agent.desk);
            const tab = state.workspace?.tabs.find(t => t.id === agent.key.slice(agent.desk.length + 1));
            const onScreen = state.activeTabId === tab?.id;
            const approval = onScreen && state.phase === 'live' && looksLikeApproval(state.lines);
            const old = this.tracks.get(agent.key);
            // w2:agents: a real signal (hook > lease > process) decides when there is one; the screen text is the fallback.
            const real = realAgentStatus(this.inputs.signals?.(agent.key) ?? [], approval, now);
            const track: Track = { activity: agent.activity, since: old && old.activity === agent.activity ? old.since : now, approval, state: tab?.state,
                real: real?.status, realSince: old && old.real === real?.status ? old.realSince : now, ready: this.inputs.signalsReady?.() ?? true,
                idleSeen: !!old?.idleSeen || (!!old && agent.activity === 'idle') };
            // look7: a turn is working + waiting for your answer together. An approval restarted the clock, so a long job never "finished".
            const busy = (r?: string): boolean => r === 'working' || r === 'waiting-approval';
            track.busySince = busy(real?.status) ? (old && busy(old.real) ? old.busySince ?? now : now) : undefined;
            this.tracks.set(agent.key, track);
            // look7: an answered question is not unread news any more
            if (old && (real ? old.real === 'waiting-approval' && real.status !== 'waiting-approval' : old.approval && !approval && onScreen && state.phase === 'live'))
                this.items = this.items.map(i => i.kind === 'approval' && i.desk === agent.desk && i.tabId === tab?.id ? { ...i, read: true } : i);
            if (!old || !this.primed) continue; // first sight is history, not news
            const label = `${agentLabel(agent.kind, agent.tabName)} (${DESK_NAME[agent.desk] ?? agent.desk})`;
            const quiet = watching === agent.desk;
            if (real && old.ready !== false) { // t2:agents: the first real reading after load is history, not news
                if (busy(old.real) && real.status === 'idle' && now - (old.busySince ?? now) >= FINISH_MIN_MS && !quiet) this.add('finished', agent.desk, label, tab?.id);
                if (real.status === 'waiting-approval' && old.real !== 'waiting-approval') this.add('approval', agent.desk, label, tab?.id, SOURCE_TEXT[real.source]);
                if (real.status === 'exited' && old.real !== 'exited' && old.state === 'running' && tab?.state === 'running') this.add('ended', agent.desk, label, tab?.id, SOURCE_TEXT[real.source]);
            } else if (!real) {
                // t2:agents: the screen guess needs one quiet moment first: a start-up banner is not a finished run.
                if (old.activity === 'working' && agent.activity === 'idle' && now - old.since >= FINISH_MIN_MS && !quiet && old.idleSeen && !approval /* look7: quiet because it asks you something is not finished */) this.add('finished', agent.desk, label, tab?.id);
                if (approval && !old.approval && (this.inputs.signalsReady?.() ?? true)) this.add('approval', agent.desk, label, tab?.id, 'check the screen'); // t2:agents: a stale prompt of an ended agent is not news before its process reading arrives
            }
            if (old.state === 'running' && tab?.state === 'interrupted') this.add('interrupted', agent.desk, label, tab.id);
            if (old.state === 'running' && tab?.state === 'exited') this.add('ended', agent.desk, label, tab.id);
        }
        for (const key of [...this.tracks.keys()]) if (!seen.has(key)) this.tracks.delete(key);
        for (const desk of DESKS) {
            const count = this.inputs.desk(desk).unreadBells;
            const fresh = !this.bells[desk];
            const bell = this.bells[desk] ??= { count, at: 0 }; // w2:runtime: a new station's existing bells are history, not news
            if (this.primed && !fresh && count > bell.count && now - bell.at >= BELL_GAP_MS && watching !== desk) { this.add('bell', desk, DESK_NAME[desk] ?? desk); bell.at = now; }
            bell.count = count;
        }
        for (const desk of Object.keys(this.bells)) if (!DESKS.includes(desk as DeskId)) { delete this.bells[desk]; this.items = this.items.filter(item => item.desk !== desk); } // w2:runtime: removed station
        this.primed = true;
    }
}
