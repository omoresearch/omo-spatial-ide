import type { HostDeskFailure, HostDeskTarget } from './host-desk';
export const OMO_RUNTIME_PATH = '/services/omo-runtime';
export type AgentKind = 'shell' | 'hermes' | 'claude' | 'codex' | 'dsh'; // w2:agents
export interface AgentAvailability {
    kind: AgentKind;
    available: boolean;
    detail: string;
    installHint?: string;
}
export interface HostStatus {
    available: boolean;
    tmux: boolean;
    python: boolean;
    agents: AgentAvailability[];
    profiles: string[];
    detail: string;
    limits?: RuntimeLimits;
    idleSleep?: IdleSleepSettings;
    /**
     * host-lock: the terminal runtime could not start because another Omo holds this computer's desk folder (a leftover
     * with no window is replaced automatically before this is ever shown). 'busy' = a window of another Omo uses it;
     * 'stuck' = it could not be proven safe to replace. `detail` holds one plain sentence, never a pid, path or trace.
     * The strip shows a Try again button for both.
     */
    blocked?: 'busy' | 'stuck';
}
export interface SessionTab {
    id: string;
    name: string;
    kind: AgentKind;
    state: 'running' | 'exited' | 'interrupted' | 'sleeping' | 'unknown';
    busy: boolean;
    detail?: string;
    /** Hermes tabs: the captured profile this tab launches with ('default' for the base profile). */
    profile?: string;
    /** w2:agents: dsh tabs: the loopback root `dsh web` listens on (http://127.0.0.1:<port>/). */
    webUrl?: string;
    /** r5: shell tabs only — the last line submitted in this tab, for the one-click re-run. */
    lastCommand?: string;
}
export interface SessionWorkspace {
    id: string;
    name: string;
    projectUri: string;
    profile: string;
    tabs: SessionTab[];
    state: 'running' | 'ended' | 'interrupted' | 'unknown';
    /** Metadata only; opt-in idle sleep is controlled by the runtime service. */
    keepAwake?: boolean;
    /** ssh-desks: set when this desk is assigned to another machine. remote=false + fallback = it could not start there. */
    machine?: DeskMachineState;
}
/** host desks: exactly one of the two is set. */
export interface HostDeskResult { workspace?: SessionWorkspace; failure?: { kind: HostDeskFailure; message: string } }
/** ssh-desks: a machine a desk can run its terminal on, over SSH (keys stay in ssh-agent / the macOS Keychain). */
export interface DeskMachine { id: string; label: string; target: string }
export interface DeskMachineState { id: string; label: string; remote: boolean; fallback?: boolean; notice?: string }
export type MachineProbeKind = 'ok' | 'unreachable' | 'unknown-host' | 'auth' | 'host-key' | 'no-tmux' | 'no-python' | 'no-bash' | 'version' | 'error';
/** follow-you desks: one machine in "Your machines" (this computer is not listed: its desks are the local ones). */
export interface MachineDesksInfo {
    machineId: string; label: string; target: string;
    /** awake = answered now; asleep = answered before but not now (lid closed, sleeping, offline); offline = never answered. */
    state: 'awake' | 'asleep' | 'offline' | 'error';
    message: string; ms: number; os?: string;
    helper: boolean; helperKit?: string; versionOk: boolean; upSeconds?: number; clients?: number;
    autostart: boolean; linger?: boolean; lastSeen?: number; oldDesks?: number;
    desks: { workspaceId: string; name: string; state: string; stations: string[]; tabs: { id: string; name: string; kind: string; state: string; busy: boolean }[] }[];
}
export interface MachineProbe { ok: boolean; kind: MachineProbeKind; message: string; ms: number; os?: string; arch?: string; tmux?: string; python?: string; agents?: string[] }
/** One row of the workspace board: live metadata plus the stations bound to it. */
export interface WorkspaceSummary extends SessionWorkspace {
    stations: string[];
}
/** Scroll state of a view (tmux history), as the bridge reports it. */
export interface ViewModes {
    history: number;
    scrollOffset: number;
    bracketedPaste: boolean;
}
export interface FindResult { query: string; index: number; count: number }
export interface CopyResult { text: string; chars: number; lines: number }
export interface PasteResult { bracketed: boolean; bytes: number }
/** A pane-originated OSC 52 write offered to the browser for an explicit copy click. */
export interface RuntimeClipboardNotification {
    viewId: string;
    text: string;
    chars: number;
    /** The browser must use a user gesture. The runtime never reads a clipboard. */
    userGestureRequired: true;
    /** This DTO is write-only; no response or clipboard read is supported. */
    writeOnly: true;
}
export interface RuntimeColorMetadata {
    /** Exact sRGB CSS colours for each parser cell, including defaults. */
    foreground: string[][];
    background: string[][];
}
export interface RuntimeLimits {
    workspaces: number;
    tabsPerWorkspace: number;
    views: number;
}
export interface IdleSleepSettings {
    authorized: boolean;
    afterSeconds: number;
    detail: string;
}
export interface ResumeResult { workspace: SessionWorkspace; detail: string; fresh: boolean }
/** Bridge-enforced paste limit (bytes of UTF-8). */
export const PASTE_MAX_BYTES = 256 * 1024;
export interface RuntimeFrame {
    sequence: number;
    cols: number;
    rows: number;
    lines: string[];
    /** Authoritative parser cells: full glyph/combining sequence; '' is a wide continuation. */
    cells?: string[][];
    foreground?: string[];
    background?: string[];
    palette?: Record<string, string>;
    /** Optional exact sRGB colours. Legacy palette fields stay unchanged. */
    truecolor?: RuntimeColorMetadata;
    cursor?: { x: number; y: number; visible: boolean };
    /** Lines of tmux history above the screen. */
    history?: number;
    /** Lines scrolled back from the live screen (0 = live). */
    scrollOffset?: number;
    /** Bells rung in this view since it attached (a count; nothing is played). */
    bell?: number;
    /** Whether the app in the pane enabled bracketed paste. */
    bracketedPaste?: boolean;
}
export interface RuntimePoll {
    state: 'connecting' | 'live' | 'detached' | 'error';
    frame?: RuntimeFrame;
    workspace?: SessionWorkspace;
    detail?: string;
}
/** Local, single-user backend. No bridge credentials are returned to the browser. */
export interface OmoRuntimeService {
    /** With a workspaceId: the status of the machine that runs that desk (ssh-desks). */
    status(input?: { workspaceId?: string }): Promise<HostStatus>;
    setIdleSleep(input: { authorized: boolean; afterSeconds?: number }): Promise<IdleSleepSettings>;
    /**
     * host-lock: the Try again button. Starts this window's runtime again, replacing the Omo runtime that holds this
     * computer's desk folder only when no window uses it (never one in use; desks keep running in tmux).
     */
    fixHost?(): Promise<HostStatus>;
    openWorkspace(input: { stationId: string; projectUri: string; name: string; profile?: string }): Promise<SessionWorkspace>;
    getWorkspace(workspaceId: string): Promise<SessionWorkspace>;
    newTab(input: { workspaceId: string; kind: AgentKind; name?: string; profile?: string; confirmedStart: boolean }): Promise<SessionWorkspace>;
    renameTab(input: { workspaceId: string; tabId: string; name: string }): Promise<SessionWorkspace>;
    closeTab(input: { workspaceId: string; tabId: string; confirmedClose: boolean }): Promise<SessionWorkspace>;
    reviveTab(input: { workspaceId: string; tabId: string; confirmedStart: boolean }): Promise<SessionWorkspace>;
    /** r5: re-run a shell tab's last submitted command in that tab (one click; the host refuses busy tabs). */
    rerunTab(input: { workspaceId: string; tabId: string }): Promise<SessionWorkspace>;
    attach(input: { workspaceId: string; tabId: string; cols: number; rows: number; stationId?: string }): Promise<{ viewId: string; stationId?: string; tabId: string }>;
    poll(input: { viewId: string; afterSequence: number }): Promise<RuntimePoll>;
    /** Consume one pane-originated OSC 52 write notification. This is not a clipboard read. */
    takeClipboardNotification(input: { viewId: string }): Promise<RuntimeClipboardNotification | undefined>;
    input(input: { viewId: string; data: string }): Promise<void>;
    resize(input: { viewId: string; cols: number; rows: number }): Promise<void>;
    detach(viewId: string): Promise<void>;
    // --- advanced parity (additive) ---
    listWorkspaces(): Promise<WorkspaceSummary[]>;
    renameWorkspace(input: { workspaceId: string; name: string }): Promise<SessionWorkspace>;
    deleteWorkspace(input: { workspaceId: string; confirmedDelete: boolean; confirmedBusy?: boolean }): Promise<{ deleted: boolean; detail: string }>;
    bindStation(input: { stationId: string; projectUri: string; workspaceId: string }): Promise<SessionWorkspace>;
    setWorkspaceProfile(input: { workspaceId: string; profile: string }): Promise<SessionWorkspace>;
    setKeepAwake(input: { workspaceId: string; on: boolean }): Promise<SessionWorkspace>;
    resumeAgent(input: { workspaceId: string; tabId: string; confirmedStart: boolean }): Promise<ResumeResult>;
    scroll(input: { viewId: string; lines: number }): Promise<ViewModes>;
    wheel(input: { viewId: string; notches: number; x?: number; y?: number }): Promise<ViewModes>;
    find(input: { viewId: string; query: string; step: number }): Promise<FindResult>;
    copyText(input: { viewId: string; x1: number; y1: number; x2: number; y2: number; unit?: 'char' | 'word' | 'line' }): Promise<CopyResult>;
    clearHistory(input: { viewId: string; confirmedClear: boolean }): Promise<ViewModes>;
    paste(input: { viewId: string; text: string }): Promise<PasteResult>;
    // --- host desks (additive): a shared room's desks run on the room's host computer, with the person's OWN SSH login there. ---
    /** Opens the desk on the host or says why not. It NEVER opens on this computer instead. */
    openHostDesk?(input: { stationId: string; projectUri: string; name: string; host: HostDeskTarget; /** the person asked again: do not wait out the pause after a failure */ retry?: boolean }): Promise<HostDeskResult>;
    /** The login name this person saved for that host ('' = none yet, so Omo asks and does not connect). */
    hostLogin?(input: { address: string }): Promise<string>;
    setHostLogin?(input: { address: string; user: string }): Promise<void>;
    // --- ssh-desks (additive): machines a desk can run on. Nothing here ever carries a key or password. ---
    listMachines?(): Promise<{ machines: DeskMachine[]; desks: Record<string, string> }>;
    saveMachine?(input: { id?: string; label?: string; target: string }): Promise<DeskMachine>;
    removeMachine?(id: string): Promise<void>;
    testMachine?(input: { label?: string; target: string }): Promise<MachineProbe>;
    /** machineId '' = this computer (the default). */
    setDeskMachine?(input: { stationId: string; machineId: string }): Promise<void>;
    // --- follow-you desks (additive) ---
    /** Every saved machine: awake/asleep, helper version, autostart, and the desks it shares with every Omo window. */
    listMachineDesks?(): Promise<MachineDesksInfo[]>;
    /** Point a desk at a desk that already runs on that machine (made by any Omo window). */
    useSharedDesk?(input: { stationId: string; projectUri: string; machineId: string; workspaceId: string }): Promise<void>;
    /** Opt-in: keep that machine's desk helper running after a restart (launchd / systemd user unit). Never sudo. */
    setMachineAutostart?(input: { machineId: string; on: boolean }): Promise<{ ok: boolean; on: boolean; message: string }>;
}
export const OmoRuntimeService = Symbol('OmoRuntimeService');
