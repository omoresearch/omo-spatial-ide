import { activeKit } from '../common/world-style-kits'; // look7
import { looksLikeApproval } from './notifications-hub'; // look7
import { plainSentence } from '../common/plain-error'; // look7
import { MessageService } from '@theia/core/lib/common/message-service';
import { WindowService } from '@theia/core/lib/browser/window/window-service'; // look7
import { starterTheme } from './starter-world'; // world-ui (g)
import { worldLoadGate } from './world-load-gate'; // r6
import * as React from 'react';
import { injectable, inject, postConstruct, optional } from '@theia/core/shared/inversify';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import type { Message } from '@lumino/messaging';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { FileDialogService } from '@theia/filesystem/lib/browser/file-dialog/file-dialog-service';
import URI from '@theia/core/lib/common/uri';
import { RoomScene, Workstation, TerminalWorkstation, ScreenPoint, MonitorFrame, CodeReviewFrame } from './room-scene';
import { RoomState, RoomTheme, parseRoomState } from '../common/room-state';
import { exportRoomPreset, parseRoomPreset, ROOM_PRESET_FILENAME, ROOM_PRESET_MAX_BYTES } from '../common/room-preset';
import { exportWorldPreset, exportStationSetupPreset, parseAnyRoomPreset, stationConfigFromSetup, WORLD_PRESET_FILENAME, WORLD_PRESET_MAX_BYTES } from '../common/world-preset'; // w2:templates
import { readWorld, validateWorld, worldFromRoomV1, worldStorageKey } from '../common/world-model'; // w2:templates
import type { WorldOp, WorldSpec } from '../common/world-model'; // w2:templates; t2:regress WorldOp
import { hqFloorOps, railEntries } from '../common/hq-floors'; // HQ floors
import { addFloorOps, MAX_FLOORS, railKeyTarget } from '../common/floor-size'; /* space:rooms C */
import { floorRooms } from '../common/world-model'; /* space:rooms C */
import { WorldPresetPanel } from './world-preset-panel'; // w2:templates
import { starterWorldEntries, starterWorld as starterTemplateWorld } from '../common/starter-worlds'; // r4
import { worldUndoEntries } from './world-undo-palette'; // r4
import { ROOM_LAYOUTS, ROOM_KITS } from '../common/player-state';
import type { RoomLayoutId, RoomKitId, PlayerPose } from '../common/player-state';
import { OmoRuntimeService } from '../common/runtime-protocol';
import type { RuntimeFrame } from '../common/runtime-protocol';
import { RuntimeConsoleController, RuntimeConsoleState, StationBinding } from './runtime-console-controller';
import { WorldStations, StationInfo, WORLD_CHANGED_EVENT, loadWorld, linkedEntities, saveWorldOps, stationInfos, lockedLayoutReason } from './world-stations'; // w2:runtime
import type { BindingContext, WorldChangedDetail } from './world-stations'; // w2:runtime
import { RuntimeConsoleStrip, YourMachines } from './runtime-console-strip'; // follow-you: Your machines
import { OmoWebService, WebSurfaceFrame } from '../common/web-runtime-protocol';
import { WebSurfaceController, WebWallState } from './web-surface-controller';
import { WebSurfaceStrip } from './web-surface-strip';
import { normalizeWebUrl } from '../common/web-url';
import { OmoPresenceService, PresenceJoin } from '../common/presence-protocol';
import { PresenceController, PresenceState } from './presence-controller';
import { PresenceStrip } from './presence-strip';
import { PLAYER_HOME } from '../common/player-state';
import { GitReviewService } from '../common/git-review-protocol';
import type { GitReviewSnapshot } from '../common/git-review-protocol';
import { GitReviewController, GitReviewState } from './git-review-controller';
import { GitReviewPanel } from './git-review-panel';
import { TaskOverviewPanel } from './task-overview-panel';
import { TaskWorkspaceService } from '../common/task-workspace-protocol';
import { TaskWorkspacePanel } from './task-workspace-panel';
import { scopeTaskWorkspaceService } from './task-workspace-controller';
import { AgentWorkflowPanel } from './agent-workflow-panel';
import type { TaskWorkspaceAuthority } from './task-handoff';
import { readStationRecipes, writeStationRecipes, makeStationRecipe, readStationLocks, writeStationLocks, recipesForStation } from './station-recipe';
import type { StationLocks } from './station-recipe';
import type { StationRecipe } from './station-recipe';
import { StationRecipePanel } from './station-recipe-panel';
import { defaultStationLink, readStationLink, writeStationLink, webWallDistance } from './station-link';
import type { StationLink } from './station-link';
// --- omo voice lane (mount hook): room voice, talk-to-agent dictation, agent avatars ---
import { VoiceHub } from './voice-hub';
import { RemoteRoomController, RoutedPresenceService } from './remote-room-controller'; // w2:mp-client
import { RemoteRoomChip, RemoteRoomPanel, RemoteRoomPopover } from './remote-room-panel'; // w2:mp-client
import { DeskWatchController } from './desk-watch-controller'; // presence v1
import { DeskWatchSection, DeskWatchWindow } from './desk-watch-panel'; // presence v1
import { OmoRemoteRoomService } from '../common/remote-room-protocol'; // w2:mp-client
import { VoicePanel } from './voice-panel';
import { OmoVoiceSettingsService } from '../common/voice-settings-protocol'; // w2:voice
// --- end omo voice lane ---
// --- omo parity2 lane (mount hook): room chat, agent notifications, follow/teleport, name colours, speaking HUD ---
import { HudHub } from './hud-hub';
import { HudOverlay } from './hud-overlay';
// --- end omo parity2 lane ---
// --- omo focus lane (mount hook): attach-to-screen + full-screen terminal ---
import { FocusMode } from './focus-mode';
import { FocusOverlay } from './focus-overlay';
import { CONTEXT_LOST_MESSAGE } from './context-loss'; // agent-devs fix 1
import { ShortcutsLane } from './shortcuts-lane'; // omo keys6 lane
import { OmoImmersiveService } from './immersive-service'; // omo immersive lane
import { WorldTopBar, WorldView } from './world-topbar'; // world-ui: the one slim top bar
import { ShapeMode } from './shape-mode'; // shape (its import also registers Space before any room exists)
import { CommandPalette, PaletteCommand, isPaletteKey, inMonacoEditor, PALETTE_TOGGLE_EVENT } from './command-palette'; // world-ui
import { SettingsSheet, SheetSection } from './settings-sheet'; // world-ui
import { WORLD_LOOKS, readWorldLook, saveWorldLook, type WorldLookId } from './world-look-choice'; // look3: Settings > World look
import { Icon } from './icons'; // omo immersive lane
// w2:admin (mount hook) — in-world World admin console
import { AdminController, AdminState, LocalAdminWorldStore, ADMIN_TOGGLE_EVENT, bindAdminKeys } from './admin-controller';
import type { AdminWorldStore } from './admin-controller';
import { AdminPanel } from './admin-panel';
import { WorldAdminService } from '../common/world-admin-protocol';
import { sceneControls as adminSceneControls } from './focus-screen';
// end w2:admin
import { AgentSignalsService } from '../common/agent-signals-protocol'; // w2:agents
import { AgentsPanel } from './agents-panel'; // w2:agents
import { AgentSignalPoller } from './agent-signal-poller'; // w2:agents
import type { DeskId } from './agent-avatars'; // w2:integrate
// --- end omo focus lane ---
import { WorldStore } from './world-store'; // w2:build
import { BuildMode } from './build-mode'; // w2:build
import { BuildPanel, BuildToggle } from './build-panel'; // w2:build
// --- w2:onboard (mount hook): prompt-to-world onboarding; see onboarding-flow.tsx ---
import { OnboardingFlow } from './onboarding-flow';
import { OnboardingPlanBackend } from './onboarding-admin';
import { OnboardingWorldSink, saveOnboardingWorld, readLocalWorld } from './onboarding-store';
import { v1RoomFor } from './onboarding-planner';
import { FirstMinute, firstMinuteEnabled } from './first-minute'; // promise:onboarding
import { MindImportService } from '../common/mind-import-protocol'; // promise:onboarding
import { OmoHomeService } from '../common/home-protocol'; // ide-home
import { HomeController } from './home-controller'; // ide-home
import { HomeScreen } from './home-screen'; // ide-home
import { OmoSeatService } from './seat-service'; // ide-home
import { CLAUDE_PANEL_DESK } from './notifications-hub'; // look7
import { normaliseRoomCode } from '../common/room-code'; // look7
import { OmoClaudePanel } from './claude-panel'; // ide-home
import { ApplicationShell } from '@theia/core/lib/browser/shell/application-shell'; // look7
import { starterWorld } from './starter-world'; // ide-home
import { HOME_SHOW_EVENT } from './home-contribution'; // ide-home
import { readRooms, recordVisit, roomEntries, readyDeskIds, WorkspaceActivity } from '../common/project-rooms'; /* rooms spike */
import { classifyDesks, setDeskPriority } from './desk-activity'; // w3:perf
import { SharedPointerController, PointerScene } from './shared-pointer-controller'; // promise:share
import { PRESENCE_COLOUR_HEX } from '../common/presence-protocol'; // promise:share
import { cleanShareWorld, shareWorld, openWorldFile, WORLD_FILE_EXT, WORLD_FILE_MAX_BYTES } from '../common/world-share'; // promise:share (L7)
import { planDataWorld } from '../common/world-admin-rules'; // promise:share (L7)
import type { FolderReader } from '../common/world-data'; // promise:share (L7)
import { DataWorldDialog } from './data-world-dialog'; // promise:share (L7)
import type { WorldShareActions } from './remote-room-panel'; // promise:share (L7)
import { OmoAgent } from './omo-agent-ui'; // promise-agent
import { OmoPagesService } from '../common/omo-pages-protocol'; // promise-agent
import { pageStateFrom, PAGE_REFRESH_MS } from '../common/omo-pages'; // promise-agent
import { RuntimeSnapshot, ReturnRecord, returnRecord, sinceYouLeft } from '../common/omo-agent'; // promise-agent
import { mergeStatus } from '../common/agent-status-signals'; // promise-agent
import { worldFromPack, worldPackId } from '../common/world-pack'; // World Director
import type { WorldPack } from '../common/world-pack'; // World Director
import { isLoopbackUrl } from '../common/host-desk';
import { hereWords, type DeskWhere } from './host-desk-notice';
import { areaLinksFor, boardLink, ROOM_AREAS_STALE_MS } from '../common/room-areas'; // shared room areas
import { addAcks, applyAcks, areaLoopCards, areaViews, deskLoopCards, doneCheckIds, needsYouList, paletteLoopRows, parseLoopSource, readAcks, toLoops, DEMO_AREAS, LOOPS_ACK_KEY, PROJECT_SOURCE_STALE_MS, type AreaView, type DeskAgentInput, type Loop, type LoopAcks, type LoopSourceDoc } from '../common/open-loops'; // open loops v1
import { roomRect } from '../common/world-model'; // open loops v1
// --- end w2:onboard ---

export const TERMINAL_STATION_ID = 'terminal-1';
// w2:runtime — stations come from the WorldSpec (WorldStations). Ids are strings; the scene/focus types keep
// their legacy unions for merge compatibility, so station ids are cast where they cross into them.
const asDesk = (id: string): TerminalWorkstation => id as TerminalWorkstation;

const CAMERA = { azimuth: 0.56, elevation: 0.61, distance: 24 };
const THEMES = {
    station: { title: 'Space station', eyebrow: 'ORBITAL / 01', description: 'A quiet observatory for your next big idea.', symbol: '◉' },
    jungle: { title: 'Prehistoric jungle', eyebrow: 'EXPEDITION / 02', description: 'A green retreat. Room to think, space to build.', symbol: '✳' },
    skyline: { title: 'Manhattan skyline', eyebrow: 'FLOOR 61 / 03', description: 'A glass penthouse floor above the city at dusk.', symbol: '▲' } // sky:render
};

function SceneView(props: { theme: RoomTheme; layout: RoomLayoutId; kit: RoomKitId; camera: RoomState['camera']; onSelect: (station: Workstation, point?: ScreenPoint) => void; onTextSelect: (station: TerminalWorkstation) => void; onCamera: (camera: RoomState['camera']) => void; walk: boolean; terminalFrames: Record<TerminalWorkstation, MonitorFrame>; webFrame?: WebSurfaceFrame; onInstance?: (scene: RoomScene | undefined) => void; onInput: (text: string) => void; onPaste: (text: string) => void; onScroll?: (delta: number) => void; onWebScroll?: (point: ScreenPoint, deltaY: number, deltaX: number) => void; onMessage: (text: string) => void; onShortcut?: (shortcut: 'new-shell' | 'select-tab-2' | 'workspace-picker') => void; onOpenLink?: (url: string, station?: string) => void; onPose?: (pose: PlayerPose) => void; children?: React.ReactNode }): React.ReactElement {
    const host = React.useRef<HTMLDivElement>(null);
    const instance = React.useRef<RoomScene | undefined>(undefined);
    const callbacks = React.useRef(props); callbacks.current = props;
    const [error, setError] = React.useState('');
    const [ready, setReady] = React.useState(false);
    const [mode,setMode]=React.useState<'walk'|'overview'>(props.walk?'walk':'overview');
    const [lost,setLost]=React.useState(false); const [rebuild,setRebuild]=React.useState(0); // agent-devs fix 1
    React.useEffect(()=>{setMode(props.walk?'walk':'overview');},[props.walk]);
    React.useEffect(()=>{if(instance.current&&instance.current.mode!==mode)instance.current.setNavigation(mode);/* look7: a second call closed the desk screen that was just opened */if(instance.current)callbacks.current.onPose?.(instance.current.getPlayerPose());/* w3:perf: overview <-> walk re-ranks desks via poseChanged */},[mode]);
    React.useEffect(()=>{instance.current?.setTerminalFrames(props.terminalFrames);},[props.terminalFrames]);
    React.useEffect(()=>{if(props.webFrame)instance.current?.setWebFrame(props.webFrame);else instance.current?.clearWebFrame();},[props.webFrame]);
    React.useEffect(() => {
        if (!host.current) return;
        setError(''); setReady(false);
        // r6: editor first, for real. Creating the scene (WebGL context, 4096² shadow map, environment, first draw) took
        // 3.75 s of main thread on the PC right after "seated", so the code file opened at 8.6 s. Build it once the
        // gate opens (the code is open with the keys in it, or the person stood up, or the backstop).
        let cancelled = false; let dispose: (() => void) | undefined;
        void worldLoadGate.whenOpen().then(() => { if (cancelled || !host.current) return; dispose = mount(host.current); });
        return () => { cancelled = true; dispose?.(); };
    }, [props.theme, props.layout, props.kit, rebuild]);
    const mount = (el: HTMLElement): (() => void) => {
        const scene = new RoomScene(el, { theme: props.theme, layout: props.layout, kit: props.kit, camera: props.camera, walk: mode==='walk',
            onInput: text=>callbacks.current.onInput(text),onPaste:text=>callbacks.current.onPaste(text),onScroll:delta=>callbacks.current.onScroll?.(delta),onWebScroll:(point,dy,dx)=>callbacks.current.onWebScroll?.(point,dy,dx),onMessage:text=>callbacks.current.onMessage(text),
            onShortcut: shortcut=>callbacks.current.onShortcut?.(shortcut), onOpenLink:(url,station)=>callbacks.current.onOpenLink?.(url,station), onPose:pose=>callbacks.current.onPose?.(pose),
            onSelect: (action,point) => callbacks.current.onSelect(action,point), onCameraChange: camera => callbacks.current.onCamera(camera),
            onTextSelect: station => callbacks.current.onTextSelect(station),
            onReady: () => setReady(true), onError: message => setError(message),
            onContextLost: isLost => { if (isLost) setLost(true); else { setLost(false); setRebuild(n => n + 1); } } }); // agent-devs fix 1
        instance.current = scene;scene.setTerminalFrames(callbacks.current.terminalFrames);if(callbacks.current.webFrame)scene.setWebFrame(callbacks.current.webFrame);callbacks.current.onInstance?.(scene);
        return () => { scene.dispose(); instance.current = undefined; callbacks.current.onInstance?.(undefined); };
    };
    return <div className={`omo-scene-wrap ${mode==='walk'?'omo-walking':''}`} data-theme={props.theme} data-navigation={mode}>
        <div ref={host} className="omo-scene" data-testid="omo-scene" data-ready={ready ? 'true' : 'false'} />
        {lost && <div className="omo-render-error" role="alert" data-testid="context-lost"><strong>The 3D view stopped.</strong><p>{CONTEXT_LOST_MESSAGE}</p>
            <button type="button" data-testid="context-lost-reload" onClick={() => { setLost(false); setRebuild(n => n + 1); }}>Reload 3D view</button></div>}
        {error && <div className="omo-render-error" role="alert"><strong>3D rendering could not start.</strong><p>{error}</p><p>The project terminal and editor are still available from the toolbar.</p></div>}
        {mode==='walk'&&<div className="omo-crosshair" aria-hidden="true">+</div>}
        {props.walk&&<div className="omo-navigation-switch"><button data-testid="walk-mode" aria-pressed={mode==='walk'} onClick={()=>setMode('walk')}>First person</button><button data-testid="overview-mode" aria-pressed={mode==='overview'} onClick={()=>setMode('overview')}>Overview</button></div>}

        <div className="omo-scene-controls"><span>{mode==='walk'?'WASD · Drag to look · Shift+drag text · Shift+double/triple-click word/line · Ctrl+Shift+C copy · Esc':'Drag to orbit · Scroll to zoom'}</span><button aria-label="Reset room camera" onClick={() => instance.current?.resetCamera()}>↺ Reset view</button></div>
        {props.children}
    </div>;
}

function safeStorage(): Storage | undefined { try { return window.localStorage; } catch { return undefined; } }

/** Ctrl+K commands that do not need the World in front (or that bring it forward themselves). */
export const STAYS_SEATED = /^(?:sit-at-desk|open-project|new-project-room|project-room-.+|world-share|voice|leave-room|desk-(?!web$|mirror$).+)$/;
@injectable()
export class OmoWorldWidget extends ReactWidget {
    static readonly ID = 'omo-world';
    @inject(WorkspaceService) protected readonly workspace!: WorkspaceService;
    @inject(OmoRuntimeService) protected readonly runtime!: OmoRuntimeService;
    @inject(OmoWebService) protected readonly webRuntime!: OmoWebService;
    @inject(OmoPresenceService) protected readonly presenceService!: OmoPresenceService;
    @inject(GitReviewService) protected readonly gitReviewService!: GitReviewService;
    @inject(TaskWorkspaceService) protected readonly taskWorkspaceService!: TaskWorkspaceService;
    @inject(EditorManager) protected readonly editors!: EditorManager;
    @inject(FileService) protected readonly files!: FileService;
    @inject(FileDialogService) protected readonly dialogs!: FileDialogService;
    @inject(OmoImmersiveService) protected readonly immersive!: OmoImmersiveService; // omo immersive lane
    // --- w2:admin (mount hook) ---
    @inject(WorldAdminService) protected readonly worldAdminService!: WorldAdminService;
    private admin?: AdminController;
    private adminState?: AdminState;
    private adminLocalStore?: LocalAdminWorldStore;
    /** STUB until the build lane's WorldStore is mounted here: replace with that store. */
    private adminStore = (): AdminWorldStore | undefined => {
        // w2:integrate — the admin plans against the SAME WorldStore build mode uses (one pending proposal, one undo stack).
        const shared = this.currentWorldStore();
        if (shared) return { get world() { return shared.world; },
            propose: proposal => { shared.propose({ ...proposal }); },
            apply: () => shared.apply(),
            discard: () => shared.discard(),
            undo: () => shared.undo(), get undoLabel() { return shared.undoLabel; }, redo: () => shared.redo(), get redoLabel() { return shared.redoLabel; }, get redoRemoves() { return shared.redoRemoves; }, // smart-arrange: "undo that"
            subscribe: listener => shared.onChange(() => listener()) };
        if (!this.project || !this.room || this.configuring) return undefined;
        const uri = this.project.toString();
        if (!this.adminLocalStore || this.adminLocalStore.projectUri !== uri) this.adminLocalStore = new LocalAdminWorldStore(safeStorage(), uri, this.room);
        else this.adminLocalStore.syncRoom(this.room);
        return this.adminLocalStore;
    };
    // --- end w2:admin ---
    // --- w2:onboard: optional admin planner + WorldStore sink (unbound = offline planner + localStorage) ---
    @inject(OnboardingPlanBackend) @optional() protected readonly onboardingPlanner?: OnboardingPlanBackend;
    @inject(OnboardingWorldSink) @optional() protected readonly onboardingSink?: OnboardingWorldSink;
    private onboardingClassic = false;
    // promise:onboarding — the first minute (welcome -> your mind's home -> bring your mind -> ready) on a true first run.
    @inject(MindImportService) @optional() protected readonly mindImport?: MindImportService;
    private firstMinuteDone = false;
    // --- ide-home: start in your project (home screen / seated at desk 1). See home-controller.ts. ---
    @inject(OmoHomeService) @optional() protected readonly homeService?: OmoHomeService;
    @inject(OmoSeatService) protected readonly seat!: OmoSeatService;
    @inject(ApplicationShell) protected readonly appShell!: ApplicationShell; // look7 K131
    @inject(MessageService) protected readonly messages!: MessageService; // look7
    @inject(WindowService) protected readonly windows!: WindowService; // look7
    @inject(OmoClaudePanel) @optional() protected readonly claudePanel?: OmoClaudePanel;
    private home?: HomeController;
    private homeController(): HomeController {
        return this.home ??= new HomeController({
            project: () => this.project, hasRoom: () => !!this.room, world: () => this.currentWorldStore()?.world ?? this.savedWorld(),
            createStarterRoom: async () => { if (this.room || !this.project) return; const w = starterWorld(this.draftName || this.project.path.base); if (w) await this.onboardingCreate(w); else this.createRoom(); this.feedback = ''; this.update(); this.readyRoom(); },
            focusWorld: () => { // look7 K105: after a reopen WASD did nothing until a click
                let tries = 0; const go = (): void => {
                    if (this.isDisposed || this.seat.seated || this.paletteOpen || ++tries > 80) return;
                    const a = document.activeElement, el = this.focusMode.controls?.element;
                    if (a && a !== document.body && a !== this.node && a !== el) return; // a person or a dialog has the keys
                    if (el?.isConnected) { this.refocusWorld(); if (document.activeElement === el && tries > 12) return; }
                    window.setTimeout(go, 250);
                }; go(); },
            placeAt: pose => { // the scene and its world load after the room: retry for a few seconds, then place once
                let tries = 0; const go = (): void => { const c = adminSceneControls(this.worldScene), canvas = this.node.querySelector<HTMLCanvasElement>('canvas[data-testid="omo-world-canvas"]');
                    if (c && canvas?.dataset.worldName) { if (canvas.dataset.styleKit) { canvas.dataset.seatPose = 'kit-arrival'; return; } /* a kit's arrival is already the seat behind the desk row, facing the view */
                        c.pose = { ...c.pose, ...pose }; this.worldScene?.invalidate(); canvas.dataset.seatPose = `${pose.x.toFixed(2)},${pose.z.toFixed(2)}`; return; }
                    if (++tries < 60 && !this.isDisposed) window.setTimeout(go, 200); }; go(); },
            update: () => this.update()
        }, { service: this.homeService, workspace: this.workspace, windows: this.windows, dialogs: this.dialogs, files: this.files, editors: this.editors, seat: this.seat, claude: this.claudePanel });
    }
    /** ide-home: the open-project home screen or seating decided the first run; the old first-run screens stay away. */
    private homeOwnsFirstRun(): boolean { return this.homeController().suppressOnboarding; }
    // --- rooms spike: walk between project rooms (Ctrl+K > Rooms), generate a ready room for a new project ---
    private roomActivity: WorkspaceActivity[] = [];
    private async refreshRoomActivity(): Promise<void> {
        try { const list = await this.runtime.listWorkspaces(); this.roomActivity = list.map(w => ({ projectUri: w.projectUri, tabs: w.tabs.map(t => ({ busy: t.busy, state: t.state, kind: t.kind })) })); if (this.paletteOpen) this.update(); } catch { /* runtime not ready */ }
    }
    /** Leave this room for another project's room. Desks here keep running (tmux); the other room's desks re-attach. */
    private goToRoom(path: string): void { this.closePalette(); void this.homeController().openRoom(path).then(gone => { if (gone) { if (this.seat.seated) void this.messages.warn(gone); else this.note(gone, 12000, true); this.update(); } }); }
    private newProjectRoom = (): void => { this.closePalette(); void (async () => {
        const { SingleTextInputDialog } = await import('@theia/core/lib/browser/dialogs');
        const name = await new SingleTextInputDialog({ title: 'New project room', placeholder: 'Project name', initialValue: '', validate: v => v.trim() ? '' : 'Type a name' }).open();
        if (name?.trim()) this.homeController().newProject(name.trim());
    })(); };
    /** Generate-a-room: a new room arrives with desk 1's shell live in the project folder (never an agent). */
    private noteVisit(): void { if (this.room && this.project) recordVisit(safeStorage(), this.project.path.fsPath(), this.shownWorldName() || this.project.path.base, Date.now()); }
    private readyRoom(): void {
        this.noteVisit(); // a first visit: the room is made after initialize(), so record it here too
        const ctx = this.bindingContext(); if (!ctx || !this.room) return;
        for (const id of readyDeskIds(this.stationList)) { const binding = this.stations.binding(id, ctx), c = this.stations.controller(id); if (binding && c) void c.bind(binding).catch(() => undefined); }
    }
    // --- end ide-home ---
    // --- open loops v1: door signs + Ctrl+K from the loop source (GET /omo-loops.json) and the desk agents in each room ---
    private loopViews: AreaView[] = [];
    private loopList: Loop[] = [];
    private loopDoc?: LoopSourceDoc;
    private loopDocOkAt = 0;
    private loopsShared(): boolean { return this.presenceState.phase === 'joined' || !!this.worldStore?.remoteActive; }
    private loopWorld(): WorldSpec | undefined { return this.currentWorldStore()?.world ?? this.worldScene?.currentWorld(); }
    /** The room (label) a floor point is in, or undefined outside every room. */
    private loopRoomAt(x: number, z: number): string | undefined {
        for (const e of this.loopWorld()?.entities ?? []) if (e.kind === 'room') { const r = roomRect(e); if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) return e.label ?? e.id; }
        return undefined;
    }
    /** Desk agents (Claude/Codex/Hermes/dsh tabs) as loops of the room each desk stands in; idle/exited are not loops. */
    private askedSince = new Map<string, number>(); // look7: when the question first showed, so "oldest first" is true
    private panelSince = 0;
    private panelTold = false;
    private openClaudePanel(): void { this.closeWorkspacePanels(); void (async () => { if (this.seat.available && !this.seat.seated) this.seat.sit(false); await this.seat.deskReady.catch(() => undefined); await new Promise(r => window.setTimeout(r, 250)); /* the desk moves the keys to the code first; an answer typed too early went into the file */ await this.claudePanel?.reveal(true); })(); }
    private deskLoopInputs(now: number): DeskAgentInput[] {
        const out: DeskAgentInput[] = [], tabRefs: string[] = [];
        for (const info of this.stationList) {
            const ws = this.deskState(info.id).workspace; if (!ws) continue;
            const area = (info.position && this.loopRoomAt(info.position.x, info.position.z)) || this.shownWorldName() || 'This room';
            for (const tab of ws.tabs) {
                if (tab.kind === 'shell') continue;
                tabRefs.push(`${ws.id}:${tab.id}:${tab.kind}`);
                const readings = [...(this.agentSignalPoller?.get(`${info.id}:${tab.id}`) ?? [])], st = this.deskState(info.id);
                // look7: without the opt-in Claude hook nothing said "needs you"; the approval question on the screen does
                if (st.phase === 'live' && st.activeTabId === tab.id && looksLikeApproval(st.lines)) { const k = `${info.id}:${tab.id}`; if (!this.askedSince.has(k)) this.askedSince.set(k, now); readings.push({ status: 'waiting-approval', source: 'screen', at: now }); }
                else this.askedSince.delete(`${info.id}:${tab.id}`);
                if (!readings.length) continue;
                const m = mergeStatus(readings, now);
                out.push({ desk: info.id, deskName: info.name, tabId: tab.id, agent: tab.name || tab.kind, status: m.status, at: m.at, ...(m.source === 'screen' ? { since: this.askedSince.get(`${info.id}:${tab.id}`) } : {}), area });
            }
        }
        // look7: the Claude side panel waited and nothing in the world said so
        const waits = this.claudePanel?.waiting() ?? false;
        if (waits !== !!this.panelSince) this.panelSince = waits ? now : 0;
        if (waits ? !this.panelTold && !this.seat.seated : this.panelTold) { this.panelTold = waits; this.hudHub?.notices.panelWaiting(waits); }
        if (waits) out.push({ desk: CLAUDE_PANEL_DESK, deskName: 'Side panel', tabId: 'claude', agent: 'Claude', status: 'waiting-approval', at: now, since: this.panelSince, area: this.shownWorldName() || 'This room' });
        this.node.dataset.loopDeskTabs = tabRefs.join(',');
        return out;
    }
    private readLoopAcks(): LoopAcks { try { return readAcks(safeStorage()?.getItem(LOOPS_ACK_KEY)); } catch { return {}; } }
    /** Done-check acknowledge: opening the room (walking in) or picking the loop closes it; kept in omo-rooms.json. */
    private acknowledgeLoops(ids: readonly string[]): void {
        if (!ids.length) return;
        try { safeStorage()?.setItem(LOOPS_ACK_KEY, JSON.stringify(addAcks(this.readLoopAcks(), ids, Date.now()))); } catch { /* storage full: the loop stays open */ }
        this.recomputeLoops();
    }
    private recomputeLoops(): void {
        const now = Date.now(), desks = deskLoopCards(this.deskLoopInputs(now));
        // shared room areas: in a shared room with areas everyone reads the server's signs; this computer's own cards stay out
        const roomAreas = this.remoteRoom?.state.status.phase === 'joined' ? this.remoteRoom.state.status.areas : undefined;
        if (roomAreas) {
            const mine = applyAcks(toLoops(areaLoopCards(roomAreas.areas), [], now), this.readLoopAcks());
            this.loopList = mine; this.loopViews = areaViews(roomAreas.areas.map(a => a.name), mine, now, { shared: true, sourceAgeMs: now - roomAreas.at, staleMs: ROOM_AREAS_STALE_MS });
            this.node.dataset.loopNeeds = needsYouList(mine).map(l => l.id).join(','); this.node.dataset.loopSource = 'room';
            this.worldScene?.setRoomLoops(new Map(this.loopViews.map(v => [v.area.toLowerCase(), v])), true);
            if (this.paletteOpen) this.update();
            return;
        }
        const loops = applyAcks(toLoops([...(this.loopDoc?.cards ?? []), ...desks], DEMO_AREAS, now), this.readLoopAcks());
        const rooms = (this.loopWorld()?.entities ?? []).filter(e => e.kind === 'room').map(e => (e.label ?? e.id));
        const areas = [...new Set([...rooms, ...(this.loopDoc?.source === 'kanban' ? DEMO_AREAS.map(r => r.area) : []), ...loops.map(l => l.area)])];
        // a project's own file: its age is the file's (an abandoned loops.json greys); a live board: the last good answer
        const project = !!this.loopDoc?.source.startsWith('project:');
        const sourceAt = this.loopDoc ? (project ? Math.min(this.loopDocOkAt, this.loopDoc.at) : this.loopDocOkAt) : now;
        let views = areaViews(areas, loops, now, { shared: this.loopsShared(), sourceAgeMs: now - sourceAt, staleMs: project ? PROJECT_SOURCE_STALE_MS : undefined });
        if (!this.loopDoc) views = views.filter(v => v.top); // desk agents only: rooms with nothing open keep their plain sign
        this.loopList = loops; this.loopViews = views;
        // test hooks (ids only, never titles): the needs-you order and the agent tabs that feed desk loops
        this.node.dataset.loopNeeds = needsYouList(loops).map(l => l.id).join(',');
        this.node.dataset.loopSource = this.loopDoc?.source ?? 'desks';
        this.worldScene?.setRoomLoops(new Map(views.map(v => [v.area.toLowerCase(), v])));
        if (this.paletteOpen) this.update();
    }
    /** shared room areas — a board or note stand in a shared room opens its Discord channel or thread. */
    private openBoard = (id: string): boolean => {
        const status = this.remoteRoom?.state.status; if (status?.phase !== 'joined') return false;
        const entity = this.loopWorld()?.entities.find(e => e.id === id), link = entity && boardLink(status.areas, entity); if (!link) return false;
        this.worldScene?.releaseTyping(); this.windows.openNewWindow(link.url, { external: true });
        this.feedback = `Opening ${link.label} in Discord.`; this.update();
        return true;
    };
    private areasKey = '';
    private loopTicks = 0;
    private loopBusy = false;
    private async refreshLoops(): Promise<void> {
        if (!this.room || document.visibilityState === 'hidden' || this.loopBusy) return;
        this.loopBusy = true;
        try {
            const root = this.project ? `?root=${encodeURIComponent(this.project.toString())}` : '';
            const res = await fetch(`/omo-loops.json${root}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
            this.node.dataset.loopFetch = `${++this.loopTicks}:${res.status}`;
            if (res.status === 404) { this.loopDoc = undefined; }
            else if (res.ok) { const doc = parseLoopSource(await res.json(), Date.now()); if (doc) { this.loopDoc = doc; this.loopDocOkAt = Date.now(); } }
            // other errors: keep the last good doc; its age greys the signs after SOURCE_STALE_MS
        } catch { /* server restarting: keep the last good view; try again on the next tick */ }
        finally { this.loopBusy = false; }
        this.recomputeLoops();
    }
    /**
     * Walking into a room acknowledges its done-check loops. Only a real change of room while walking counts: the first
     * pose after the world (re)loads only records where you are (opening the app inside a room acknowledges nothing),
     * and the record is reset when the world or project changes.
     */
    private loopSeat?: { world: string; room?: string };
    private loopPose(pose: PlayerPose): void {
        const world = `${this.project?.toString() ?? ''}|${this.loopWorld()?.name ?? ''}`, here = this.loopRoomAt(pose.x, pose.z);
        const prev = this.loopSeat; this.loopSeat = { world, room: here };
        if (!prev || prev.world !== world || prev.room === here || !here) return;
        if (this.node.querySelector('.omo-scene-wrap')?.getAttribute('data-navigation') === 'overview') return;
        this.acknowledgeLoops(doneCheckIds(this.loopList, here));
    }
    private loopRoomId(area: string): string | undefined {
        return this.loopWorld()?.entities.find(e => e.kind === 'room' && (e.label ?? e.id).toLowerCase() === area.toLowerCase())?.id;
    }
    private showDeskTurn = 0;
    /** look7 K131: bring the World to the front first, then give the keys to that desk. From the code view the editor stayed in front and took the Enter meant for an approval. */
    private showDesk(id: string, attach: () => void = () => this.focusMode.attachTo(id as TerminalWorkstation)): void {
        const go = (): void => { if (this.isDisposed) return; this.closeWorkspacePanels(); this.walkToStation(id); attach(); };
        if (!this.seat.seated && this.isVisible && this.node.contains(document.activeElement)) { go(); return; }
        (document.activeElement as HTMLElement | null)?.blur?.(); // no key may reach the open file while the view changes
        if (this.seat.seated) this.seat.stand(false);
        const turn = ++this.showDeskTurn, late = (): void => { if (turn === this.showDeskTurn && !this.seat.seated && !this.paletteOpen) go(); }; // the person did something else first
        void this.appShell.activateWidget(this.id).then(late, late);
    }
    private goToLoop(l: Loop): void {
        this.closePalette();
        if (l.id.startsWith(`desk:${CLAUDE_PANEL_DESK}:`)) { this.openClaudePanel(); return; } // look7
        const desk = l.kind === 'desk' ? this.stationList.find(i => l.id.startsWith(`desk:${i.id}:`)) : undefined; // look7: a waiting agent opens its desk, not a door
        if (desk) { this.showDesk(desk.id); return; }
        if (this.seat.seated) { this.inWorld(() => this.goToLoop(l)); return; } // look7 K143
        if (l.state === 'done-check') this.acknowledgeLoops([l.id]);
        const room = this.loopRoomId(l.area); if (room) this.worldScene?.goToRoomDoor(room);
    }
    private firstMinuteShown(): boolean { return this.configuring && !this.room && !this.homeOwnsFirstRun() /* ide-home */ && !this.firstMinuteDone && !this.onboardingClassic && !this.savedOnboardingWorld() && firstMinuteEnabled(safeStorage()); }
    private onboardingSaved?: { key: string; world?: WorldSpec };
    private savedOnboardingWorld(): WorldSpec | undefined {
        if (!this.project) return undefined;
        const key = `${this.project.toString()}:${this.onboardingEpoch}`;
        if (this.onboardingSaved?.key !== key) this.onboardingSaved = { key, world: readLocalWorld(safeStorage(), this.project.toString()) };
        return this.onboardingSaved.world;
    }
    private onboardingEpoch = 0;
    private onboardingWorld?: WorldSpec;
    private onboardingPreview = (world: WorldSpec): void => {
        this.onboardingWorld = world;
        const v1 = v1RoomFor(world);
        const scene = this.worldScene as unknown as { setWorld?: (w: WorldSpec) => void } | undefined;
        if (v1.theme !== this.draftTheme || v1.layout !== this.draftLayout || v1.kit !== this.draftKit) {
            if (this.anyStationLocked && v1.layout !== (this.room?.layout ?? 'classic')) v1.layout = this.room?.layout ?? 'classic';
            this.draftTheme = v1.theme; this.draftLayout = v1.layout; this.draftKit = v1.kit; this.update();
        }
        scene?.setWorld?.(world);
    };
    private onboardingCreate = async (world: WorldSpec): Promise<void> => {
        if (!this.project) throw new Error('Choose a project folder first.');
        const old = this.savedWorld(); if (old) world = { ...world, revision: Math.max(world.revision, old.revision + 1) }; // look7: at revision 0 the old world in the file won after a crash
        const saved = await saveOnboardingWorld(world, this.project.toString(), this.onboardingSink, safeStorage());
        this.onboardingPreview(world); this.draftName = world.name;
        this.createRoom();
        if (this.configuring) throw new Error(this.error || 'The room could not be saved.');
        this.refreshDesksIfChanged(); // final:fix — onboarding saved the world itself; the desk switcher must show its desks now, not the old defaults
        this.feedback = `World saved on this device${saved.via === 'local-storage' ? '' : ' (world store)'}. Nothing was started. Click a desk to open it.`; this.update();
    };
    // --- end w2:onboard ---
    @inject(OmoRemoteRoomService) protected readonly remoteRoomService!: OmoRemoteRoomService; // w2:mp-client
    @inject(RoutedPresenceService) protected readonly presenceRouter!: RoutedPresenceService; // w2:mp-client
    /** w2:mp-client: remote room lifecycle; `remoteRoom.world` is the WorldSource for the WorldStore while connected. */
    remoteRoom?: RemoteRoomController;
    /** presence v1: read-only desk watching (remote rooms only). */
    deskWatch?: DeskWatchController;
    private remotePanelOpen = false; // w2:mp-client
    private remoteAnchor: HTMLElement | null = null; // w2:mp-client
    @inject(OmoVoiceSettingsService) protected readonly voiceSettings!: OmoVoiceSettingsService; // w2:voice
    @inject(AgentSignalsService) protected readonly agentSignals!: AgentSignalsService; // w2:agents
    @inject(OmoPagesService) @optional() protected readonly pagesService?: OmoPagesService; // promise-agent
    private agentsOpen = false; // w2:agents
    private agentSignalPoller?: AgentSignalPoller; // w2:agents
    // --- promise-agent: the room-aware Omo (answers, pages, walkable memory) and the quiet return card ---
    private omoAgent = new OmoAgent({
        world: () => this.currentWorldStore()?.world,
        runtime: () => this.omoRuntime(),
        scene: () => this.worldScene,
        savePage: async (slug, html) => { if (!this.pagesService) throw new Error('Pages are not available in this build.'); return this.pagesService.save({ slug, html }); },
        openPage: url => { void this.web?.open(url); },
        origin: () => window.location.origin,
        storage: () => safeStorage(),
        projectKey: () => this.project?.toString() ?? '',
        message: text => { this.feedback = text; this.update(); }
    });
    private sinceLine = '';
    private returnBase?: ReturnRecord;
    private returnReady = false;
    private omoRuntime(): RuntimeSnapshot {
        const now = Date.now();
        return { at: now, desks: this.stationList.map(info => { const st = this.deskState(info.id); return { id: info.id, name: info.name, phase: st.phase, activeTab: st.activeTabId,
            tabs: (st.workspace?.tabs ?? []).map(t => ({ name: t.name, kind: t.kind, busy: t.busy, state: t.state /* r3 */, ...(t.kind === 'shell' ? {} : { status: mergeStatus(this.agentSignalPoller?.get(`${info.id}:${t.id}`) ?? [], now).status }) })) }; }),
            ...(this.webState.surface ? { web: { url: this.webState.surface.url, title: this.webState.surface.title } } : {}) };
    }
    private returnKey(): string { return `omo.return.v1:${this.project?.toString() ?? ''}`; }
    private saveReturnRecord(): void {
        if (!this.project || !this.room || !this.returnReady) return;
        const rec = returnRecord(this.omoRuntime(), id => this.stationName(id));
        // r3 re-run (persona D: 10 loops killed by a restart, the line said "1 desk", then "3"): a desk's busy flag is only
        // fresh while its view polls. The runtime knows every bound desk's tabs, so mark busy from it (read only, no start).
        for (const id of this.runtimeBusy) { const d = rec.desks.find(x => x.id === id); if (d) d.busy = true; }
        try { safeStorage()?.setItem(this.returnKey(), JSON.stringify(rec)); } catch { /* memory only */ }
    }
    /** r3: desks the runtime reported with a busy tab at the last periodic read. */
    private runtimeBusy = new Set<string>();
    private async refreshRuntimeBusy(): Promise<void> {
        try {
            const list = await this.runtime.listWorkspaces(), next = new Set<string>();
            const busyWs = new Set(list.filter(w => w.tabs.some(t => t.busy && t.state === 'running')).map(w => w.id));
            // A desk's workspace id comes from its controller (the host's station table can be empty for desks bound by the
            // browser's saved binding), with the host's own station list as a second source.
            for (const info of this.stationList) { const ws = this.deskState(info.id).workspace?.id; if (ws && busyWs.has(ws)) next.add(info.id); }
            for (const w of list) if (busyWs.has(w.id)) for (const s of w.stations) next.add(s);
            this.runtimeBusy = next;
        } catch { /* keep the last read */ }
    }
    private readReturnBase(): void {
        try { const v = JSON.parse(safeStorage()?.getItem(this.returnKey()) ?? 'null'); this.returnBase = v && typeof v.at === 'number' && Array.isArray(v.desks) ? v : undefined; } catch { this.returnBase = undefined; }
    }
    /** After a reload (or a long time away), once the desks have reconnected: one quiet line. */
    private showSince(base: ReturnRecord | undefined): void {
        const line = sinceYouLeft(base, returnRecord(this.omoRuntime(), id => this.stationName(id)));
        this.returnReady = true; this.saveReturnRecord();
        if (!line) return;
        this.sinceLine = line; this.update();
        window.setTimeout(() => { if (this.sinceLine === line) { this.sinceLine = ''; this.update(); } }, 20000);
    }
    private settleSince(tries = 0): void {
        const settling = this.stationList.some(i => ['checking', 'opening', 'attaching', 'reconnecting'].includes(this.deskState(i.id).phase));
        if (this.isDisposed) return;
        if ((!this.agentSignalPoller?.ready || settling) && tries < 20) { window.setTimeout(() => this.settleSince(tries + 1), 500); return; }
        this.showSince(this.returnBase);
    }
    /** promise-agent: a page Omo made is shown on the web wall again after a reload (local pages only; other sites still wait for a click). */
    private reopenOwnPage(): void {
        if (!this.room || this.webState.surface) return;
        const homes = (this.currentWorldStore()?.world.entities ?? []).flatMap(e => e.kind === 'web-wall' && e.home ? [e.home] : []);
        const url = this.omoAgent.isOwnPage(this.savedWebUrl) ? this.savedWebUrl : homes.find(h => this.omoAgent.isOwnPage(h));
        if (url) void this.web?.open(url);
    }
    private project?: URI;
    private room?: RoomState;
    private draftTheme: RoomTheme = starterTheme(); // world-ui (g): new rooms start in the skyline penthouse
    private draftLayout: RoomLayoutId = 'classic';
    private draftKit: RoomKitId = 'hermes-desk';
    private draftName = '';
    private draftCamera?: RoomState['camera'];
    private presetRevision = 0;
    private presetReadEpoch = 0;
    private presetLoading = false;
    private presetStatus = '';
    private lockedSaveTried = false; // t3:polish2 — Save was pressed while a locked desk blocked it
    private draftWorld?: WorldSpec; // w2:templates — previewed world (template, kit or imported v2 preset); Save applies it
    private draftWorldSource?: string; // w2:templates
    private configuring = true;
    private error = '';
    private feedback = '';
    private busy = false;
    private initialized = false;
    private console?: RuntimeConsoleController;
    private consoleState: RuntimeConsoleState = RuntimeConsoleController.initial();
    // w2:runtime — one lazily created controller per world station (was a fixed two-desk map).
    private stations!: WorldStations;
    private activeStation: string = 'terminal';
    private activeMode: Workstation | string = 'terminal';
    private monitors: Record<string, MonitorFrame> = { terminal: { lines: [] }, 'terminal-2': { lines: [] } };
    private get stationList(): readonly StationInfo[] { return this.stations?.stations() ?? []; }
    private stationName(id: string): string { return this.stations?.name(id) ?? id; }
    private deskState(id: string): RuntimeConsoleState { return this.stations?.state(id) ?? RuntimeConsoleController.initial(); }
    /** Last state per station (kept for consoleChanged's frame diff; same shape as the two-desk record). */
    private consoleStates: Record<string, RuntimeConsoleState> = {};
    /** Existing controllers by station id (read only; WorldStations creates them). */
    private get consoles(): { get(id: string): RuntimeConsoleController | undefined } { return { get: id => this.stations?.peek(id) }; }
    private mirrorMonitor?: MonitorFrame;
    private mirrorAttached = false;
    private mirrorAttaching = false;
    private web?: WebSurfaceController;
    private webState: WebWallState = { phase: 'idle', error: '', baseVolume: 1, distance: 0, gain: 1 };
    private savedWebUrl = '';
    private savedWebAudio = { muted: false, baseVolume: 1 };
    private webAudioApplied = false;
    private worldScene?: RoomScene;
    private presence?: PresenceController;
    private presenceState:PresenceState={phase:'solo',error:''};
    private personalRoom?:PresenceJoin;
    private tabIdentity:string=crypto.randomUUID();
    private review?:GitReviewController;
    private reviewState:GitReviewState={phase:'idle',loadingPatch:false,error:''};
    private reviewOpen=false;
    private taskOverviewOpen=false;
    private taskWorkspacesOpen=false;
    private taskWorkflowOpen=false;
    private recipeOpen=false;
    private machinesOpen = false; // follow-you: Your machines in the desk switcher
    private recipes: StationRecipe[]=[];
    private stationLocks: StationLocks={ terminal: false, 'terminal-2': false };
    private get anyStationLocked(): boolean { return this.stationList.some(s => this.stations.locked(s.id)); } // w2:runtime
    /** t4:polish — the room layout lock note names every locked desk. */
    private get layoutLockReason(): string { return lockedLayoutReason(this.stationList.filter(s => this.stations.locked(s.id)).map(s => ({ name: s.name, inSetup: this.stations.configLocked(s.id) }))); }
    private pushStationLocks(): void { this.stations?.pushLocks(); } // w2:runtime
    private setStationLock = (station: string, locked: boolean): void => {
        if (!this.project) return;
        if (!locked && this.stations.configLocked(station)) { this.feedback = `${this.stationName(station)} is locked in Station Setup. Unlock it in build mode.`; this.update(); return; } // w2:runtime
        const next = { ...this.stationLocks, [station]: locked };
        if (!writeStationLocks(safeStorage(), this.project.toString(), next)) { this.error = 'The lock could not be saved: browser storage is unavailable.'; this.update(); return; }
        this.stationLocks = next; this.pushStationLocks();
        this.feedback = locked ? `${this.stationName(station)} is locked. Nothing running was stopped.` : `${this.stationName(station)} is unlocked.`; this.update();
    };
    private stationLink: StationLink=defaultStationLink();
    private taskWorkspaceUiService!:TaskWorkspaceService;
    private reviewRequest=0;
    private codeReviewFrame?:CodeReviewFrame;
    // --- omo voice lane (mount hook) ---
    private voiceHub?: VoiceHub;
    private pointer?: SharedPointerController; // promise:share
    // --- end omo voice lane ---
    private hudHub?: HudHub; // omo parity2 lane
    // --- omo focus lane (mount hook) ---
    private focusMode = new FocusMode({ scene: () => this.worldScene, activeStation: () => this.activeMode as Workstation,
        select: station => { if (this.stations.has(station)) this.worldScene?.standNearDesk(station); /* look7: also when you switch desk inside an open screen */ this.selectStation(station); }, message: text => { this.feedback = text; this.update(); },
        stations: () => this.stationList }); // w2:runtime
    // --- end omo focus lane ---
    // --- w2:build — per-project WorldStore + in-world build mode. Changes only go through store proposals; starts nothing. ---
    private worldStore?: WorldStore;
    private buildMode = new BuildMode({ scene: () => this.worldScene, store: () => this.currentWorldStore(),
        profiles: () => [...new Set(Object.values(this.consoleStates).flatMap(state => state?.host?.profiles ?? []))], // t2:worldui — any desk's host status; no opened desk = no crash
        loadProfiles: async () => (await this.runtime.status()).profiles, // read-only host status
        message: text => { this.feedback = text; this.update(); } });
    private currentWorldStore(): WorldStore | undefined {
        if (!this.project || !this.room || this.configuring) return undefined;
        const uri = this.project.toString();
        if (this.worldStore?.projectUri !== uri) {
            this.worldStore = new WorldStore({ storage: safeStorage(), projectUri: uri, roomV1: this.room });
            // w2:integrate — one world for build mode, admin, stations and the 3D room: broadcast every saved change.
            const store = this.worldStore;
            store.onChange(change => {
                if (['apply', 'undo', 'redo', 'external'].includes(change.reason)) { try { window.dispatchEvent(new CustomEvent(WORLD_CHANGED_EVENT, { detail: { projectUri: uri, world: change.world } })); } catch { /* no window */ } } });
        }
        this.worldStore.attachRemote(this.remoteRoom?.world); // t3:mp2: the shared room world replaces local storage while connected
        return this.worldStore;
    }
    // --- end w2:build ---

    @postConstruct()
    protected init(): void {
        this.buildMode.settled = () => this.settlePreviewBuild(); // r3
        this.taskWorkspaceUiService=scopeTaskWorkspaceService(this.taskWorkspaceService,uri=>this.project?.toString()===uri&&(this.taskWorkspacesOpen||this.taskWorkflowOpen));
        this.id = OmoWorldWidget.ID; this.title.label = 'World'; this.title.caption = 'Omo · Your spatial workspace';
        this.title.closable = false; this.title.iconClass = 'codicon codicon-globe';
        this.addClass('omo-world-widget'); this.node.tabIndex = -1;
        this.toDispose.push({ dispose: () => this.invalidatePresetRead() });
        try {const saved=sessionStorage.getItem('omo.presence.tab.v1');if(saved&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(saved))this.tabIdentity=saved;sessionStorage.setItem('omo.presence.tab.v1',this.tabIdentity);}catch{/* Memory-only identity; never guesses another tab's terminals. */}
        this.pointer=new SharedPointerController({scene:()=>this.worldScene as unknown as PointerScene|undefined,colour:()=>{const me=this.presenceState.snapshot?.members.find(m=>m.id===this.presenceState.snapshot?.selfId);return me?.colour?PRESENCE_COLOUR_HEX[me.colour]:undefined;}}); // promise:share
        this.toDispose.push({dispose:()=>{this.pointer?.dispose();this.pointer=undefined;}});
        this.presence=new PresenceController({every:()=>this.presenceRouter.route==='remote'&&(this.presenceState.snapshot?.members.length??0)<=4?100:200/* every pose is sent to everyone: larger rooms keep 5 a second */,service:this.presenceService,pose:()=>{const base=this.worldScene?.getPlayerPose()??{...PLAYER_HOME};return this.pointer?this.pointer.pose(base):base;}/* promise:share: + pointer spot while Q is held */,schedule:(fn,ms)=>window.setTimeout(fn,ms),cancel:id=>window.clearTimeout(id as number),onChange:state=>this.presenceChanged(state)});
        this.toDispose.push({dispose:()=>{void this.presence?.dispose().catch(()=>undefined);}});
        // --- omo voice lane (mount hook): read-only access to presence, scene and desks. Starts nothing. ---
        this.voiceHub=new VoiceHub({presenceService:this.presenceService,voiceSettings:this.voiceSettings/* w2:voice */,presence:()=>this.presenceState,scene:()=>this.worldScene,layout:()=>this.room?.layout??'classic',
            desk:desk=>({state:this.deskState(desk),controller:this.stations?.peek(desk)}),activeDesk:()=>asDesk(this.activeStation),signals:key=>this.agentSignalPoller?.get(key)??[]/* t2:agents */,
            onChange:()=>this.update(),message:text=>{this.feedback=text;this.update();}});
        this.toDispose.push({dispose:()=>{this.voiceHub?.dispose();this.voiceHub=undefined;}});
        // --- end omo voice lane ---
        this.toDispose.push({ dispose: () => this.focusMode.dispose() }); // omo focus lane
        this.toDispose.push({ dispose: () => this.buildMode.dispose() }); // w2:build
        { const offBuild = this.buildMode.subscribe(() => this.update()); this.toDispose.push({ dispose: offBuild }); } // w2:build
        // --- w2:admin (mount hook): the admin only plans; Apply goes through the world store. Starts nothing. ---
        this.admin = new AdminController({ service: this.worldAdminService, store: this.adminStore, storage: safeStorage(),
            project: () => this.project?.toString(), at: () => { const p = this.worldScene?.mode === 'walk' ? this.worldScene.getPlayerPose() : undefined; return p ? { x: p.x, z: p.z } : undefined; } /* look7 */, pins: () => [...this.buildMode.pins()], canEdit: () => this.canEditWorld(), // smart-arrange
            onChange: state => { const closed = this.adminState?.open && !state.open; this.adminState = state; this.update(); if (closed && !this.seat.seated) this.refocusWorld(); /* look7: the keys were dead after closing */ }, message: text => { this.feedback = text; this.update(); },
            settled: () => { if (this.seat.seated) return; this.worldScene?.releaseTyping(); /* else the next words ran in a desk's shell */ this.refocusWorld(); } }); // look7 K108: WASD, Ctrl+Z and Esc were dead after Apply
        this.adminState = this.admin.state;
        const adminEsc = (event: KeyboardEvent): void => { // look7 K108: the panel says Esc, also when the world has the keys
            if (event.key !== 'Escape' || event.defaultPrevented || !this.isVisible || !this.room || document.querySelector('.dialogOverlay') || !this.adminState?.open || this.adminState.embedded || this.paletteOpen || this.seat.seated) return;
            const c = adminSceneControls(this.worldScene), a = document.activeElement;
            if (a !== document.body && !(c && a === c.element && !c.typing && !c.cameraOwned)) return;
            event.preventDefault(); event.stopImmediatePropagation(); this.admin?.toggle(false); // only this: the same Esc reached the desk
        };
        window.addEventListener('keydown', adminEsc, true); this.toDispose.push({ dispose: () => window.removeEventListener('keydown', adminEsc, true) });
        const adminToggle = (): void => { if (this.room && !this.configuring) { this.worldScene?.releaseTyping(); this.admin?.toggle(); } };
        window.addEventListener(ADMIN_TOGGLE_EVENT, adminToggle);
        const offAdminKeys = bindAdminKeys(() => { const c = adminSceneControls(this.worldScene); return !!c && document.activeElement === c.element && !c.typing && !c.cameraOwned; }, // t3:polish2: H works in overview too (canvas focused, not typing)
            target => target instanceof Node && this.node.contains(target));
        this.toDispose.push({ dispose: () => { window.removeEventListener(ADMIN_TOGGLE_EVENT, adminToggle); offAdminKeys(); this.admin?.dispose(); this.admin = undefined; } });
        // --- end w2:admin ---
        // --- omo immersive lane (mount hook): the room fills the window while a saved room shows. ---
        const offImmersive = this.immersive.mode.subscribe(() => this.update());
        this.toDispose.push({ dispose: () => { offImmersive(); this.immersive.mode.setEngaged(false); } });
        this.bindPaletteKeys(); this.bindFloorKeys(); // world-ui; HQ floors
        // --- end omo immersive lane ---
        // --- omo parity2 lane (mount hook): read-only getters; goToDesk is the same path as clicking the desk. Starts nothing. ---
        // w2:agents: real agent signals (read-only) feed the notifications hub; the screen hint stays the fallback.
        this.agentSignalPoller=new AgentSignalPoller({service:this.agentSignals,desks:()=>this.stationList.map(info=>({desk:info.id as DeskId,workspace:this.deskState(info.id).workspace})),
            schedule:(fn,ms)=>window.setTimeout(fn,ms),cancel:id=>window.clearTimeout(id as number)});
        this.toDispose.push({dispose:()=>{this.agentSignalPoller?.dispose();this.agentSignalPoller=undefined;}});
        // promise-agent: dashboards read the live desk state (every 5 s); the return card remembers what the desks were doing.
        const omoTick = window.setInterval(() => {
            if (!this.room || this.configuring) return;
            const snap = this.omoAgent.snapshot();
            if (snap && this.pagesService) void this.pagesService.publishState(pageStateFrom(snap)).catch(() => undefined);
            void this.refreshRuntimeBusy().then(() => this.saveReturnRecord());
        }, PAGE_REFRESH_MS);
        let hiddenAt = 0;
        const onVisible = (): void => {
            if (document.visibilityState === 'hidden') { this.saveReturnRecord(); hiddenAt = Date.now(); this.readReturnBase(); return; }
            if (hiddenAt && Date.now() - hiddenAt > 5 * 60_000) { const base = this.returnBase; this.returnReady = false; window.setTimeout(() => this.showSince(base), 3500); }
            hiddenAt = 0;
        };
        document.addEventListener('visibilitychange', onVisible);
        this.toDispose.push({dispose:()=>{window.clearInterval(omoTick);document.removeEventListener('visibilitychange',onVisible);this.saveReturnRecord();}});
        { const loopTick = window.setInterval(() => void this.refreshLoops(), 3000); void this.refreshLoops(); this.toDispose.push({ dispose: () => window.clearInterval(loopTick) }); } // open loops v1
        this.hudHub=new HudHub({chatNotice:text=>{if(!this.seat.seated)return;const who=text.split(':')[0].replace(/[^\p{L}\p{N} ]/gu,'').trim().slice(0,40)||'someone';void this.messages.info(`New room message from ${who}. Press Alt+Shift+D to go to the room and read it.`,{timeout:10000});/* review M1: never the message itself, this box renders Markdown and links */}/* look7 */,presenceService:this.presenceService,presence:()=>this.presenceState,scene:()=>this.worldScene,layout:()=>this.room?.layout??'classic',signals:key=>this.agentSignalPoller?.get(key)??[],signalsReady:()=>!!this.agentSignalPoller?.ready/* t2:agents */,
            desk:desk=>({state:this.deskState(desk),controller:this.stations?.peek(desk)}),activeDesk:()=>this.activeMode,agents:()=>this.voiceHub?.state.agents??[],
            voice:()=>this.voiceHub?.state.voice,goToDesk:desk=>{if(desk===CLAUDE_PANEL_DESK){this.openClaudePanel();return;}/* look7 */if(!this.stations.has(desk)){this.feedback='That desk is no longer in this world.';this.update();return;}this.showDesk(desk,()=>{this.focusMode.sync();if(this.deskState(desk).phase==='live')this.focusMode.attachActive();else{this.feedback=`${this.stationName(desk)} is not connected. Click its monitor to reconnect. Nothing was started.`;this.update();}});},onChange:()=>this.update()});
        this.toDispose.push({dispose:()=>{this.hudHub?.dispose();this.hudHub=undefined;}});
        // --- end omo parity2 lane ---
        // --- w2:mp-client (mount hook): remote rooms reuse the same presence path; terminals stay local. Starts nothing. ---
        this.remoteRoom=new RemoteRoomController(this.remoteRoomService,this.presenceRouter,{joinPresence:(roomId,name)=>this.joinPresence(roomId,name),leavePresence:()=>this.leavePresence(),
            dropped:room=>{const text='The page was reloaded, so this tab is no longer in the shared room. Desks you shared from this tab are not shared any more.';
                void this.messages.info(text,{timeout:0},'Go back in').then(async a=>{
                    const r=this.remoteRoom;if(!a||!r)return;
                    const free=()=>r.state.status.phase==='idle'||r.state.status.phase==='failed',gone=()=>this.isDisposed||this.remoteRoom!==r;
                    for(let first=true;;first=false){ // a room server that is down now can be back in a minute
                        if(gone()||!first&&r.state.status.phase==='joined')return;
                        if(r.state.busy){void this.messages.info('Omo is joining a room now. Wait a moment.',{timeout:8000});return;}
                        if(!free()){void this.messages.info('You are already in a shared room. Leave it first.',{timeout:8000});return;}
                        await r.rejoin(room);if(gone()||!free())return;
                        if(await this.messages.error(`You are not back in the room. ${r.state.error||'Open Remote room and try again.'}`,{timeout:0},'Try again')!=='Try again')return;
                    }
                });}/* look7 */,
            presence:()=>this.presenceState,agents:()=>this.voiceHub?.state.agents??[],seedWorld:()=>{const w=this.savedWorld();if(!w)return undefined;try{return cleanShareWorld(w).world;}catch{return undefined;}}/* promise:share: the CURRENT world, cleaned like a shared world file (no plan text, no Hermes profiles, no private labels) */,
            schedule:(fn,ms)=>window.setTimeout(fn,ms),cancel:id=>window.clearTimeout(id as number),onChange:()=>{this.deskWatch?.sync()/* presence v1 */;const s=this.remoteRoom?.state.status,k=`${s?.phase}|${s?.areas?.at}`;if(k!==this.areasKey){this.areasKey=k;this.recomputeLoops();}/* shared room areas */this.syncDeskPlaces();/* host desks */this.update();},
            voiceTransport:t=>{void this.voiceHub?.useTransport(t);}/* t3:mp2 */});
        // presence v1: read-only desk watching rides the same remote room connection. Starts nothing, types nothing.
        this.deskWatch=new DeskWatchController(this.remoteRoomService,{joined:()=>this.remoteRoom?.state.status.phase==='joined',paused:()=>this.remoteRoom?.state.status.phase==='reconnecting',onResumed:n=>{const text=`The room is back. You still share ${n} desk${n===1?'':'s'}. Open Share to stop.`;this.hudHub?.toast('info',text);if(this.seat.seated)void this.messages.info(text,{timeout:8000});},role:()=>this.remoteRoom?.state.status.role,
            myDesks:()=>this.stationList.map(i=>({id:i.id,name:i.name})),deskState:id=>this.deskState(id),onChange:()=>this.update(),
            onShared:name=>{const text=`${name} shares a desk. To watch it, press Ctrl+K and choose “Shared room”.${this.focusMode.controls?.attached||this.focusMode.controls?.typing?' Leave this desk first (Ctrl+Shift+L).':''}`;this.hudHub?.toast('info',text);this.hudHub?.chat.system(text);if(this.seat.seated)void this.messages.info(text,{timeout:8000});}}); // look7 K132
        this.toDispose.push({dispose:()=>{this.deskWatch?.dispose();this.deskWatch=undefined;}});
        this.currentWorldStore(); // t3:mp2: bind the store to the remote world source now
        this.toDispose.push({dispose:()=>{this.remoteRoom?.dispose();this.remoteRoom=undefined;}});
        // --- end w2:mp-client ---
        this.review=new GitReviewController(this.gitReviewService,state=>{
            this.reviewState=state;
            if(state.phase!=='idle'){
                this.codeReviewFrame={title:state.patch?.path??'PROJECT CHANGES',lines:state.patch?state.patch.patch.split('\n'):state.snapshot?state.snapshot.changes.map(c=>`${c.status} ${c.path}`):[state.error||'Reading project Git status…'],status:state.loadingPatch?'Reading patch…':state.snapshot?.truncated&&!state.patch?'Git list capped at 200 files':'Read-only snapshot'};
                this.worldScene?.setCodeReview(this.codeReviewFrame);
            }
            this.update();
        });
        this.toDispose.push({dispose:()=>{this.reviewRequest++;this.reviewOpen=false;this.taskOverviewOpen=false;this.taskWorkspacesOpen=false;this.taskWorkflowOpen=false;this.review?.close();}});
        // w2:runtime — WorldStations owns one controller per station id, created on first use.
        this.stations = new WorldStations({ service: this.runtime, storage: safeStorage(),
            schedule: (fn, ms) => window.setTimeout(fn, ms), cancel: handle => window.clearTimeout(handle as number),
            onChange: (state, station) => this.consoleChanged(state, station), onMirrorFrame: (frame, station) => { this.mirrorMonitor = frame ? this.toMonitorFrame(frame, station) : undefined; if (!frame) this.mirrorAttached = false; this.worldScene?.setMirrorFrame(this.mirrorMonitor); }, onMirrorError: message => { this.feedback = message; this.update(); },
            localLock: station => this.stationLocks[station] === true, onStations: (_list, removed) => this.stationsChanged(removed) });
        this.console = this.stations.controller(this.activeStation);
        const onWorld = (event: Event): void => { const detail = (event as CustomEvent<WorldChangedDetail>).detail; if (detail?.projectUri && detail.projectUri === this.project?.toString()) this.readWorld(); };
        const onStorage = (event: StorageEvent): void => { if (this.project && event.key === worldStorageKey(this.project.toString())) this.readWorld(); };
        window.addEventListener(WORLD_CHANGED_EVENT, onWorld); window.addEventListener('storage', onStorage);
        this.toDispose.push({ dispose: () => { window.removeEventListener(WORLD_CHANGED_EVENT, onWorld); window.removeEventListener('storage', onStorage); } });
        this.web = new WebSurfaceController({ service: this.webRuntime, schedule: (fn, ms) => window.setTimeout(fn, ms), cancel: handle => window.clearTimeout(handle as number), onChange: state => this.webChanged(state) });
        // Detach only: the runtime keeps every tab and process running.
        this.toDispose.push({ dispose: () => { this.stations.dispose(); this.console = undefined; void this.web?.dispose(); this.web = undefined; } });
        this.toDispose.push(this.workspace.onWorkspaceChanged(roots => this.projectChanged(roots[0]?.resource)));
        this.initialize().catch(error => { this.error = plainSentence(error); this.initialized = true; this.update(); });
        // ide-home: File → Open Project (Omo home) / palette "Omo: Open project…" brings the home screen back.
        // look2 (persona E): sitting down while attached to a desk monitor detached nothing, so the desk kept the keys behind
        // the IDE (canvas typing=true, keys landed in the Explorer filter). Sitting walks away from the desk first; the
        // desk's programs keep running.
        this.toDispose.push(this.seat.onDidChange(seated => { if (seated && this.focusMode.controls?.attached) { this.worldScene?.releaseTyping(); this.focusMode.controls.detach(); } }));
        const showHome = (): void => { this.seat.setAvailable(false); this.homeController().showHome(); };
        window.addEventListener(HOME_SHOW_EVENT, showHome);
        this.toDispose.push({ dispose: () => { window.removeEventListener(HOME_SHOW_EVENT, showHome); this.seat.setAvailable(false); } });
    }
    // --- omo immersive lane: engaged only while this widget shows a saved room (never during setup). ---
    private syncImmersive(): void { this.immersive.mode.setEngaged(!this.isDisposed && this.isVisible && this.initialized && !!this.room && !this.configuring); }
    /** look7: without this Theia waited 2.25 s for the World to take the focus, and every key in that time was lost. */
    protected override onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        if (this.node.contains(document.activeElement) && document.activeElement !== this.node) return;
        const canvas = this.node.querySelector<HTMLElement>('canvas[data-testid="omo-world-canvas"]');
        if (canvas) canvas.focus({ preventScroll: true }); else { this.node.tabIndex = -1; this.node.focus({ preventScroll: true }); }
    }
    protected override onAfterShow(msg: Message): void { super.onAfterShow(msg); this.syncImmersive(); this.rankDesks(); /* w3:perf */ }
    protected override onAfterHide(msg: Message): void { super.onAfterHide(msg); this.syncImmersive(); this.rankDesks(); /* w3:perf */ }
    protected override onBeforeDetach(msg: Message): void { this.immersive.mode.setEngaged(false); super.onBeforeDetach(msg); }
    protected override onUpdateRequest(msg: Message): void { super.onUpdateRequest(msg); this.syncImmersive(); this.buildMode.sync(); /* w2:build */ }
    private toggleImmersiveButton = (): void => { this.worldScene?.releaseTyping(); this.immersive.toggleFromButton(); this.focusMode.controls?.element.focus({ preventScroll: true }); };
    private leaveImmersive = (): void => { this.immersive.leave(); this.focusMode.controls?.element.focus({ preventScroll: true }); };
    // --- world-ui: ⌘K palette + settings sheet. Every control that left the chrome is reachable here. ---
    private paletteOpen = false;
    /** r5: opened from the code editor with Ctrl+K — closing must give the keys back to the editor, not the world. */
    private paletteFromEditor = false;
    private paletteReturnFocus: HTMLElement | null = null;
    private sheet?: SheetSection;
    private refocusWorld(): void { this.focusMode.controls?.element.focus({ preventScroll: true }); }
    private openPalette = (fromEditor = false): void => { if (!this.room || this.configuring) return; this.worldScene?.releaseTyping(); this.paletteFromEditor = fromEditor; this.paletteReturnFocus = fromEditor && document.activeElement instanceof HTMLElement ? document.activeElement : null; this.paletteOpen = true; this.update(); void this.refreshWorldPacks(); void this.refreshRoomActivity(); };
    /** World Director — installed generated worlds (GET /omo-kits/worlds.json), listed in the palette as 'Open generated world: …'. */
    private worldPacks: Array<{ id: string; prompt: string; walkable?: number }> = [];
    private refreshWorldPacks = async (): Promise<void> => {
        try { const r = await fetch('/omo-kits/worlds.json'); if (!r.ok) return; const list = await r.json() as typeof this.worldPacks; if (JSON.stringify(list) !== JSON.stringify(this.worldPacks)) { this.worldPacks = list; this.update(); } } catch { /* no kits route */ }
    };
    /** World Director — replace this world with a generated world pack: one proposal (Apply keeps it, Ctrl+Z undoes it). */
    private openWorldPack = async (id: string): Promise<void> => {
        this.closePalette();
        try {
            const r = await fetch(`/omo-kits/worlds/${encodeURIComponent(id)}/pack.json`); if (!r.ok) throw new Error(`That generated world is not installed (${r.status}).`);
            const pack = await r.json() as WorldPack;
            // r2 (persona C): opened from Ctrl+K while Code review / Tasks was up, the world preview started underneath the
            // review panel and the user saw no world until 'Back to world'. A generated world is a world view: show it.
            if (this.worldView !== 'world') this.closeWorkspacePanels();
            this.proposeNewWorld(worldFromPack(pack), `the generated world “${pack.prompt.slice(0, 60)}”`, `Generated world “${pack.prompt.slice(0, 60)}” (${Math.round(pack.walkable_m2 ?? 0)} m² walkable)`);
        } catch (error) { this.error = error instanceof Error ? error.message : 'That generated world could not be opened.'; this.update(); }
    };
    /** r4 (persona n1, 3 min lost): undo an applied world change (a generated world, a template, an arrange) from Ctrl+K. */
    /** look7 K92: Ctrl/Cmd+Z while walking takes back the last world change. Never while typing, at a desk, in the code, or in build or Shape (they have their own). */
    private walkUndoKey(event: KeyboardEvent): void {
        const c = this.focusMode.controls, a = document.activeElement, store = this.currentWorldStore();
        if (!store || !this.room || this.configuring || this.isDisposed || !this.isVisible || this.paletteOpen || this.worldView !== 'world' || !!this.sheet || this.dataDialogOpen || this.seat.seated || this.buildMode.active || document.body.classList.contains('omo-shaping')) return;
        if (c && (c.attached || c.typing) || !a || !this.node.contains(a) || a.matches('input, textarea, select, [contenteditable="true"]')) return;
        event.preventDefault(); event.stopImmediatePropagation(); if (event.repeat) return;
        if (!this.canEditWorld()) { this.note('You cannot change this world.'); return; }
        if (store.proposal) { this.note('Apply or discard the pending change first.'); return; }
        const label = store.undoLabel;
        if (event.shiftKey) { if (!store.canRedo) { this.note('There is nothing to redo.'); return; } this.redoWorldChange(); this.note(this.error || 'The change is back.', 5000, true); return; }
        if (!store.canUndo) { this.note('There is nothing to undo.'); return; }
        this.undoWorldChange(); this.note(this.error || `Undone: ${label ?? 'the last change'}. Ctrl+Shift+Z puts it back.`, 5000, true);
    }
    private undoWorldChange = (): void => {
        const store = this.currentWorldStore(); if (!store) return;
        const label = store.undoLabel, r = store.undo();
        if (r.ok) { this.error = ''; this.feedback = `Undone: ${label ?? 'the last change'}. Ctrl+K → Redo puts it back.`; } else this.error = r.error;
        this.update();
    };
    private redoWorldChange = (): void => {
        const store = this.currentWorldStore(); if (!store) return;
        const r = store.redo();
        if (r.ok) { this.error = ''; this.feedback = `Redone: ${store.undoLabel ?? 'the change'}.`; } else this.error = r.error;
        this.update();
    };
    /** r4: a starter world (Open campus, NYC skyscraper, …) from Ctrl+K, as the same Apply/Discard preview as a generated world. */
    private openStarterWorld = (templateId: string): void => {
        this.closePalette();
        const world = starterTemplateWorld(templateId);
        if (!world) { this.error = 'That starter world could not be loaded.'; this.update(); return; }
        if (this.worldView !== 'world') this.closeWorkspacePanels();
        if (this.seat.seated) this.seat.stand(false); // look2 (persona E): the preview + Apply must be in front, not behind the IDE
        this.refocusWorld(); // look7: the keys stayed in the hidden editor and typing changed the file
        this.proposeNewWorld(world, `the starter world “${world.name}”`, `Starter world “${world.name}”`);
    };
    private closePalette = (): void => { if (!this.paletteOpen) return; /* look7: a choice closes it twice; the second close took the keys from the editor */ this.paletteOpen = false; this.update(); if (this.paletteFromEditor) { const el = this.paletteReturnFocus; this.paletteFromEditor = false; this.paletteReturnFocus = null; if (el?.isConnected && el !== document.body) { el.focus({ preventScroll: true }); return; } if (this.seat.seated) { this.editors.currentEditor?.editor.focus(); return; } } if (!this.sheet) this.refocusWorld(); };
    private openSheet = (section: SheetSection = 'share'): void => { this.worldScene?.releaseTyping(); this.paletteOpen = false; this.sheet = section; this.update(); };
    private closeSheet = (): void => { this.sheet = undefined; this.update(); this.refocusWorld(); };
    private get worldView(): WorldView { return this.reviewOpen ? 'code' : this.taskOverviewOpen || this.taskWorkspacesOpen ? 'tasks' : 'world'; }
    private chooseView = (view: WorldView): void => {
        if (view === 'world') { this.closeWorkspacePanels(); this.refocusWorld(); return; }
        if (view === 'tasks') { if (this.taskOverviewOpen) return; this.openTaskOverview(); return; }
        if (!this.reviewOpen) this.selectStation('code');
    };
    private sceneButton(testid: string): void { this.node.querySelector<HTMLElement>(`[data-testid="${testid}"]`)?.click(); }
    private bindPaletteKeys(): void {
        const key = (event: KeyboardEvent): void => {
            // r5 (personas l1 + p1): the editor has the keys while seated, when this widget is hidden.
            // Ctrl+K there must still open the Omo palette (it was a VS Code chord, and the typed
            // search text landed in the source file). In a terminal screen Ctrl+K stays the shell's.
            const fromEditor = inMonacoEditor(event.target) || (this.seat.seated && event.target === document.body); // look7: seated with the keys nowhere, Ctrl/Cmd+K did nothing
            if (!this.room || this.configuring || this.isDisposed || (!this.isVisible && !fromEditor && !this.paletteOpen)) return;
            const c = this.focusMode.controls;
            if (!isPaletteKey(event, !fromEditor && !!c && (c.typing || c.attached))) return;
            event.preventDefault(); event.stopImmediatePropagation();
            if (this.paletteOpen) this.closePalette(); else this.openPalette(fromEditor);
        };
        const toggle = (): void => { if (this.paletteOpen) this.closePalette(); else this.openPalette(); };
        window.addEventListener('keydown', key, true); window.addEventListener(PALETTE_TOGGLE_EVENT, toggle);
        this.toDispose.push({ dispose: () => { window.removeEventListener('keydown', key, true); window.removeEventListener(PALETTE_TOGGLE_EVENT, toggle); } });
    }
    /** HQ floors: add the seed floors (Library, Lounge, Studio with 3 live shell desks) in one undoable step, then glide to the first. */
    private makeHqFloors = (): void => {
        const store = this.currentWorldStore(); if (!store) return;
        const ops = hqFloorOps(store.world); if (!ops.length) return;
        const r = store.propose({ source: 'admin', summary: 'Make HQ floors', ops });
        if (r.ok) { const a = store.apply(); if (!a.ok) this.error = a.error; else this.feedback = 'HQ floors added: Library, Lounge and Studio. Use the rail on the left.'; } else this.error = r.error;
        this.closePalette(); this.update();
    };
    /** space:rooms C — one more floor (one applied change, so Undo removes it); the walker glides there. */
    private addFloor(module: 'studio' | 'library' | 'lounge'): void {
        const store = this.currentWorldStore(); if (!store) return;
        if (store.proposal) { this.error = 'Apply or discard the pending change first.'; this.closePalette(); this.update(); return; }
        const ops = addFloorOps(store.world, module); if (!ops.length) { this.error = `An HQ holds at most ${MAX_FLOORS} floors.`; this.closePalette(); this.update(); return; }
        const room = (ops[0] as { entity: { id: string; label?: string } }).entity;
        const r = store.propose({ source: 'admin', summary: `Add floor ${room.label ?? room.id}`, ops });
        if (r.ok) { const a = store.apply(); if (!a.ok) this.error = a.error; else { this.feedback = `${room.label ?? room.id} added: 16 x 12 m. Ctrl+Z removes it.`; queueMicrotask(() => this.worldScene?.goFloor(room.id)); } } else this.error = r.error;
        this.closePalette(); this.update();
    }
    /** r3: a short line in the view (immersive hides the footer). A sticky note is not replaced by a plain one for its time. */
    private viewNote = ''; private viewNoteTimer?: number; private viewNoteSticky = 0;
    private note(text: string, ms = 5000, sticky = false): void {
        if (!sticky && Date.now() < this.viewNoteSticky) { this.update(); return; }
        this.viewNote = text; this.viewNoteSticky = sticky ? Date.now() + ms : 0;
        if (this.viewNoteTimer !== undefined) window.clearTimeout(this.viewNoteTimer);
        this.viewNoteTimer = window.setTimeout(() => { this.viewNoteTimer = undefined; this.viewNote = ''; this.update(); }, ms);
        this.update();
    }
    /** r3: HQ floors own Ctrl+1..9 (the rail); without floors the keys go to desks. */
    private worldHasFloors(): boolean { const w = this.currentWorldStore()?.world; return !!w && railEntries(w).length > 1; }
    private bindFloorKeys(): void { // HQ floors: Ctrl/Cmd+1..9 = rail entry n
        const key = (event: KeyboardEvent): void => {
            if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'z') { this.walkUndoKey(event); return; }
            if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || !/^[0-9]$/.test(event.key)) return;
            const w = this.currentWorldStore()?.world, rail = w ? railEntries(w) : []; const id = railKeyTarget(rail, event.key); /* space:rooms C: 0 = HQ, 1..9 = floors 1..9 */
            if (!id) {
                // r3 quit reason 3 (persona C: "Ctrl+1 does nothing", the palette says Ctrl+1 = that desk): a world without
                // floors goes to desk n while walking. Attached/typing keeps the focus lane's own Ctrl+n desk switch.
                const c = this.focusMode.controls, n = Number(event.key), desk = rail.length > 1 ? undefined : this.stationList.find(s => s.slot === n);
                // r3 re-run (persona C: Ctrl+1 with an editor tab in front attached a desk you could not see, and the next
                // command went into fizzbuzz.py): only while the world itself is shown and has the focus.
                if (!desk || !this.room || this.configuring || (c && (c.attached || c.typing)) || !this.isVisible || !this.node.contains(document.activeElement)) return;
                event.preventDefault(); event.stopImmediatePropagation(); this.closeWorkspacePanels(); this.walkToStation(desk.id); this.focusMode.attachTo(desk.id as TerminalWorkstation); return;
            }
            // r4 (persona p1, 2 min lost): at a desk the desk bar says Ctrl+1..9 = desk n, but the floor key won and moved your
            // body to another floor while the desk kept the keys. Attached or typing, Ctrl+n is the desk switch (focus lane).
            { const c = this.focusMode.controls; if (c && (c.attached || c.typing)) return; }
            event.preventDefault(); event.stopImmediatePropagation(); this.worldScene?.goFloor(id);
        };
        window.addEventListener('keydown', key, true); this.toDispose.push({ dispose: () => window.removeEventListener('keydown', key, true) });
    }
    // --- promise:share (L7): Share this world / Open a world file / Build a world from data. ---
    private dataDialogOpen = false;
    /** Shared room: only an owner or builder may change the world. Local: always. */
    private canEditWorld(): boolean { const s = this.remoteRoom?.state.status; return !s || s.phase === 'idle' || s.phase === 'failed' || s.role === 'owner' || s.role === 'builder'; }
    private worldShareActions(): WorldShareActions {
        return { canEdit: this.canEditWorld(), onShareWorld: this.shareThisWorld, onOpenWorld: this.openWorldFilePicker, onBuildFromData: this.openDataDialog };
    }
    private shareThisWorld = (): void => {
        const store = this.currentWorldStore(); const world = store?.world ?? this.savedWorld();
        if (!world) { this.error = 'Create your room first, then share it.'; this.update(); return; }
        try {
            const out = shareWorld(world);
            const url = URL.createObjectURL(new Blob([out.text], { type: 'application/json' }));
            const link = document.createElement('a'); link.href = url; link.download = out.filename; link.dataset.testid = 'world-share-download';
            document.body.appendChild(link);
            try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 60000); }
            (window as unknown as { __omoLastWorldFile?: { name: string; text: string } }).__omoLastWorldFile = { name: out.filename, text: out.text }; // inspection for the real-browser check
            this.error = ''; this.feedback = `Saved “${out.filename}”. Layout only: no terminals, tokens, paths or room codes${out.redacted ? ` (${out.redacted} private-looking text${out.redacted === 1 ? '' : 's'} replaced)` : ''}.`;
        } catch (error) { this.error = error instanceof Error ? error.message : 'This world could not be shared.'; }
        this.update();
    };
    private openWorldFilePicker = (): void => {
        if (!this.canEditWorld()) { this.error = 'Your role in this room cannot change the world.'; this.update(); return; }
        const input = document.createElement('input'); input.type = 'file'; input.accept = `${WORLD_FILE_EXT},.json,application/json`; input.dataset.testid = 'world-open-input'; input.style.display = 'none';
        input.onchange = () => { const file = input.files?.[0]; input.remove(); if (file) void this.importWorldFile(file); };
        document.body.appendChild(input); input.click();
        window.setTimeout(() => { if (input.isConnected && !input.files?.length) input.remove(); }, 120000);
    };
    private importWorldFile = async (file: File): Promise<void> => {
        if (file.size > WORLD_FILE_MAX_BYTES) { this.error = `World files must be at most ${Math.round(WORLD_FILE_MAX_BYTES / 1024)} KiB.`; this.update(); return; }
        try { const opened = openWorldFile(await file.text()); this.proposeNewWorld(opened.world, `the world file ${file.name}`, opened.summary); }
        catch (error) { this.error = error instanceof Error ? error.message : 'That world file could not be opened.'; this.update(); }
    };
    private openDataDialog = (): void => {
        if (!this.canEditWorld()) { this.error = 'Your role in this room cannot change the world.'; this.update(); return; }
        this.worldScene?.releaseTyping(); this.paletteOpen = false; this.sheet = undefined; this.dataDialogOpen = true; this.update();
    };
    private closeDataDialog = (): void => { this.dataDialogOpen = false; this.update(); this.refocusWorld(); };
    /** Read-only folder access through the file service. The absolute path stays here; only names and counts go into the world. */
    private openDataFolder = async (folder: string): Promise<{ reader: FolderReader; name: string }> => {
        if (!folder.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(folder)) throw new Error('Type the full path of a folder on this computer.');
        const root = URI.fromFilePath(folder);
        let stat; try { stat = await this.files.resolve(root); } catch { throw new Error('That folder was not found.'); }
        if (!stat.isDirectory) throw new Error('That is a file, not a folder.');
        const at = (parts: readonly string[]): URI => parts.reduce((u, p) => u.resolve(p), root);
        const reader: FolderReader = {
            list: async parts => { try { const s = await this.files.resolve(at(parts)); return (s.children ?? []).map(c => ({ name: c.name, dir: c.isDirectory })); } catch { return []; } },
            read: async parts => { try { const u = at(parts); const s = await this.files.resolve(u, { resolveMetadata: true }); if (s.isDirectory || (s.size ?? 0) > 64 * 1024) return undefined; return (await this.files.read(u)).value; } catch { return undefined; } }
        };
        return { reader, name: root.path.base || 'repo' };
    };
    private buildFromData = (world: WorldSpec, source: string): void => { this.dataDialogOpen = false; this.proposeNewWorld(world, source); this.refocusWorld(); };
    /** One planner proposal that replaces the world. Build mode shows it; Apply keeps it, Discard drops it, Undo takes it back. */
    /**
     * r3 (persona E: "after Apply of a generated world, Build mode stays on: my first click on a far desk selects it for
     * Move/Delete, and a stray Del would delete a desk"): build mode opened ONLY to show a whole-world preview closes again
     * when that preview is applied or discarded. A user who was already building stays in build mode.
     */
    private buildForPreview = false;
    private settlePreviewBuild(): void {
        if (!this.buildForPreview || this.currentWorldStore()?.proposal) return;
        this.buildForPreview = false; if (this.buildMode.active) this.buildMode.exit();
    }
    private proposeNewWorld(target: WorldSpec, source: string, summary?: string): void {
        const store = this.currentWorldStore();
        if (!store) { this.error = 'Create your room first.'; this.update(); return; }
        if (store.proposal) { this.error = 'Apply or discard the pending change first.'; this.update(); return; }
        const plan = planDataWorld(store.world, target, source, { source: 'template' });
        if (!plan.proposal) { this.error = plan.explanation; this.update(); return; }
        if (store.remoteActive && plan.ops.length > 64) { this.error = plan.notes[0] ?? 'This world is too big to send to a shared room at once.'; this.update(); return; }
        const result = store.propose({ source: 'template', summary: plan.summary, ops: plan.ops });
        if (!result.ok) { this.error = result.error; this.update(); return; }
        if (!this.buildMode.active) { this.buildMode.enter(); this.buildForPreview = true; } // r3: opened only for Apply/Discard
        this.error = ''; this.feedback = `${summary ? `${summary}. ` : ''}${plan.summary}. You see it first: Apply keeps it, Discard drops it, Ctrl+Z undoes it.`;
        this.update();
    }
    // --- end promise:share ---
    /** space:arrange B — the palette's Auto-arrange: one applied change; build mode opens so Undo and the result are in reach. */
    private autoArrangeRoom(): void {
        if (!this.canEditWorld()) { this.error = 'Your role in this room cannot change the world.'; this.update(); return; }
        if (!this.buildMode.active) this.buildMode.enter();
        const r = this.buildMode.autoArrange();
        if (r.ok) { this.error = ''; this.feedback = r.message; } else this.error = r.message;
        this.update();
    }
    /** look7 K143, K144: Ctrl+K also works in the code view, but the World is behind it there. Bring it forward first, then run. */
    private inWorld(run: (fromCode: boolean) => void, remember = false): void {
        if (!this.seat.seated) { run(false); return; }
        (document.activeElement as HTMLElement | null)?.blur?.(); // no key may reach the open file while the view changes
        this.seat.stand(remember);
        const turn = ++this.showDeskTurn, go = (): void => { if (turn === this.showDeskTurn && !this.isDisposed && !this.seat.seated && !this.paletteOpen) run(true); };
        void this.appShell.activateWidget(this.id).then(go, go);
    }
    private paletteCommands(): PaletteCommand[] {
        const ownView = new Set<string>(); // these choose the view themselves
        const out: PaletteCommand[] = [];
        const joined = this.presenceState.phase === 'joined';
        const v = this.voiceHub?.state, voiceOn = v?.voice.phase === 'on';
        out.push(
            { id: 'view-world', group: 'Go to', label: 'World', icon: 'walk', run: () => this.chooseView('world') },
            ...(this.seat.available ? [{ id: 'sit-at-desk', group: 'Go to', label: 'Sit at my desk (IDE layout)', hint: 'Alt+Shift+D', icon: 'monitor' as const, run: () => { this.closePalette(); this.seat.sit(); } }] : []), // ide-home
            { id: 'open-project', group: 'Go to', label: 'Open project…', hint: 'Open folder, clone or sample', icon: 'monitor', run: () => { this.closePalette(); window.dispatchEvent(new CustomEvent(HOME_SHOW_EVENT)); } }, // ide-home
            { id: 'view-tasks', group: 'Go to', label: 'Tasks', hint: 'Task overview', icon: 'check', run: () => this.chooseView('tasks') },
            { id: 'view-task-workspaces', group: 'Go to', label: 'Task workspaces', icon: 'split', disabled: !this.project, run: () => this.openTaskWorkspaces() },
            { id: 'view-code', group: 'Go to', label: 'Code review', hint: 'Review project changes', icon: 'terminal', run: () => this.chooseView('code') });
        for (const info of this.stationList) out.push({ id: `desk-${info.id}`, group: 'Desks', label: info.name, hint: this.loopList.some(l => l.kind === 'desk' && l.state === 'needs-you' && l.id.startsWith(`desk:${info.id}:`)) ? 'Needs you: waiting for your approval' /* look7 */ : this.stations.locked(info.id) ? 'Locked' : 'Walk to its screen',
            keys: info.slot <= 9 && !this.worldHasFloors() ? `Ctrl+${info.slot}` : undefined, icon: 'monitor', // r3: with floors, Ctrl+n is the floor
            run: () => this.showDesk(info.id) });
        if (ROOM_KITS[this.room?.kit ?? 'hermes-desk'].webWall) out.push({ id: 'desk-web', group: 'Desks', label: 'Web wall', icon: 'window', run: () => this.chooseStation('web') });
        out.push(
            { id: 'desk-mirror', group: 'Desks', label: `Mirror · ${this.stationName(this.mirrorTarget)}`, icon: 'split', run: () => this.selectStation('mirror') },
            { id: 'your-machines', group: 'Desks', label: 'Your machines', hint: 'Where desks run; open a desk from another machine', icon: 'monitor', run: () => { this.machinesOpen = true; void this.console?.loadMachineDesks(); this.openSheet('desks'); } }, // follow-you
            { id: 'station-recipes', group: 'Desks', label: 'Station recipes', hint: 'Save and apply desk tabs', icon: 'refresh', run: () => { this.recipeOpen = true; this.openSheet('desks'); } },
            { id: 'agents', group: 'Agents', label: 'Agents', hint: 'Installed agents and live signals', icon: 'users', run: () => this.openSheet('agents') },
            { id: 'notifications', group: 'Agents', label: 'Agent notifications', icon: 'bell', run: () => window.dispatchEvent(new CustomEvent('omo:notices-toggle')) },
            { id: 'share', group: 'People', label: joined ? 'Shared room' : 'Share or join a room', hint: 'Your name and room code', icon: 'users', run: () => this.openSheet('share') });
        if (joined) out.push({ id: 'leave-room', group: 'People', label: 'Leave shared room', icon: 'x', run: () => this.leavePresence() });
        { const edit = this.canEditWorld(), why = edit ? undefined : 'Your role cannot change this world'; // promise:share (L7)
            out.push({ id: 'world-share', group: 'World', label: 'Share this world', hint: 'Download a .omo-world.json file', icon: 'users', run: this.shareThisWorld },
                { id: 'world-open', group: 'World', label: 'Open a world file', hint: why ?? 'Import as a new world (Apply keeps it)', icon: 'window', disabled: !edit, run: this.openWorldFilePicker },
                { id: 'world-from-data', group: 'World', label: 'Build a world from data', hint: why ?? 'CSV file or repo folder', icon: 'plus', disabled: !edit, run: this.openDataDialog });
            for (const s of starterWorldEntries()) out.push({ id: s.id, group: 'World', label: s.label, hint: why ?? `${s.hint} (Apply keeps it)`, icon: 'window', disabled: !edit, run: () => this.openStarterWorld(s.templateId) }); /* r4: starter worlds in Ctrl+K */
            for (const p of this.worldPacks) out.push({ id: `world-pack-${p.id}`, group: 'World', label: `Open generated world: ${p.prompt.slice(0, 48)}`, hint: why ?? `${p.walkable ? `${Math.round(p.walkable)} m² walkable, ` : ''}baked on this PC (Apply keeps it)`, icon: 'window', disabled: !edit, run: () => { void this.openWorldPack(p.id); } }); /* World Director */ }
        /* open loops v1: every loop that needs you, oldest first (loop + age + one-line why); then each area's one loop */
        for (const r of paletteLoopRows(this.loopList, this.loopViews, this.loopsShared(), Date.now())) { const room = this.loopRoomId(r.loop.area); // look5: shared rooms get the state word only
            ownView.add(r.id); out.push({ id: r.id, group: r.group, label: r.label, hint: r.hint, keepHint: true, icon: room ? 'walk' : 'window', disabled: !room && r.loop.kind !== 'desk', run: () => this.goToLoop(r.loop) }); }
        for (const [i, l] of areaLinksFor(this.remoteRoom?.state.status).entries()) out.push({ id: `area-link-${i}`, group: 'Rooms', label: `Open in Discord: ${l.label}`, hint: l.area, icon: 'window', run: () => { this.closePalette(); this.windows.openNewWindow(l.url, { external: true }); } }); // shared room areas
        /* rooms spike: one room per project — every room this device visited, with what is still running there */
        for (const r of roomEntries(readRooms(safeStorage()), this.project?.path.fsPath(), this.roomActivity, Date.now())) out.push({ id: `project-room-${r.path}`, group: 'Rooms', label: r.label, hint: r.hint, icon: r.running ? 'terminal' : 'walk', disabled: r.current, run: () => this.goToRoom(r.path) });
        if (this.homeService) out.push({ id: 'new-project-room', group: 'Rooms', label: 'New project room…', hint: 'A new project folder with its room ready: desks, a live shell, agents one click away', icon: 'plus', run: this.newProjectRoom });
        { const w = this.currentWorldStore()?.world; // HQ floors: seed the HQ floors; 'Go to <room>' for each floor
            if (w) out.push({ id: 'hq-floors', group: 'World', label: 'Make HQ floors', hint: 'Library, Lounge and Studio, each its own floor above the city', icon: 'plus', disabled: !this.canEditWorld() || !hqFloorOps(w).length, run: this.makeHqFloors });
            if (w && !railEntries(w).length) out.push({ id: 'go-floor-hq', group: 'Rooms', label: 'Go to HQ', icon: 'walk', run: () => { this.closePalette(); this.worldScene?.goFloor('hq'); } }); // look7: “HQ” + Enter built the floors
            railEntries(w ?? { entities: [], name: '' }).forEach((e, i) => out.push({ id: `go-floor-${e.id}`, group: 'Rooms', label: `Go to ${e.label}`, keys: i <= 9 ? `Ctrl+${i}` : undefined, icon: 'walk', run: () => this.worldScene?.goFloor(e.id) }));
            if (w && floorRooms(w).length) for (const m of ['studio', 'library', 'lounge'] as const) { /* space:rooms C: more floors, up to MAX_FLOORS */
                const full = floorRooms(w).length >= MAX_FLOORS;
                out.push({ id: `add-floor-${m}`, group: 'Rooms', label: `Add floor: ${m[0].toUpperCase()}${m.slice(1)}`, hint: full ? `An HQ holds at most ${MAX_FLOORS} floors` : '16 x 12 m, its own floor above the city', icon: 'plus', disabled: full || !this.canEditWorld(), run: () => this.addFloor(m) });
            } }
        out.push(
            { id: 'chat', group: 'People', label: 'Room chat', keys: 'Enter', icon: 'chat', disabled: !this.hudHub, run: () => { this.hudHub?.chat.setOpen(true); this.hudHub?.focusChat?.(); } },
            { id: 'voice', group: 'Voice', label: voiceOn ? (v?.voice.muted ? 'Unmute' : 'Mute') : 'Turn on voice', keys: voiceOn ? 'M' : undefined, icon: 'mic',
                disabled: !v?.supported || !v?.joined, hint: v?.joined ? undefined : 'Join a shared room first',
                run: () => { if (voiceOn) this.voiceHub?.voice?.toggleMuted(); else void this.voiceHub?.voice?.enable(); } },
            { id: 'voice-settings', group: 'Voice', label: 'Voice and speech settings', hint: 'Speech download, voice check, read aloud', icon: 'volume', run: () => this.openSheet('voice') },
            { id: 'build', group: 'Room', label: this.buildMode.active ? 'Leave build mode' : 'Build mode', keys: 'B', icon: 'plus', run: () => { this.closeWorkspacePanels(); this.buildMode.toggle(); } },
            ...worldUndoEntries(this.currentWorldStore(), this.canEditWorld(), () => { this.closePalette(); this.undoWorldChange(); }, () => { this.closePalette(); this.redoWorldChange(); }), /* r4 */
            { id: 'auto-arrange', group: 'Room', label: 'Auto-arrange room', hint: 'Clear walkways and tidy desk rows. Ctrl+Z puts it back', keys: 'Shift+A', icon: 'refresh', disabled: !this.currentWorldStore() || !this.canEditWorld(), run: () => this.autoArrangeRoom() }, /* space:arrange B */
            { id: 'admin', group: 'Room', label: 'World admin', keys: 'H', icon: 'pencil', disabled: !this.admin, run: () => { if (this.buildMode.active && !this.buildMode.exit()) return; /* look7: it opened nothing while Shape was open */ this.admin?.toggle(); } },
            { id: 'full-screen-terminal', group: 'Desks', label: 'Full-screen terminal', keys: 'F', hint: 'The nearest desk, full window', icon: 'maximize', disabled: !this.room || this.configuring, run: () => this.focusMode.fullScreenActive() }, // world-ui r4/4: was a chip in the view
            { id: 'customise', group: 'Room', label: 'Customise room', hint: 'Theme, layout, kit, name, presets', icon: 'pencil', run: () => this.configure() },
            { id: 'overview', group: 'Camera', label: 'Overview', icon: 'maximize', run: () => this.sceneButton('overview-mode') },
            { id: 'first-person', group: 'Camera', label: 'First person', icon: 'walk', run: () => this.sceneButton('walk-mode') },
            { id: 'reset-view', group: 'Camera', label: 'Reset view', icon: 'refresh', run: () => this.worldScene?.resetCamera() },
            { id: 'settings', group: 'App', label: 'Settings', icon: 'more', run: () => this.openSheet('room') },
            ...WORLD_LOOKS.map(l => ({ id: `world-look-${l.id}`, group: 'App', label: `World look: ${l.label}${l.id === 'C' ? ' (default)' : ''}`, hint: l.hint, icon: 'monitor' as const, run: () => this.chooseWorldLook(l.id) })), // look3
            { id: 'keys', group: 'App', label: 'Keyboard shortcuts', keys: 'F1', icon: 'keyboard', run: () => window.dispatchEvent(new CustomEvent('omo:keys-help')) },
            { id: 'immersive', group: 'App', label: this.immersive.mode.active ? 'Show the IDE (leave immersive)' : 'Immersive world', keys: 'G', icon: this.immersive.mode.active ? 'collapse' : 'expand',
                run: () => { if (this.immersive.mode.active) this.leaveImmersive(); else this.toggleImmersiveButton(); } });
        // review 21 S2: from the code view nobody sees whether these are open, so there they open and never close
        const show: Record<string, () => void> = {
            admin: () => { if (this.buildMode.active && !this.buildMode.exit()) return; this.admin?.toggle(true); window.setTimeout(() => document.querySelector<HTMLElement>('[data-testid="admin-prompt"]')?.focus(), 60); },
            immersive: () => { if (!this.immersive.mode.active) this.toggleImmersiveButton(); },
            keys: () => window.dispatchEvent(new CustomEvent('omo:keys-help', { detail: { open: true } })),
            notifications: () => window.dispatchEvent(new CustomEvent('omo:notices-toggle', { detail: { open: true } }))
        };
        return out.map(c => ownView.has(c.id) || STAYS_SEATED.test(c.id) ? c : { ...c, run: () => this.inWorld(fromCode => (fromCode && show[c.id] || c.run)(), c.id === 'view-world') });
    }
    private sheetSections(taskSourceUri: string | undefined): Partial<Record<SheetSection, React.ReactNode>> {
        return {
            share: <div className="omo-sheet-section" data-testid="sheet-share">{this.dockPieces(taskSourceUri, 'share')}</div>,
            voice: <div className="omo-sheet-section" data-testid="sheet-voice">{this.voiceHub ? this.dockPieces(taskSourceUri, 'voice') : <p className="omo-sheet-empty">Voice is not ready yet.</p>}</div>,
            desks: <div className="omo-sheet-section" data-testid="sheet-desks">
                <button type="button" className="omo-sheet-row-button" data-testid="sheet-recipes-toggle" aria-expanded={this.recipeOpen} onClick={() => { this.recipeOpen = !this.recipeOpen; this.update(); }}>{this.recipeOpen ? 'Hide station recipes' : 'Station recipes'}</button>
                {this.dockPieces(taskSourceUri, 'desks')}</div>,
            agents: <div className="omo-sheet-section" data-testid="sheet-agents">{this.dockPieces(taskSourceUri, 'agents')}</div>,
            room: <div className="omo-sheet-section" data-testid="sheet-room">
                <dl className="omo-sheet-facts"><dt>Room</dt><dd>{this.shownWorldName()}</dd><dt>Project folder</dt><dd title={this.project?.path.toString()}>{this.project?.path.toString() ?? 'No folder'}</dd></dl>
                {this.worldLookPicker()}
                <button type="button" className="omo-sheet-row-button" data-testid="sheet-customise" onClick={() => { this.sheet = undefined; this.configure(); }}>Customise room</button>
                <button type="button" className="omo-sheet-row-button" data-testid="sheet-immersive" onClick={() => { this.sheet = undefined; this.leaveImmersive(); }}>Show the IDE (leave immersive) <kbd>G</kbd></button>
                <button type="button" className="omo-sheet-row-button" data-testid="sheet-keys" onClick={() => window.dispatchEvent(new CustomEvent('omo:keys-help'))}>Keyboard shortcuts <kbd>F1</kbd></button>
                <p className="omo-sheet-note">Saved on this device. No account. Nothing starts unless you choose it.</p></div>
        };
    }
    // --- look3 (Kaviru): Settings > World look — C (default) / A warm painterly / B realistic. Instant, saved on this device. ---
    private chooseWorldLook = (id: WorldLookId): void => {
        saveWorldLook(id); this.worldScene?.setWorldLook(id);
        const label = WORLD_LOOKS.find(l => l.id === id)?.label ?? id; // look7: outside the bright hall nothing changed and nothing said why
const w = this.currentWorldStore()?.world, hall = !!w && !!activeKit(w)?.hall; // the world asked for, not what has loaded
        if (this.worldScene && !hall) this.note(`World look “${label}” is saved. It shows in the bright office hall. This world keeps its own style.`, 9000, true);
        else if (this.worldScene && !this.worldScene.worldLookApplies()) this.note(`World look “${label}” is saved. The bright hall has not loaded yet, so you see a simple room for now.`, 9000, true);
        this.update();
    };
    private worldLookPicker(): React.ReactNode {
        const world = this.currentWorldStore()?.world, hall = !world || !!activeKit(world)?.hall; // look7 K119: the choices looked active here and changed nothing
        const now = this.worldScene?.getWorldLook() ?? { wanted: readWorldLook(), shown: readWorldLook(), light: false, failed: false };
        return <div className="omo-sheet-look" data-testid="sheet-world-look" data-wanted={now.wanted} data-shown={now.shown}>
            <span className="omo-sheet-look-title" id="omo-world-look-label">World look</span>
            <div className="omo-sheet-look-options" role="radiogroup" aria-labelledby="omo-world-look-label">
                {WORLD_LOOKS.map(l => <button type="button" role="radio" key={l.id} aria-checked={now.wanted === l.id} data-testid={`world-look-${l.id}`} title={l.hint}
                    onClick={() => this.chooseWorldLook(l.id)}>{l.label}</button>)}
            </div>
            <p className="omo-sheet-note">{now.failed ? 'That look is not installed in this build, so the hall shows Bright.' : now.light ? 'This Mac uses the light quality level, so the hall shows Bright (the lightest look). Your pick is saved.' : 'Bright hall only. Switches instantly. Saved on this device.'}</p>
            {!hall && <><p className="omo-sheet-note" data-testid="world-look-elsewhere"><strong>This room does not change.</strong> It has its own style. World look is for the Bright hall world.</p>
                <button type="button" className="omo-sheet-row-button" data-testid="world-look-open-hall" disabled={!this.canEditWorld()} onClick={() => { this.sheet = undefined; this.openStarterWorld('office-hall'); }}>See the Bright hall (Apply keeps it, Undo brings this room back)</button></>}
        </div>;
    }
    // --- end world-ui ---
    // --- end omo immersive lane ---
    private storageKey(): string { return `omo.room.v1:${this.project?.toString() ?? ''}`; }
    /**
     * w2:render (mount hook) — draw this project's saved v2 world (localStorage omo.world.v2:<projectUri>) when there
     * is one and the room is not being customised. No saved world = the scene's own v1 room. Read only.
     */
    private drawStoredWorld(scene: RoomScene | undefined): void {
        if (!scene || !this.project || this.configuring) return;
        if (this.worldStore?.remoteActive) { scene.setWorld(this.worldStore.world); return; } // t3:mp2
        let raw: string | null = null;
        try { raw = safeStorage()?.getItem(worldStorageKey(this.project.toString())) ?? null; } catch { return; }
        if (!raw) return;
        try { const result = readWorld(JSON.parse(raw)); if (result.ok) scene.setWorld(result.world); else { this.feedback = `The saved world could not be drawn: ${result.error}`; } }
        catch { this.feedback = 'The saved world could not be read. Showing the classic room.'; }
    }
    private async initialize(): Promise<void> {
        const roots = await this.workspace.roots;
        this.project = roots[0]?.resource;
        this.readWebBinding();
        this.readStationSettings();
        this.draftName = this.project?.path.base || 'My workspace';
        if (this.project) {
            try {
                const raw = localStorage.getItem(this.storageKey());
                this.room = parseRoomState(raw, this.project.toString());
                if (raw && !this.room) this.feedback = 'Saved room settings could not be read. Choose a theme to recreate this project’s room.';
                if (this.room) { this.draftTheme = this.room.theme; this.draftLayout = this.room.layout ?? 'classic'; this.draftKit = this.room.kit ?? 'hermes-desk'; this.draftName = this.room.projectName; this.configuring = false; }
            } catch { this.error = 'Browser storage is unavailable. Allow local storage to save your room.'; }
        }
        this.readWorld(false); // w2:runtime
        this.initialized = true; this.update();
        // Reconnect a workspace this room already opened. Never starts anything new.
        if (this.room) this.stations.reconnectSaved(this.bindingContext());
        if (this.room) { this.readReturnBase(); this.settleSince(); this.reopenOwnPage(); } // promise-agent
        this.noteVisit(); /* rooms spike */
        void this.homeController().start(); // ide-home
    }
    // --- w2:runtime: world-driven stations ---
    private bindingContext(): BindingContext | undefined {
        if (!this.project) return undefined;
        const s = this.remoteRoom?.state.status; // host desks: only once the shared world is the world, so a desk's area is known
        const shared = this.worldStore?.remoteActive && s?.roomId && (s.phase === 'joined' || s.phase === 'reconnecting')
            ? { roomId: s.roomId, host: s.host ?? undefined, here: hereWords(), local: (id: string) => this.localDesks().has(id) } : undefined;
        return { projectUri: this.project.toString(), roomName: this.room?.projectName ?? this.draftName ?? this.project.path.base, personal: this.personalRoom, ...(shared ? { shared } : {}) };
    }
    // --- host desks: in a shared room a desk runs on the room's host computer, always labelled, never quietly somewhere else ---
    private localDeskKey(): string { return `omo.host-desk.local.v1:${this.remoteRoom?.state.status.roomId ?? ''}`; }
    /** Desks this person moved to their own computer in this room (this device only). */
    private localDesks(): Set<string> { try { const v = JSON.parse(safeStorage()?.getItem(this.localDeskKey()) ?? '[]'); return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []); } catch { return new Set(); } }
    private deskPlaces = new Map<string, string>();
    private deskWhere = (station: string): DeskWhere | undefined => {
        const b = this.binding(station); if (!b?.where) return undefined;
        const host = this.remoteRoom?.state.status.host;
        return { text: b.where, remote: !!b.host, ...(host ? { other: b.host ? hereWords() : `on ${host.label}`, onSwitch: () => this.moveDesk(station, !!b.host) } : {}) };
    };
    /** The one click on the label. Tabs on the old computer keep running there. */
    private moveDesk(station: string, here: boolean): void {
        const set = this.localDesks(); if (here) set.add(station); else set.delete(station);
        try { safeStorage()?.setItem(this.localDeskKey(), JSON.stringify([...set])); } catch { this.feedback = 'This device could not save that choice, so the desk stays where it is.'; this.update(); return; }
        this.syncDeskPlaces(true);
        this.chooseStation(station);
        void this.openTerminal(station).catch(error => { this.error = plainSentence(error); this.update(); });
    }
    /** A desk whose computer or folder changed lets go of its old screen at once; keys never carry over to the new place. */
    private syncDeskPlaces(quiet = false): void {
        if (!this.stations || !this.project || !this.room) return;
        const ctx = this.bindingContext(), next = new Map<string, string>(); let moved = false, active = false, waiting = false;
        for (const id of this.stations.ids()) {
            const b = this.stations.binding(id, ctx); if (!b) continue;
            const place = `${b.host ? `${b.host.kind}:${b.host.address}` : ''}|${b.stationId}|${b.projectUri}`, was = this.deskPlaces.get(id); next.set(id, place);
            const frame = this.monitors[id]; if (frame && frame.where !== b.where) { this.monitors = { ...this.monitors, [id]: { ...frame, where: b.where } }; moved = true; }
            if (was === undefined ? !b.host : was === place) continue;
            if (id === this.activeStation) { active = true; this.worldScene?.releaseTyping(); }
            if (!b.host && was && !was.startsWith('|')) waiting = true;
            this.stations.follow(id, b);
        }
        this.deskPlaces = next;
        if (moved) this.pushLinkedFrames();
        if (waiting && !quiet) this.note(`Desks that ran on the room’s host are closed here. Their tabs keep running there. Click a desk to open it ${this.binding()?.where ?? 'on this computer'}.`, 12000, true);
        else if (active && !quiet) { const w = this.binding()?.where; this.note(`${this.stationName(this.activeStation)} now runs ${w ?? 'on this computer'}. Its earlier tabs keep running where they were.`, 9000, true); }
    }
    // --- end host desks ---
    /** Read the saved WorldSpec (or migrate the v1 room). Removed stations are detached; tabs keep running. */
    /** final:fix — re-read the saved world only when its desks (ids or names) differ from the ones shown; an unchanged world keeps every live controller untouched. */
    private refreshDesksIfChanged(): void {
        if (!this.project || this.worldStore?.remoteActive) return;
        const { world } = loadWorld(safeStorage(), this.project.toString(), this.room);
        const sig = (list: readonly { id: string; name: string }[]) => list.map(i => `${i.id}=${i.name}`).join('|');
        if (sig(stationInfos(world)) !== sig(this.stationList)) this.readWorld(false);
    }
    private readWorld(reconnect = true): void {
        const shared = this.worldStore?.remoteActive ? this.worldStore.world : undefined; // t3:mp2: in a remote room the room's world is the world
        const { world, stored } = shared ? { world: shared, stored: true } : this.project ? loadWorld(safeStorage(), this.project.toString(), this.room) : { world: undefined, stored: false };
        if (stored && this.worldStore?.projectUri === this.project?.toString()) this.worldStore?.reloadExternal(); // t2:regress: same-tab saves (saveWorldOps) must refresh build mode's cached world
        const { added } = this.stations.setWorld(world, stored);
        this.syncMirrorLink();
        for (const info of this.stationList) if (!this.monitors[info.id]) this.monitors = { ...this.monitors, [info.id]: { lines: [], where: this.binding(info.id)?.where } };
        if (reconnect && this.room && added.length) this.stations.reconnectSaved(this.bindingContext());
        if (stored && world && !this.configuring) this.worldScene?.setWorld(world); // w2:integrate — keep the 3D room in sync with world changes
        this.syncDeskPlaces(); /* host desks: a desk moved to another area uses that folder */
        this.pushLinkedFrames(); this.rankDesks(); /* w3:perf */ this.update();
    }
    private stationsChanged(removed: string[]): void {
        if (removed.length) {
            const monitors = { ...this.monitors }; for (const id of removed) delete monitors[id]; this.monitors = monitors;
            if (removed.includes(this.activeStation)) { const first = this.stationList[0]?.id; if (first) this.chooseStation(first); else { this.console = undefined; this.consoleState = RuntimeConsoleController.initial(); } }
            if (removed.includes(this.mirrorTarget)) { this.mirrorAttached = false; this.mirrorMonitor = undefined; this.worldScene?.setMirrorFrame(undefined); }
            for (const id of removed) delete this.consoleStates[id];
            // r3 (persona E: "looks like I lost work"): say the work is safe first and how to get the desk back.
            this.feedback = `${removed.length === 1 ? 'This world has one desk less' : `This world has ${removed.length} desks less`}. Nothing was lost: ${removed.length === 1 ? 'its terminal keeps' : 'their terminals keep'} running${this.bindingContext()?.shared?.host ? '' : ' on this computer'}.`;
            this.note(this.feedback, 9000, true);
            window.setTimeout(() => { if (/^This world has .* desks? less/.test(this.feedback)) { this.feedback = ''; this.update(); } }, 12000);
        }
    }
    /** Station the classic mirror follows (kept in stationLink.targetStationId; see syncMirrorLink). */
    private get mirrorTarget(): string { return this.stationLink.targetStationId; }
    /** A saved world's mirror link wins over the browser Station Link; a missing target falls back to the first station. */
    private syncMirrorLink(): void {
        const linked = this.stations.stored ? linkedEntities(this.stations.spec).find(l => l.entity.id === 'mirror')?.station : undefined;
        const target = linked ?? this.stationLink.targetStationId;
        const next = this.stations.has(target) ? target : this.stationList[0]?.id ?? 'terminal';
        if (next !== this.stationLink.targetStationId) { this.stationLink = { ...this.stationLink, targetStationId: next }; this.stations.peek(this.mirrorTargetPrevious ?? '')?.detachMirror(); this.mirrorAttached = false; }
        this.mirrorTargetPrevious = next;
    }
    private mirrorTargetPrevious?: string;
    /**
     * Render-lane hooks (duck-typed so this merges before or after room-scene gains them):
     * setStationFrames(frames by station id) for every station monitor, setLinkedFrames(frames by entity id)
     * for monitor walls / extra mirrors whose link is a station.
     */
    private pushLinkedFrames(): void {
        const scene = this.worldScene as unknown as { setLinkedFrames?: (frames: Record<string, MonitorFrame>) => void; setStationFrames?: (frames: Record<string, MonitorFrame>) => void } | undefined;
        scene?.setStationFrames?.(this.monitors);
        scene?.setLinkedFrames?.(this.stations?.linkedFrames(this.monitors) ?? {});
    }
    // --- end w2:runtime ---
    private binding(station: string = this.activeStation): StationBinding | undefined {
        return this.stations.binding(station, this.bindingContext()); // w2:runtime (legacy ids keep 'terminal-1' / 'terminal-2')
    }
    private arrivedAt=0; // 0 = not in a room, >0 = when I came in, -1 = settled
    private presenceChanged(state:PresenceState):void {
        const old=this.personalRoom;
        this.presenceState=state;
        // Leave/connection loss removes presence, NOT the participant's current terminal bindings.
        // w2:mp-client: a remote room keeps this person's own desks (their own backend), so no per-room desk scoping.
        if(state.phase==='joined'&&state.join&&this.presenceRouter.route!=='remote')this.personalRoom=state.join;
        this.worldScene?.setPeers(state.snapshot?.members.filter(m=>m.id!==state.snapshot?.selfId)??[]);
        // shared room: once, 1.2 s after you come in (the shared world is drawn by then), step off anybody you landed on
        if(state.phase!=='joined')this.arrivedAt=0;else if(this.arrivedAt===0)this.arrivedAt=Date.now();
        if(this.arrivedAt>0&&Date.now()-this.arrivedAt>1200){const others=(state.snapshot?.members??[]).filter(m=>m.id!==state.snapshot?.selfId).map(m=>m.pose);
            if(Date.now()-this.arrivedAt>6000||this.worldScene?.stepAsideOnArrival(others))this.arrivedAt=-1;}
        if(this.personalRoom&&(old?.roomId!==this.personalRoom.roomId||old?.clientId!==this.personalRoom.clientId)){
            this.worldScene?.releaseTyping();
            this.stations.reconnectSaved(this.bindingContext()); // w2:runtime
        }
        this.update();
    }
    private joinPresence=(roomId:string,name:string):void=>{this.stations.disarmSetup(); /* t4:polish */
        if(!this.room||!this.project)return;
        this.worldScene?.releaseTyping();
        void this.presence?.join({roomId,name,projectUri:this.project.toString(),theme:this.room.theme,layout:this.room.layout??'classic',clientId:this.tabIdentity}).catch(error=>{this.error = plainSentence(error);this.update();});
    };
    /** look7: a code of a room on a server, typed here, put you alone in a local room that looks the same. Ask once. */
    private localAsked='';
    private joinLocal=(roomId:string,name:string):void=>{
        const id=roomId.trim().toLowerCase(),far=this.remoteRoom?.state.saved.find(r=>r.roomId.toLowerCase()===id||r.roomName.toLowerCase()===id);
        if(far&&this.localAsked!==id){this.localAsked=id;this.note(`“${far.roomName||far.roomId}” is a remote room you joined before. To go back in, open Remote room and choose it under “Rooms you joined before”. To make a separate local room with this name, press Join again.`,15000,true);return;}
        let invite='';try{invite=normaliseRoomCode(id);}catch{/* a normal room name */}
        if(invite&&this.localAsked!==id){this.localAsked=id;this.note(`“${invite}” looks like an invite code. Open Remote room and use it under “Join with code”. Here it only makes a new room on this computer with you alone in it. To do that, press Join again.`,15000,true);return;}
        this.localAsked='';this.joinPresence(roomId,name);
    };
    private leaveLocal=():void=>{
        const local=this.presenceRouter.route!=='remote'&&!!this.personalRoom;this.leavePresence();
        if(local)this.note('You left the room. You still see the desks you used in it. Your own desks are still running: reload the page to get them back.',15000,true);
    };
    private leavePresence=():void=>{this.stations.disarmSetup(); /* t4:polish */this.worldScene?.releaseTyping();void this.presence?.leave().catch(error=>{this.error = plainSentence(error);this.update();});};
    private projectChanged(next: URI | undefined): void {
        if (next?.toString() === this.project?.toString()) return;
        this.invalidatePresetRead(); this.draftCamera = undefined; this.presetStatus = ''; this.draftWorld = undefined; this.draftWorldSource = undefined; // w2:templates
        this.taskOverviewOpen=false;
        this.taskWorkspacesOpen=false;
        this.closeReview();
        this.taskWorkflowOpen=false;this.codeReviewFrame=undefined;this.worldScene?.setCodeReview({title:'PROJECT CHANGES',lines:['Open review for the selected project.'],status:'No Git contents read yet'});
        this.leavePresence();this.personalRoom=undefined;
        this.project = next;
        this.readWebBinding();
        this.readStationSettings();
        this.onboardingClassic = false; this.onboardingEpoch++; this.onboardingWorld = undefined; // w2:onboard
        this.room = undefined; this.configuring = true; this.draftLayout = 'classic'; this.draftKit = 'hermes-desk'; this.draftName = next?.path.base || 'My workspace';
        if (next) {
            try {
                this.room = parseRoomState(localStorage.getItem(this.storageKey()), next.toString());
                if (this.room) { this.draftTheme = this.room.theme; this.draftLayout = this.room.layout ?? 'classic'; this.draftKit = this.room.kit ?? 'hermes-desk'; this.draftName = this.room.projectName; this.configuring = false; }
            } catch { /* storage errors were reported at start-up */ }
        }
        void this.web?.close();
        this.stations.disarmSetup(); // t4:polish: a project change never carries a first-open arm
        this.stations.projectChanged(); this.deskPlaces.clear(); // host desks
        this.readWorld(false); // w2:runtime
        this.stations.forEach((controller, id) => { const binding = this.binding(id); if (binding) this.stations.follow(id, binding); else controller.release(); });
        if (this.room) this.stations.reconnectSaved(this.bindingContext());
        this.update();
    }
    private readStationSettings(): void {
        this.recipes = this.project ? readStationRecipes(safeStorage(), this.project.toString()) : [];
        this.stationLocks = this.project ? readStationLocks(safeStorage(), this.project.toString()) : { terminal: false, 'terminal-2': false };
        this.pushStationLocks();
        this.stationLink = this.project ? (readStationLink(safeStorage(), this.project.toString()) ?? defaultStationLink()) : defaultStationLink();
    }
    private readWebBinding(): void {
        this.savedWebUrl = '';
        this.savedWebAudio = { muted: false, baseVolume: 1 };
        this.webAudioApplied = false;
        if (!this.project) return;
        try { const data = JSON.parse(localStorage.getItem(`omo.webwall.v1:${this.project}`) || 'null'); if (typeof data?.url === 'string' && /^https?:\/\//.test(data.url)) this.savedWebUrl = data.url; if (typeof data?.muted === 'boolean' && typeof data?.baseVolume === 'number' && data.baseVolume >= 0 && data.baseVolume <= 1) this.savedWebAudio = { muted: data.muted, baseVolume: data.baseVolume }; } catch { /* a bad local binding is not permission to browse */ }
    }
    private webChanged(state: WebWallState): void {
        this.webState = state;
        if (!state.surface) this.webAudioApplied = false;
        if (state.surface && !this.webAudioApplied) {
            this.webAudioApplied = true;
            void this.web?.setAudio(this.savedWebAudio.muted, this.savedWebAudio.baseVolume);
        }
        const url = state.surface?.url;
        if (this.project && url && /^https?:\/\//.test(url) && url !== this.savedWebUrl) {
            this.savedWebUrl = url;
        }
        if (this.project && state.surface) {
            const prefs = this.web?.audioPreferences ?? { muted: state.surface.muted, baseVolume: state.baseVolume ?? state.surface.volume };
            this.savedWebAudio = prefs;
            try { localStorage.setItem(`omo.webwall.v1:${this.project}`, JSON.stringify({ url: this.savedWebUrl || state.surface.url, muted: prefs.muted, baseVolume: prefs.baseVolume })); } catch { this.feedback = 'The web preferences could not be saved on this device.'; }
        }
        this.update();
    }
    private toMonitorFrame(frame: RuntimeFrame, station: string): MonitorFrame {
        const state = this.deskState(station);
        const tab = state.workspace?.tabs.find(candidate => candidate.id === state.activeTabId);
        return { where: this.binding(station)?.where, lines: frame.lines, cells: frame.cells, foreground: frame.foreground, background: frame.background, truecolor: frame.truecolor, palette: frame.palette, cursor: frame.cursor,
            unreadBells: 0, title: state.workspace ? `${state.workspace.name} / ${tab?.name ?? 'Mirror'}` : 'Linked monitor', status: tab?.busy ? 'Process active' : tab?.state === 'interrupted' ? 'interrupted' : 'live' };
    }
    private consoleChanged(state: RuntimeConsoleState, station: string): void {
        const old = this.consoleStates[station] ?? RuntimeConsoleController.initial(); // w2:runtime: any station id
        const framed = state.lines !== old.lines || state.cursor !== old.cursor || state.truecolor !== old.truecolor || state.statusText !== old.statusText || state.workspace !== old.workspace || state.activeTabId !== old.activeTabId || state.unreadBells !== old.unreadBells;
        this.consoleStates[station] = state;
        if (this.stations && this.room) this.stations.maybeOfferSetup(station, state, this.project?.toString()); // w2:runtime: StationConfig tabs, confirm first; t4:polish: only after an explicit first open
        if (state.phase === 'live' && station === this.stationLink.targetStationId && !this.mirrorAttached && !this.mirrorAttaching) {
            // attachMirror clears its old frame synchronously. That is not a
            // disconnect and must not allow the next poll to start another attach.
            this.mirrorAttaching = true;
            void this.consoles.get(station)?.attachMirror(this.binding(station)?.stationId).then(ok => {
                if (station !== this.stationLink.targetStationId) {
                    this.consoles.get(station)?.detachMirror();
                    this.mirrorAttached = false;
                } else this.mirrorAttached = ok;
                this.mirrorAttaching = false;
            }, () => { this.mirrorAttached = false; this.mirrorAttaching = false; });
        }
        if (station === this.activeStation) this.consoleState = state;
        if (framed) {
            const tab = state.workspace?.tabs.find(t => t.id === state.activeTabId);
            this.monitors = { ...this.monitors, [station]: { where: this.binding(station)?.where, lines: state.lines, cells: state.cells, unreadBells: state.unreadBells, foreground: state.foreground, background: state.background, truecolor: state.truecolor, palette: state.palette, cursor: state.cursor,
                title: tab ? `${state.workspace?.name ?? 'OMO'} / ${tab.name}` : undefined, status: state.phase === 'live' && tab?.state === 'running' ? (tab.busy ? 'Process active' : 'live') : (tab && tab.state !== 'running' ? tab.state : state.statusText) } };
            this.pushLinkedFrames?.(); // w2:runtime
        }
        this.update();
    }
    private save(state: RoomState): boolean {
        try { localStorage.setItem(this.storageKey(), JSON.stringify(state)); this.error = ''; return true; }
        catch { this.error = 'Your room could not be saved. Check browser storage before continuing.'; this.update(); return false; }
    }
    private createRoom = (): void => {
        if (!this.project || !this.draftName.trim() || this.presetLoading) return;
        if (this.anyStationLocked && this.room && this.draftLayout !== (this.room.layout ?? 'classic')) { this.error = `Not saved: ${this.layoutLockReason}`; this.update(); return; }
        this.invalidatePresetRead();
        const next: RoomState = { version: 1, theme: this.draftTheme, layout: this.draftLayout, kit: this.draftKit, projectUri: this.project.toString(),
            projectName: this.draftName.trim().slice(0, 120), camera: { ...(this.draftCamera ?? this.room?.camera ?? CAMERA) } };
        // w2:templates — a previewed world is validated and stored next to the v1 room (no ids, tokens or paths in it).
        let world: WorldSpec | undefined;
        if (this.draftWorld) {
            if (this.draftWorldTouchesLockedDesk(this.draftWorld)) { this.error = `Not saved: ${this.lockedDeskReason(this.draftWorld)}`; this.lockedSaveTried = true; this.update(); window.setTimeout(() => this.node.querySelector('[data-testid="world-preset-locked"]')?.scrollIntoView({ block: 'center' }), 0); return; } // t3:polish2: the panel names the desk
            const checked = validateWorld({ ...this.draftWorld, name: next.projectName, shell: { ...this.draftWorld.shell, theme: next.theme }, revision: (this.savedWorld()?.revision ?? 0) + 1 });
            if (!checked.ok) { this.error = checked.error; this.update(); return; }
            world = checked.world;
        }
        if (!this.save(next)) return;
        if (world) { try { localStorage.setItem(worldStorageKey(next.projectUri), JSON.stringify(world)); } catch { this.error = 'The world could not be saved. Check browser storage.'; } this.draftWorld = undefined; this.draftWorldSource = undefined; } // w2:templates
        const previous = this.room;
        this.room = next; this.configuring = false; this.feedback = world ? 'Room and world saved on this device. No agent was started.' : 'Room saved on this device.';
        if (!world && previous) this.syncSavedWorldToRoom(previous, next); // t2:regress
        if (world) this.refreshDesksIfChanged(); // final:fix — desk switcher, stations and mentions follow the world just saved (onboarding / template), not the old two desks
        // r3 (persona D): a room made in THIS session never armed the return record, so a restart before any reload had
        // nothing (or an old record) to compare with. Arm it now; the periodic save keeps it current.
        if (!previous) { this.returnReady = true; this.saveReturnRecord(); }
        this.update();
    };
    /**
     * t2:regress — the classic form edits theme/layout of the v1 room. When a v2 world is saved for this project it is what
     * the 3D room draws, so carry the same change into it (move the two v1 desks, set the shell theme). Starts nothing.
     */
    private syncSavedWorldToRoom(previous: RoomState, next: RoomState): void {
        if (!this.project) return;
        const saved = loadWorld(safeStorage(), this.project.toString(), next);
        if (!saved.stored || !saved.world) return;
        const ops: WorldOp[] = [];
        if (previous.projectName !== next.projectName && next.projectName && saved.world.name !== next.projectName) ops.push({ op: 'name', name: next.projectName }); // look7: the shown name is the world's
        if (saved.world.shell.theme !== next.theme) ops.push({ op: 'shell', shell: { theme: next.theme } });
        if ((previous.layout ?? 'classic') !== (next.layout ?? 'classic')) {
            const desks = ROOM_LAYOUTS[next.layout ?? 'classic'].desks;
            for (const id of ['terminal', 'terminal-2'] as const) {
                const e = saved.world.entities.find(item => item.id === id && item.kind === 'station');
                if (e) ops.push({ op: 'move', id, transform: { ...e.transform, x: desks[id].x, z: desks[id].z } });
            }
        }
        if (!ops.length) return;
        const result = saveWorldOps(safeStorage(), this.project.toString(), saved.world, ops);
        if (!result.ok) this.error = `The room was saved, but the world could not follow it: ${result.error}`;
    }
    private cameraChanged = (camera: RoomState['camera']): void => {
        if (this.configuring) { this.draftCamera = { ...camera }; return; }
        if (!this.room) return;
        const next = { ...this.room, camera };
        if (this.save(next)) this.room = next;
    };
    /** look7: the person picked this desk by name. On another floor the keys went to a screen you could not see: go there. */
    private walkToStation = (station: string): void => { if (this.stations.has(station)) this.worldScene?.standNearDesk(station); this.chooseStation(station); };
    private chooseStation = (station: string): void => {
        if (station !== 'web' && !this.stations.has(station)) return; // w2:runtime: any world station id
        this.worldScene?.releaseTyping(); this.activeMode = station;
        this.omoAgent.visit(station === 'web' ? (this.currentWorldStore()?.world.entities.find(e => e.kind === 'web-wall')?.id ?? 'web') : station); // promise-agent: memory you can walk
        if (station !== 'web') { this.activeStation = station; this.console = this.stations.controller(station); this.consoleState = this.deskState(station); }
        this.rankDesks(); // w3:perf
        this.update();
    };
    private saveStationRecipe = (input: Omit<StationRecipe, 'version' | 'id'>): void => {
        if (!this.project) return;
        if (this.stations.locked(input.stationId)) { this.error = 'This desk is locked, so the recipe was not saved.'; this.update(); return; }
        try {
            const recipe = makeStationRecipe(input);
            const next = [...this.recipes.filter(existing => existing.id !== recipe.id), recipe];
            if (!writeStationRecipes(safeStorage(), this.project.toString(), next)) throw new Error('The recipe is too large or storage is unavailable.');
            this.recipes = next; this.feedback = 'Recipe saved. Saving did not launch a tab.'; this.update();
        } catch (error) { this.error = plainSentence(error); this.update(); }
    };
    private deleteStationRecipe = (recipe: StationRecipe): void => { if (!this.project || this.stations.locked(recipe.stationId)) return; const next = this.recipes.filter(item => item.id !== recipe.id); if (writeStationRecipes(safeStorage(), this.project.toString(), next)) { this.recipes = next; this.update(); } };
    private applyStationRecipe = (recipe: StationRecipe): void => {
        if (!this.stations.has(recipe.stationId)) { this.error = 'That recipe belongs to a desk that is not in this world.'; this.update(); return; } // w2:runtime
        this.chooseStation(recipe.stationId); this.stations.controller(recipe.stationId)?.requestRecipeApply(recipe, { setup: recipe.id === `setup-${recipe.stationId}` }); this.recipeOpen = false; this.update();
    };
    private linkMirror = (targetStationId: string): void => {
        if (!this.project || !this.stations.has(targetStationId)) return;
        const previous = this.stationLink.targetStationId;
        const next: StationLink = { version: 1, mirrorId: 'monitor-mirror', targetStationId };
        // w2:runtime — a saved world keeps the link in the WorldSpec (WorldOp 'link'); the v1 room keeps the browser Station Link.
        const saved = this.stations.stored && this.stations.spec?.entities.some(e => e.id === 'mirror') ? saveWorldOps(safeStorage(), this.project.toString(), this.stations.spec, [{ op: 'link', id: 'mirror', to: targetStationId }]) : undefined;
        if (saved && !saved.ok) { this.error = `The mirror link could not be saved: ${saved.error}`; this.update(); return; }
        if (!saved && !writeStationLink(safeStorage(), this.project.toString(), next)) { this.error = 'The mirror link could not be saved.'; this.update(); return; }
        if (previous !== targetStationId) this.stations.peek(previous)?.detachMirror();
        if (saved?.ok && this.stations.spec?.revision !== saved.world.revision) this.stations.setWorld(saved.world, true);
        this.stationLink = next; this.mirrorTargetPrevious = targetStationId; this.mirrorAttached = false; void this.stations.controller(targetStationId)?.attachMirror(this.binding(targetStationId)?.stationId); this.feedback = `Mirror linked to ${this.stationName(targetStationId)}.`; this.update();
    };
    private monitorShortcut = (shortcut: 'new-shell' | 'select-tab-2' | 'workspace-picker'): void => {
        if (shortcut === 'new-shell') void this.console?.requestNewTab('shell');
        else if (shortcut === 'select-tab-2') { const tab = this.consoleState.workspace?.tabs[1]; if (tab) void this.console?.selectTab(tab.id); else { this.feedback = 'There is no second tab on this desk yet.'; this.update(); } }
        else { this.console?.refreshBoard(); this.feedback = 'Workspace picker opened in Manage. No shell input was sent.'; this.update(); }
    };
    private poseChanged = (pose: PlayerPose): void => { void this.web?.setDistance(webWallDistance(pose)); this.rankDesks(pose); this.loopPose(pose); /* open loops v1: done-check acknowledge */ }; // w3:perf: poseChanged re-ranks desks
    /** w3:perf — desk poll/paint priority from the active station, the player pose and desk (plus linked wall) positions. */
    private rankDesks(pose: PlayerPose | undefined = this.worldScene?.getPlayerPose()): void {
        if (!this.stations || !pose) return;
        const walls = linkedEntities(this.stations.spec), overview = this.node.querySelector('.omo-scene-wrap')?.getAttribute('data-navigation') === 'overview';
        const desks = this.stationList.map(info => ({ id: info.id, points: [...(info.position ? [info.position] : []), ...walls.filter(l => l.station === info.id).map(l => l.entity.transform)] }));
        const ranking = classifyDesks({ active: this.activeStation, pose, desks, overview, hidden: !this.isVisible }); for (const [id, p] of Object.entries(ranking)) setDeskPriority(id, p); // w3:perf
    }

    private selectStation = (station: Workstation | string, point?: ScreenPoint): void => {
        if (this.buildMode.ownsClicks) return; // w2:build — a click while building selects/places, never opens a workstation
        if (this.configuring) { this.feedback = 'Create your room first, then select a workstation.'; this.update(); return; }
        if (station === 'code') { void this.runAction(() => this.openCode()); return; }
        // w2:runtime — a clicked monitor wall / extra mirror with link=stationId goes to that station.
        const linked = station !== 'mirror' && !this.stations.has(station) ? this.stations.linkOf(station) : undefined;
        if (linked) { this.selectStation(linked, undefined); return; }
        if (station === 'mirror') {
            const target = this.mirrorTarget;
            this.chooseStation(target);
            const controller = this.stations.controller(target);
            void controller?.attachMirror(this.binding(target)?.stationId).then(ok => { this.feedback = ok ? `Mirror follows ${this.stationName(target)} · same station, independent view size.` : 'Mirror is not attached yet. Open the linked desk first.'; this.update(); });
            return;
        }
        if (station !== 'web' && !this.stations.has(station)) { this.feedback = 'That desk is not part of this world.'; this.update(); return; }
        this.chooseStation(station);
        if (station === 'web') {
            if (point && this.webState.surface) void this.web?.click(point);
            else if (!this.webState.surface && this.savedWebUrl) void this.web?.open(this.savedWebUrl);
            else { this.feedback = 'Open a web address above. Then click the physical wall to use the page.'; this.update(); }
            return;
        }
        // Each physical computer owns a separate controller; switching desks cannot route keys to a previous desk.
        void this.openTerminal(station as string).catch(error => { if (this.activeMode === station) { this.error = plainSentence(error); this.update(); } });
    };
    private async runAction(action: () => Promise<void>): Promise<void> {
        if (this.busy) return;
        this.busy = true; this.error = ''; this.update();
        try { await action(); } catch (error) { this.error = plainSentence(error); }
        finally { this.busy = false; this.update(); }
    }
    private terminalInput = (text: string): void => { if (this.activeMode === 'web') void this.web?.sendInput(text); else void this.console?.sendInput(text); };
    private openTerminalLink = (url: string, station?: string): void => {
        const host = station ? this.deskState(station).hostDesk : undefined; // host desks: "localhost" there is that computer, not this one
        if (host && isLoopbackUrl(url)) { this.feedback = `That address is on ${host.label}. The web wall shows pages from your own computer, so nothing was opened.`; this.note(this.feedback, 9000, true); this.update(); return; }
        try {
            const destination = normalizeWebUrl(url);
            if (!this.web) throw new Error('The web wall is not ready.');
            this.chooseStation('web');
            void this.web.open(destination);
        } catch (error) { this.error = plainSentence(error); this.update(); }
    };
    private pasteInput = (text: string): void => { if (this.activeMode === 'web') void this.web?.paste(text); else void this.console?.pasteTyped(text); };
    /** omo webscroll lane: wheel over the web wall (within reach) scrolls the page at the pointer. No click needed. */
    private webScroll = (point: ScreenPoint, deltaY: number, deltaX: number): void => { void this.web?.scrollAt(point, deltaY, deltaX); };
    private worldScroll = (deltaY: number): void => { if (this.activeMode === 'web') void this.web?.scroll(deltaY); else void this.console?.wheel(-Math.sign(deltaY) * 3); };
    /** Click on the physical monitor: open (or reconnect) this room's persistent workspace on the runtime. */
    private async openTerminal(station: string): Promise<void> {
        const binding = this.binding(station);
        if (!binding) throw new Error('Choose a project folder first.');
        this.stations.allow(station); // host desks
        const controller = this.stations.controller(station);
        if (!this.stations.hasSavedBinding(binding)) this.stations.armSetup(station); // t4:polish: the first explicit open of this desk may offer its setup (confirm first)
        try { await controller?.bind(binding); } catch (error) { this.stations.disarmSetup(station); throw error; }
        if (controller?.state.phase !== 'live') this.stations.disarmSetup(station); // t4:polish: a failed first open must not offer setup later on a reconnect
        if (this.activeMode === station) { this.feedback = controller?.state.phase === 'live' ? 'Live terminal on this monitor · Type here. Ctrl+Shift+L to walk away.' : controller?.state.error || controller?.state.statusText || ''; this.update(); }
    }
    private async openReviewSnapshot(): Promise<GitReviewSnapshot | undefined> {
        const request = ++this.reviewRequest;
        const project = this.project?.toString();
        if (!project) throw new Error('Choose a project folder first.');
        this.taskOverviewOpen=false;
        this.taskWorkspacesOpen=false;
        this.worldScene?.releaseTyping();
        this.reviewOpen = true;
        this.update();
        await this.review?.open(project);
        if (request !== this.reviewRequest || !this.reviewOpen || this.project?.toString() !== project) return undefined;
        if (this.reviewState.phase !== 'ready' || this.reviewState.projectUri !== project || !this.reviewState.snapshot || this.reviewState.snapshot.projectUri !== project) return undefined;
        return this.reviewState.snapshot;
    }
    private async openCode(): Promise<void> { await this.openReviewSnapshot(); }
    private openTaskReview=(): Promise<GitReviewSnapshot | undefined> => this.openReviewSnapshot();
    private openTaskOverview=():void=>{
        if(!this.project||!this.room)return;
        this.worldScene?.releaseTyping();
        ++this.reviewRequest;this.reviewOpen=false;this.review?.close();
        this.taskWorkspacesOpen=false;
        this.taskOverviewOpen=true;this.update();
    };
    private closeTaskOverview=():void=>{this.taskOverviewOpen=false;this.update();};
    private openTaskWorkspaces=():void=>{
        if(!this.project||!this.room)return;
        this.worldScene?.releaseTyping();
        ++this.reviewRequest;this.reviewOpen=false;this.review?.close();
        this.taskOverviewOpen=false;this.taskWorkspacesOpen=true;this.update();
    };
    private closeTaskWorkspaces=():void=>{this.taskWorkspacesOpen=false;this.update();};
    private openAgentWorkflow=():void=>{
        if(!this.project||!this.room||this.activeMode==='web')return;
        {const host=this.consoleState.hostDesk;if(host){this.feedback=`Agent tasks use the project on your own computer, but this desk runs on ${host.label}. Start the agent in a tab on this desk instead.`;this.note(this.feedback,9000,true);this.update();return;}} // host desks
        this.worldScene?.releaseTyping();
        ++this.reviewRequest;this.reviewOpen=false;this.taskOverviewOpen=false;this.taskWorkspacesOpen=false;
        this.taskWorkflowOpen=true;this.update();
    };
    private closeAgentWorkflow=():void=>{this.taskWorkflowOpen=false;this.update();};
    private continueAgentWorkflowDesk=async(stationId:string):Promise<void>=>{
        if(!this.project||!this.room||!this.taskWorkflowOpen)throw new Error('The agent task page is not active.');
        const station=this.stations.stationForRuntimeId(stationId,this.bindingContext()); // w2:runtime
        if(!station)throw new Error('The saved desk is not available in this room.');
        this.chooseStation(station);
        await this.openTerminal(station);
    };
    private openAgentWorkflowProject=async(uri:string,expectedSourceUri:string|undefined):Promise<void>=>{
        if(!expectedSourceUri||!this.taskWorkflowOpen||this.project?.toString()!==expectedSourceUri)return;
        const authority=this.taskWorkspaceUiService as TaskWorkspaceAuthority;
        const receipt=await authority.getTaskWorkspace(uri);
        if(!receipt||receipt.sourceProjectUri!==expectedSourceUri||receipt.worktreeUri!==uri)throw new Error('The registered task workspace did not match the open request.');
        this.taskWorkflowOpen=false;this.update();
        await this.workspace.open(new URI(uri),{preserveWindow:true});
    };
    private openTaskProject=async(uri:string,expectedSourceUri:string|undefined):Promise<void>=>{
        if(!expectedSourceUri||!this.taskWorkspacesOpen||this.project?.toString()!==expectedSourceUri)return;
        this.closeWorkspacePanels();
        this.workspace.open(new URI(uri),{preserveWindow:true});
    };
    private closeWorkspacePanels=():void=>{++this.reviewRequest;this.reviewOpen=false;this.taskOverviewOpen=false;this.taskWorkspacesOpen=false;this.review?.close();this.update();};
    private closeReview=():void=>{++this.reviewRequest;this.reviewOpen=false;this.review?.close();this.update();};
    private openReviewedFile=(uri:string):void=>{void this.runAction(async()=>{if(this.seat.available&&!this.seat.seated)this.seat.sit();/* K90: remembered, so a reload comes back to the code *//* look7: the button said "Sit at desk" while you were at the code */await this.editors.open(new URI(uri),{mode:'activate'});});};
    private async openProjectFile(): Promise<void> {
        if (!this.project) throw new Error('Choose a project folder first.');
        let target = this.project.resolve('README.md');
        if (!await this.files.exists(target)) {
            const folder = await this.files.resolve(this.project);
            const selected = await this.dialogs.showOpenDialog({ title: 'Open a project file', canSelectFiles: true, canSelectFolders: false }, folder);
            if (!selected) return;
            target = selected;
        }
        await this.editors.open(target, { mode: 'activate' });
        this.feedback = 'The same project, in the real editor.';
    }
    private chooseProject = (): void => { void this.runAction(async () => {
        const root = this.project ? await this.files.resolve(this.project) : undefined;
        const selected = await this.dialogs.showOpenDialog({ title: 'Choose your project folder', canSelectFiles: false, canSelectFolders: true }, root);
        if (selected) await this.workspace.open(selected);
    }); };
    private invalidatePresetRead(): void { this.presetReadEpoch++; this.presetLoading = false; }
    // w2:templates — the saved v2 world for this project, or the v1 room migrated (never written here).
    /** r2 bug hunt (personas C, E): the name to show for where you are. A generated world (or any world whose name differs)
     *  was still shown as the room's old name ("Quiet coding studio" in the lighthouse). World name first, room name fallback. */
    private shownWorldName(): string { const w = this.currentWorldStore()?.world; return w?.name || this.room?.projectName || ''; /* look7: "rename this to Backend" shows here too */ }
    private savedWorld(): WorldSpec | undefined {
        if (!this.project) return undefined;
        try { const raw = safeStorage()?.getItem(worldStorageKey(this.project.toString())); if (raw) { const checked = readWorld(JSON.parse(raw)); if (checked.ok) return checked.world; } } catch { /* fall back to the v1 room */ }
        return this.room ? worldFromRoomV1(this.room) : undefined;
    }
    // w2:templates — a locked desk must be identical in the preview (same place, same setup) before Save.
    private draftWorldTouchesLockedDesk(draft: WorldSpec): boolean {
        return this.lockedDeskConflicts(draft).length > 0; // t3:polish2: same rule, now with reasons
    }
    /** t3:polish2 — which locked desks the preview changes, and how (shown in the World preset panel). */
    private lockedDeskConflicts(draft: WorldSpec): Array<{ name: string; what: string; inSetup: boolean }> {
        const saved = this.savedWorld();
        const out: Array<{ name: string; what: string; inSetup: boolean }> = [];
        for (const id of this.stationList.map(info => info.id)) {
            if (!this.stations.locked(id)) continue;
            const a = saved?.entities.find(e => e.id === id), b = draft.entities.find(e => e.id === id);
            if (JSON.stringify(a) === JSON.stringify(b)) continue;
            const what = !b ? 'removes it' : !a ? 'adds it' : JSON.stringify(a.transform) !== JSON.stringify(b.transform) ? 'moves it' : a.label !== b.label ? 'renames it' : 'changes its setup';
            out.push({ name: this.stationName(id), what, inSetup: this.stations.configLocked(id) });
        }
        return out;
    }
    private lockedDeskReason(draft: WorldSpec): string {
        const list = this.lockedDeskConflicts(draft);
        if (!list.length) return '';
        const parts = list.map(c => `${c.name} is locked and this preview ${c.what}`).join('; ');
        const it = list.length > 1 ? 'them' : 'it';
        const where = list.some(c => c.inSetup) ? `Unlock ${it} in build mode (Station Setup) or in Station recipes` : `Unlock ${it} in Station recipes`;
        return `${parts}. Save is blocked. ${where}, or discard the preview.`;
    }
    private previewWorld = (world: WorldSpec, source: string): void => { // w2:templates
        if (!this.configuring) return;
        this.draftWorld = world; this.draftWorldSource = source; this.draftTheme = world.shell.theme; this.error = ''; this.lockedSaveTried = false; // t3:polish2
        this.presetRevision++; this.presetStatus = `${source} loaded into preview. Save room to apply it to this project.`; this.update();
    };
    private discardWorldPreview = (): void => { this.draftWorld = undefined; this.draftWorldSource = undefined; this.draftTheme = this.room?.theme ?? this.draftTheme; this.presetRevision++; this.presetStatus = 'World preview discarded.'; this.update(); }; // w2:templates
    private exportWorld = (): void => this.downloadWorld(world => exportWorldPreset(world, { camera: this.room?.camera })); // w2:templates
    private exportStationSetup = (setup: { name: string; profile: string; tabs: StationRecipe['tabs']; locked: boolean }): void => // w2:templates
        this.downloadWorld(world => exportStationSetupPreset(world, this.activeStation, stationConfigFromSetup(setup), { camera: this.room?.camera }));
    private downloadWorld(build: (world: WorldSpec) => string): void { // w2:templates
        const world = this.savedWorld(); if (!world) { this.error = 'Save a room first, then export it.'; this.update(); return; }
        try {
            const contents = build(world);
            const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
            const link = document.createElement('a'); link.href = url; link.download = WORLD_PRESET_FILENAME;
            document.body.appendChild(link);
            try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 60000); }
            this.error = ''; this.presetStatus = 'World exported (v2). Workspace ids, tokens, project names and paths are not included.'; this.update();
        } catch (error) { this.error = error instanceof Error ? error.message : 'This world could not be exported.'; this.update(); }
    }
    private importPreset = async (file: File): Promise<void> => {
        if (!this.project || !this.configuring) return;
        const epoch = ++this.presetReadEpoch;
        const project = this.project.toString();
        const ownsPreview = (): boolean => epoch === this.presetReadEpoch && this.configuring && project === this.project?.toString();
        this.presetLoading = true; this.presetStatus = ''; this.error = '';
        // w2:templates — v1 keeps its 8 KiB refuse-before-read rule. A larger file is allowed (up to the
        // v2 cap) only when a 512-byte header sniff shows it is an Omo world preset.
        const sniffWorld = async (): Promise<boolean> => { try { return /"format"\s*:\s*"omo-world-preset"/.test(await file.slice(0, 512).text()); } catch { return false; } };
        if (file.size > WORLD_PRESET_MAX_BYTES || (file.size > ROOM_PRESET_MAX_BYTES && !(await sniffWorld()))) {
            if (!ownsPreview()) return;
            this.presetLoading = false;
            this.error = file.size > WORLD_PRESET_MAX_BYTES ? `World preset files must be at most ${Math.round(WORLD_PRESET_MAX_BYTES / 1024)} KiB.` : 'Room preset files must be at most 8 KiB (8192 bytes).';
            this.update(); return;
        }
        if (!ownsPreview()) return;
        this.update();
        let raw: string;
        try { raw = await file.text(); }
        catch {
            if (ownsPreview()) { this.presetLoading = false; this.error = 'The room preset file could not be read.'; this.update(); }
            return;
        }
        if (!ownsPreview()) return;
        try {
            const any = parseAnyRoomPreset(raw); // w2:templates — v1 appearance or v2 world
            if (any.version === 2) { if (any.preset.camera) this.draftCamera = { ...any.preset.camera }; this.presetLoading = false; this.previewWorld(any.preset.world, 'Imported world'); return; }
            const preset = any.preset;
            this.draftTheme = preset.theme; this.draftLayout = preset.layout; this.draftCamera = { ...preset.camera };
            this.presetRevision++; this.presetStatus = 'Appearance loaded into preview. Save room to apply it to this project.';
        } catch (error) { this.error = /"format"\s*:\s*"omo-world-preset"/.test(raw) && error instanceof Error ? `That world preset was refused: ${error.message}` : 'That file is not a valid Omo appearance preset (8 KiB maximum).'; } // w2:templates
        this.presetLoading = false; this.update();
    };
    private exportPreset = (): void => {
        if (!this.room) return;
        try {
            const contents = exportRoomPreset(this.room);
            const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
            const link = document.createElement('a'); link.href = url; link.download = ROOM_PRESET_FILENAME;
            document.body.appendChild(link);
            try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 60000); }
            this.error = ''; this.presetStatus = 'Saved appearance exported. Project paths, names and running sessions are not included.'; this.update();
        } catch { this.error = 'Those saved appearance settings could not be exported.'; this.update(); }
    };
    private cancelConfiguration = (): void => { this.invalidatePresetRead(); this.draftWorld = undefined; this.draftWorldSource = undefined; /* w2:templates */ this.presetRevision++; this.presetStatus = ''; this.error = ''; this.configuring = false; this.update(); };
    private configure = (): void => { this.invalidatePresetRead(); this.draftWorld = undefined; this.draftWorldSource = undefined; /* w2:templates */ this.presetStatus = ''; this.error = ''; this.leavePresence();this.draftTheme = this.room?.theme ?? starterTheme(); this.draftLayout = this.room?.layout ?? 'classic'; this.draftKit = this.room?.kit ?? 'hermes-desk'; this.draftCamera = this.room ? { ...this.room.camera } : undefined; this.draftName = this.room?.projectName ?? this.draftName; this.configuring = true; this.feedback = ''; this.onboardingEpoch++; this.onboardingClassic = !!this.room; /* w2:onboard */ this.update(); };

    /** world-ui: the console-dock controls. Shown as the dock row with the IDE chrome, or inside the settings sheet while immersive. */
    private dockPieces(taskSourceUri: string | undefined, only?: 'share' | 'voice' | 'desks' | 'agents'): React.ReactNode {
        const all = !only;
        return <>
                        {(all||only==='share')&&<PresenceStrip state={this.presenceState} onJoin={this.joinLocal} onLeave={this.leaveLocal} deskRoom={this.personalRoom?.roomId}/>}
                        {/* w2:mp-client (mount hook) */}{(all||only==='share')&&this.remoteRoom&&<div className="omo-remote-anchor" ref={el=>{this.remoteAnchor=el;}}><RemoteRoomChip view={this.remoteRoom.state} open={this.remotePanelOpen} onToggle={()=>{this.remotePanelOpen=!this.remotePanelOpen;this.update();}}/>
                            {this.remotePanelOpen&&<RemoteRoomPopover anchor={this.remoteAnchor}><RemoteRoomPanel controller={this.remoteRoom} view={this.remoteRoom.state} world={this.worldShareActions()/* promise:share */} desks={this.deskWatch&&<DeskWatchSection controller={this.deskWatch} role={this.remoteRoom.state.status.role} myDesks={this.stationList.map(i=>({id:i.id,name:i.name}))}/>/* presence v1 */} onClose={()=>{this.remotePanelOpen=false;this.update();}}/></RemoteRoomPopover>}</div>}
                        {/* omo voice lane (mount hook) */}{(all||only==='voice')&&this.voiceHub&&<VoicePanel hub={this.voiceHub} view={this.voiceHub.state}/>}
                        {/* w2:runtime — desk switcher lists every station in the world (Ctrl+1..9 while attached). Legacy test ids kept for desks one and two. */}
                        {(all||only==='desks')&&<nav className="omo-station-switch" aria-label="Physical workstations" data-many={this.stationList.length > 2 ? 'true' : undefined}>{/* t3:polish2: 3+ desks -> own wrapping row */}{this.stationList.map(info => { const bells = this.deskState(info.id).unreadBells; const legacy = info.id === 'terminal' ? 'one' : info.id === 'terminal-2' ? 'two' : undefined; return <button key={info.id} data-testid={legacy ? `station-${legacy}-controls` : `station-controls-${info.id}`} data-station={info.id} aria-pressed={this.activeMode === info.id} title={info.slot <= 9 ? `${info.name} (Ctrl+${info.slot} while attached)` : info.name} onClick={()=>this.walkToStation(info.id)}>{this.stations.locked(info.id) ? '🔒 ' : ''}{info.name}{(() => { const m = this.deskState(info.id).workspace?.machine; const w = this.binding(info.id)?.where ?? (m?.remote ? `on ${m.label}` : ''); return w ? <small className="omo-station-where" data-testid={`station-where-${info.id}`}> · {w}</small> : null; })()/* follow-you: where this desk runs */}{bells > 0 && <strong className="omo-bell-alert" data-testid={legacy ? `station-${legacy}-bell` : `station-bell-${info.id}`} role="status"> · Bell {bells}</strong>}</button>; })}{ROOM_KITS[this.room?.kit ?? 'hermes-desk'].webWall && <button data-testid="station-web-controls" aria-pressed={this.activeMode === 'web'} onClick={()=>this.chooseStation('web')}>Web wall</button>}<button data-testid="station-mirror-controls" onClick={()=>this.selectStation('mirror')}>Mirror · {this.stationName(this.mirrorTarget)}</button>{this.stationList.length > 1 && <select data-testid="station-mirror-link" aria-label="Mirror follows" value={this.mirrorTarget} onChange={event => this.linkMirror(event.target.value)}>{this.stationList.map(info => <option key={info.id} value={info.id}>{info.name}</option>)}</select>}{this.console && typeof this.runtime.listMachineDesks === 'function' && <button data-testid="your-machines-toggle" aria-expanded={this.machinesOpen} title="Your machines: where desks run, and desks you can open from any of them" onClick={()=>{this.machinesOpen=!this.machinesOpen; if (this.machinesOpen) void this.console?.loadMachineDesks(); this.update();}}>Your machines</button>}{/* follow-you */}<button data-testid="station-recipe-toggle" aria-expanded={this.recipeOpen} onClick={()=>{this.recipeOpen=!this.recipeOpen;this.update();}}>Station recipes</button>{/* w2:agents */}<button data-testid="agents-toggle" aria-expanded={this.agentsOpen} onClick={()=>{this.agentsOpen=!this.agentsOpen;this.update();}}>Agents</button></nav>}
                        {/* w2:agents (mount hook) */}{(all||only==='agents')&&(this.agentsOpen||!all)&&<AgentsPanel signals={this.agentSignals} runtime={this.runtime} desk={this.consoleState} projectUri={this.project?.toString()} onOpenWeb={url=>this.openTerminalLink(url,this.activeStation)} onClose={()=>{this.agentsOpen=false;this.update();}}/>}
                        {(all||only==='desks')&&this.machinesOpen&&this.console&&!this.consoleState.hostDesk&&<div className="omo-console-strip omo-machines-panel" data-testid="your-machines-panel"><div className="omo-console-row"><strong>Your machines</strong><span>for {this.stationName(this.activeStation)}</span><button type="button" data-testid="your-machines-close" onClick={()=>{this.machinesOpen=false;this.update();}}>Close</button></div><YourMachines state={this.consoleState} controller={this.console} locked={this.stations.locked(this.activeStation)} /></div>}{/* follow-you */}
                        {(all||only==='desks')&&this.recipeOpen&&<StationRecipePanel key={this.activeStation} recipes={recipesForStation(this.recipes,this.activeStation)} stationId={this.activeStation} stationName={this.stationName(this.activeStation)} setup={this.stations.setupRecipeFor(this.activeStation)} worldLocked={this.stations.configLocked(this.activeStation)} profile={this.consoleState.profile} onSave={this.saveStationRecipe} onApply={this.applyStationRecipe} onDelete={this.deleteStationRecipe} onClose={()=>{this.recipeOpen=false;this.update();}} locked={this.stations.locked(this.activeStation)} onLock={locked=>this.setStationLock(this.activeStation,locked)} idleSleep={this.consoleState.host?.idleSleep} onIdleSleep={this.consoleState.hostDesk?undefined:(on,seconds)=>void this.console?.setIdleSleep(on,seconds)}/>}
                        {(all||only==='desks')&&(this.activeMode === 'web' ? <WebSurfaceStrip key={this.project?.toString()} state={this.webState} controller={this.web} initialUrl={this.savedWebUrl}/> : <><RuntimeConsoleStrip key={this.activeStation} state={this.consoleState} controller={this.console} onOpenLink={url=>this.openTerminalLink(url,this.activeStation)} where={this.deskWhere(this.activeStation)} onReview={this.consoleState.hostDesk?undefined:this.openTaskReview} onNewAgentTask={this.consoleState.hostDesk?undefined:this.openAgentWorkflow}/>{this.taskWorkflowOpen&&taskSourceUri&&this.room&&<AgentWorkflowPanel projectUri={taskSourceUri} stationId={this.binding()?.stationId??''} stationLabel={this.stationName(this.activeStation)} authority={this.taskWorkspaceUiService as TaskWorkspaceAuthority} runtimeState={this.consoleState} runtimeController={this.console} onOpenWorkspace={this.openAgentWorkflowProject} onContinueDesk={this.continueAgentWorkflowDesk} onClose={this.closeAgentWorkflow}/>}</>)}
        </>;
    }

    protected render(): React.ReactNode {
        if (!this.initialized) return <div className="omo-loading">Opening your workspace…</div>;
        const theme = this.configuring ? this.draftTheme : this.room!.theme;
        this.worldScene?.setBackdrop(this.firstMinuteShown() ? 'neutral' : 'world'); // promise:onboarding — no city behind the first minute (idempotent)
        const layout = this.configuring ? this.draftLayout : this.room?.layout ?? 'classic';
        const taskSourceUri=this.project?.toString();
        const home = this.homeController(); // ide-home
        return <main className={`omo-root omo-${theme}`} data-home={home.phase} /* ide-home */ data-testid="omo-world" data-web-url={this.webState.surface?.url ?? ''} data-project-uri={this.project?.toString()||''} data-configured={this.room ? 'true' : 'false'} data-active-station={this.activeMode} data-immersive={String(this.immersive.mode.active)} data-first-minute={this.firstMinuteShown() ? 'true' : undefined}>
            {/* ide-home (mount hook): the open-project home screen */}{home.homeShown && <HomeScreen {...home.homeProps()} />}
            {/* world-ui (mount hook): immersive = the ONE slim floating top bar, ⌘K palette and settings sheet. */}
            {this.room && !this.configuring && this.immersive.mode.active && <WorldTopBar roomName={this.shownWorldName()} link={this.remoteRoom?.state.status.phase === 'reconnecting' ? 'reconnecting' : undefined} sharing={this.deskWatch && { desks: this.deskWatch.state.view.mine.length, watchers: new Set(this.deskWatch.state.view.mine.flatMap(m => m.watchers.map(w => w.id))).size }} /* look7 */ view={this.worldView} presence={this.presenceState} hud={this.hudHub} voice={this.voiceHub}
                error={this.error} onView={this.chooseView} onShare={() => this.openSheet('share')} onPalette={this.openPalette} onSettings={() => this.openSheet('room')}
                onSit={this.seat.available ? () => this.seat.sit() : undefined} /* r4: back to my code */ />}
            {this.room && !this.configuring && <CommandPalette open={this.paletteOpen} commands={this.paletteOpen ? this.paletteCommands() : []} onClose={this.closePalette}/>}
            {this.room && !this.configuring && this.dataDialogOpen && <DataWorldDialog folderHint={this.project?.path.fsPath()} theme={this.currentWorldStore()?.world.shell.theme} openFolder={this.openDataFolder} onBuild={this.buildFromData} onClose={this.closeDataDialog}/>}{/* promise:share (L7) */}
            {this.room && !this.configuring && this.immersive.mode.active && this.sheet && <SettingsSheet section={this.sheet} onSection={section => { this.sheet = section; this.update(); }} onClose={this.closeSheet}>{this.sheetSections(taskSourceUri)}</SettingsSheet>}
            {/* design lane (omo/build-design): header markup + classNames only */}
            <header className="omo-header">
                <div className="omo-brand"><span className="omo-brand-mark">o<span>m</span>o</span><span className="omo-brand-caption">Spatial IDE</span></div>
                <nav className="omo-view-switch" aria-label="Workspace views"><button className={!this.reviewOpen&&!this.taskOverviewOpen&&!this.taskWorkspacesOpen?'active':''} aria-current={!this.reviewOpen&&!this.taskOverviewOpen&&!this.taskWorkspacesOpen?'page':undefined} onClick={this.closeWorkspacePanels}>◈ World</button><button type="button" data-testid="task-overview-toggle" className={this.taskOverviewOpen?'active':''} aria-expanded={this.taskOverviewOpen} disabled={!this.room || !this.project || this.busy} onClick={() => this.taskOverviewOpen ? this.closeTaskOverview() : this.openTaskOverview()}>▤ Task overview</button><button type="button" data-testid="task-workspace-toggle" className={this.taskWorkspacesOpen?'active':''} aria-expanded={this.taskWorkspacesOpen} disabled={!this.room || !this.project || this.busy} onClick={() => this.taskWorkspacesOpen ? this.closeTaskWorkspaces() : this.openTaskWorkspaces()}>⑂ Task workspaces</button><button data-testid="review-action" className={this.reviewOpen?'active':''} disabled={!this.room || this.busy} onClick={() => this.selectStation('code')}>⌘ Code</button></nav>
                <span className="omo-local" title="Runs on this device"><i/> Local workspace</span>
            </header>
            {this.reviewOpen&&<GitReviewPanel state={this.reviewState} onSelect={path=>{void this.review?.select(path);}} onRefresh={()=>{if(this.project)void this.review?.open(this.project.toString());}} onClose={this.closeReview} onOpenFile={this.openReviewedFile} onOpenProject={()=>{void this.runAction(()=>this.openProjectFile());}}/>}
            {this.taskOverviewOpen&&this.project&&this.room&&<div className="omo-task-overview-view"><TaskOverviewPanel projectUri={this.project.toString()} onClose={this.closeTaskOverview}/></div>}
            {this.taskWorkspacesOpen&&this.project&&this.room&&<div className="omo-task-overview-view"><TaskWorkspacePanel projectUri={this.project.toString()} service={this.taskWorkspaceUiService} onClose={this.closeTaskWorkspaces} onOpen={uri=>this.openTaskProject(uri,taskSourceUri)}/></div>}
            <div className={`omo-body ${this.configuring ? 'is-onboarding' : ''}`} style={this.reviewOpen||this.taskOverviewOpen||this.taskWorkspacesOpen?{display:'none'}:undefined}>
                {/* design lane (omo/build-design): setup markup + classNames only — scroll body + pinned action footer */}
                {/* w2:onboard (mount hook): new 3-step flow; the classic form below stays reachable via "Room settings" */}
                {this.firstMinuteShown() && <FirstMinute initialName={this.draftName} projectPath={this.project?.path.toString()} busy={this.busy || this.presetLoading} mind={this.mindImport}
                    onPreview={this.onboardingPreview} onCreate={this.onboardingCreate} onChooseProject={this.chooseProject} onManual={() => { this.firstMinuteDone = true; this.update(); }}/>}{/* promise:onboarding */}
                {this.configuring && !this.onboardingClassic && !this.firstMinuteShown() && !this.homeOwnsFirstRun() /* ide-home */ && <OnboardingFlow key={`${this.project?.toString() ?? ''}:${this.onboardingEpoch}`} initialName={this.draftName} initialTheme={this.draftTheme}
                    savedWorld={this.savedOnboardingWorld()} projectPath={this.project?.path.toString()} hasRoom={!!this.room} busy={this.busy || this.presetLoading}
                    hermes={this.onboardingPlanner} fullPreview={typeof (this.worldScene as unknown as { setWorld?: unknown } | undefined)?.setWorld === 'function'}
                    onPreview={this.onboardingPreview} onCreate={this.onboardingCreate} onChooseProject={this.chooseProject} onCancel={this.cancelConfiguration}
                    onClassic={() => { this.onboardingClassic = true; this.update(); }}/>}
                {this.configuring && this.onboardingClassic ? <section className="omo-onboarding" data-testid="omo-onboarding"><div className="omo-setup-scroll">
                    <button type="button" className="omo-ob-link" data-testid="onboarding-describe" onClick={() => { this.onboardingClassic = false; this.update(); }}>← Describe a world instead</button>{/* w2:onboard */}
                    <span className="omo-kicker">YOUR WORK, SOMEWHERE YOU REMEMBER</span>
                    <h1>A place for<br/>your next idea.</h1>
                    <p className="omo-intro">Make this workspace feel like you.<br/>Your code and tools are already at home.</p>
                    <div className="omo-step-title"><span>01</span> Choose your world</div>
                    <div className="omo-theme-list">{(Object.keys(THEMES) as RoomTheme[]).map(key => <button key={key} data-testid={`theme-${key}`} className={`omo-theme-card ${theme === key ? 'selected' : ''}`} aria-pressed={theme === key} disabled={this.presetLoading || this.busy} onClick={() => { this.draftTheme = key; this.update(); }}>
                        <span className="omo-theme-symbol">{THEMES[key].symbol}</span><span><strong>{THEMES[key].title}</strong><small>{THEMES[key].eyebrow}</small></span><span className="omo-radio"/>
                    </button>)}</div>
                    <div className="omo-step-title"><span>02</span> Make it yours</div>
                    <label className="omo-field">Room layout<select data-testid="room-layout" aria-label="Room layout" value={layout} disabled={this.presetLoading || this.busy || this.anyStationLocked} onChange={event => { this.draftLayout = event.target.value as RoomLayoutId; this.update(); }}>
                        {(Object.keys(ROOM_LAYOUTS) as RoomLayoutId[]).map(key => <option key={key} value={key}>{ROOM_LAYOUTS[key].label}</option>)}
                    </select><small>{ROOM_LAYOUTS[layout].description}</small>{this.anyStationLocked && <small data-testid="room-layout-locked" role="note">🔒 {this.layoutLockReason}</small>}</label>
                    <label className="omo-field">Room kit<select data-testid="room-kit" aria-label="Room kit" value={this.configuring ? this.draftKit : this.room?.kit ?? 'hermes-desk'} disabled={this.presetLoading || this.busy} onChange={event => { this.draftKit = event.target.value as RoomKitId; this.update(); }}>
                        {(Object.keys(ROOM_KITS) as RoomKitId[]).map(key => <option key={key} value={key}>{ROOM_KITS[key].label}</option>)}
                    </select><small>{ROOM_KITS[this.configuring ? this.draftKit : this.room?.kit ?? 'hermes-desk'].description}</small></label>
                    <label className="omo-field">Workspace name<input data-testid="room-name" maxLength={120} defaultValue={this.draftName} onChange={event => { this.draftName = event.target.value; this.update(); }} placeholder="My next big thing" /></label>
                    <div className="omo-field">Project folder<div className="omo-folder"><span title={this.project?.path.toString()}>{this.project?.path.toString() ?? 'No folder selected'}</span><button onClick={this.chooseProject} disabled={this.busy}>Browse</button></div></div>
                    <fieldset className="omo-preset-controls" aria-label="Portable room appearance">
                        <legend>Room appearance preset</legend>
                        <label className="omo-field">Import JSON (appearance 8 KiB, world 80 KiB){/* w2:templates */}<input type="file" accept=".json,application/json" data-testid="room-preset-import" aria-label="Import room appearance or world preset" disabled={this.presetLoading || this.busy} onChange={event => { const input = event.currentTarget; const file = input.files?.[0]; input.value = ''; if (file) void this.importPreset(file); }}/></label>
                        <button type="button" data-testid="room-preset-export" disabled={!this.room || this.presetLoading || this.busy} onClick={this.exportPreset}>Export saved room</button>
                        <p>Appearance presets hold looks only. World presets (v2) add desks, walls and station setup, but never workspace ids, tokens, project names or paths. Import previews first; Save room applies it.</p>
                        {/* w2:templates */}<WorldPresetPanel saved={this.savedWorld()} draft={this.draftWorld} draftSource={this.draftWorldSource} disabled={this.presetLoading || this.busy || !this.project} locked={!!this.draftWorld && this.draftWorldTouchesLockedDesk(this.draftWorld)} lockedReason={this.draftWorld ? this.lockedDeskReason(this.draftWorld) : undefined} lockedSaveTried={this.lockedSaveTried} onPreview={this.previewWorld} onDiscard={this.discardWorldPreview} onExport={this.room ? this.exportWorld : undefined} onError={message => { this.error = message; this.update(); }}/>
                        <span role="status" data-testid="room-preset-status">{this.presetLoading ? 'Reading appearance preset…' : this.presetStatus}</span>
                    </fieldset>
                    </div><div className="omo-setup-actions">
                    <button className="omo-primary" data-testid="create-room" disabled={!this.project || !this.draftName.trim() || this.busy || this.presetLoading} onClick={this.createRoom}>{this.room ? 'Save room' : 'Create my room'} <span>↗</span></button>
                    {this.room && <button className="omo-cancel" data-testid="cancel-room" onClick={this.cancelConfiguration}>Back to my room</button>}
                    <p className="omo-privacy">Saved on this device. No account. No model calls.</p>
                </div></section> : null}
                <section className="omo-stage" aria-label="Spatial workspace">
                    <div className="omo-stage-heading"><div><span className="omo-kicker">{THEMES[theme].eyebrow}</span><h2>{this.configuring ? THEMES[theme].title : this.shownWorldName()}</h2><p>{this.configuring ? THEMES[theme].description : 'Same project. A different perspective.'}</p></div>
                        {!this.configuring && <button className="omo-outline" data-testid="edit-room" onClick={this.configure}>◌ Customise room</button>}
                    </div>
                    {this.room && !this.configuring && !this.immersive.mode.active && <div className="omo-console-dock" onPointerDownCapture={()=>this.worldScene?.releaseTyping()}>
                        {this.dockPieces(taskSourceUri)}
                    </div>}
                    <SceneView key={`${theme}:${layout}:${this.configuring ? this.draftKit : this.room?.kit ?? 'hermes-desk'}:${this.presetRevision}`} theme={theme} layout={layout} kit={this.configuring ? this.draftKit : this.room?.kit ?? 'hermes-desk'} camera={(this.configuring ? this.draftCamera : undefined) ?? this.room?.camera ?? CAMERA} onSelect={this.selectStation} onTextSelect={this.chooseStation} onCamera={this.cameraChanged} walk={!this.configuring} terminalFrames={this.monitors} webFrame={this.webState.frame} onInstance={scene=>{this.worldScene=scene;if(scene)scene.onBoard=this.openBoard;/* shared room areas */this.loopSeat=undefined;/* open loops v1: a new scene re-seats you; not a walk-in */scene?.setBackdrop(this.firstMinuteShown()?'neutral':'world');/* promise:onboarding */this.drawStoredWorld(scene);/* w2:render */this.pushLinkedFrames();/* w2:runtime */scene?.setPeers(this.presenceState.snapshot?.members.filter(m=>m.id!==this.presenceState.snapshot?.selfId)??[]);scene?.setMirrorFrame(this.mirrorMonitor);if(this.codeReviewFrame)scene?.setCodeReview(this.codeReviewFrame);if(this.configuring&&!this.onboardingClassic&&this.onboardingWorld)scene?.setWorld(this.onboardingWorld);/* w2:onboard; t2:regress: not under the classic form */if(this.configuring&&this.onboardingClassic&&this.draftWorld)scene?.setWorld({...this.draftWorld,shell:{...this.draftWorld.shell,theme:this.draftTheme}});/* t3:polish2: Customise preview draws the template/imported world */}} onInput={this.terminalInput} onPaste={this.pasteInput} onScroll={this.worldScroll} onWebScroll={this.webScroll} onShortcut={this.monitorShortcut} onOpenLink={this.openTerminalLink} onPose={this.poseChanged} onMessage={text=>{this.feedback=text;this.note(text);if(/was not sent/.test(text))this.console?.sayLost(text);/* review 24 H3: the footer is hidden at a desk *//* r3 (persona E): a scene hint ("Walk closer…") clears itself */window.setTimeout(()=>{if(this.feedback===text){this.feedback='';this.update();}},7000);}}>
                        {/* omo immersive lane (mount hook); world-ui: immersive shows the top bar (main level), not the launch buttons */}{this.room && !this.configuring && !this.immersive.mode.active
                            && <><BuildToggle build={this.buildMode}/>{/* w2:build */}<button type="button" className="omo-immersive-launch" data-testid="immersive-launch" title="Immersive world (G)" onMouseDown={event => event.preventDefault()} onClick={this.toggleImmersiveButton}>
                                <Icon name="expand" size={14} />Immersive world <kbd>G</kbd></button></>}
                        {/* r2 bug hunt (persona C, round 1 #7): immersive hides the dock, and the web wall's address box lived only there,
                            so clicking a web wall said "open an address" with no box to type in. Immersive now floats the same strip. */}{this.room && !this.configuring && this.immersive.mode.active && this.activeMode === 'web'
                            && <div className="omo-web-float" data-testid="web-float" onPointerDownCapture={()=>this.worldScene?.releaseTyping()}><WebSurfaceStrip key={this.project?.toString()} state={this.webState} controller={this.web} initialUrl={this.savedWebUrl}/></div>}
                        {/* r3 (persona E: "Nothing was lost" and every desk-click reason went to the footer, which immersive hides):
                            the same short feedback floats in the view while it is fresh. Errors keep their own alert. */}{this.room && !this.configuring && this.immersive.mode.active && this.viewNote
                            && <div className="omo-view-note" role="status" data-testid="view-note">{this.viewNote}</div>}
                        {/* world-ui: the old 'Walk up and click this screen' banner is now a quiet crosshair hint. */}{this.room && !this.configuring && this.immersive.mode.active && this.consoleState.phase === 'idle' && !this.buildMode.active
                            && <div className="omo-crosshair-hint" data-testid="crosshair-hint" aria-hidden="true">Click a screen to use it</div>}
                        {/* w2:build (mount hook) */}{this.room && !this.configuring && <BuildPanel build={this.buildMode} admin={this.admin} adminState={this.adminState}/>}{/* builder-ui */}{this.room && !this.configuring && <ShapeMode build={this.buildMode} admin={this.admin} adminState={this.adminState} agent={this.omoAgent} dictation={this.voiceHub?.dictation}/>}{/* shape */}{this.sinceLine&&<div className="omo-since" role="status" data-testid="omo-since"><span>{this.sinceLine}</span><button type="button" aria-label="Dismiss" onClick={()=>{this.sinceLine='';this.update();}}>×</button></div>}{/* promise-agent */}
                        {/* world-ui r4/4: no Admin chip in the view: World admin is in the ⌘K palette, H still opens it. */}
                    </SceneView>
                    {/* w2:admin (mount hook) */}{this.room && !this.configuring && this.admin && this.adminState && <>
                        <AdminPanel controller={this.admin} state={this.adminState} worldName={this.room.projectName} previewSupported={!!this.adminStore()?.preview}/></>}
                    {/* omo parity2 lane (mount hook) */}{this.room && !this.configuring && this.hudHub && <HudOverlay hub={this.hudHub} view={this.hudHub.state} chat={this.hudHub.chat.state}/>}
                    {/* presence v1 (mount hook): read-only copy of a desk someone shares */}{this.room && !this.configuring && this.deskWatch && <DeskWatchWindow controller={this.deskWatch} refocus={()=>{if(!this.seat.seated)this.refocusWorld();}}/>}
                    {/* omo focus lane (mount hook) */}{this.room && !this.configuring && <FocusOverlay where={this.deskWhere} sharedWith={station => this.deskWatch?.state.view.mine.find(m => m.desk === station)?.watchers.length} focus={this.focusMode} frames={this.monitors} desk={station => ({ state: this.deskState(station), controller: this.stations.peek(station) })}/>}
                    {/* omo keys6 lane (mount hook) */}{this.room && !this.configuring && <ShortcutsLane inWorld={this.worldView === 'world'} focus={this.focusMode} activeDesk={() => this.activeMode as Workstation} desk={station => ({ state: this.deskState(station), controller: this.stations.peek(station) })} reconnect={station => this.selectStation(station)}/>}
                    <pre className="omo-accessible-terminal" role="log" aria-label="Live in-world terminal" data-testid="in-world-terminal-output" data-ready={String(this.consoleState.phase === 'live')} data-phase={this.consoleState.phase}>{this.consoleState.lines.join('\n')}</pre>
                    {!this.configuring && <aside className="omo-tool-dock" aria-label="Project tools"><span>YOUR WORKSTATIONS</span><button disabled={this.busy} data-testid="terminal-action" onClick={() => this.selectStation(this.stationList[0]?.id ?? 'terminal')}><b>01</b><div><strong>Terminal</strong><small>A real shell. Your project folder.</small></div><span>↗</span></button><button disabled={this.busy} data-testid="code-action" onClick={() => this.selectStation('code')}><b>02</b><div><strong>Code</strong><small>Files, editing and your next change.</small></div><span>↗</span></button><p>Nothing starts unless you choose it.</p></aside>}
                    {this.configuring && <div className="omo-preview-badge"><i/> LIVE ROOM PREVIEW</div>}
                </section>
            </div>
            {/* world-ui: no raw project path in the chrome (it is in Settings → Room and the folder tooltip). */}
            <footer className="omo-footer" data-project-path={this.project?.path.toString() ?? ''} /* migrating: world-ui hid the path text; tests read the owned project here */><span>◈ &nbsp; {this.configuring ? 'A workspace with a sense of place.' : this.shownWorldName()}</span><span role={this.error ? 'alert' : 'status'} className={this.error ? 'omo-error' : ''}>{this.error || this.feedback || 'Built on Theia · Local first'}</span></footer>
        </main>;
    }
}
