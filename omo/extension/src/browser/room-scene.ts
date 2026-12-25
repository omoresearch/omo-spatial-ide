import { attachWorldMagic } from './world-magic-attach'; // world-magic
import * as THREE from 'three';
import type { RoomState, RoomTheme } from '../common/room-state';
import { FirstPersonControls } from './first-person-controls';
import { cellRuns, dominantKey, MONITOR_COLS, MONITOR_ROWS } from './runtime-console-controller';
import type { WebSurfaceFrame } from '../common/web-runtime-protocol';
import { MonitorSelection, monitorCell, monitorCellSpan, visibleMonitorCells } from '../common/monitor-selection';
import type { SelectionUnit } from '../common/monitor-selection';
import type { RoomMember } from '../common/presence-protocol';
import { PLAYER_HOME, PlayerPose } from '../common/player-state';
import { placePose } from '../common/omo-agent'; // r2: click a far desk screen = walk to it
import type { RoomLayoutId, RoomKitId } from '../common/player-state';
import type { RuntimeColorMetadata } from '../common/runtime-protocol';
import { terminalLinks } from '../common/terminal-links';
import { CodeReviewFrame, codeReviewPreview } from '../common/code-review-preview';
import { workstationLabelVisible, layoutLabels, declutterLabels, chipText, avoidRects } from './workstation-label-visibility'; // t3:polish2 layoutLabels; w3:look declutter + chips
import { PoseSmoother, PeerGlide, stepAside } from './movement-smoothing';
// w2:render — the room is built from a WorldSpec (shared contract) by the world scene builders.
import type { RoomEntity, WorldEntity, WorldSpec } from '../common/world-model';
import { readWorld, roomRect } from '../common/world-model';
import { buildShell, nearWall, shellColors } from './world-scene-shell';
import type { OrbSpot } from './world-scene-shell';
import { BuiltEntity, placeRoot, propAsDecor, rootFor, buildDecorEntity, topicBoardLines, buildMirror, buildMonitorWall, buildReviewScreen, buildStation, buildWebWall, entityTitle, legacyRoomWorld } from './world-scene-entities';
import { disposeTree, freeze as freezeTree, refreeze } from './world-scene-kit';
import { footprints, roomFootprints, worldArrival, worldHome, worldMover } from './world-scene-collision';
import { buildRoom, setRoomCutaway } from './world-scene-rooms'; // w3:render
import { openSky } from './world-scene-open'; // w3:render
import { cameraClip, kitOverviewFrame, overviewFrame, shadowFrame, terminalFar, worldFog, worldScale, V1_SUN } from './world-scene-scale'; // w3:render; w3:look overviewFrame
import { refreeze as refreezeNode } from './world-scene-kit'; // w3:render
import { MonitorPaintBudget } from './monitor-paint-budget'; // w3:perf
import { buildPaths, pathsKey } from './world-scene-paths'; // w3:look (7)
import { buildSkylineShell, restyleForSkyline, SKYLINE_COLORS, SKYLINE_FOG } from './world-scene-skyline'; // sky:render
import { SkylineFx } from './world-scene-skyline-fx'; // sky:render
import { PointerBeams } from './shared-pointer-view'; // promise:share
import { BEAM_CHEST_HEIGHT, POINT_MAX_REACH, pointerBeams, sharedPoint } from '../common/shared-pointer'; // promise:share
import type { SharedPoint } from '../common/shared-pointer';
import { PRESENCE_COLOUR_HEX } from '../common/presence-protocol'; // promise:share
import { SkylineKitLoader, buildKitStation } from './world-scene-skyline-baked'; // sky:merge M1
import { OfficeKitLoader } from './world-scene-office-baked'; // office-proof
import { HallKitLoader, type HallLook } from './world-scene-hall-baked'; // look-dev; style pass
import { readWorldLook, type WorldLookId } from './world-look-choice'; // look3: Settings > World look
import { freeHallLook, freeHallEnv } from './world-scene-hall-baked'; // look3 review: free a dropped look's GPU memory
import { resolutionPlan, applyResolution, nextScaleStep } from './world-resolution';
import { qualityTier, QualitySettings } from './world-quality'; // look-dev
import { applyGlassUi, backdropSupported, clearGlassUi, glassPlan, prefersReducedTransparency } from './glass-ui'; // glass (Kaviru option 3)
import { activeKit, decorPropFor, kitBlocksFor, kitDeskIndex, kitGroupOf, kitGroupPlaces, kitArrival, styleKit } from '../common/world-style-kits'; // sky:merge M1; arrange-kit-furniture
import { decorKitPlan, fitKitDecor } from './world-scene-decor'; // beauty:foundation
import { dressingBlocks, dressRoom, roomDressing } from './world-scene-dressing'; // beauty r2 (5): set-dressed rooms
import { isKnownModule, ModuleRoomLoader, moduleBlocks } from './world-scene-module-room'; // room modules
import { DirectorPackLoader } from './world-scene-director'; // World Director
import type { LoadedPack } from './world-scene-director'; // World Director
import { worldPackId } from '../common/world-pack'; // World Director
import { fitLargeFloor, moduleRoomFootprints } from './world-scene-floor-hall'; /* space:rooms C */
import { MODULES, pickModule } from '../common/room-modules'; // room modules
import { arrivalPose, fadeGlide, floorAt, floorMover, FloorRail, floorVisibility, railEntries } from './world-scene-floors'; // HQ floors
import { floorRooms } from '../common/world-model'; // HQ floors
import { onModuleSeat } from '../common/floor-size'; // look7
import { HQ_ID } from '../common/hq-floors'; // HQ floors
import { LIGHT_RIG } from './world-look'; // beauty:foundation
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'; // beauty:foundation
import type { StyleKit } from '../common/world-style-kits'; // sky:merge M1
import { watchContextLoss } from './context-loss'; // agent-devs fix 1
import { buildBeacon, paintLoopSign, repaintSign, wantsBeacon } from './world-scene-loops'; // open loops v1
import { viewKey, type AreaView } from '../common/open-loops'; // open loops v1
import { installGpuKeepAwake, keepAwakeEnabled } from './gpu-keep-awake'; // look2b
export type { CodeReviewFrame } from '../common/code-review-preview';

function safeTruecolor(value: RuntimeColorMetadata | undefined): RuntimeColorMetadata | undefined {
    if (!value || value.foreground.length === 0 || value.foreground.length !== value.background.length) return undefined;
    const cols = value.foreground[0]?.length ?? 0;
    if (!cols || value.background[0]?.length !== cols) return undefined;
    const rows = (input: string[][]): boolean => input.length === value.foreground.length
        && input.every(row => row.length === cols && row.every(color => /^#[0-9a-fA-F]{6}$/.test(color)));
    return rows(value.foreground) && rows(value.background)
        ? { foreground: value.foreground.map(row => row.slice()), background: value.background.map(row => row.slice()) }
        : undefined;
}
/**
 * The physical monitor's 80 x 22 window of a frame. A desk attached in focus mode can have a larger
 * real grid (e.g. 160 x 45); the monitor then shows the first 80 columns of the 22 rows around the
 * cursor (the last 22 when there is no cursor). A frame that already fits is returned as is.
 * Malformed metadata is dropped, never trusted: the monitor only crops, it never crashes.
 */
/**
 * room modules — the module a room shows: its own `module`, or (test/preview hook, localStorage 'omo.modules.force' = '1')
 * one picked from its label words so worlds made before the planner wrote modules can be previewed.
 */
export function roomModule(room: RoomEntity): string | undefined {
    if (isKnownModule(room.module)) return room.module;
    let force = false; try { force = globalThis.localStorage?.getItem('omo.modules.force') === '1'; } catch { /* no storage */ }
    return force ? pickModule(room.label ?? room.id, [], false) : undefined;
}
/** room modules — world-space colliders of every module room's baked furniture (from the module table in common/room-modules.ts). */
function moduleRoomBlocks(world: WorldSpec): ReturnType<typeof moduleBlocks> {
    return world.entities.flatMap(e => { if (e.kind !== 'room') return []; const id = roomModule(e); return isKnownModule(id) ? moduleRoomFootprints(e, MODULES[id]) : []; }); /* space:rooms C: large floors put the module at the back of a hall */
}
export function monitorWindow(frame: MonitorFrame): MonitorFrame {
    const lines = Array.isArray(frame.lines) ? frame.lines : [];
    const wide = (row: unknown): boolean => typeof row === 'string' ? Array.from(row).length > MONITOR_COLS : Array.isArray(row) && row.length > MONITOR_COLS;
    if (lines === frame.lines && lines.length <= MONITOR_ROWS && !lines.some(wide) && !frame.cells?.some(wide)
        && !frame.truecolor?.foreground.some(wide) && !frame.truecolor?.background.some(wide)) return frame;
    const cursorY = frame.cursor && Number.isSafeInteger(frame.cursor.y) ? frame.cursor.y : lines.length - 1;
    const end = Math.max(Math.min(MONITOR_ROWS, lines.length), Math.min(lines.length, cursorY + 1)), start = Math.max(0, end - MONITOR_ROWS);
    const rows = <T,>(list: readonly T[] | undefined): T[] | undefined => Array.isArray(list) ? list.slice(start, end) : undefined;
    const cut = (row: unknown): string => typeof row === 'string' ? Array.from(row).slice(0, MONITOR_COLS).join('') : '';
    const cells = frame.cells === undefined ? undefined : rows(frame.cells)!.map(row => Array.isArray(row) ? row.slice(0, MONITOR_COLS) : []);
    const truecolor = frame.truecolor && Array.isArray(frame.truecolor.foreground) && Array.isArray(frame.truecolor.background)
        ? { foreground: rows(frame.truecolor.foreground)!.map(row => Array.isArray(row) ? row.slice(0, MONITOR_COLS) : []), background: rows(frame.truecolor.background)!.map(row => Array.isArray(row) ? row.slice(0, MONITOR_COLS) : []) }
        : undefined;
    const cursor = frame.cursor ? { ...frame.cursor, y: frame.cursor.y - start, visible: frame.cursor.visible && frame.cursor.y >= start && frame.cursor.y < end && frame.cursor.x < MONITOR_COLS } : undefined;
    return { ...frame, lines: lines.slice(start, end).map(cut), cells, foreground: rows(frame.foreground)?.map(cut), background: rows(frame.background)?.map(cut), truecolor, cursor };
}
/** What the physical terminal monitor shows: runtime frame rows plus optional per-cell colour keys and cursor. */
export interface MonitorFrame {
    lines: string[];
    cells?: string[][];
    unreadBells?: number;
    foreground?: string[];
    background?: string[];
    truecolor?: RuntimeColorMetadata;
    palette?: Record<string, string>;
    cursor?: { x: number; y: number; visible: boolean };
    title?: string;
    status?: string;
    /** host desks: 'on Linux PC' — always drawn, also on a desk that is not open. */
    where?: string;
}

/**
 * v1 workstation ids. w2:render: a WorldSpec can hold any number of stations, monitor walls and mirrors;
 * their ids (lowercase, stable) are passed through these types by cast, as the runtime lane does.
 */
export type Workstation = 'terminal' | 'terminal-2' | 'code' | 'web' | 'mirror';
export type TerminalWorkstation = 'terminal' | 'terminal-2';
/** w2:render — v1 ids keep their exact v1 labels (tests and muscle memory rely on them). */
const LEGACY_LABELS: Record<string, { text: string; aria: string }> = {
    terminal: { text: '01  Desk one ↗', aria: 'Open project terminal' },
    'terminal-2': { text: '02  Desk two ↗', aria: 'Open second project terminal' },
    web: { text: '03  Web wall ↗', aria: 'Use physical web wall' },
    code: { text: '04  Code review ↗', aria: 'Review project changes' },
    mirror: { text: '05  Mirror · Desk one ↗', aria: 'Use linked monitor mirror' } // t3:polish2 — was a second '04' (code review owns 04)
};
/** One built entity: its THREE root, label and the key it was built from (rebuilt only when the key changes). */
interface SceneEntity { entity: WorldEntity; key: string; built: BuiltEntity; label?: HTMLButtonElement }
export interface ScreenPoint { x: number; y: number }

/** A canvas-backed screen texture. Changed rows are re-uploaded as one sub-rectangle, never the whole canvas. */
interface ScreenSurface {
    canvas: HTMLCanvasElement;
    texture: THREE.CanvasTexture;
    cellWidth?: number;
    ctx?: CanvasRenderingContext2D;
    /** Same canvas, never rendered: the source for partial uploads. */
    source?: THREE.CanvasTexture;
    dirty?: { from: number; to: number };
    rows?: string[];
    header?: string;
    layout?: string;
    frame?: MonitorFrame;
    selection?: unknown;
    truecolorSource?: RuntimeColorMetadata;
    truecolor?: RuntimeColorMetadata;
    /** w2:render — empty-screen hint (linked walls) and the last painted linked input. */
    hint?: string;
    /** world-ui (g) — a desk monitor's idle card: the desk name and its tabs, in type readable from ~2 m. */
    card?: { name: string; tabs: string; start?: string };
    linkSource?: unknown;
    /** w3:render — far from the player: keeps its last painted frame until the player comes nearer. */
    parked?: boolean;
}
const SURFACE_W = 1024, SURFACE_H = 576;
/**
 * office-next (Kaviru) — the idle desk monitor: a clean dark screen (desk name + tabs flavour, small), never the
 * old READY / Click-to-start card. Live desks paint their real terminal frame instead; this only shows before a
 * desk is opened.
 */
function paintIdleCard(c: CanvasRenderingContext2D, card: { name: string; tabs: string; start?: string }, status?: string, where?: string): void {
    const g = c.createLinearGradient(0, 0, 0, SURFACE_H); g.addColorStop(0, '#10161a'); g.addColorStop(1, '#0a0d0f');
    c.fillStyle = g; c.fillRect(0, 0, SURFACE_W, SURFACE_H);
    const font = (w: number, px: number): string => `${w} ${px}px Inter, "Segoe UI", system-ui, sans-serif`;
    c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    c.fillStyle = '#d7e0da'; c.font = font(600, 46); c.fillText(card.name, 56, 120, SURFACE_W - 112);
    c.fillStyle = '#8fa39b'; c.font = font(400, 30); c.fillText(card.tabs, 56, 176, SURFACE_W - 116);
    c.fillStyle = 'rgba(127,209,180,.28)'; c.fillRect(56, 214, 120, 3);
    if (where) { c.fillStyle = '#87cdb4'; c.font = font(600, 30); c.fillText(where, 56, SURFACE_H - 92, SURFACE_W - 116); }
    const note = status && !/click to use|click to start/i.test(status) ? status : '';
    if (note) { c.fillStyle = '#6f8584'; c.font = font(400, 26); c.fillText(note.slice(0, 64), 56, 270, SURFACE_W - 116); }
    c.fillStyle = '#5f7268'; c.font = font(400, 24); c.fillText('click to open', 56, SURFACE_H - 48);
}
/**
 * The station theme's back-wall orb (globe + ring), v1 room coordinates. Data-driven so a lane that moves
 * it changes only this constant (the shell builder applies it to any shell size).
 */
/** world-ui r4/5 — the kit overview: cut-away height (m) and the tilt factor on the user's overview elevation. */
/** promise:onboarding — one stray-line candidate (see RoomScene.thinMeshes). */
export interface ThinMesh { owner: string; room?: string; name: string; part?: string; line: boolean; size: number[]; at: number[] }
const KIT_CUT = 2.3, KIT_WALL_CUT = 0.9, KIT_OVERVIEW_TILT = 0.8;
const ORB: OrbSpot = { x: -2.9, y: 2.2, z: -4.2, ringZ: -4.1, scale: 0.62 }; // w2:polish — clear of the web wall
/** Cap fill-rate cost on HiDPI screens. The room is mostly flat colour, so 1.5x is visually equal. */
const MAX_PIXEL_RATIO = 1.5;
/** look3 — a linear fog with about the same haze as FogExp2(density) at 25 m and 60 m (exp2 haze h(d) = 1 - e^-(d*density)^2). */
export function linearFogFor(density: number): { near: number; far: number } {
    const h = (d: number): number => 1 - Math.exp(-((d * density) ** 2));
    const d1 = 25, d2 = 60, h1 = h(d1), h2 = h(d2);
    const span = (d2 - d1) / Math.max(1e-4, h2 - h1), near = d1 - h1 * span;
    return { near: Math.max(0, near), far: Math.max(near + 1, near + span) };
}
/** look-dev — the hall's calmer first-person camera: a narrower lens (less edge stretch) and a softer follow. */
const CALM_FOV = 58;
// look2 (Kaviru: "laggy … also the movement"): the hall's camera trailed the body (317 ms to walking speed, 36 cm slide
// after W). Now as tight as everywhere else (233 ms / 22 cm); the narrower lens keeps the calm.
const CALM_SMOOTHING = { move: 0.035, look: 0.028 };
/**
 * Dynamic resolution while the view moves. Frame cost on slow machines scales with canvas pixels, so
 * when sustained motion misses the frame budget the drawing buffer steps down (never below 0.75x CSS px)
 * and steps back up after a long clean run. A still view is always redrawn at full resolution.
 */
const SCALE_STEPS = [1, 0.85, 0.72, 0.6, 0.5];
/** Never below this many drawing-buffer pixels per CSS pixel, even at the lowest step. */
const MIN_PIXEL_RATIO = 0.75;
/** A still view is redrawn sharp after this pause (a short stop between keys keeps the reduced step). */
const SHARPEN_DELAY_MS = 350;
/** The step rules (SLOW_FRAME_MS, SLOW_LIMIT, windows, cooldowns, MOTION_SETTLE_MS) live in world-resolution.ts nextScaleStep. */
/** Inspection data (dataset JSON) while the view moves: at most this often; always once when it settles. */
const DATA_INTERVAL_MS = 150;
/** look2: the screen hint shows only for a screen this close (a click from here walks you there and attaches). */
const AIM_REACH_M = 4;
/** onPose (React-side consumers) while walking: at most this often; always once when movement stops. */
const POSE_INTERVAL_MS = 200;
/** Ambient-only motion (avatars bobbing while the player stands still) draws at ~30 fps. */
const AMBIENT_FRAME_MS = 32;

export interface RoomSceneOptions {
    theme: RoomTheme;
    layout?: RoomLayoutId;
    kit?: RoomKitId;
    /** w2:render — the world to draw. Omitted = the v1 room of theme/layout/kit (looks exactly like v1). */
    world?: WorldSpec;
    camera: RoomState['camera'];
    onSelect: (station: Workstation, point?: ScreenPoint) => void;
    onTextSelect: (station: TerminalWorkstation) => void;
    onCameraChange: (camera: RoomState['camera']) => void;
    onReady: () => void;
    /** agent-devs fix 1: the WebGL context was lost (true) or restored by the browser (false). */
    onContextLost?: (lost: boolean) => void;
    walk?: boolean;
    onInput: (text: string) => void;
    onPaste?: (text: string) => void;
    onScroll?: (deltaY: number) => void;
    /** omo webscroll lane: wheel over the web wall, at the page pixel under the pointer. */
    onWebScroll?: (point: ScreenPoint, deltaY: number, deltaX: number) => void;
    onMessage: (text: string) => void;
    onError: (message: string) => void;
    onShortcut?: (shortcut: 'new-shell' | 'select-tab-2' | 'workspace-picker') => void;
    onOpenLink?: (url: string, station?: string) => void;
    onPose?: (pose: PlayerPose) => void;
}

/** Original, asset-free scene. The IDE remains the authority for all real work. */
export class RoomScene {
    private renderer!: THREE.WebGLRenderer;
    private scene = new THREE.Scene();
    private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 400); // w3:render — far >= 400 (was 150); scaled per world in applyScaleView()
    private state: RoomState['camera'];
    private frame = 0;
    /** Render on demand: one rAF at most is ever pending; idle rooms render nothing. */
    private scheduled = false;
    private idle = true;
    private needsRender = true;
    private focusDrawn = false;
    private lastPose = { x: NaN, z: NaN, yaw: NaN, pitch: NaN, at: 0, pending: false };
    private readonly lastView = new Float64Array(19).fill(NaN);
    private lastData = 0;
    private dataPending = false;
    private lastAmbientRender = 0;
    private readonly ambientTicks = new Set<(seconds: number) => boolean>();
    private scaleStep = 0;
    /** autores: when the current run of continuous motion started (MOTION_SETTLE_MS). */
    private motionAt = 0;
    private scaleChangedAt = 0;
    private frameCount = 0;
    private slowFrames = 0;
    /** The reduced step in use before the view settled; restored when motion resumes. */
    private sharpStep = 0;
    private sharpTimer?: number;
    private lastRenderAt = 0;
    /** look2b: when the scene last drew a frame (gpu-keep-awake.ts). */
    private lastDrawnAt = 0;
    /** migrating: walking, an idle desk's floating label hides while its monitor card shows the name (world-ui r4/3). Opt out with localStorage 'omo.deskLabel.idleHide' = '0' (legacy real-app drivers). */
    private readonly idleDeskLabelHides = (() => { try { return localStorage.getItem('omo.deskLabel.idleHide') !== '0'; } catch { return true; } })();
    /** Opt out with localStorage 'omo.dynamicResolution' = '0'. */
    private readonly dynamicResolution = (() => { try { return localStorage.getItem('omo.dynamicResolution') !== '0'; } catch { return true; } })();
    private peerVersion = 0;
    private readonly smoother = new PoseSmoother();
    private data = new Map<string, string>();
    private labelPos = new WeakMap<HTMLElement, number>();
    private labelSize = new WeakMap<HTMLElement, { w: number; h: number }>(); // t3:polish2 — measured once per text
    private readonly tmp = { a: new THREE.Vector3(), b: new THREE.Vector3(), region: new THREE.Box2(), at: new THREE.Vector2() };
    /** Frames actually rendered (diagnostics). */
    renders = 0;
    private observer?: ResizeObserver;
    private disposed = false;
    private roots: THREE.Object3D[] = [];
    private labels: HTMLButtonElement[] = [];
    private walker?: FirstPersonControls;
    private navigation: 'walk' | 'overview' = 'overview';
    private lastFrame = performance.now();
    // w2:render — everything below is keyed by station / entity id (v1 ids 'terminal', 'terminal-2', 'web', 'code', 'mirror').
    private terminalSurfaces = new Map<string, ScreenSurface>();
    private terminalSelection?: { station: string; model: MonitorSelection };
    private terminalFrames: Record<string, MonitorFrame> = { terminal: { lines: [] }, 'terminal-2': { lines: [] } };
    private screens = new Map<string, THREE.Mesh>();
    private lamps = new Map<string, THREE.Mesh>();
    /** The WorldSpec on screen, its built entities, the shell group and its key. */
    private world!: WorldSpec;
    private entities = new Map<string, SceneEntity>();
    private worldRoot = new THREE.Group();
    private shellRoot?: THREE.Group;
    private shellKey = '';
    /** Screens of linked monitor walls / extra mirrors: own canvas each, painted with the linked station's frame. */
    private linkedSurfaces = new Map<string, ScreenSurface>();
    private linkedFrames = new Map<string, MonitorFrame>();
    private stationNumbers = new Map<string, number>();
    private lights?: { hemi: THREE.HemisphereLight; sun: THREE.DirectionalLight; accent: THREE.PointLight };
    private skyFx?: SkylineFx; // sky:render — bloom + environment, skyline theme only
    /** promise:onboarding — 'neutral' while the first minute is open: no city, sky or tower behind the sentence, a dim gradient instead. */
    private backdrop: 'world' | 'neutral' = 'world';
    private neutralSky?: THREE.CanvasTexture;
    /** sky:merge M1 — the baked style-kit shell: loader per kit, its loaded shell, and kits whose assets are missing. */
    private kitLoaders = new Map<string, SkylineKitLoader>();
    private moduleLoader?: ModuleRoomLoader; // room modules — the baked library/lounge/studio rooms
    private packLoaders = new Map<string, DirectorPackLoader>(); private packs = new Map<string, LoadedPack>(); private packMissing = new Set<string>(); // World Director — generated world packs
    private moduleErrors: string[] = [];
    private rail?: FloorRail; // HQ floors — the left room rail
    private walkerFloor: string | undefined; private hadFloors = false; // look7
    private floorId = HQ_ID; // HQ floors — where the camera is
    /** beauty:foundation — loads CC0 kit props for decor in EVERY world (not only kit worlds); never builds a shell. */
    private propLoader?: SkylineKitLoader;
    /** beauty:foundation — the one light rig's environment probe (reflections on brass, glass, oak) for non-kit worlds. */
    private lookEnv?: THREE.Texture;
    private kitShells = new Map<string, { root: THREE.Group; env: THREE.Texture }>();
    private kitMissing = new Set<string>();
    /** Overview camera distance scale for shells larger than the v1 12 x 10 room. */
    private roomScale = 1;
    private webSurface?: HTMLCanvasElement;
    private mirrorSurface?: HTMLCanvasElement;
    private mirrorTexture?: THREE.CanvasTexture;
    private paintBudget?: MonitorPaintBudget;
    private homeKey?: string; // w3:look (6)
    /** w3:fps — optional frame counter: add ?fps=1 to the app URL or run localStorage.setItem('omo.fps','1'). */
    private fpsEl?: HTMLElement | null; private fpsFrames = 0; private fpsT0 = 0;
    private fpsTick(): void {
        if (this.fpsEl === undefined) {
            let on = false; try { on = /[?&]fps=1/.test(location.search) || localStorage.getItem('omo.fps') === '1'; } catch { /* no storage */ }
            this.fpsEl = on ? Object.assign(document.createElement('div'), { className: 'omo-fps' }) : null;
            if (this.fpsEl) { this.fpsEl.dataset.testid = 'omo-fps'; this.fpsEl.style.cssText = 'position:absolute;left:8px;top:8px;z-index:20;padding:2px 8px;border-radius:6px;background:rgba(10,16,24,.72);color:#9ff0c8;font:600 12px ui-monospace,monospace;pointer-events:none'; this.host.appendChild(this.fpsEl); }
        }
        if (!this.fpsEl) return;
        const now = performance.now(); if (!this.fpsT0) this.fpsT0 = now; this.fpsFrames++;
        if (now - this.fpsT0 >= 1000) { const fps = this.fpsFrames * 1000 / (now - this.fpsT0); this.fpsEl.textContent = `${fps.toFixed(0)} fps · ${this.world?.entities.filter(e => e.kind === 'station').length ?? 0} desks`; this.fpsEl.dataset.fps = fps.toFixed(1); this.fpsFrames = 0; this.fpsT0 = now; }
    }
    private pathsKey = ''; private pathsRoot?: THREE.Group; // w3:look (7)
    private mirrorFrame: MonitorFrame = { lines: [] };
    /** Last full-size frame per desk and its 80 x 22 monitor window, so a re-render reuses the same object. */
    private terminalSources?: Map<string, { input: MonitorFrame; frame: MonitorFrame }>;
    private deskLabels = new Map<string, HTMLButtonElement>();
    private codeSurface?: {canvas:HTMLCanvasElement;texture:THREE.CanvasTexture};
    private webTexture?: THREE.CanvasTexture;
    private webEpoch = 0;
    private webSize = { width: 960, height: 600 };
    private pointer?: { x: number; y: number; startX: number; startY: number; dragged: boolean };
    private cleanup: Array<() => void> = [];
    private contextLost = false; // agent-devs fix 1
    private peerAvatars = new Map<string,{root:THREE.Group;member:RoomMember;glide:PeerGlide}>();
    private peerTick?: () => void;
    /** shared room areas — a click on a board or note stand; true = handled (it opened its link). */
    onBoard?: (id: string) => boolean;
    constructor(private host: HTMLElement, private options: RoomSceneOptions) {
        this.state = { ...options.camera };
        try { this.init(); } catch (error) {
            options.onError(error instanceof Error ? error.message : String(error));
            this.dispose();
        }
    }
    private init(): void {
        // w2:render — the world to draw: the given WorldSpec, else the v1 room (same look as before).
        const given = this.options.world ? readWorld(this.options.world) : undefined;
        if (given && !given.ok) this.options.onError(`This world could not be drawn: ${given.error} Showing the classic room.`);
        const world = given?.ok ? given.world : legacyRoomWorld({ theme: this.options.theme, layout: this.options.layout, kit: this.options.kit });
        const colors = world.shell.theme === 'skyline' ? SKYLINE_COLORS : shellColors(world.shell.theme === 'jungle'); // sky:render
        this.scene.background = new THREE.Color(colors.background);
        this.scene.fog = new THREE.Fog(colors.background, 33, 65);
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
        this.renderer.setPixelRatio(this.pixelRatio());
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        // The room is static: draw the shadow map once, and again only when something that casts moves.
        this.renderer.shadowMap.autoUpdate = false; this.renderer.shadowMap.needsUpdate = true;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = LIGHT_RIG.toneMapping; // beauty r3 (1): AgX everywhere at runtime (the baked kit keeps its tuned ACES)
        this.renderer.toneMappingExposure = LIGHT_RIG.exposure; // beauty:foundation — one exposure
        const canvas = this.renderer.domElement;
        canvas.dataset.testid = 'omo-world-canvas';
        (canvas as HTMLCanvasElement & { omoThinMeshes?: () => ThinMesh[] }).omoThinMeshes = () => this.thinMeshes(); // promise:onboarding test hook
        Object.assign(canvas, { omoLookAudit: () => this.lookAudit() }); // beauty:foundation test hook
        Object.assign(canvas, { omoSignRects: () => this.signRects(), omoBoardText: () => this.boardText(), omoStandAt: (p: PlayerPose) => this.standAt(p), omoSubjectView: (k: 'signs' | 'boards') => this.subjectView(k) }); // promise:onboarding (4)(6) test hooks
        canvas.setAttribute('aria-label', 'Interactive 3D room. Drag or use arrow keys to orbit. Scroll to zoom. Select a workstation to work.');
        canvas.tabIndex = 0;
        this.host.appendChild(canvas);
        // agent-devs fix 1: a lost GPU context used to leave a black world that still swallowed keys. Stop drawing and
        // taking keys, and tell the page (which shows a banner and a Reload button).
        this.cleanup.push(watchContextLoss(canvas, {
            lost: () => { this.contextLost = true; canvas.dataset.contextLost = 'true'; this.walker?.setEnabled(false); if (document.activeElement === canvas) canvas.blur(); this.options.onContextLost?.(true); },
            restored: () => { canvas.dataset.contextLost = 'false'; this.options.onContextLost?.(false); }
        }));
        // look2b: Kaviru's "1-second freeze on the first step" — on the Intel MacBook the GPU powers down after ~5 s with
        // no work (this loop draws nothing while you stand still) and the next frame takes ~1 s. One 1x1 clear per
        // second of idle keeps it awake; it never draws the scene and stops when the world is hidden. See gpu-keep-awake.ts.
        if (keepAwakeEnabled()) {
            const gl = this.renderer.getContext();
            if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
                const ka = installGpuKeepAwake(gl, canvas, window, document, {
                    lastDrawnAt: () => this.lastDrawnAt,
                    alive: () => !this.disposed && !this.contextLost,
                    onPoke: n => { if (n === 1 || n % 30 === 0) this.setData('gpuKeepAwake', String(n)); }
                });
                this.cleanup.push(ka.dispose);
            }
        }
        const hemi = new THREE.HemisphereLight(colors.hemiSky, 0x283136, 2.3); this.scene.add(hemi);
        const sun = new THREE.DirectionalLight(colors.sun, 4);
        sun.position.set(-5, 12, 8); sun.castShadow = true;
        sun.shadow.mapSize.set(4096, 4096); // beauty r3 (1): crisper soft furniture shadows (the map is redrawn only on change)
        Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 40 });
        sun.shadow.bias = -0.001; sun.shadow.normalBias = 0.025;
        this.scene.add(sun);
        const accent = new THREE.PointLight(colors.accent, 25, 18);
        accent.position.set(0, 4, -2); this.scene.add(accent);
        this.lights = { hemi, sun, accent };
        this.freeze(this.scene.children);
        // Shared surfaces outlive world rebuilds: the web wall page, the classic mirror and the code review screen.
        this.createSurfaces();
        this.worldRoot.name = 'omo-world'; this.scene.add(this.worldRoot); freezeTree(this.worldRoot);
        // Ambient modules (agent avatars) join this loop through scene.userData instead of running their own rAF.
        this.scene.userData.omoAmbient = {
            add: (tick: (seconds: number) => boolean): (() => void) => { this.ambientTicks.add(tick); this.invalidate(); return () => { this.ambientTicks.delete(tick); this.invalidate(); }; },
            invalidate: (shadows = false): void => { if (shadows && this.renderer) this.renderer.shadowMap.needsUpdate = true; this.invalidate(); }
        };
        attachWorldMagic(this.scene, canvas, id => this.entities.get(id)?.built.root, () => this.world, () => (this.renderer?.capabilities.isWebGL2 ? 'high' : 'low'), () => this.camera); // world-magic
        canvas.dataset.roomLayout = this.options.layout ?? 'classic';
        this.bindControls(canvas);
        this.bindWake(canvas);
        this.walker = new FirstPersonControls(canvas, this.camera, (x,y,modifiers)=>this.interactAt(x,y,modifiers), text=>this.options.onInput(text), text=>this.options.onMessage(text), this.options.onPaste, {
            start: (x,y,unit) => this.startTerminalSelection(x,y,unit), move: (x,y) => this.extendTerminalSelection(x,y),
            end: () => this.options.onMessage('Selected visible terminal text · Ctrl+Shift+C to copy.'),
            clear: () => this.clearTerminalSelection(), copy: () => this.copyTerminalSelection()
        }, this.options.layout ?? 'classic', shortcut => this.options.onShortcut?.(shortcut));
        this.applyWorld(world);
        this.setNavigation(this.options.walk ? 'walk' : 'overview');
        this.observer = new ResizeObserver(() => this.resize()); this.observer.observe(this.host);
        this.resize(); this.positionCamera(); this.draw(); this.options.onReady();
    }
    /** Static room geometry never moves: skip its per-frame matrix work. */
    private freeze(nodes: THREE.Object3D[]): void {
        for (const node of nodes) { node.updateMatrixWorld(true); node.traverse(child => { child.matrixAutoUpdate = false; child.matrixWorldAutoUpdate = false; }); }
    }
    /** Request one frame. Safe to call many times per frame. */
    invalidate(render = true): void {
        if (render) this.needsRender = true;
        if (this.disposed || this.scheduled || !this.renderer) return;
        this.scheduled = true; this.frame = requestAnimationFrame(this.draw);
    }
    /** Input on the room wakes the loop. Registered before the walker, which stops propagation. */
    private bindWake(canvas: HTMLCanvasElement): void {
        // Wake only: the tick renders if the pose or view actually changed.
        const wake = (): void => this.invalidate(false);
        const key = (event: Event): void => { if (event.target === canvas || document.activeElement === canvas) this.invalidate(false); };
        for (const name of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'blur'] as const) canvas.addEventListener(name, wake, true);
        for (const name of ['keydown', 'keyup'] as const) window.addEventListener(name, key, true);
        window.addEventListener('blur', wake);
        this.cleanup.push(() => {
            for (const name of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'blur'] as const) canvas.removeEventListener(name, wake, true);
            for (const name of ['keydown', 'keyup'] as const) window.removeEventListener(name, key, true);
            window.removeEventListener('blur', wake);
        });
    }
    private setData(key: string, value: string): void {
        if (this.data.get(key) === value) return;
        this.data.set(key, value); this.renderer.domElement.dataset[key] = value;
    }
    getPlayerPose():PlayerPose { return {...(this.walker?.pose ?? PLAYER_HOME)}; }
    // --- promise:share (L10): shared pointer. Only a spot (x, y, z) is shared; nothing is read from a screen. ---
    private pointerView?: PointerBeams;
    private myPoint?: SharedPoint;
    private myColour = '#7fe3d0';
    private pointerSig = '';
    /** The spot under the crosshair (walking): the frontmost hit on any surface, within reach. */
    aimPoint(): SharedPoint | undefined {
        if (!this.renderer || this.navigation !== 'walk') return undefined;
        const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(0, 0), this.camera); ray.far = POINT_MAX_REACH;
        const targets = [...(this.shellRoot ? [this.shellRoot] : []), ...this.roots, ...this.screens.values()];
        const hit = ray.intersectObjects(targets, true).find(h => h.object.visible && !(h.object.parent?.name === 'omo-shared-pointer'));
        const p = hit ? hit.point : ray.ray.at(6, new THREE.Vector3());
        return sharedPoint({ x: p.x, y: Math.max(0, Math.min(8, p.y)), z: p.z });
    }
    /** Show (spot) or hide (undefined) your own beam, in your colour. */
    setMyPointer(point: SharedPoint | undefined, colour?: string): void {
        this.myPoint = point; if (colour) this.myColour = colour;
        this.drawPointers();
    }
    private drawPointers(): void {
        if (!this.renderer) return;
        this.pointerView ??= new PointerBeams(this.scene);
        const me = this.getPlayerPose();
        const specs = pointerBeams([...this.peerAvatars.values()].map(a => ({ id: a.member.id, name: a.member.name, colour: a.member.colour, pose: a.member.pose })))
            .map(b => ({ id: b.id, colour: b.colour ? PRESENCE_COLOUR_HEX[b.colour as keyof typeof PRESENCE_COLOUR_HEX] ?? '#ff56c8' : '#ff56c8', from: b.from, to: b.to }));
        if (this.myPoint) specs.push({ id: '__self', colour: this.myColour, from: { x: me.x, y: BEAM_CHEST_HEIGHT, z: me.z }, to: this.myPoint });
        if (this.pointerView.set(specs)) this.invalidate();
        const sig = JSON.stringify(specs.map(s => ({ id: s.id === '__self' ? 'self' : s.id, colour: s.colour, to: s.to })));
        if (sig !== this.pointerSig) { this.pointerSig = sig; this.setData('pointers', sig); }
    }
    // --- omo focus lane: the one public read focus mode needs (walker + a station's screen mesh). ---
    focusTarget(station?: Workstation): { controls?: FirstPersonControls; screen?: THREE.Mesh } { return { controls: this.walker, screen: station ? this.screens.get(station) : undefined }; }
    setPeers(members:RoomMember[]):void {
        const ids=new Set(members.map(m=>m.id));
        for(const [id,avatar] of this.peerAvatars)if(!ids.has(id)||members.find(m=>m.id===id)?.name!==avatar.member.name){
            this.scene.remove(avatar.root);avatar.root.traverse(node=>{
                if(node instanceof THREE.Mesh){node.geometry.dispose();(node.material as THREE.Material).dispose();}
                if(node instanceof THREE.Sprite){node.material.map?.dispose();node.material.dispose();}
            });this.peerAvatars.delete(id);
        }
        for(const member of members){
            let avatar=this.peerAvatars.get(member.id);
            if(!avatar){
                const root=new THREE.Group();root.name=`omo-peer:${member.id}`;
                /* space:arrange — people keep their colour under the beauty light rig (AgX + warm fill washed the pink to beige): flat, not tone-mapped */
                const person=(c:number):THREE.MeshBasicMaterial=>new THREE.MeshBasicMaterial({color:c,toneMapped:false});
                for(const [size,at,c] of [[[.42,.75,.28],[0,1,0],0xff56c8],[[.35,.35,.35],[0,1.55,0],0xff56c8],[[.14,.5,.16],[-.12,.38,0],0x75438b],[[.14,.5,.16],[.12,.38,0],0x75438b]] as Array<[number[],number[],number]>){const m=this.box(root,size,at,c);(m.material as THREE.Material).dispose();m.material=person(c);}
                const label=document.createElement('canvas');label.width=512;label.height=96;
                const ctx=label.getContext('2d')!;ctx.fillStyle='#101622e8';ctx.fillRect(0,0,512,96);ctx.font='32px sans-serif';ctx.textAlign='center';ctx.fillStyle='#ffe3f6';ctx.fillText(member.name,256,60,490);
                const tag=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(label),depthTest:true}));tag.position.y=2.05;tag.scale.set(1.7,.32,1);root.add(tag);
                avatar={root,member,glide:new PeerGlide(member.pose)};this.peerAvatars.set(member.id,avatar);this.scene.add(root);
            }
            avatar.member=member;avatar.root.userData.pose=member.pose;avatar.glide.target(member.pose,performance.now());
        }
        this.peerVersion++;
        if(this.placePeers()&&!this.peerTick&&this.renderer){
            const tick=():boolean=>{const moving=this.placePeers();this.peerVersion++;if(!moving){this.ambientTicks.delete(tick);this.peerTick=undefined;this.invalidate();}return moving;};
            this.peerTick=()=>{this.ambientTicks.delete(tick);};this.ambientTicks.add(tick);
        }
        this.drawPointers(); // promise:share
        if (this.renderer) { this.renderer.shadowMap.needsUpdate = true; this.invalidate(); }
    }
    /** shared room — just arrived on top of somebody: stand beside them. True when the place is settled (moved or already free). */
    stepAsideOnArrival(others: ReadonlyArray<{ x: number; z: number }>): boolean {
        const walker = this.walker; if (!walker || this.navigation !== 'walk' || walker.cameraOwned) return false;
        const to = stepAside(walker.pose, others, p => walker.canWalkTo(p)); if (to) this.standAt(to);
        return true;
    }
    /** Put every other person where their glide is now. True while anyone still moves. */
    private placePeers():boolean {
        const now=performance.now();let moving=false;
        for(const {root,glide} of this.peerAvatars.values()){if(glide.step(now))moving=true;root.position.set(glide.x,0,glide.z);root.rotation.y=glide.yaw;}
        return moving;
    }
    /** shared room areas — the board (sign-*) or note stand (note-*) in front at this ray, if the host opens it. */
    private boardAt(ray: THREE.Raycaster): boolean {
        if (!this.onBoard) return false;
        const hit = ray.intersectObjects(this.roots, true)[0]; if (!hit || (this.navigation === 'walk' && hit.distance > 12)) return false;
        let node: THREE.Object3D | null = hit.object; while (node && typeof node.userData.entity !== 'string') node = node.parent;
        const id = node?.userData.entity as string | undefined;
        return !!id && /^(sign|note)-/.test(id) && !this.behindShell(hit.distance, ray) && this.onBoard(id);
    }
    private material(color: THREE.ColorRepresentation, metalness = 0.1): THREE.MeshStandardMaterial {
        return new THREE.MeshStandardMaterial({ color, roughness: 0.68, metalness });
    }
    private box(parent: THREE.Object3D, dimensions: number[], at: number[], color: THREE.ColorRepresentation, metalness = 0.1): THREE.Mesh {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(...dimensions as [number, number, number]), this.material(color, metalness));
        mesh.position.set(...at as [number, number, number]); mesh.castShadow = true; mesh.receiveShadow = true;
        parent.add(mesh); return mesh;
    }
    private cylinder(parent: THREE.Object3D, radius: number, height: number, at: number[], color: THREE.ColorRepresentation, radiusBottom = radius, segments = 24): THREE.Mesh {
        const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radiusBottom, height, segments), this.material(color));
        mesh.position.set(...at as [number, number, number]); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh); return mesh;
    }
    private glow(parent: THREE.Object3D, dimensions: number[], at: number[], color: number): THREE.Mesh {
        const mesh = this.box(parent, dimensions, at, color);
        (mesh.material as THREE.MeshStandardMaterial).emissive.set(color);
        (mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.5;
        return mesh;
    }
    // ------------------------------------------------------------------ w2:render — world from a WorldSpec
    /** Surfaces shared by every world: the web page, the classic mirror and the code review screen. */
    private createSurfaces(): void {
        const code = document.createElement('canvas'); code.width = 1024; code.height = 576;
        const codeTexture = new THREE.CanvasTexture(code); codeTexture.colorSpace = THREE.SRGBColorSpace; this.codeSurface = { canvas: code, texture: codeTexture };
        this.webSurface = document.createElement('canvas'); this.webSurface.width = 960; this.webSurface.height = 600;
        this.webTexture = new THREE.CanvasTexture(this.webSurface); this.webTexture.colorSpace = THREE.SRGBColorSpace;
        this.mirrorSurface = document.createElement('canvas'); this.mirrorSurface.width = 1024; this.mirrorSurface.height = 576;
        this.mirrorTexture = new THREE.CanvasTexture(this.mirrorSurface); this.mirrorTexture.colorSpace = THREE.SRGBColorSpace;
        this.setCodeReview({ title: 'PROJECT CHANGES', lines: ['Open this screen to read real Git changes.', 'Patches are read only. Files stay in your editor.'], status: 'No Git contents read yet' });
        this.setWebPlaceholder('Click the web wall, then open an address.');
        this.setMirrorFrame({ lines: [], title: 'LINKED MONITOR', status: 'Link this screen to a desk above.' });
    }
    /** A terminal-style monitor surface (unflipped upload, so a changed row band maps 1:1 to a sub-rectangle). */
    private terminalSurface(hint?: string): ScreenSurface {
        const canvas = document.createElement('canvas'); canvas.width = SURFACE_W; canvas.height = SURFACE_H;
        const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
        texture.flipY = false; texture.repeat.set(1, -1); texture.offset.set(0, 1);
        const source = new THREE.CanvasTexture(canvas); source.flipY = false;
        return { canvas, texture, source, ctx: canvas.getContext('2d') ?? undefined, hint };
    }
    private disposeSurface(surface: ScreenSurface | undefined): void { surface?.texture.dispose(); surface?.source?.dispose(); }
    /** The WorldSpec on screen (a copy). */
    getWorld(): WorldSpec { return JSON.parse(JSON.stringify(this.world)); }
    /**
     * Draw a new WorldSpec. Incremental by entity id: unchanged entities stay, moved ones are moved,
     * changed ones are rebuilt, removed ones are disposed. Station screens keep their live frames.
     * Throws on an invalid world (the room keeps the previous one).
     */
    setWorld(world: WorldSpec): void {
        if (this.disposed || !this.renderer) return;
        const result = readWorld(world);
        if (!result.ok) throw new Error(result.error);
        this.applyWorld(JSON.parse(JSON.stringify(result.world)));
    }
    private applyWorld(world: WorldSpec): void {
        const previous = this.world; this.world = world;
        const jungle = world.shell.theme === 'jungle';
        if (previous && previous.shell.theme !== world.shell.theme) this.applyTheme(jungle);
        this.applySkyline(world.shell.theme === 'skyline'); // sky:render
        this.applySky(world); // w3:render — open worlds: sky/horizon colour instead of the dark room backdrop
        const stations = world.entities.filter(e => e.kind === 'station');
        this.stationNumbers = new Map(stations.map((e, i) => [e.id, i + 1]));
        const blocks = [...footprints(world), ...roomFootprints(world)]; // w3:render — no ambient props inside rooms
        // Shell: rebuilt only when its size/theme or the footprints that hide ambient props change.
        // sky:merge M1 — a world that fits a style kit draws its baked shell once the kit has loaded (procedural shell until then / without kits/).
        const kit = activeKit(world), kitShell = kit ? this.kitShell(kit) : undefined;
        const packId = worldPackId(world), pack = packId ? this.packShell(packId) : undefined; /* World Director */
        const shellKey = JSON.stringify([world.shell, blocks, kitShell ? `${kit!.id}#${kitShell.root.userData.worldLook ?? ''}` : '', /* look3: a look switch swaps the shell */ pack ? `pack:${packId}` : '']);
        if (shellKey !== this.shellKey) {
            if (this.shellRoot) { this.worldRoot.remove(this.shellRoot); if (!this.shellRoot.userData.keep) disposeTree(this.shellRoot); }
            this.shellRoot = pack ? pack.root : kitShell ? kitShell.root : world.shell.theme === 'skyline' ? buildSkylineShell(world.shell, blocks, this.camera) : buildShell(world.shell, blocks, ORB); /* sky:render */ this.worldRoot.add(this.shellRoot); freezeTree(this.shellRoot); this.shellKey = shellKey;
        }
        if (this.skyFx) this.skyFx.useEnvironment(pack?.env ?? kitShell?.env); /* World Director: the pack's probe */ // sky:merge M1 — the kit's baked reflection probe replaces the generic room environment
        this.applyKitView(); // world-ui (1, 3)
        { const show = kitShell?.root.userData.showDesks as ((used: ReadonlySet<number>) => number) | undefined; // look7: a removed desk left its baked desk and a dead screen
            this.renderer.domElement.dataset.kitDesksHidden = String(show ? show(new Set(stations.map(e => kitDeskIndex(kit!, e.transform)))) : 0); }
        { const place = kitShell?.root.userData.placeGroups as ((p: Map<string, { x: number; z: number; rotation: number }>) => number) | undefined; // arrange-kit-furniture: the kit's furniture where the world puts it
            const n = place ? place(kitGroupPlaces(kit!, world)) : 0; this.renderer.domElement.dataset.kitGroupsMoved = String(n); if (place) this.renderer.shadowMap.needsUpdate = true;
            // Test hook: where each group's holder REALLY is in the scene (its world matrix, world metres), not where it was asked to be.
            const holders = kitShell?.root.userData.kitGroupHolders as Map<string, THREE.Object3D> | undefined, v = new THREE.Vector3();
            this.renderer.domElement.dataset.kitGroupScene = holders ? JSON.stringify(Object.fromEntries([...holders].map(([id, h]) => { v.setFromMatrixPosition(h.matrixWorld); return [id, { x: +(v.x).toFixed(3), z: +(v.z).toFixed(3) }]; }))) : ''; }
        this.applyBackdrop(); // promise:onboarding
        const pk = pathsKey(world.shell, world.entities); // w3:look (7) — plaza, paths, lamps (open worlds)
        if (pk !== this.pathsKey) {
            if (this.pathsRoot) { this.worldRoot.remove(this.pathsRoot); disposeTree(this.pathsRoot); this.pathsRoot = undefined; }
            const built = buildPaths(world.shell, world.entities);
            if (built) { this.pathsRoot = built; this.worldRoot.add(built); freezeTree(built); }
            this.pathsKey = pk;
        }
        const ids = new Set(world.entities.map(e => e.id));
        for (const [id, item] of this.entities) if (!ids.has(id)) this.removeEntity(id, item);
        for (const entity of world.entities) {
            const standing = entity.kind !== 'station' && entity.kind !== 'decor' && !nearWall(world.shell, entity.transform.x, entity.transform.z, 0.8);
            const onKit = !!kitShell && this.onKitAnchor(kit!, entity); // sky:merge M1 — kit desks draw only the live screen
            const lines = entity.kind === 'decor' && entity.id.startsWith('sign-') ? topicBoardLines(world, entity.id) : undefined; // promise:onboarding (4)
            const dress = entity.kind === 'room' ? roomDressing(entity, world).pieces.map(p => [p.key, p.x, p.z, p.rotY]) : undefined; // beauty r2 (5): contents move -> re-dress
            const key = JSON.stringify([{ ...entity, transform: undefined }, world.shell.theme, standing, onKit, this.onModuleDesk(entity), kitShell && entity.kind === 'decor' ? kit!.id : '', lines, dress]);
            const item = this.entities.get(entity.id);
            if (item && item.key === key) {
                if (JSON.stringify(item.entity.transform) !== JSON.stringify(entity.transform)) { placeRoot(item.built.root, entity); refreeze(item.built.root); }
                item.entity = entity;
                continue;
            }
            if (item) { this.worldRoot.remove(item.built.root); disposeTree(item.built.root); this.screens.delete(entity.id); this.lamps.delete(entity.id); }
            const built = this.buildEntity(entity, jungle, standing, onKit ? kit : undefined, kitShell ? kit : undefined, lines);
            if (world.shell.theme === 'skyline' && !onKit && !this.onModuleDesk(entity)) restyleForSkyline(built.root); // sky:render (HQ floors: module desks keep the kit screen)
            this.worldRoot.add(built.root); freezeTree(built.root);
            this.entities.set(entity.id, { entity, key, built, label: item?.label });
            if (built.screen) { built.screen.userData.screenOf = entity.id; built.screen.userData.screenKind = entity.kind; this.screens.set(entity.id, built.screen); }
            if (built.lamp) { this.lamps.set(entity.id, built.lamp); this.paintLamp(entity.id); }
        }
        // Keep the world's order (labels and data follow it).
        this.entities = new Map(world.entities.map(e => [e.id, this.entities.get(e.id)!]));
        this.roots = [...this.entities.values()].map(item => item.built.root);
        for (const item of this.entities.values()) this.syncLabel(item);
        this.labels = [...this.entities.values()].flatMap(item => item.label ? [item.label] : []);
        this.labels.forEach(label => label.classList.toggle('is-walk', this.navigation === 'walk'));
        for (const label of this.labels) this.labelPos.delete(label);
        this.paintLinked();
        // Walking: footprint collision, bounds and reset spot of this world.
        if (this.walker) {
            if (previous && previous.name !== world.name && JSON.stringify(previous.entities) === JSON.stringify(world.entities)) { // look7 K99: only the name changed, so stay where you are
                if (this.homeKey === `kit:${previous.name}`) this.homeKey = `kit:${world.name}`; else if (this.homeKey === previous.name) this.homeKey = world.name;
            }
            const firstOpen = world.shell.open && (!previous || !previous.shell.open || this.homeKey !== world.name); // w3:look (6): a newly loaded open world starts in its plaza
            this.walker.mover = worldMover(world, [...(kitShell ? kitBlocksFor(kit!, world).map((b, i) => ({ id: `kit-${i}`, x: b.x, z: b.z, rotation: 0, rect: { left: -b.hx, right: b.hx, front: -b.hz, back: b.hz } })) : []), ...dressingBlocks({ ...world, entities: world.entities.filter(e => !(e.kind === 'room' && roomModule(e))) }), ...moduleRoomBlocks(world)]); // sky:merge M1 — baked furniture collides; room modules: the module's baked furniture
            if (pack) this.walker.mover = worldMover(world, pack.blocks); /* World Director: pack walls (door gaps open) + big props collide */
            this.walker.eye = kitShell ? kit!.render.eye : undefined; // world-ui r4/2: the kit's eye height
            this.walker.home = kitShell ? kitArrival(kit!) : worldArrival(world.shell, world.entities); /* r3: open worlds arrive in the desk room */ // r2: the kit's arrival (all desks in view, clear floor ahead)
            if (pack) this.walker.home = { x: pack.spawn.x, z: pack.spawn.z, yaw: pack.spawn.yaw, pitch: pack.spawn.pitch }; /* World Director */
            const firstPack = !!pack && this.homeKey !== `pack:${packId}`; if (firstPack) { this.homeKey = `pack:${packId}`; if (!this.walker.attached) { this.walker.pose = { ...this.walker.home }; this.walker.reset(); } } /* World Director: arrive at the pack's entrance once */
            const firstKit = !!kitShell && this.homeKey !== `kit:${world.name}`; // world-ui (2): a kit world starts at the kit's desk view once
            // r2: a closed world without a kit also starts at ITS spawn once (worldHome + freeSpawn). Before, only open, kit and
            // pack worlds did, so a closed world opened at the v1 spot (0, 4.1): inside the sofa in Research library and Review
            // studio (W did nothing) and right behind a lamp / crystal in Agent lab and Jungle.
            const firstClosed = !pack && !kitShell && !world.shell.open && this.homeKey !== world.name;
            if (firstOpen || firstKit || firstClosed) { this.homeKey = firstKit ? `kit:${world.name}` : world.name; if (!this.walker.attached) { this.walker.pose = { ...this.walker.home }; this.walker.reset(); } } // look7 K139: never throw a person out of a desk
            if (floorRooms(world).length) { const base = this.walker.mover, home = this.walker.home; const floorBase = worldMover({ ...world, shell: { ...world.shell, open: true, width: 1000, depth: 1000 } }, [...dressingBlocks({ ...world, entities: world.entities.filter(e => !(e.kind === 'room' && roomModule(e))) }), ...moduleRoomBlocks(world)]); this.walker.mover = floorMover(world, base, floorBase, () => ({ ...home }), () => queueMicrotask(() => this.floorChanged())); } // HQ floors
        }
        this.roomScale = worldScale(world.shell);
        this.shadowKey = ''; this.applyScaleView(); // w3:render — fog, clip planes and the sun's shadow box for this world size
        const canvas = this.renderer.domElement;
        canvas.dataset.worldName = world.name;
        canvas.dataset.worldRevision = String(world.revision);
        canvas.dataset.worldEntities = JSON.stringify(world.entities.map(e => e.id));
        canvas.dataset.worldStations = JSON.stringify(stations.map(e => e.id));
        canvas.dataset.worldShell = JSON.stringify({ width: world.shell.width, depth: world.shell.depth, open: !!world.shell.open }); // w3:test
        canvas.dataset.worldRooms = JSON.stringify(world.entities.filter(e => e.kind === 'room').map(e => e.id)); // w3:test
        this.publishModules(); // room modules test hook
        if (this.renderer) { this.rail ??= new FloorRail(this.host, id => this.goFloor(id)); } // HQ floors
        queueMicrotask(() => this.floorChanged()); // HQ floors: rail, visibility, city centre
        canvas.dataset.styleKit = kit ? (kitShell ? kit.id : this.kitMissing.has(kit.id) ? 'missing' : 'loading') : ''; // sky:merge M1 — test hook
        canvas.dataset.worldPack = packId ? (pack ? packId : this.packMissing.has(packId) ? 'missing' : 'loading') : ''; /* World Director — test hook */
        canvas.dataset.kitStations = JSON.stringify(kitShell ? stations.filter(e => this.onKitAnchor(kit!, e)).map(e => e.id) : []);
        canvas.dataset.deskPositions = JSON.stringify(Object.fromEntries(stations.map(e => [e.id, { x: e.transform.x, z: e.transform.z }])));
        this.lastView[0] = NaN; this.renderer.shadowMap.needsUpdate = true;
        if (previous) this.positionCamera();
        this.invalidate();
    }
    /** w3:render — background + fog colour: the classic room backdrop, or the open world's sky. */
    private applySky(world: WorldSpec): void {
        const jungle = world.shell.theme === 'jungle', color = world.shell.theme === 'skyline' ? SKYLINE_COLORS.background : world.shell.open ? openSky(jungle) : shellColors(jungle).background; // sky:render
        if (this.backdrop === 'neutral') { this.scene.background = this.neutralGradient(); if (!this.lookFog) (this.scene.fog as THREE.Fog).color.set('#0e1015'); return; } // promise:onboarding; look3 review nit 6
        if (!(this.scene.background instanceof THREE.Color)) this.scene.background = new THREE.Color(color);
        (this.scene.background as THREE.Color).set(color); if (!this.lookFog) (this.scene.fog as THREE.Fog).color.set(color); else if (this.plainFog) this.plainFog.color = new THREE.Color(color).getHex(); // review nit 6: a hall look owns its own fog colour
    }
    /**
     * promise:onboarding — the backdrop behind the first minute. 'neutral' hides the planned city, the dusk sky dome, our
     * tower's facade and a style kit's city panorama, and paints a dim neutral gradient (with matching fog), so the
     * sentence ("a lighthouse library at the edge of the sea") never sits in front of Manhattan. 'world' = as planned.
     */
    setBackdrop(mode: 'world' | 'neutral'): void {
        if (this.disposed || mode === this.backdrop) return;
        this.backdrop = mode;
        if (this.world) { this.applySky(this.world); this.applyBackdrop(); }
    }
    private applyBackdrop(): void {
        if (!this.renderer) return;
        const neutral = this.backdrop === 'neutral';
        let shown = 0;
        this.shellRoot?.traverse(node => {
            if (!/^omo-(skyline-(city|sky|tower)|kit-backdrop)$/.test(node.name)) return;
            node.visible = !neutral; if (node.visible) shown++;
        });
        const canvas = this.renderer.domElement;
        canvas.dataset.backdrop = this.backdrop; canvas.dataset.backdropCity = String(shown); // test hooks
        this.invalidate();
    }
    private neutralGradient(): THREE.CanvasTexture {
        if (this.neutralSky) return this.neutralSky;
        const c = document.createElement('canvas'); c.width = 4; c.height = 256;
        const g = c.getContext('2d')!, grad = g.createLinearGradient(0, 0, 0, 256);
        grad.addColorStop(0, '#07080b'); grad.addColorStop(0.55, '#0e1015'); grad.addColorStop(1, '#16181d');
        g.fillStyle = grad; g.fillRect(0, 0, 4, 256);
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; this.neutralSky = t;
        return t;
    }
    /**
     * promise:onboarding — test hook: every visible mesh or line in the world that reads as a stray thin line from the
     * overview: its world bounding box has a side under 1 cm and a side over 0.5 m. `owner` = the entity id (or the
     * shell / paths group) it belongs to; `room` = the room entity it stands in, when any.
     */
    thinMeshes(): ThinMesh[] {
        const out: ThinMesh[] = [], box = new THREE.Box3(), size = new THREE.Vector3();
        const rooms = (this.world?.entities ?? []).filter(e => e.kind === 'room').map(e => ({ id: e.id, r: roomRect(e as RoomEntity) }));
        this.worldRoot.traverseVisible(node => {
            const mesh = node as THREE.Mesh & { isLine?: boolean };
            if (!mesh.isMesh && !mesh.isLine) return;
            // beauty r3 (0): flat floor decals (contact shadows, lamp light pools) lie in the floor plane — from above they
            // read as soft areas, never as lines (their only thin side is the vertical one).
            if (mesh.userData.decal) return;
            box.setFromObject(mesh); if (box.isEmpty()) return;
            box.getSize(size);
            const dims = [size.x, size.y, size.z].sort((a, b) => a - b);
            if (!(dims[0] < 0.01 && dims[2] > 0.5)) return;
            let owner = '', o: THREE.Object3D | null = mesh;
            while (o && !owner) { owner = typeof o.userData.entity === 'string' ? o.userData.entity : /^(omo-|w3-)/.test(o.name) && o !== this.worldRoot ? o.name : ''; o = o.parent; }
            const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
            const room = rooms.find(({ r }) => cx >= r.minX && cx <= r.maxX && cz >= r.minZ && cz <= r.maxZ)?.id;
            out.push({ owner, room, name: mesh.name, part: mesh.userData.part, line: !!mesh.isLine, size: [size.x, size.y, size.z].map(v => +v.toFixed(3)), at: [+cx.toFixed(2), +((box.min.y + box.max.y) / 2).toFixed(2), +cz.toFixed(2)] });
        });
        return out;
    }
    /**
     * beauty:foundation — test hook: every visible mesh/line of the world (shell, paths, entities) whose material is not
     * from world-look (userData.look), and each decor entity's state: real kit props, an approved fallback, or a stand-in.
     */
    lookAudit(): { meshes: number; offLook: Array<{ owner: string; name: string; type: string }>; looks: Record<string, number>; decor: Array<{ id: string; kind: string; plan?: string[]; props: string[]; state: 'kit' | 'fallback' | 'standin' }>; rooms: Array<{ id: string; label: string; preset?: string; planned: number; kinds: string[]; props: number }> } {
        const offLook: Array<{ owner: string; name: string; type: string }> = [], looks: Record<string, number> = {};
        let meshes = 0;
        this.worldRoot.traverseVisible(node => {
            const mesh = node as THREE.Mesh & { isLine?: boolean };
            if (!mesh.isMesh && !mesh.isLine) return;
            let o: THREE.Object3D | null = mesh, owner = '', foreign = false;
            while (o && o !== this.worldRoot) { if (!owner) owner = typeof o.userData.entity === 'string' ? o.userData.entity : /^(omo-|w3-)/.test(o.name) ? o.name : ''; if (o.userData.magicOverlay || o.userData.shapeOrig || /^omo-(build-layer|shape|agent|avatar|beam)/.test(o.name)) foreign = true; o = o.parent; }
            if (foreign) return;
            meshes++;
            for (const m of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.Material[]) {
                const tag = m?.userData?.look as string | undefined;
                if (tag) looks[tag] = (looks[tag] ?? 0) + 1;
                else offLook.push({ owner, name: mesh.name, type: m?.type ?? 'none' });
            }
        });
        const decor = [...this.entities.values()].filter(i => i.entity.kind === 'decor').map(i => {
            const props: string[] = []; i.built.root.traverse(n => { if (typeof n.userData.kitProp === 'string') props.push(n.userData.kitProp); });
            const plan = i.built.root.userData.kitPlan as string[] | undefined, kind = (i.entity as { decor: string }).decor;
            const state: 'kit' | 'fallback' | 'standin' = plan ? (props.length ? 'kit' : 'standin') : 'fallback';
            return { id: i.entity.id, kind, plan, props: [...new Set(props)], state };
        });
        const rooms = [...this.entities.values()].filter(i => i.entity.kind === 'room').map(i => {
            const props: string[] = []; (i.built.root.userData.dressing as THREE.Object3D | undefined)?.traverse(n => { if (typeof n.userData.kitProp === 'string') props.push(n.userData.kitProp); });
            return { id: i.entity.id, label: i.entity.label ?? '', preset: i.built.root.userData.dressPreset as string | undefined, planned: (i.built.root.userData.dressPlanned as number) ?? 0, kinds: [...new Set(props)], props: props.length };
        });
        return { meshes, offLook, looks, decor, rooms };
    }
    /** Screen rect (canvas CSS px) of a world-space box's corners; undefined when any corner is behind the camera. */
    private screenRect(obj: THREE.Object3D, hx: number, hy: number, hz: number): { left: number; top: number; right: number; bottom: number } | undefined {
        const w = this.host.clientWidth, h = this.host.clientHeight, v = new THREE.Vector3();
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        obj.updateWorldMatrix(true, false);
        for (const x of [-hx, hx]) for (const y of [-hy, hy]) for (const z of [-hz, hz]) {
            v.set(x, y, z).applyMatrix4(obj.matrixWorld).project(this.camera);
            if (v.z > 1 || v.z < -1) return undefined;
            const sx = (v.x * 0.5 + 0.5) * w, sy = (-v.y * 0.5 + 0.5) * h;
            left = Math.min(left, sx); right = Math.max(right, sx); top = Math.min(top, sy); bottom = Math.max(bottom, sy);
        }
        return { left: +left.toFixed(1), top: +top.toFixed(1), right: +right.toFixed(1), bottom: +bottom.toFixed(1) };
    }
    // --- open loops v1: each room's door sign shows its ONE most important open loop (views keyed by room label) ---
    private loopKeys = new Map<string, string>();
    private loopRepaints = 0; // test hook: a sign repaints only when its words change
    /** shared room areas — overview chips: the first desk of an area carries the area's name and state word, not a number. */
    private areaChips = new Map<string, string>();
    setRoomLoops(views: ReadonlyMap<string, AreaView>, chips = false): void {
        if (this.disposed) return;
        const next = new Map<string, string>(), all = [...this.entities.values()].map(i => i.entity);
        if (chips) for (const room of all) {
            const view = room.kind === 'room' ? views.get((room.label ?? '').toLowerCase()) : undefined; if (!view || room.kind !== 'room') continue;
            const r = roomRect(room), desk = all.find(e => e.kind === 'station' && e.transform.x > r.minX && e.transform.x < r.maxX && e.transform.z > r.minZ && e.transform.z < r.maxZ);
            if (desk) next.set(desk.id, `${view.area} · ${view.word}`);
        }
        if (JSON.stringify([...next]) !== JSON.stringify([...this.areaChips])) { this.areaChips = next; for (const l of this.labels) { this.showLabelText(l); this.labelPos.delete(l); } this.lastView[0] = NaN; this.invalidate(); }
        const shown: Record<string, { state: string; sign: string; grey: boolean }> = {}; // test hook; titles only when the sign itself shows them
        for (const [id, item] of this.entities) {
            if (item.entity.kind !== 'room') continue;
            const sign = item.built.root.userData.roomSign as THREE.Mesh | undefined; if (!sign) continue;
            const name = String(sign.userData.roomName ?? item.entity.label ?? ''), view = views.get(name.toLowerCase());
            const key = view ? viewKey(view) : '';
            if (view) shown[id] = { state: view.state, sign: view.sign, grey: view.grey };
            const root = item.built.root, beacon = root.getObjectByName('loop-beacon') as THREE.Mesh | undefined; // look7
            if (wantsBeacon(view) && !beacon) { const b = buildBeacon(item.entity.width, item.entity.depth); b.visible = this.navigation === 'overview'; root.add(b); this.invalidate(); }
            else if (!wantsBeacon(view) && beacon) { root.remove(beacon); beacon.geometry.dispose(); (beacon.material as THREE.Material).dispose(); this.invalidate(); }
            if (this.loopKeys.get(id) === key && sign.userData.loopKey === key) continue;
            if (repaintSign(sign, paintLoopSign(name, view))) { this.loopKeys.set(id, key); sign.userData.loopKey = key; this.loopRepaints++; this.invalidate(); }
        }
        this.setData('roomBeacons', JSON.stringify([...this.entities].filter(([, i]) => i.built.root.getObjectByName('loop-beacon')).map(([id]) => id))); this.setData('roomLoops', JSON.stringify(shown)); this.setData('loopRepaints', String(this.loopRepaints));
    }
    /** open loops v1: glide to just outside a room's main door, facing its sign. */
    goToRoomDoor(id: string): void {
        const item = this.entities.get(id); if (!item || item.entity.kind !== 'room' || !this.walker) return;
        const sign = item.built.root.userData.roomSign as THREE.Object3D | undefined; if (!sign) return;
        const at = sign.getWorldPosition(new THREE.Vector3()), n = new THREE.Vector3(0, 0, 1).applyQuaternion(sign.getWorldQuaternion(new THREE.Quaternion()));
        const x = at.x + n.x * 6, z = at.z + n.z * 6, yaw = Math.atan2(at.x - x, at.z - z) + Math.PI;
        fadeGlide(this.host, () => { if (this.navigation !== 'walk') this.setNavigation('walk'); this.standAt({ x, z, yaw, pitch: 0.18 }); });
    }
    /** promise:onboarding (6) — test hook: every room's doorway sign, as drawn now (screen rect in canvas CSS px). */
    signRects(): Array<{ room: string; name: string; rect?: { left: number; top: number; right: number; bottom: number } }> {
        const out: Array<{ room: string; name: string; rect?: { left: number; top: number; right: number; bottom: number } }> = [];
        for (const [id, item] of this.entities) {
            if (item.entity.kind !== 'room') continue;
            const signs: THREE.Mesh[] = []; item.built.root.traverse(n => { if (n.userData.part === 'room-sign') signs.push(n as THREE.Mesh); });
            for (const sign of signs) { const [sw, sh] = sign.userData.size as [number, number]; out.push({ room: id, name: String(sign.userData.roomName), rect: sign.visible ? this.screenRect(sign, sw / 2, sh / 2, 0.02) : undefined }); }
        }
        return out;
    }
    /** promise:onboarding (4) — test hook: every topic board's text rows on screen now (glyph box height in CSS px). */
    boardText(): Array<{ id: string; distance: number; rows: Array<{ text: string; title: boolean; px: number }>; rect?: { left: number; top: number; right: number; bottom: number } }> {
        const out: Array<{ id: string; distance: number; rows: Array<{ text: string; title: boolean; px: number }>; rect?: { left: number; top: number; right: number; bottom: number } }> = [];
        const h = this.host.clientHeight, a = new THREE.Vector3(), b = new THREE.Vector3();
        for (const [id, item] of this.entities) {
            let plate: THREE.Mesh | undefined; item.built.root.traverse(n => { if (n.userData.part === 'topic-board') plate = n as THREE.Mesh; });
            if (!plate) continue;
            const p = plate as THREE.Mesh; p.updateWorldMatrix(true, false);
            const rows = (p.userData.rows as Array<{ text: string; title: boolean; top: number; bottom: number }>).map(r => {
                a.set(0, r.top, 0.011).applyMatrix4(p.matrixWorld).project(this.camera); b.set(0, r.bottom, 0.011).applyMatrix4(p.matrixWorld).project(this.camera);
                return { text: r.text, title: r.title, px: +(Math.abs(a.y - b.y) * 0.5 * h).toFixed(1) };
            });
            out.push({ id, distance: +this.camera.position.distanceTo(p.getWorldPosition(a)).toFixed(2), rows, rect: this.screenRect(p, 0.88, 0.5, 0.01) });
        }
        return out;
    }
    /**
     * beauty round 2 — test hook: is the shot's subject on screen? For every room sign ('signs') or board ('boards'): its
     * screen rect (canvas CSS px), whether the rect overlaps the viewport, and whether a big opaque mesh sits between the
     * camera and its centre (occluded). A desk monitor filling the frame makes every board occluded.
     */
    subjectView(kind: 'signs' | 'boards'): Array<{ id: string; rect?: { left: number; top: number; right: number; bottom: number }; onScreen: boolean; occluded: boolean; hit?: string; distance: number }> {
        const w = this.host.clientWidth, h = this.host.clientHeight, out: ReturnType<RoomScene['subjectView']> = [];
        const subjects: Array<{ id: string; mesh: THREE.Mesh; owner: THREE.Object3D; hx: number; hy: number }> = [];
        for (const [id, item] of this.entities) item.built.root.traverse(n => {
            const m = n as THREE.Mesh; if (!m.isMesh || !m.visible) return;
            if (kind === 'signs' && n.userData.part === 'room-sign') { const [sw, sh] = n.userData.size as [number, number]; subjects.push({ id, mesh: m, owner: item.built.root, hx: sw / 2, hy: sh / 2 }); }
            if (kind === 'boards' && (typeof n.userData.note === 'string' || n.userData.part === 'topic-board')) { const g = (m.geometry as THREE.PlaneGeometry).parameters ?? { width: 1.76, height: 1 }; subjects.push({ id, mesh: m, owner: item.built.root, hx: (g.width ?? 1.76) / 2, hy: (g.height ?? 1) / 2 }); }
        });
        const ray = new THREE.Raycaster(), c = new THREE.Vector3(), dir = new THREE.Vector3();
        const shown = (o: THREE.Object3D): boolean => { for (let n: THREE.Object3D | null = o; n; n = n.parent) if (!n.visible) return false; return true; };
        const within = (o: THREE.Object3D, owner: THREE.Object3D): boolean => { for (let n: THREE.Object3D | null = o; n; n = n.parent) if (n === owner) return true; return false; };
        this.worldRoot.updateMatrixWorld(true);
        for (const s of subjects) {
            const rect = this.screenRect(s.mesh, s.hx, s.hy, 0.01);
            const onScreen = !!rect && rect.right > 0 && rect.left < w && rect.bottom > 0 && rect.top < h;
            s.mesh.getWorldPosition(c); dir.copy(c).sub(this.camera.position); const distance = dir.length(); dir.normalize();
            ray.set(this.camera.position, dir); ray.near = 0.05; ray.far = distance - 0.3;
            let occluded = false, hit: string | undefined;
            for (const x of ray.intersectObjects(this.worldRoot.children, true)) {
                const m = x.object as THREE.Mesh; if (!m.isMesh || !shown(m) || m === s.mesh || (kind === 'boards' && within(m, s.owner))) continue;
                const mats = (Array.isArray(m.material) ? m.material : [m.material]) as THREE.Material[];
                if (mats.every(mt => !mt || !mt.visible || (mt.transparent && mt.opacity < 0.5) || mt.blending === THREE.AdditiveBlending)) continue;
                const size = new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3());
                if (Math.max(size.x, size.y, size.z) < 0.5) continue;
                occluded = true; hit = m.name || (m.material as THREE.Material)?.name || m.parent?.name || m.type; break;
            }
            out.push({ id: s.id, rect, onScreen, occluded, hit, distance: +distance.toFixed(2) });
        }
        return out;
    }
    /** Test hook: stand the walker at a pose (walk mode) and draw it at once. */
    /** look2: the world this scene draws (read-only), for code that must stand at a world desk (bell "Go to desk"). */
    currentWorld(): WorldSpec | undefined { return this.world; }
    /** look7: stand in front of a desk that is on another floor than you. On the same floor nothing moves. */
    standNearDesk(id: string): void {
        const world = this.world, desk = world?.entities.find(e => e.id === id && e.kind === 'station'); if (!world || !desk || !this.walker) return;
        const at = this.walker.pose, t = desk.transform; if (this.navigation === 'walk' && floorAt(world, at)?.id === floorAt(world, t)?.id) return; // from the overview: always go there, or the screen never opens
        if (this.navigation !== 'walk') { (this.host.ownerDocument.querySelector('[data-testid="walk-mode"]') as HTMLElement | null)?.click(); if ((this.navigation as string) !== 'walk') this.setNavigation('walk'); } // as goFloor
        this.standAt({ ...at, x: t.x + Math.sin(t.rotation) * 1.3, z: t.z + Math.cos(t.rotation) * 1.3, yaw: t.rotation, pitch: -0.1 }); this.floorChanged();
    }
    standAt(pose: PlayerPose): void {
        if (!this.walker) return;
        this.walker.pose = { ...pose }; this.smoother.snap(this.walker.pose);
        this.camera.position.set(pose.x, this.walker.eye ?? 1.75, pose.z); this.camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
        this.invalidate();
    }
    /** sky:render — skyline theme on/off: dusk lights, far haze, bloom + environment. */
    private applySkyline(on: boolean): void {
        if (on && !this.skyFx && this.renderer) {
            this.skyFx = new SkylineFx(this.renderer, this.scene, this.camera);
            this.renderer.toneMappingExposure = LIGHT_RIG.skyline.exposure;
            this.syncResolution(); // autores: canvas back to full ratio, the chain takes the step
        } else if (!on && this.skyFx) { this.skyFx.dispose(); this.skyFx = undefined; this.renderer.toneMappingExposure = LIGHT_RIG.exposure; this.syncResolution(); }
        // beauty:foundation — the one light rig (world-look LIGHT_RIG): every non-kit world gets the same probe, key, fill and exposure.
        if (!on) this.useLookEnvironment();
        const L = LIGHT_RIG;
        if (on && this.lights) {
            this.lights.hemi.color.setHex(L.skyline.hemiSky); this.lights.hemi.groundColor.setHex(L.skyline.hemiGround); this.lights.hemi.intensity = L.skyline.hemi;
            this.lights.sun.color.setHex(L.skyline.key); this.lights.sun.intensity = L.skyline.keyIntensity;
            this.lights.accent.color.setHex(L.skyline.fill); this.lights.accent.intensity = L.skyline.fillIntensity; this.lights.accent.position.y = 3.4;
        } else if (this.lights && this.lights.hemi.intensity !== L.hemi.intensity) { this.lights.hemi.intensity = L.hemi.intensity; this.lights.hemi.groundColor.setHex(L.hemi.ground); this.lights.sun.intensity = L.key.intensity; this.lights.accent.intensity = L.fill.intensity; this.lights.accent.position.y = 4; }
    }
    /** beauty:foundation — a neutral room probe so PBR look materials (brass, glass, oak) reflect in every world. */
    private useLookEnvironment(): void {
        if (!this.renderer) return;
        if (!this.lookEnv) { const pmrem = new THREE.PMREMGenerator(this.renderer), room = new RoomEnvironment(); this.lookEnv = pmrem.fromScene(room, 0.04).texture; room.dispose(); pmrem.dispose(); }
        this.scene.environment = this.lookEnv; (this.scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity = LIGHT_RIG.env;
    }
    private applyTheme(jungle: boolean): void {
        const colors = shellColors(jungle);
        if (!(this.scene.background instanceof THREE.Color)) this.scene.background = new THREE.Color(colors.background); // promise:onboarding (neutral gradient)
        (this.scene.background as THREE.Color).set(colors.background); (this.scene.fog as THREE.Fog).color.set(colors.background);
        if (this.lights) { this.lights.hemi.color.setHex(colors.hemiSky); this.lights.sun.color.setHex(colors.sun); this.lights.accent.color.setHex(colors.accent); }
    }
    /** world-ui (1, 3) — kit view: the kit's clamped bloom + exposure; in the overview the baked ceiling/roof is cut away (dollhouse). */
    private applyKitView(): void {
        if (!this.renderer || !this.world) return;
        const kit = activeKit(this.world), shell = kit ? this.loadedShell(kit) : undefined, overview = this.navigation !== 'walk' && !this.solidView;
        this.renderer.localClippingEnabled = !!shell || !!this.moduleLoader?.used;
        { const pid = worldPackId(this.world), pk = pid ? this.packs.get(pid) : undefined; /* World Director: overview = dollhouse cut under the ceiling */
            if (pk) { this.renderer.localClippingEnabled = true; const c = pk.root.userData.packCut as THREE.Plane; c.constant = overview ? (pk.root.userData.packCeiling as number) - 0.3 : 1e4; } }
        if (this.moduleLoader) { this.moduleLoader.cut.constant = overview ? KIT_CUT : 1e4; this.moduleLoader.wallCut.constant = overview ? KIT_WALL_CUT : 1e4; } // room modules: the same dollhouse cut
        const cut = shell?.root.userData.cutPlane as THREE.Plane | undefined;
        if (cut) { const c = overview ? KIT_CUT : 1e4; if (cut.constant !== c) { cut.constant = c; this.renderer.shadowMap.needsUpdate = true; } }
        const wallCut = shell?.root.userData.wallCutPlane as THREE.Plane | undefined; // world-ui r4 fix 1: dollhouse walls
        const pendantCut = shell?.root.userData.pendantCutPlane as THREE.Plane | undefined; // world-ui r4 fix 1: no floating pendant shades
        if (pendantCut) pendantCut.constant = overview ? -1 : 1e4;
        if (wallCut) { const c = overview ? KIT_WALL_CUT : 1e4; if (wallCut.constant !== c) { wallCut.constant = c; this.renderer.shadowMap.needsUpdate = true; } }
        this.shellRoot?.getObjectByName('omo-skyline-upper')?.traverse(n => { n.visible = !overview; }); // promise:onboarding (5): no floating pendant bars (black lines) from above
        shell?.root.userData.setOverview?.(overview); // world-ui r4/5: city backdrop below the floor only, highlights compressed
        if (this.skyFx) {
            const hl = kit?.hall && shell ? shell.root.userData.hallLook as HallLook | undefined : undefined; // style pass (Kaviru): a per-bake look.json (absent = look2)
            this.skyFx.setBloom(hl?.bloom && !overview ? hl.bloom : kit ? (overview ? kit.render.overviewBloom : kit.render.bloom) : { strength: 0.3, radius: 0.4, threshold: 1.8 });
            this.renderer.toneMappingExposure = hl?.exposure ?? (kit && shell ? kit.render.exposure : LIGHT_RIG.skyline.exposure);
            this.renderer.toneMapping = hl?.tone === 'aces' ? THREE.ACESFilmicToneMapping : hl?.tone === 'neutral' ? THREE.NeutralToneMapping : kit && shell ? (kit.hall ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping) : LIGHT_RIG.toneMapping;
            this.skyFx.setGrade(this.quality().tier === 'low' ? undefined : hl?.grade);
            // look3 (Intel Mac): a look keeps the SAME fog type as C (linear THREE.Fog). Swapping in FogExp2 changed every
            // material's shader program, so the first switch recompiled the whole hall (one 2-3 s frame). The look's
            // exp2 density maps to a linear ramp with the same haze at ~25 m and ~60 m; C's own fog is restored on leave.
            const fog = this.scene.fog as THREE.Fog;
            if (hl?.fog && !overview) { this.plainFog ??= { color: fog.color.getHex(), near: fog.near, far: fog.far }; const f = linearFogFor(hl.fog.density); fog.color.set(hl.fog.color); fog.near = f.near; fog.far = f.far; this.lookFog = true; }
            else if (this.plainFog && this.lookFog) { fog.color.setHex(this.plainFog.color); fog.near = this.plainFog.near; fog.far = this.plainFog.far; this.plainFog = undefined; this.lookFog = false; }
            this.renderer.domElement.dataset.hallLook = hl?.id ?? ''; // look-dev: the hall grades with AgX (soft highlight roll-off on the light strips)
            this.skyFx.setBloomEnabled(!(kit?.hall && shell) || this.quality().bloom); // look-dev: the low tier drops the bloom pass
            this.skyFx.setAO(!(kit && shell) || (!!kit?.hall && this.quality().tier === 'high' && hl?.ao !== false)); // beauty r3 (1): screen-space AO for runtime worlds; the baked kit has its own AO. look-dev: the hall's instanced desks have no lightmap, so the high tier adds GTAO contact shadows
            this.renderer.domElement.dataset.ao = this.skyFx.aoOn ? 'gtao' : 'baked';
        }
        { const hallOn = !!(kit?.hall && shell); // look-dev: tier pixel cap + calm camera only inside the hall
            if (hallOn !== this.hallActive) { this.hallActive = hallOn; this.applyScale(this.scaleStep); this.smoother.setTimes(hallOn ? CALM_SMOOTHING : undefined); if (this.navigation === 'walk') { this.camera.fov = hallOn ? CALM_FOV : 65; this.camera.updateProjectionMatrix(); } }
            this.renderer.domElement.dataset.quality = hallOn ? this.quality().tier : ''; }
        this.syncGlass(); // glass: tint follows the look on screen
        this.invalidate();
    }
    /** look-dev — the session's quality tier (GPU-picked, `omo.quality` overrides). */
    private quality(): QualitySettings { return qualityTier(this.renderer?.getContext()); }
    private hallActive = false; // look-dev
    private plainFog?: { color: number; near: number; far: number }; // style pass / look3: C's fog, put back when a look leaves
    private lookFog = false;
    /** sky:merge M1 — the loaded baked shell of `kit`, or undefined while it loads / when its assets are missing (starts the load once). */
    // --- look3 (Kaviru): Settings > World look. The bright hall has three bakes (C default = look2, A, B), each its own
    // shell under the key `office-hall#A`; C keeps the plain kit id. A switch keeps the current look on screen until the
    // new one has loaded (no procedural flash), then swaps. Loaded looks stay cached on the high tier (switching back is
    // one frame); on medium/low the replaced look is freed. The low tier always draws C (the lighter default).
    private worldLook: WorldLookId = readWorldLook();
    private hallShownKey?: string;
    private shellId(kit: StyleKit): string { const l = this.effectiveLook(); return kit.hall && l !== 'C' ? `${kit.id}#${l}` : kit.id; }
    /** The look the hall really uses: the person's pick, except C on the low tier and C when that look failed to load. */
    private effectiveLook(): WorldLookId { if (this.renderer && this.quality().tier === 'low') return 'C'; return this.kitMissing.has(`office-hall#${this.worldLook}`) ? 'C' : this.worldLook; }
    /** The hall shell on screen: the wanted look when loaded, else the one already shown (never a procedural flash mid-switch). */
    private loadedShell(kit: StyleKit): { root: THREE.Group; env: THREE.Texture } | undefined {
        return this.kitShells.get(this.shellId(kit)) ?? (kit.hall && this.hallShownKey ? this.kitShells.get(this.hallShownKey) : undefined);
    }
    /** glass (Kaviru option 3) — floating UI (⌘K, menus, top bar, toasts, switchers) is frosted glass tinted by the World look
     *  on screen; solid on the low tier, without backdrop-filter, or with reduced transparency. Code surfaces never change. */
    private syncGlass(): void {
        if (!this.renderer || this.disposed) return;
        const shown = this.hallActive ? ((this.hallShownKey?.split('#')[1] ?? 'C') as WorldLookId) : 'C';
        const plan = glassPlan({ look: shown, tier: this.quality().tier, backdrop: backdropSupported(), reducedTransparency: prefersReducedTransparency() });
        if (applyGlassUi(plan)) this.setData('glassUi', `${plan.mode}:${plan.look}`);
    }
    /** look3 — pick the hall's world look (C default / A warm painterly / B realistic). Instant: no reload, no download. */
    setWorldLook(id: WorldLookId): void {
        if (id === this.worldLook) return;
        this.worldLook = id; this.setData('worldLookWanted', id);
        if (this.world && !this.disposed) this.applyWorld(this.world);
    }
    /** look7: false when the world on screen is not the bright hall (looks A/B/C only restyle that hall). */
    worldLookApplies(): boolean { return this.hallActive; }
    getWorldLook(): { wanted: WorldLookId; shown: WorldLookId; light: boolean; failed: boolean } {
        const shown = (this.hallShownKey?.split('#')[1] ?? 'C') as WorldLookId; // review nit 3: what is drawn, not what is loading
        return { wanted: this.worldLook, shown, light: !!this.renderer && this.quality().tier === 'low', failed: this.kitMissing.has(`office-hall#${this.worldLook}`) };
    }
    /** look3 — upload a loaded look's textures to the GPU one per frame (initTexture), so its first drawn frame does not
     *  upload them all at once. No shader work here: the looks share C's programs (same fog type, same material features). */
    private async uploadHallTextures(root: THREE.Object3D): Promise<void> {
        const r = this.renderer; if (!r) return;
        const t0 = performance.now(), tex = new Set<THREE.Texture>();
        root.traverse(n => { const m = (n as THREE.Mesh).material; if (!m) return; for (const x of (Array.isArray(m) ? m : [m]) as unknown as Array<Record<string, unknown>>) for (const v of Object.values(x)) if (v && (v as THREE.Texture).isTexture && !(v as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture) tex.add(v as THREE.Texture); });
        for (const t of tex) { if (this.disposed) return; r.initTexture(t); await new Promise(res => requestAnimationFrame(res)); }
        this.setData('worldLookUploadMs', String(Math.round(performance.now() - t0)));
    }
    /** look3 — free a hall look that is no longer shown: its own clones of every material and texture (the hall tags its
     *  materials lookShared, which disposeTree skips on purpose, so this goes through them here), geometry, instances, probe. */
    private dropLook(key: string): void {
        const o = this.kitShells.get(key); if (!o || key === this.hallShownKey) return;
        this.kitShells.delete(key); this.kitLoaders.delete(key);
        queueMicrotask(() => { if (o.root.parent && o.root !== this.shellRoot) o.root.parent.remove(o.root); if (o.root === this.shellRoot) return; freeHallLook(o.root); freeHallEnv(o.env); this.setData('gpuTextures', String(this.renderer?.info.memory.textures ?? '')); /* test hook */ });
    }
    private kitShell(kit: StyleKit): { root: THREE.Group; env: THREE.Texture } | undefined {
        const id = this.shellId(kit);
        const ready = this.kitShells.get(id);
        if (ready && kit.hall && this.hallShownKey !== id) { // look3: the new look is in — free the old one off the high tier
            const old = this.hallShownKey; this.hallShownKey = id; this.setData('worldLook', this.effectiveLook()); this.syncGlass(); this.setData('gpuTextures', String(this.renderer?.info.memory.textures ?? ''));
            // medium/low: keep only the look on screen (the old one, and any look that arrived after the pick moved on — review nit 2)
            if (old !== undefined && this.quality().tier !== 'high') for (const k of [...this.kitShells.keys()]) if (k !== id && (k === kit.id || k.startsWith(`${kit.id}#`))) this.dropLook(k);
        }
        if (ready) return ready;
        if (this.kitMissing.has(id) || !this.renderer) return kit.hall ? this.loadedShell(kit) : ready;
        if (!this.kitLoaders.has(id)) {
            const loader = new SkylineKitLoader(this.renderer, kit);
            this.kitLoaders.set(id, loader);
            const look = id === kit.id ? 'C' : this.effectiveLook();
            const load = kit.hall ? new HallKitLoader(this.renderer, kit, '', look).shell() : kit.officeScales ? new OfficeKitLoader(this.renderer, kit).shell() : loader.shell(); /* look-dev: the PBR hall */ // office-next: Office-format bake (JPG lightmaps), same shell contract
            // look3 (Intel Mac): on a switch, upload the new look's textures one per frame while the old look still draws.
            load.then(async loaded => { if (kit.hall && this.hallShownKey && id !== this.hallShownKey) await this.uploadHallTextures(loaded.root).catch(() => undefined); return loaded; }).then(loaded => {
                if (this.disposed) { if (kit.hall) { freeHallLook(loaded.root); freeHallEnv(loaded.env); } return; } // review nit 5
                this.kitShells.set(id, { root: loaded.root, env: loaded.env }); // look3: keyed per look
                this.renderer.domElement.dataset.styleKitTriangles = String(loaded.triangles); this.renderer.domElement.dataset.styleKitMs = String(loaded.ms); if ('instances' in loaded) this.renderer.domElement.dataset.hallInstances = String((loaded as { instances: number }).instances); /* look-dev */
                if (this.world && activeKit(this.world)?.id === kit.id) this.applyWorld(this.world);
            }, error => {
                // No kits/ installed (or a broken file): keep the procedural skyline for this session.
                // look3: a missing A/B look only marks that look; the hall then falls back to C.
                this.kitMissing.add(id); this.kitLoaders.delete(id);
                if (id !== kit.id) { console.warn(`[omo] world look ${id} not loaded, using the default look:`, error instanceof Error ? error.message : error); if (!this.disposed && this.world) this.applyWorld(this.world); return; }
                console.warn(`[omo] style kit ${kit.id} not loaded, using the procedural shell:`, error instanceof Error ? error.message : error);
                if (!this.disposed && this.world && activeKit(this.world)?.id === kit.id) this.renderer.domElement.dataset.styleKit = 'missing';
            });
        }
        return kit.hall ? this.loadedShell(kit) : undefined; // look3: keep the shown look while the next one loads
    }
    /** World Director — the loaded pack `id`, or undefined while it loads / when its files are missing (starts the load once). */
    private packShell(id: string): LoadedPack | undefined {
        const ready = this.packs.get(id);
        if (ready || this.packMissing.has(id) || !this.renderer) return ready;
        if (!this.packLoaders.has(id)) {
            const loader = new DirectorPackLoader(this.renderer, id);
            this.packLoaders.set(id, loader);
            loader.pack().then(loaded => {
                if (this.disposed) return;
                this.packs.set(id, loaded);
                const c = this.renderer.domElement; c.dataset.worldPackTriangles = String(loaded.triangles); c.dataset.worldPackCutouts = String(loaded.cutouts); c.dataset.worldPackMs = String(loaded.ms);
                if (this.world && worldPackId(this.world) === id) this.applyWorld(this.world);
            }, error => {
                this.packMissing.add(id); this.packLoaders.delete(id);
                console.warn(`[omo] world pack ${id} not loaded, using the procedural shell:`, error instanceof Error ? error.message : error);
                if (!this.disposed && this.world && worldPackId(this.world) === id) this.renderer.domElement.dataset.worldPack = 'missing';
            });
        }
        return undefined;
    }
    /** beauty:foundation — the CC0 prop loader (the skyline kit's catalogue), shared by all worlds; undefined without kits/. */
    private propsLoader(): SkylineKitLoader | undefined {
        if (!this.renderer) return undefined;
        const kit = styleKit('skyline-penthouse'); if (!kit || this.kitMissing.has(kit.id)) return undefined;
        return this.propLoader ??= this.kitLoaders.get(kit.id) ?? new SkylineKitLoader(this.renderer, kit);
    }
    /** sky:merge M1 — a station on a kit desk anchor (the baked desk + monitor body are in the shell). */
    /** look7 K127: only a desk at a built-in seat is drawn as a screen; anywhere else it brings its own table. */
    private onModuleDesk(entity: WorldEntity): boolean {
        const floor = entity.kind === 'station' && this.world ? floorAt(this.world, entity.transform) : undefined;
        return !!floor && roomModule(floor) === 'studio' && onModuleSeat(floor, 'studio', entity.transform);
    }
    private onKitAnchor(kit: StyleKit, entity: WorldEntity): boolean {
        return entity.kind === 'station' && kitDeskIndex(kit, entity.transform) >= 0;
    }
    private buildEntity(entity: WorldEntity, jungle: boolean, standing: boolean, deskKit?: StyleKit, worldKit?: StyleKit, boardLines?: readonly string[]): BuiltEntity {
        switch (entity.kind) {
            case 'station': {
                let surface = this.terminalSurfaces.get(entity.id);
                if (!surface) { surface = this.terminalSurface(); this.terminalSurfaces.set(entity.id, surface); }
                const card = { name: (entity.label ?? entity.station.name).slice(0, 26), tabs: entity.station.tabs.map(t => t.name).join(' · ').slice(0, 40), start: (entity.station.tabs[0]?.name ?? 'Shell').slice(0, 24) }; /* world-ui (g) */ const renamed = !!surface.card && (surface.card.name !== card.name || surface.card.tabs !== card.tabs || surface.card.start !== card.start);
                if (surface.card?.name !== card.name || surface.card?.tabs !== card.tabs || surface.card?.start !== card.start) { surface.card = card; surface.layout = undefined; }
                const floor = this.world ? floorAt(this.world, entity.transform) : undefined; // HQ floors: a studio desk is the baked bench seat; draw only its live screen
                const moduleDesk = floor && this.onModuleDesk(entity) ? { deskScreen: { y: 1.1, z: -0.236, width: 0.69, height: 0.4 } } : undefined;
                const built = deskKit ? buildKitStation(entity, deskKit, surface.texture) : moduleDesk ? buildKitStation(entity, moduleDesk, surface.texture) : buildStation(entity, jungle, surface.texture); // sky:merge M1
                // world-ui r4/3: a renamed desk (the starter world replacing the default one) repaints its card at once: one name, from the world model.
                if (renamed) surface.frame = undefined;
                if (!surface.frame) { this.terminalFrames[entity.id] ??= { lines: [] }; queueMicrotask(() => { if (!this.disposed && this.terminalSurfaces.get(entity.id) === surface) this.setTerminalFrame(this.terminalFrames[entity.id] ?? { lines: [] }, entity.id as TerminalWorkstation); }); }
                return built;
            }
            case 'web-wall': return buildWebWall(entity, this.webTexture!, standing);
            case 'review-screen': return buildReviewScreen(entity, this.codeSurface!.texture, standing);
            case 'mirror': return buildMirror(entity, entity.id === 'mirror' ? this.mirrorTexture! : this.linkedSurface(entity.id).texture, standing);
            case 'monitor-wall': return buildMonitorWall(entity, this.linkedSurface(entity.id).texture, standing);
            case 'decor': {
                if (worldKit && worldKit.groups.some(g => g.id === entity.kitGroup) && kitGroupOf(entity)) { const root = rootFor(entity); root.userData.kitGroup = entity.kitGroup; return { root }; } // arrange-kit-furniture: the kit shell draws (and moves) it; without the kit assets it is drawn as its decor kind
                const built = buildDecorEntity(entity, jungle, boardLines);
                // beauty:foundation — in EVERY world a decor kind is drawn with real CC0 kit furniture once it loads (the
                // look-material stand-in shows meanwhile). sky:merge M1 — a kit world's own catalogue choice still wins.
                const kitChoice = worldKit && !/^(note|sign)-/.test(entity.id) ? decorPropFor(worldKit, entity)?.id : undefined;
                const plan = decorKitPlan(entity.decor, entity.id, entity.prop ?? kitChoice), loader = plan && this.propsLoader();
                built.root.userData.kitPlan = plan?.map(p => p.id);
                if (plan && loader) Promise.all(plan.map(p => loader.prop(p.id))).then(models => {
                    if (this.disposed || this.entities.get(entity.id)?.built !== built) return;
                    const target = built.root.getObjectByName('omo-decor-look') ?? built.root;
                    fitKitDecor(target, plan, models);
                    built.root.traverse(n => { n.userData.entity = entity.id; });
                    built.root.userData.prop = plan[0].id; refreezeNode(built.root); this.renderer.shadowMap.needsUpdate = true; this.invalidate();
                }, () => undefined);
                return built;
            }
            case 'room': {
                const built = buildRoom(entity, jungle); setRoomCutaway(built.root, this.navigation !== 'walk', false); // w3:render — real rooms (world-scene-rooms.ts)
                // room modules — a room naming a known module shows the baked module; the code-built room is the loading fallback.
                const moduleId = roomModule(entity);
                if (isKnownModule(moduleId) && this.renderer) {
                    const ml = this.moduleLoader ??= new ModuleRoomLoader(this.renderer);
                    built.root.userData.moduleWanted = moduleId; queueMicrotask(() => this.publishModules());
                    ml.room(moduleId).then(({ root }) => {
                        if (this.disposed || this.entities.get(entity.id)?.built !== built) return;
                        const sign = built.root.userData.roomSign as THREE.Object3D | undefined;
                        for (const c of [...built.root.children]) if (c !== sign) c.visible = false; // the code-built shell stays as the fallback only
                        root.traverse(n => { n.userData.entity = entity.id; });
                        if (entity.floor) root.traverse(n => { if (n.userData.part === 'module-ext') n.visible = false; }); // HQ floors: never seen from outside; its back face would cover the glass
                        built.root.add(root); fitLargeFloor(built.root, root, entity); /* space:rooms C */ built.root.userData.moduleReady = moduleId; this.publishModules();
                        refreezeNode(built.root); this.applyKitView(); this.renderer.shadowMap.needsUpdate = true; this.invalidate();
                    }, error => { this.moduleErrors.push(`${moduleId}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200)); this.publishModules(); console.warn(`[omo] room module ${moduleId} not loaded, using the built room:`, error instanceof Error ? error.message : error); });
                    return built;
                }
                // beauty r2 (5): every room is set-dressed from the CC0 kit by its deterministic preset (async, like decor).
                const loader = this.propsLoader(), dressing = this.world ? roomDressing(entity, this.world) : undefined;
                built.root.userData.dressPreset = dressing?.preset; built.root.userData.dressPlanned = dressing?.pieces.length ?? 0;
                if (loader && dressing?.pieces.length) {
                    const alive = (): boolean => !this.disposed && this.entities.get(entity.id)?.built === built;
                    dressRoom(built.root, dressing, loader, jungle, alive).then(n => {
                        if (!alive()) return;
                        built.root.userData.dressProps = n;
                        const cut = this.navigation !== 'walk';
                        built.root.traverse(o => { if (o.userData.part === 'wall-art') o.visible = !cut; });
                        refreezeNode(built.root); this.renderer.shadowMap.needsUpdate = true; this.invalidate();
                    }, () => undefined);
                }
                return built;
            }
            // foundation:v3 — a catalogue prop is drawn as a decor fallback (plant look) until the runtime loads catalogue models (milestone 3).
            case 'prop': { const built = buildDecorEntity(propAsDecor(entity), jungle); built.root.position.y = entity.y ?? 0; built.root.userData.asset = entity.asset; return built; }
        }
    }
    private linkedSurface(id: string): ScreenSurface {
        let surface = this.linkedSurfaces.get(id);
        if (!surface) { surface = this.terminalSurface(); this.linkedSurfaces.set(id, surface); }
        return surface;
    }
    private removeEntity(id: string, item: SceneEntity): void {
        this.worldRoot.remove(item.built.root); disposeTree(item.built.root);
        item.label?.remove(); this.labelPos.delete(item.label!);
        this.screens.delete(id); this.lamps.delete(id); this.deskLabels.delete(id); this.entities.delete(id);
        if (item.entity.kind === 'station') {
            this.disposeSurface(this.terminalSurfaces.get(id)); this.terminalSurfaces.delete(id); this.terminalSources?.delete(id);
            if (id !== 'terminal' && id !== 'terminal-2') delete this.terminalFrames[id];
            if (this.terminalSelection?.station === id) this.terminalSelection = undefined;
        }
        if (this.linkedSurfaces.has(id)) { this.disposeSurface(this.linkedSurfaces.get(id)); this.linkedSurfaces.delete(id); }
    }
    /** What a click on an entity selects: web walls drive the one web runtime, review screens the code review. */
    private selectId(id: string): Workstation {
        const kind = this.entities.get(id)?.entity.kind;
        return (kind === 'web-wall' ? 'web' : kind === 'review-screen' ? 'code' : id) as Workstation;
    }
    private labelText(item: SceneEntity): { text: string; aria: string } {
        const { entity } = item, stations = this.stationNumbers.size;
        const legacy = LEGACY_LABELS[entity.id];
        const defaultTitle = legacy?.text.replace(/^\d+\s+/, '').replace(/ ↗$/, '');
        if (legacy && stations <= 2 && (entity.label === undefined || entity.label === defaultTitle)) return legacy;
        const title = entityTitle(entity, this.world).slice(0, 40), n = this.stationNumbers.get(entity.id);
        const text = n ? `${String(n).padStart(2, '0')}  ${title} ↗` : `${title} ↗`;
        const aria = entity.kind === 'station' ? `Open ${title} terminal` : entity.kind === 'web-wall' ? `Use ${title}` : entity.kind === 'review-screen' ? 'Review project changes' : `Use ${title}`;
        return { text, aria };
    }
    private syncLabel(item: SceneEntity): void {
        if (item.entity.kind === 'decor' || item.entity.kind === 'room') { item.label?.remove(); item.label = undefined; return; } // w3:render — rooms are places, not workstations
        const id = item.entity.id;
        if (!item.label) {
            const label = document.createElement('button'); label.className = 'omo-scene-label'; label.dataset.workstation = id;
            label.addEventListener('click', () => this.labelClicked(id));
            this.host.appendChild(label); item.label = label;
        }
        const { text, aria } = this.labelText(item);
        if (item.label.dataset.baseText !== text) { item.label.dataset.baseText = text; this.labelSize.delete(item.label); } // t3:polish2: re-measure
        this.showLabelText(item.label);
        item.label.setAttribute('aria-label', aria);
        if (item.entity.kind === 'station') this.deskLabels.set(id, item.label);
    }
    /** w3:look — open-world overview shows short chips ("03"); walking and classic rooms show the full title. */
    private chipLabels(): boolean { return this.navigation === 'overview' && !!this.world?.shell.open; }
    private showLabelText(label: HTMLButtonElement): void {
        const base = label.dataset.baseText ?? '', chip = this.chipLabels(), text = chip ? this.areaChips.get(label.dataset.workstation ?? '') ?? chipText(base) : base;
        if (label.textContent !== text) { label.textContent = text; this.labelSize.delete(label); }
        label.classList.toggle('is-chip', chip);
        if (chip) label.title = base.replace(/\s*↗$/, ''); else label.removeAttribute('title');
    }
    private labelClicked(id: string): void {
        const item = this.entities.get(id); if (!item) return;
        const screen = item.built.screen, kind = item.entity.kind;
        const far = (): boolean => this.navigation === 'walk' && !!screen && this.camera.position.distanceTo(screen.getWorldPosition(new THREE.Vector3())) > 3.2;
        if (kind === 'station') {
            // r3 quit reason 3 (persona D): select the desk FIRST, then attach (or type on it). Before, focusTerminal ran
            // before the desk was chosen, so the click started the shell but the keys went nowhere. A far desk opens too.
            this.options.onSelect(id as Workstation);
            if (this.navigation === 'walk' && this.walker && !this.walker.attachRequest?.()) { if (far()) { this.options.onMessage('Walk closer to the terminal monitor.'); return; } this.walker.focusTerminal(); }
            return;
        }
        if (kind === 'web-wall') { if (far()) { this.options.onMessage('Walk closer to the web wall.'); return; } this.options.onSelect('web'); this.walker?.focusTerminal(); return; }
        if (kind === 'review-screen') { if (far()) { this.options.onMessage('Walk closer to the code screen.'); return; } this.releaseTyping(); this.options.onSelect('code'); return; }
        this.options.onSelect(id as Workstation);
    }
    /** Station lamp colour from its frame status. */
    private paintLamp(station: string): void {
        const lamp = this.lamps.get(station), frame = this.terminalFrames[station]; if (!lamp || !frame) return;
        const color = /interrupted|exited|error/i.test(frame.status ?? '') ? 0xd26464 : frame.unreadBells ? 0xff9e4a : /process active|working/i.test(frame.status ?? '') ? 0xe8bd60 : /live|running|idle/i.test(frame.status ?? '') ? 0x87cdb4 : 0x6d7c86;
        const material = lamp.material as THREE.MeshStandardMaterial;
        if (material.color.getHex() !== color || material.emissive.getHex() !== color) { material.color.setHex(color); material.emissive.setHex(color); this.invalidate(); }
    }
    /** Monitor frames for every station, keyed by station id (runtime lane hook). */
    setStationFrames(frames: Record<string, MonitorFrame>): void {
        for (const [id, frame] of Object.entries(frames)) if (frame) this.setTerminalFrame(frame, id as TerminalWorkstation);
    }
    /** Frames for linked monitor walls / mirrors, keyed by entity id: each shows its linked station's frame (runtime lane hook). */
    setLinkedFrames(frames: Record<string, MonitorFrame>): void {
        this.linkedFrames = new Map(Object.entries(frames).filter(([, f]) => !!f));
        this.paintLinked();
    }
    private paintLinked(): void {
        if (!this.renderer) return;
        let changed = false;
        for (const [id, surface] of this.linkedSurfaces) {
            const item = this.entities.get(id); if (!item) continue;
            const link = item.entity.kind === 'monitor-wall' || item.entity.kind === 'mirror' ? item.entity.link : undefined;
            const input = this.linkedFrames.get(id);
            const linkName = link ? entityTitle(this.world.entities.find(e => e.id === link) ?? item.entity, this.world) : undefined;
            surface.hint = link ? `Linked to ${linkName}. Waiting for its screen.` : 'Link this wall to a desk in build mode.';
            const source = input ?? `${surface.hint}\u0000${linkName ?? ''}`;
            if (surface.linkSource === source) continue;
            if (this.farScreen(id, surface)) { surface.parked = true; continue; } // w3:render — far: keep the last frame (linkSource not updated, so it repaints when near)
            surface.parked = false;
            surface.linkSource = source;
            const frame: MonitorFrame = input ? monitorWindow(input) : { lines: [], title: link ? `LINKED · ${String(linkName).toUpperCase()}` : 'MONITOR WALL', status: link ? 'No frame yet' : 'Not linked' };
            surface.frame = frame; surface.selection = '';
            if (this.paintTerminal(surface, frame, [])) changed = true;
        }
        if (changed) this.invalidate();
        this.publishParked(); // w3:render
        this.setData('linkedFrames', JSON.stringify(Object.fromEntries([...this.linkedSurfaces].map(([id, s]) => [id, s.frame?.lines.length ?? 0]))));
    }
    /** The entity under a client (CSS pixel) point: the frontmost hit, any kind (build lane hook). */
    entityAt(clientX: number, clientY: number): string | undefined {
        if (!this.renderer) return undefined;
        const rect = this.renderer.domElement.getBoundingClientRect(); if (!rect.width || !rect.height) return undefined;
        const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((clientX-rect.left)/rect.width*2-1, -(clientY-rect.top)/rect.height*2+1), this.camera);
        // The frontmost hit decides: a wall or the floor in front of an entity hides it.
        const hit = ray.intersectObjects(this.shellRoot ? [this.shellRoot, ...this.roots] : this.roots, true)[0];
        let node: THREE.Object3D | null = hit?.object ?? null;
        while (node && node.userData.entity === undefined) node = node.parent;
        return node ? node.userData.entity as string : undefined;
    }
    setCodeReview(frame:CodeReviewFrame):void {
        const surface=this.codeSurface;if(!surface)return;
        frame=codeReviewPreview(frame);
        const ctx=surface.canvas.getContext('2d')!;ctx.fillStyle='#101c27';ctx.fillRect(0,0,1024,576);ctx.font='bold 22px monospace';ctx.fillStyle='#b9e3d5';ctx.fillText(frame.title.slice(0,75),24,32);ctx.font='17px monospace';
        frame.lines.forEach((line,i)=>{ctx.fillStyle=line.startsWith('+')?'#91e4ac':line.startsWith('-')?'#f1a49c':'#d7e3df';ctx.fillText(line,24,70+i*21,976);});ctx.fillStyle='#8ea5aa';ctx.font='14px monospace';ctx.fillText(frame.status.slice(0,110),24,564,976);surface.texture.needsUpdate=true;this.invalidate();
        this.renderer.domElement.dataset.codeReviewText=frame.lines.join('\n');
        this.renderer.domElement.dataset.codeReviewStatus=frame.status;
    }
    private mirrorKey = '';
    setMirrorFrame(frame: MonitorFrame | undefined): void {
        this.mirrorFrame = frame ?? { lines: [], title: 'LINKED MONITOR', status: 'No mirror attached.' };
        if (!this.mirrorSurface || !this.mirrorTexture) return;
        const key = `${this.mirrorFrame.title}\u0000${this.mirrorFrame.status}\u0000${this.mirrorFrame.lines.slice(-22).join('\n')}`;
        if (key === this.mirrorKey) return;
        this.mirrorKey = key;
        const c = this.mirrorSurface.getContext('2d')!; c.fillStyle = '#091119'; c.fillRect(0, 0, 1024, 576);
        c.fillStyle = '#87cdb4'; c.font = '17px monospace'; c.fillText((this.mirrorFrame.title ?? 'LINKED MONITOR').slice(0, 52), 24, 29);
        c.fillStyle = '#283e48'; c.fillRect(20, 42, 984, 1); c.font = '20px monospace';
        const lines = this.mirrorFrame.lines.slice(-22);
        lines.forEach((line, i) => { c.fillStyle = line.includes('$') ? '#b8e6ca' : '#e0e8eb'; c.fillText(line.slice(0, 80), 24, 70 + i * 22); });
        if (!lines.length) { c.fillStyle = '#c7ded4'; c.fillText((this.mirrorFrame.status ?? 'Link this monitor to a desk.').slice(0, 80), 24, 105); }
        this.mirrorTexture.needsUpdate = true;
        if (this.renderer) { this.renderer.domElement.dataset.mirrorText = this.mirrorFrame.lines.join('\\n'); this.invalidate(); }
    }
    setWebPlaceholder(message: string): void {
        this.webEpoch++;
        if (!this.webSurface || !this.webTexture) return;
        const c = this.webSurface.getContext('2d')!;
        c.fillStyle = '#091119'; c.fillRect(0, 0, this.webSurface.width, this.webSurface.height);
        c.fillStyle = '#87cdb4'; c.font = '30px monospace'; c.fillText('OMO / WEB WALL', 40, 75);
        c.fillStyle = '#c7ded4'; c.font = '24px monospace'; c.fillText(message.slice(0, 62), 40, 140);
        this.webTexture.needsUpdate = true; this.invalidate();
    }
    setWebFrame(frame: WebSurfaceFrame): void {
        const epoch = ++this.webEpoch;
        this.webSize = { width: frame.surface.width, height: frame.surface.height };
        const image = new Image();
        image.onload = () => {
            if (this.disposed || epoch !== this.webEpoch || !this.webSurface || !this.webTexture) return;
            const c = this.webSurface.getContext('2d')!;
            c.drawImage(image, 0, 0, this.webSurface.width, this.webSurface.height);
            this.webTexture.needsUpdate = true; this.invalidate();
            this.renderer.domElement.dataset.webFrameSequence = String(frame.sequence);
        };
        image.onerror = () => { if (epoch === this.webEpoch) this.options.onMessage('The browser frame could not be decoded.'); };
        image.src = `data:${frame.mime};base64,${frame.data}`;
    }
    clearWebFrame(): void {
        ++this.webEpoch;
        this.setWebPlaceholder('Open a page above to use this wall.');
        delete this.renderer.domElement.dataset.webFrameSequence;
    }
    private bindControls(canvas: HTMLCanvasElement): void {
        const down=(event:PointerEvent)=> {if(event.button!==0)return;this.pointer={x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY,dragged:false};canvas.setPointerCapture(event.pointerId);};
        const move=(event:PointerEvent)=>{
            if(!this.pointer)return;
            if(Math.hypot(event.clientX-this.pointer.startX,event.clientY-this.pointer.startY)>5)this.pointer.dragged=true;
            if(this.pointer.dragged){this.state.azimuth-=(event.clientX-this.pointer.x)*0.006;this.state.elevation=Math.max(0.15,Math.min(1.4,this.state.elevation+(event.clientY-this.pointer.y)*0.004));this.positionCamera();}
            this.pointer.x=event.clientX;this.pointer.y=event.clientY;
        };
        const up=(event:PointerEvent)=>{
            if(!this.pointer)return;const dragged=this.pointer.dragged;this.pointer=undefined;
            if(dragged){this.options.onCameraChange({...this.state});return;}
            const rect=canvas.getBoundingClientRect();const p=new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);
            const ray=new THREE.Raycaster();ray.setFromCamera(p,this.camera);if(this.boardAt(ray))return;const hits=ray.intersectObjects(this.roots,true);
            for(const hit of hits){let node:THREE.Object3D|null=hit.object;while(node&&!node.userData.workstation)node=node.parent;if(node?.userData.workstation){this.options.onSelect(this.selectId(node.userData.workstation));break;}}
        };
        // omo webscroll lane: in walk mode the wheel scrolls the web page under the pointer (within reach), clicked or not.
        const wheel=(event:WheelEvent)=>{event.preventDefault();if(this.navigation==='walk'){
            const unit=event.deltaMode===1?40:event.deltaMode===2?600:1, dy=event.deltaY*unit, dx=event.deltaX*unit;
            const at=this.walker?.locked?this.canvasCentre():{x:event.clientX,y:event.clientY};
            const web=this.options.onWebScroll?this.webPointAt(at.x,at.y):undefined;
            if(web){this.options.onWebScroll!(web,dy,dx);return;}
            if(this.walker?.typing)this.options.onScroll?.(dy);return;}this.state.distance=Math.max(10,Math.min(30,this.state.distance+event.deltaY*0.01));this.positionCamera();this.options.onCameraChange({...this.state});};
        const key=(event:KeyboardEvent)=>{
            if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','-'].includes(event.key))return;event.preventDefault();
            if(event.key==='ArrowLeft')this.state.azimuth-=0.12;if(event.key==='ArrowRight')this.state.azimuth+=0.12;
            if(event.key==='ArrowUp')this.state.elevation=Math.min(1.4,this.state.elevation+0.08);if(event.key==='ArrowDown')this.state.elevation=Math.max(0.15,this.state.elevation-0.08);
            if(event.key==='+')this.state.distance=Math.max(10,this.state.distance-1);if(event.key==='-')this.state.distance=Math.min(30,this.state.distance+1);
            this.positionCamera();this.options.onCameraChange({...this.state});
        };
        canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointermove',move);canvas.addEventListener('pointerup',up);canvas.addEventListener('wheel',wheel,{passive:false});canvas.addEventListener('keydown',key);
        this.cleanup.push(()=>{canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointermove',move);canvas.removeEventListener('pointerup',up);canvas.removeEventListener('wheel',wheel);canvas.removeEventListener('keydown',key);});
    }
    // ------------------------------------------------------------------ w3:render — big worlds
    private shadowKey = '';
    private parkCheck = { x: NaN, z: NaN };
    /** Fog and camera clip planes for the world size and navigation mode, then the sun's shadow box. */
    private applyScaleView(): void {
        const mode = this.navigation, fog = worldFog(this.world.shell, mode), clip = cameraClip(this.world.shell, mode);
        const f = this.scene.fog as THREE.Fog | null; if (f) { const sky = this.world.shell.theme === 'skyline'; f.near = sky ? SKYLINE_FOG.near : fog.near; f.far = sky ? SKYLINE_FOG.far : fog.far; } // sky:render
        const farClip = this.world.shell.theme === 'skyline' ? Math.max(clip.far, 6000) : clip.far; /* sky:render */ if (this.camera.near !== clip.near || this.camera.far !== farClip) { this.camera.near = clip.near; this.camera.far = farClip; this.camera.updateProjectionMatrix(); }
        this.followSun();
    }
    /**
     * The sun's shadow box: fixed v1 box for classic rooms, a ±30 m box following the player (in 4 m steps) in big
     * worlds. The shadow map is redrawn only when the box moves; the map size stays capped at 2048.
     */
    private followSun(): void {
        if (!this.lights || !this.world) return;
        const pose = this.walker?.pose ?? PLAYER_HOME, frame = shadowFrame(this.world.shell, this.navigation, pose);
        const key = `${frame.cx},${frame.cz},${frame.extent}`; if (key === this.shadowKey) return;
        this.shadowKey = key;
        const { sun } = this.lights, k = Math.max(1, frame.extent / V1_SUN.extent);
        sun.position.set(frame.cx + V1_SUN.x * k, V1_SUN.y * k, frame.cz + V1_SUN.z * k); refreezeNode(sun);
        sun.target.position.set(frame.cx, 0, frame.cz); sun.target.updateMatrixWorld(true);
        Object.assign(sun.shadow.camera, { left: -frame.extent, right: frame.extent, top: frame.extent, bottom: -frame.extent, near: 1, far: 40 * k });
        sun.shadow.camera.updateProjectionMatrix();
        if (this.renderer) this.renderer.shadowMap.needsUpdate = true;
        this.setData('shadowFrame', key);
    }
    /** Is a station / linked screen far from the player (keep its last frame)? Never parks a screen that was never painted. */
    private farScreen(id: string, surface: ScreenSurface): boolean {
        if (!surface.rows || this.navigation !== 'walk') return false; // the overview shows every screen live
        const entity = this.entities?.get(id)?.entity; if (!entity) return false;
        return terminalFar(this.walker?.pose ?? PLAYER_HOME, entity.transform, !!surface.parked);
    }
    /** After the player walked >= 1 m: move the sun's shadow box and repaint parked screens that are near again. No work (or allocation) in between. */
    private walked(pose: PlayerPose): void {
        this.floorChanged(pose); // HQ floors
        if (Math.hypot(pose.x - this.parkCheck.x, pose.z - this.parkCheck.z) < 1) return;
        this.parkCheck.x = pose.x; this.parkCheck.z = pose.z;
        this.followSun();
        let linked = false;
        for (const [id, surface] of this.terminalSurfaces) if (surface.parked && !this.farScreen(id, surface)) { surface.parked = false; this.setTerminalFrame(this.terminalFrames[id] ?? { lines: [] }, id as TerminalWorkstation); }
        for (const [id, surface] of this.linkedSurfaces) if (surface.parked && !this.farScreen(id, surface)) { surface.parked = false; linked = true; }
        if (linked) this.paintLinked();
        this.publishParked();
    }
    /** HQ floors — glide to the HQ (penthouse) or a floor: fade, stand at its door facing the glass, walk mode. */
    goFloor(id: string): void {
        const world = this.world; if (!world || !this.walker) return;
        const hq = this.walker.home ?? PLAYER_HOME;
        fadeGlide(this.host, () => {
            if (this.navigation !== 'walk') (this.host.ownerDocument.querySelector('[data-testid="walk-mode"]') as HTMLElement | null)?.click();
            if (this.navigation !== 'walk') this.setNavigation('walk');
            this.standAt(arrivalPose(world, id, hq)); this.floorChanged();
        });
    }
    /** HQ floors — which floor the camera is on; show only it (or the HQ), re-centre the city, repaint the rail. */
    private floorChanged(pose?: PlayerPose): void {
        const world = this.world; if (!world) return;
        const floors = floorRooms(world);
        // look7: the floor you stood on was removed (or undone): go back to HQ, not into the air above the city
        if (this.walker) {
            const w = this.walker.pose, on = floorAt(world, w)?.id;
            if (!on && this.walkerFloor && !floors.some(f => f.id === this.walkerFloor) && (Math.abs(w.x) > world.shell.width / 2 || Math.abs(w.z) > world.shell.depth / 2)) {
                const home = { ...(this.walker.home ?? PLAYER_HOME) };
                if (this.navigation === 'walk') this.standAt(home); else { this.walker.pose = home; this.smoother.snap(home); } // the overview camera stays
                pose = undefined;
            }
            this.walkerFloor = on;
        }
        const p = pose ?? (this.walker ? this.walker.pose : { x: this.camera.position.x, z: this.camera.position.z }); // look7 K123: the overview is of the room you are in
        const here = floors.length ? floorAt(world, p) : undefined, id = here?.id ?? HQ_ID;
        this.rail?.render(railEntries(world), id);
        if (!floors.length) {
            if (this.hadFloors) { // look7: HQ stayed hidden after its only extra floor was removed
                this.hadFloors = false;
                for (const v of this.entities.values()) { v.built.root.visible = true; if (v.label) v.label.style.visibility = ''; }
                this.setData('floor', HQ_ID); this.renderer.shadowMap.needsUpdate = true; this.invalidate();
            }
            const kit = activeKit(world), root = kit ? this.loadedShell(kit)?.root : undefined, baked = root?.getObjectByName('omo-kit-baked');
            if (baked && !baked.visible) { baked.visible = true; this.renderer.shadowMap.needsUpdate = true; this.invalidate(); } // also a look that was kept in memory
            root?.userData.setPanoShift?.(0, 0);
            this.floorId = HQ_ID; return;
        }
        this.hadFloors = true;
        const roots = new Map([...this.entities].map(([k, v]) => [k, v.built.root] as const));
        floorVisibility(world, here, roots);
        for (const [k, v] of this.entities) if (v.label) v.label.style.visibility = roots.get(k)?.visible === false ? 'hidden' : '';
        const kit = activeKit(world), shell = kit ? this.loadedShell(kit) : undefined;
        if (shell) {
            const baked = shell.root.getObjectByName('omo-kit-baked'); if (baked) baked.visible = !here;
            shell.root.userData.setPanoShift?.(here ? here.transform.x : 0, here ? here.transform.z : 0);
        }
        if (id !== this.floorId) { this.floorId = id; this.setData('floor', id); this.renderer.shadowMap.needsUpdate = true; }
        this.invalidate();
    }
    /** room modules test hook: rooms that want a module and rooms whose module is on screen. */
    private publishModules(): void {
        const rooms = [...this.entities.values()].filter(i => i.entity.kind === 'room');
        this.setData('moduleRooms', JSON.stringify({ rooms: rooms.length, wanted: rooms.filter(i => i.built.root.userData.moduleWanted).length, ready: rooms.filter(i => i.built.root.userData.moduleReady).map(i => `${i.entity.id}:${i.built.root.userData.moduleReady}`), errors: this.moduleErrors.slice(-3), force: (() => { try { return localStorage.getItem('omo.modules.force'); } catch { return 'n/a'; } })() }));
    }
    private publishParked(): void {
        this.setData('parkedScreens', JSON.stringify([...this.terminalSurfaces, ...this.linkedSurfaces].filter(([, s]) => s.parked).map(([id]) => id)));
    }
    /** w3:render — overview shows rooms as a cutaway (low walls, no lintels); walking shows full walls. */
    private cutRooms(): void {
        let changed = false;
        for (const item of this.entities.values()) if (item.entity.kind === 'room' && setRoomCutaway(item.built.root, this.navigation !== 'walk')) changed = true;
        if (changed && this.renderer) this.renderer.shadowMap.needsUpdate = true;
    }
    get mode(): 'walk' | 'overview' { return this.navigation; }
    setNavigation(mode: 'walk' | 'overview'): void {
        for (const item of this.entities.values()) { const b = item.built.root.getObjectByName('loop-beacon'); if (b) b.visible = mode === 'overview'; } // look7
        this.navigation = mode; this.camera.fov = mode === 'walk' ? (this.hallActive ? CALM_FOV : 65) : 38; this.camera.updateProjectionMatrix(); // look-dev: calmer FOV in the hall
        this.walker?.setEnabled(mode === 'walk' && !this.contextLost); // agent-devs: no keys to a lost view
        this.cutRooms(); this.applyKitView(); // w3:render — rooms: full walls when walking, low cutaway walls in the overview; world-ui (3) kit cut-away + bloom
        if (this.world) { this.applyScaleView(); this.parkCheck.x = NaN; this.walked(this.walker?.pose ?? PLAYER_HOME); } // w3:render — overview: parked screens resume
        if (this.walker) this.smoother.snap(this.walker.pose);
        if (this.renderer) { this.renderer.domElement.dataset.navigation = mode; }
        this.labels.forEach(label => { label.classList.toggle('is-walk', mode === 'walk'); this.labelSize.delete(label); this.labelPos.delete(label); this.showLabelText(label); }); // t3:polish2: re-measure; w3:look chips
        if (this.world && floorRooms(this.world).length) this.floorChanged(); // look7 K123
        this.positionCamera(); this.invalidate();
    }
    setTerminalLines(lines: string[]): void { this.setTerminalFrame({ ...this.terminalFrames.terminal, lines, cells: undefined, foreground: undefined, background: undefined, cursor: undefined }); }
    setTerminalFrames(frames: Record<TerminalWorkstation, MonitorFrame>): void {
        if (frames.terminal) this.setTerminalFrame(frames.terminal, 'terminal'); if (frames['terminal-2']) this.setTerminalFrame(frames['terminal-2'], 'terminal-2');
    }
    /** w2:render — `station` may be any station id of the world (cast), not only the two v1 desks. */
    setTerminalFrame(input: MonitorFrame, station: TerminalWorkstation = 'terminal'): void {
        // Larger focus-mode grids are cropped to the monitor's 80 x 22 (the same object when it already fits).
        const previous = this.terminalFrames[station] ?? { lines: [] }, sources = this.terminalSources ??= new Map();
        const cached = sources.get(station);
        const frame = input === previous ? previous : cached?.input === input ? cached.frame : monitorWindow(input);
        if (input !== previous) { if (frame !== input) sources.set(station, { input, frame }); else sources.delete(station); }
        if (this.terminalSelection?.station === station && (!this.terminalSelection.model.refresh(frame.lines,frame.cells) || previous.title !== frame.title || previous.status !== frame.status)) this.terminalSelection = undefined;
        this.terminalFrames[station] = frame;
        // t3:polish2 — a connected desk keeps its short desk name on the label; the workspace name goes to the tooltip.
        const workspaceName = frame.title?.split(' / ')[0]?.trim();
        const deskLabel = this.deskLabels.get(station);
        if (deskLabel) { const tip = workspaceName ? `Workspace: ${workspaceName.slice(0, 80)}` : ''; if ((deskLabel.title || '') !== tip) { deskLabel.title = tip; deskLabel.dataset.workspace = workspaceName ?? ''; } }
        const surface = this.terminalSurfaces.get(station);
        if (!surface) return;
        const selection = this.terminalSelection?.station === station ? this.terminalSelection.model : undefined;
        const spans = selection ? selection.spans() : [];
        const selectionKey = selection ? JSON.stringify(spans) : '';
        // Same frame object and same selection: the monitor already shows it (the other desk on every update).
        if (surface.frame === frame && surface.selection === selectionKey) return;
        const frameChanged = surface.frame !== frame;
        if (!selection && this.farScreen(station, surface)) { if (!surface.parked) { surface.parked = true; this.publishParked(); } } // w3:render — far monitor keeps its last frame
        else {
            surface.parked = false; surface.frame = frame; surface.selection = selectionKey;
            if ((this.paintBudget ??= new MonitorPaintBudget({ alive: () => !this.disposed, onPainted: () => this.invalidate() })).request(station, () => this.terminalSurfaces.get(station) === surface && surface.frame === frame && this.paintTerminal(surface, frame, spans))) this.invalidate(); // w3:perf: active desk at once; near/far max 6 per frame round-robin; hidden waits
        }
        this.paintLamp(station);
        if (!this.renderer) return;
        this.setData('terminalSelection', this.terminalSelection?.model.text() ?? '');
        this.setData('terminalSelectionStation', this.terminalSelection?.station ?? '');
        this.setData('stationLamps', JSON.stringify(Object.fromEntries([...this.lamps].map(([id,mesh]) => [id,(mesh.material as THREE.MeshStandardMaterial).color.getHexString()]))));
        if (!frameChanged) return;
        this.setData('terminalMetrics', JSON.stringify(Object.fromEntries([...this.terminalSurfaces].map(([id,s]) => [id,{ cellWidth:s.cellWidth ?? 12 }]))));
        if (station === 'terminal') { this.setData('terminalText', frame.lines.join('\n')); this.setData('terminalCursor', frame.cursor?`${frame.cursor.x},${frame.cursor.y},${frame.cursor.visible}`:''); }
        // Keyed by station id: v1 keys 'terminal' / 'terminal-2' always present, plus every world station.
        const frames = Object.entries(this.terminalFrames);
        this.setData('stationText', JSON.stringify(Object.fromEntries(frames.map(([id, f]) => [id, f.lines]))));
        this.setData('stationCells', JSON.stringify(Object.fromEntries(frames.map(([id, f]) => [id, f.cells]))));
        this.setData('stationBells', JSON.stringify(Object.fromEntries(frames.map(([id, f]) => [id, f.unreadBells ?? 0]))));
    }
    /**
     * Paint a terminal frame into its canvas. Only the header and the rows whose content changed are
     * repainted, clipped to their band; the band is then the only part uploaded to the GPU.
     * Returns whether any pixel changed.
     */
    private paintTerminal(surface: ScreenSurface, frame: MonitorFrame, spans: Array<{ row: number; from: number; to: number }>): boolean {
        const c = surface.ctx ?? surface.canvas.getContext('2d')!;
        const base = '#091119';
        const rows = visibleMonitorCells(frame.lines,frame.cells), lines = rows.map(row=>row.join(''));
        const offset = frame.lines.length - lines.length;
        if (frame.truecolor !== surface.truecolorSource) { surface.truecolorSource = frame.truecolor; surface.truecolor = safeTruecolor(frame.truecolor); }
        const truecolor = surface.truecolor;
        // The frame's most common background is the terminal's own background; the monitor keeps its accepted base colour for it.
        const plainBg = lines.length && frame.background ? frame.palette?.[dominantKey(frame.background) ?? ''] : undefined;
        const skip = plainBg ? (plainBg.startsWith('#') ? plainBg : `#${plainBg}`).toLowerCase() : base;
        const header = `${frame.where ?? ''}\u0000${frame.title ?? ''}\u0000${frame.status ?? ''}\u0000${frame.unreadBells ?? 0}`;
        const layout = lines.length ? `${skip}\u0000${!!frame.foreground}\u0000${frame.cells !== undefined}\u0000${JSON.stringify(frame.palette ?? null)}` : `empty\u0000${frame.where ?? ''}\u0000${frame.status ?? ''}\u0000${surface.hint ?? ''}`;
        const cursor = frame.cursor?.visible && frame.cursor.y - offset >= 0 && frame.cursor.y - offset < MONITOR_ROWS && frame.cursor.x >= 0 && frame.cursor.x < MONITOR_COLS ? frame.cursor : undefined;
        const keys: string[] = [];
        for (let i = 0; i < MONITOR_ROWS; i++) {
            if (i >= lines.length) { keys.push(''); continue; }
            let key = lines[i];
            if (frame.cells !== undefined) key += `\u0001${rows[i].join('\u0002')}`;
            key += `\u0001${frame.foreground?.[offset+i] ?? ''}\u0001${frame.background?.[offset+i] ?? ''}`;
            if (truecolor) key += `\u0001${truecolor.foreground[offset+i]?.join('')}${truecolor.background[offset+i]?.join('')}`;
            if (cursor && cursor.y - offset === i) key += `\u0001C${cursor.x}`;
            for (const span of spans) if (span.row === i) key += `\u0001S${span.from}:${span.to}`;
            keys.push(key);
        }
        const full = !surface.rows || surface.layout !== layout || typeof c.save !== 'function';
        const headerDirty = full || surface.header !== header;
        let from = -1, to = -1;
        if (!full && lines.length) for (let i = 0; i < MONITOR_ROWS; i++) if (keys[i] !== surface.rows![i]) { if (from < 0) from = i; to = i; }
        surface.rows = keys; surface.header = header; surface.layout = layout;
        if (!full && !headerDirty && from < 0) return false;
        if (full) { c.fillStyle = base; c.fillRect(0,0,SURFACE_W,SURFACE_H); }
        if (headerDirty) {
            if (!full) { c.fillStyle = base; c.fillRect(0,0,SURFACE_W,49); }
            c.fillStyle = '#87cdb4'; c.font = '17px monospace'; c.fillText(`${frame.where ? `${frame.where} | ` : ''}${frame.title ?? 'OMO / LIVE PROJECT TERMINAL'}`.slice(0,52),24,29);
            if (frame.status || frame.unreadBells) { c.fillStyle = frame.unreadBells ? '#ff9e4a' : '#7e9a9e'; c.textAlign = 'right'; c.fillText((frame.unreadBells ? `BELL (${frame.unreadBells})` : frame.status ?? '').slice(0,38),1000,29); c.textAlign = 'left'; }
            c.fillStyle = '#283e48'; c.fillRect(20,42,984,1);
        }
        c.font = '20px monospace'; c.textBaseline = 'alphabetic';
        if (!lines.length) {
            if (full && surface.card) { paintIdleCard(c, surface.card, frame.status, frame.where); this.markDirty(surface, true, 0, 0); return true; } // world-ui (g)
            if (full) { c.fillStyle='#c7ded4';c.fillText((surface.hint ?? 'Click to use this desk.').slice(0,MONITOR_COLS),24,104); c.fillStyle='#7e9a9e';c.fillText((frame.status ?? '').slice(0,MONITOR_COLS),24,140); }
            this.markDirty(surface, full, 0, headerDirty ? 49 : 0);
            return true;
        }
        const cell = Math.min(12.3, c.measureText('M').width || 12);
        surface.cellWidth = cell;
        // Rows tile in 22px bands from y=53. Glyphs reach 4px into the row above and 1px into the row below,
        // so a changed band repaints its neighbours too, clipped to the band, in the full-paint order.
        const top = full ? 49 : from === 0 ? 49 : 53 + from*22, bottom = full ? SURFACE_H : to === MONITOR_ROWS-1 ? SURFACE_H : 75 + to*22;
        if (from >= 0 || full) {
            const first = full ? 0 : Math.max(0, from-1), last = full ? lines.length-1 : Math.min(lines.length-1, to+1);
            c.save(); c.beginPath(); c.rect(0, top, SURFACE_W, bottom-top); c.clip();
            if (!full) { c.fillStyle = base; c.fillRect(0, top, SURFACE_W, bottom-top); }
            for (let i = first; i <= last; i++) {
                const y = 70 + i*22, line = lines[i];
                const fallback = { fg: frame.foreground ? '#e0e8eb' : line.includes('$') ? '#b8e6ca' : '#e0e8eb', bg: base };
                const direct = truecolor ? { fg: truecolor.foreground[offset+i], bg: truecolor.background[offset+i] } : undefined;
                const runs = cellRuns(line, frame.foreground?.[offset+i], frame.background?.[offset+i], frame.palette, fallback, frame.cells === undefined ? undefined : rows[i], direct);
                // Paint all cell backgrounds BEFORE glyphs, so a continuation does not erase its leading glyph.
                for (const run of runs) {
                    const x = 24 + run.x*cell;
                    if (run.bg.toLowerCase() !== skip && run.bg !== base) { c.fillStyle = run.bg; c.fillRect(x, y-17, (run.columns ?? Array.from(run.text).length)*cell, 22); }
                }
                for (const run of runs) {
                    if (!run.text.trim()) continue;
                    const x = 24+run.x*cell, width = (run.glyphColumns ?? Array.from(run.text).length)*cell;
                    c.save(); c.beginPath(); c.rect(x,y-21,width,27); c.clip();
                    c.fillStyle = run.fg; c.fillText(run.text,x,y,width); c.restore();
                }
            }
            if (cursor) {
                const row = rows[cursor.y-offset] ?? [], span = monitorCellSpan(row,cursor.x);
                const x = 24+span.from*cell, y = 70+(cursor.y-offset)*22, width = (span.to-span.from)*cell;
                c.fillStyle = '#b8e6ca'; c.fillRect(x,y-17,width,22);
                const ch = row[span.from];
                if (ch && ch !== ' ') { c.fillStyle = base; c.fillText(ch,x,y,width); }
            }
            if (spans.length) {
                c.fillStyle = 'rgba(65,150,240,0.45)';
                for (const span of spans) c.fillRect(24 + span.from*cell, 53 + span.row*22, (span.to-span.from)*cell, 22);
            }
            c.restore();
        }
        this.markDirty(surface, full, headerDirty ? 0 : top, from >= 0 ? bottom : 49);
        return true;
    }
    /** Queue a GPU upload: the whole canvas, or the union of changed pixel bands (flushed once per rendered frame). */
    private markDirty(surface: ScreenSurface, full: boolean, top: number, bottom: number): void {
        if (full || !surface.source) { surface.texture.needsUpdate = true; surface.dirty = undefined; return; }
        if (bottom <= top) return;
        surface.dirty = surface.dirty ? { from: Math.min(surface.dirty.from, top), to: Math.max(surface.dirty.to, bottom) } : { from: top, to: bottom };
    }
    private uploadDirty(): void {
        for (const surface of [...this.terminalSurfaces.values(), ...this.linkedSurfaces.values()]) {
            const dirty = surface.dirty; if (!dirty || !surface.source) continue;
            surface.dirty = undefined;
            // A full upload is already queued and will include these pixels.
            if (surface.texture.version === 0 || (this.renderer.properties.get(surface.texture) as { __version?: number }).__version !== surface.texture.version) continue;
            const { region, at } = this.tmp;
            region.min.set(0, dirty.from); region.max.set(SURFACE_W, dirty.to); at.set(0, dirty.from);
            this.renderer.copyTextureToTexture(surface.source, surface.texture, region, at);
        }
    }
    /** Pointer moved to an overlay control: stop typing into the monitor so keys go to that control. */
    releaseTyping(): void { this.clearTerminalSelection(); this.walker?.releaseTyping(); }
    private terminalCellAt(x: number, y: number, clamp = false): { station: string; cell: {row:number;col:number} } | undefined {
        const rect = this.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2((x-rect.left)/rect.width*2-1,-(y-rect.top)/rect.height*2+1), this.camera);
        // Only the frontmost actual screen counts. Never select through another object or workstation.
        const hit = ray.intersectObjects(this.roots,true)[0]; if (!hit?.uv) return undefined;
        for (const station of this.terminalSurfaces.keys()) {
            const screen = this.screens.get(station);
            if (!screen || hit.object !== screen || this.camera.position.distanceTo(screen.getWorldPosition(new THREE.Vector3())) > 3.2) continue;
            const point = monitorCell(hit.uv.x, hit.uv.y, this.terminalSurfaces.get(station)?.cellWidth ?? 12, clamp);
            if (point) return {station,cell:point};
        }
        return undefined;
    }
    private startTerminalSelection(x: number, y: number, unit: SelectionUnit = 'char'): boolean {
        this.clearTerminalSelection(); const hit = this.terminalCellAt(x,y); if (!hit) return false;
        // Selecting text changes the active desk locally; it must not bind/revive a runtime.
        this.options.onTextSelect(hit.station as TerminalWorkstation);
        this.terminalSelection = { station:hit.station,model:new MonitorSelection(this.terminalFrames[hit.station].lines,hit.cell,unit,this.terminalFrames[hit.station].cells) };
        this.setTerminalFrame(this.terminalFrames[hit.station],hit.station as TerminalWorkstation); return true;
    }
    private extendTerminalSelection(x: number, y: number): void {
        const selected = this.terminalSelection, hit = this.terminalCellAt(x,y,true);
        if (!selected || hit?.station !== selected.station) return;
        selected.model.extend(hit.cell); this.setTerminalFrame(this.terminalFrames[selected.station],selected.station as TerminalWorkstation);
    }
    private clearTerminalSelection(): void {
        const selected = this.terminalSelection; if (!selected) return;
        this.terminalSelection = undefined; if (this.terminalFrames[selected.station]) this.setTerminalFrame(this.terminalFrames[selected.station],selected.station as TerminalWorkstation);
    }
    private copyTerminalSelection(): void {
        const text = this.terminalSelection?.model.text();
        if (!text) { this.options.onMessage('Shift+drag on a terminal screen to select text first.'); return; }
        // Explicit user gesture only. No clipboard reads, terminal input or permission bypass fallback.
        if (!navigator.clipboard?.writeText) { this.options.onMessage('Clipboard unavailable. Use a secure browser context. Nothing was sent to the terminal.'); return; }
        void navigator.clipboard.writeText(text).then(() => { if (!this.disposed) this.options.onMessage('Selected terminal text copied.'); }, () => {
            if (!this.disposed) this.options.onMessage('Clipboard copy failed. Check browser permissions. Nothing was sent to the terminal.');
        });
    }
    private terminalLinkAt(station: string, hit: THREE.Intersection): string | undefined {
        if (!hit.uv) return undefined;
        const frame = this.terminalFrames[station]; if (!frame) return undefined;
        const visible = frame.lines.slice(-MONITOR_ROWS);
        const row = Math.max(0, Math.min(MONITOR_ROWS - 1, Math.floor((1 - hit.uv.y) * MONITOR_ROWS)));
        const line = visible[row] ?? '';
        const col = Math.floor(hit.uv.x * MONITOR_COLS);
        for (const link of terminalLinks(visible, frame.cells)) {
            const start = line.indexOf(link.text);
            if (start >= 0 && col >= start && col < start + link.text.length) return link.url;
        }
        return undefined;
    }
    /** omo webscroll lane: the web page pixel under a canvas point, when the web wall is the frontmost hit and within reach. */
    private webPointAt(x: number, y: number): ScreenPoint | undefined {
        if (!this.renderer) return undefined;
        const rect = this.renderer.domElement.getBoundingClientRect(); if (!rect.width || !rect.height) return undefined;
        const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((x-rect.left)/rect.width*2-1,-(y-rect.top)/rect.height*2+1), this.camera);
        const hit = ray.intersectObjects(this.roots,true)[0];
        const screen = hit?.object as THREE.Mesh | undefined;
        if (!hit?.uv || !screen || screen.userData.screenKind !== 'web-wall' || this.camera.position.distanceTo(screen.getWorldPosition(new THREE.Vector3())) > 3.2) return undefined;
        const { width, height } = this.webSize;
        return { x: Math.min(width-1, Math.max(0, hit.uv.x*width)), y: Math.min(height-1, Math.max(0, (1-hit.uv.y)*height)) };
    }
    /** r3: a click-walk in flight; a newer click or walk cancels the pending open. */
    private clickWalkTicket = 0;
    /** r3: the desk's own title for messages ("Hermes desk"), else its id. */
    private deskTitle(id: string): string { const e = this.entities.get(id)?.entity; return e && this.world ? entityTitle(e, this.world).slice(0, 40) : id; }
    /** r3 quit reason 3: an opaque wall of the shell (baked kit, generated-world pack, room shell) sits in front of the hit. */
    private behindShell(distance: number, ray: THREE.Raycaster): boolean {
        if (!this.shellRoot) return false;
        for (const x of ray.intersectObject(this.shellRoot, true)) {
            if (x.distance >= distance - 1.0) return false; // review r3: the desk's own surroundings (its chair, the baked desk) never count
            const m = x.object as THREE.Mesh; if (!m.isMesh) continue;
            let shown = true; for (let n: THREE.Object3D | null = m; n; n = n.parent) if (!n.visible) { shown = false; break; }
            if (!shown) continue;
            const mats = (Array.isArray(m.material) ? m.material : [m.material]) as THREE.Material[];
            if (mats.every(mt => !mt || !mt.visible || (mt.transparent && mt.opacity < 0.6) || (mt as THREE.MeshPhysicalMaterial).transmission > 0.3 || mt.blending === THREE.AdditiveBlending || mt.alphaTest > 0)) continue; // glass, cutout foliage
            // review r3: a wall, not a prop: the face hit is upright and the mesh is at least 2 m tall or wide around it. A merged
            // baked room mesh is big, so also require the hit face to be vertical (floor/ceiling/table tops never count).
            const n = x.face?.normal ? x.face.normal.clone().transformDirection(m.matrixWorld) : undefined;
            if (!n) continue;
            const size = new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3());
            // an upright face of a wall-sized mesh, or a ceiling / floor slab (Kyoto's upper desk sits above the tea-hall ceiling);
            // props (chairs, planters, counters, table tops) do not hide a desk
            if (Math.abs(n.y) <= 0.3 ? size.y < 2 || Math.max(size.x, size.z) < 2 : Math.min(size.x, size.z) < 2.5) continue;
            return true;
        }
        return false;
    }
    private canvasCentre(): { x: number; y: number } { const r = this.renderer.domElement.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 }; }
    private walkingTicket = -1;
    private interactAt(x: number, y: number, modifiers?: { ctrlKey: boolean; metaKey: boolean }): 'terminal' | 'code' | undefined {
        const rect=this.renderer.domElement.getBoundingClientRect();
        const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2((x-rect.left)/rect.width*2-1,-(y-rect.top)/rect.height*2+1),this.camera);
        if (this.boardAt(ray)) return undefined; // shared room areas
        for(const hit of ray.intersectObjects(this.roots,true)){
            let node:THREE.Object3D|null=hit.object;while(node&&!node.userData.workstation)node=node.parent;
            const id=node?.userData.workstation as string|undefined;
            if(!id)continue;
            const screen = this.screens.get(id); if (!screen) continue;
            // review r3: a new click cancels a pending walk-then-open. look7: only a click on something. The view moves while you
            // walk, so an impatient second click often misses the desk; it stopped the walk and the text went nowhere.
            this.clickWalkTicket++;
            const kind = this.entities.get(id)?.entity.kind, action = this.selectId(id);
            const center = screen.getWorldPosition(new THREE.Vector3());
            this.renderer.domElement.dataset.clickHit = id; // r3: inspection data (which screen a click reached)
            // r3 quit reason 3 (persona E, lighthouse): a desk screen hidden behind a wall or the world's own shell was picked
            // through it. The click now says the desk is behind a wall instead of acting on a desk you cannot see.
            if (this.navigation === 'walk' && this.behindShell(hit.distance, ray)) { this.options.onMessage(`${this.deskTitle(id)} is behind a wall. Press Ctrl+K and type its name to open it, or walk round by the door.`); return; }
            if(this.camera.position.distanceTo(center)>3.2){
                // r2 (personas A/C/E: the first click from the start spot only said "Walk closer"): a desk or web wall in view
                // and on a clear straight walk is walked to (a short glide to where you stand to use it).
                // r3 quit reason 3 (persona C: "every desk click either works or says why"): the walk ends AT the desk, open:
                // no second click. A desk whose straight walk is blocked opens too (the camera flies to the screen, as the
                // Ctrl+K desk entry does; Ctrl+Shift+L flies back).
                const ent = this.entities.get(id)?.entity, w = this.world;
                if (ent && w && ent.kind === 'station' && this.walker && this.navigation === 'walk') {
                    const walker = this.walker, p0 = placePose(ent, w), eye = this.camera.position.y, dy = center.y - eye;
                    const flat = Math.hypot(p0.x - center.x, p0.z - center.z), maxFlat = Math.sqrt(Math.max(0.25, 2.9 * 2.9 - dy * dy));
                    const k = flat > maxFlat ? maxFlat / flat : 1, to = { ...p0, x: center.x + (p0.x - center.x) * k, z: center.z + (p0.z - center.z) * k };
                    if (walker.canWalkTo(to) && walker.walkTo(to, 1100)) {
                        this.renderer.domElement.dataset.clickWalk = id; this.options.onMessage(`Walking to ${this.deskTitle(id)}…`);
                        const ticket = ++this.clickWalkTicket; walker.holdKeys(id); this.walkingTicket = ticket; walker.walkGoesOn = () => this.walkingTicket === this.clickWalkTicket;
                        setTimeout(() => { if (this.walkingTicket === ticket) this.walkingTicket = -1;
                            if (this.disposed || ticket !== this.clickWalkTicket || walker.focus.phase !== 'walk' || Math.hypot(walker.pose.x - to.x, walker.pose.z - to.z) > 0.05) { if (ticket === this.clickWalkTicket) walker.dropHeldKeys(); return; }
                            this.options.onSelect(action); if (!walker.attachRequest?.()) walker.focusTerminal(); walker.sendHeldKeys(id); }, 1150);
                        return; // not 'terminal': the pointer-up must not attach before the walk ends
                    }
                    // blocked walk: attach from here (the camera flies to the screen). The classic dock (clickAttach off) says why.
                    this.options.onSelect(action);
                    if (walker.attachRequest?.()) return 'terminal';
                    this.options.onMessage(`${this.deskTitle(id)} is too far to type on. Walk closer, or press Ctrl+K and type its name.`); return;
                }
                if (ent && w && ent.kind === 'web-wall' && this.walker) {
                    // the stand spot must be inside the use reach (review r2: a 5 m web wall's placePose stands 4 m back, so the
                    // second click was still too far and the walk repeated forever): pull it towards the screen to 2.9 m
                    const p0 = placePose(ent, w), eye = this.camera.position.y, dy = center.y - eye;
                    const flat = Math.hypot(p0.x - center.x, p0.z - center.z), maxFlat = Math.sqrt(Math.max(0.25, 2.9 * 2.9 - dy * dy));
                    const k = flat > maxFlat ? maxFlat / flat : 1;
                    const to = { ...p0, x: center.x + (p0.x - center.x) * k, z: center.z + (p0.z - center.z) * k };
                    if (this.walker.canWalkTo(to) && this.walker.walkTo(to, 1100)) { this.renderer.domElement.dataset.clickWalk = id; this.options.onMessage('Walking to the screen. Click it again to use it.'); return; }
                    // r3 quit reason 3: a far web wall with no straight walk still answers: its address box opens (no click on the page).
                    this.options.onSelect('web'); this.options.onMessage('Web wall: type an address in the address box. Walk up to the wall to click the page.'); return;
                }
                this.options.onMessage(kind === 'review-screen' ? 'Walk closer to the code screen, or press Ctrl+K and choose Code.' : `${this.deskTitle(id)} is too far away. Walk closer.`);return;}
            if ((modifiers?.ctrlKey || modifiers?.metaKey) && kind === 'station' && hit.object === screen) {
                const link = this.terminalLinkAt(id, hit);
                if (link) { this.options.onOpenLink?.(link, id); return 'terminal'; }
                this.options.onMessage('Ctrl-click a complete safe HTTP(S) link on this monitor.'); return 'terminal';
            }
            const point = action === 'web' && hit.object === screen && hit.uv ? { x: Math.min(this.webSize.width-1, Math.max(0, hit.uv.x*this.webSize.width)), y: Math.min(this.webSize.height-1, Math.max(0, (1-hit.uv.y)*this.webSize.height)) } : undefined;
            this.options.onSelect(action, point); return action === 'code' ? 'code' : kind === 'mirror' || kind === 'monitor-wall' ? undefined : 'terminal';
        }
        return undefined;
    }
    private positionCamera(): void {
        this.invalidate(); this.applyViewInset(); // world-ui
        if (this.navigation === 'walk') { this.walker?.step(0); return; }
        const {azimuth:a,elevation:e,distance:d}=this.state;
        // w3:look — open worlds: frame the rooms and entities (zoom scales the fitted distance; 24 = default zoom).
        // world-ui r4/5 — a baked kit floor: a lower camera (elevation x KIT_OVERVIEW_TILT) that fits the floor plate to the view.
        const kit = this.world ? activeKit(this.world) : undefined, kitOn = !!kit && !!this.loadedShell(kit);
        if (kitOn) {
            const on = this.world && this.walker ? floorAt(this.world, this.walker.pose) : undefined, plate = on ? { width: on.width, depth: on.depth } : kit!.shell, ox = on?.transform.x ?? 0, oz = on?.transform.z ?? 0; // look7 K123: it always framed HQ
            const el = Math.max(0.15, e * KIT_OVERVIEW_TILT), frame = kitOverviewFrame(plate, 1.6, { azimuth: a, elevation: el, aspect: this.camera.aspect, fov: this.camera.fov });
            const k = frame.distance * d / 24, t = { x: frame.target.x + ox, y: frame.target.y, z: frame.target.z + oz };
            this.camera.position.set(t.x+Math.sin(a)*Math.cos(el)*k,t.y+Math.sin(el)*k,t.z+Math.cos(a)*Math.cos(el)*k);
            this.camera.lookAt(t.x,t.y,t.z); this.applyFocus(t);
            // The city backdrop fades above the floor plate: the highest view ray to a floor corner is its horizon.
            const c = this.camera.position, hw = plate.width/2, hd = plate.depth/2; let horizon = -1;
            for (const x of [-hw, hw]) for (const z of [-hd, hd]) { const dx = x+ox-c.x, dy = -c.y, dz = z+oz-c.z; horizon = Math.max(horizon, dy/Math.hypot(dx,dy,dz)); }
            this.loadedShell(kit!)?.root.userData.setHorizon?.(horizon);
            return;
        }
        const content = this.world ? overviewFrame(this.world, { azimuth: a, elevation: e, aspect: this.camera.aspect, fov: this.camera.fov }) : undefined;
        if (content) {
            const k = content.distance * d / 24, t = content.target;
            this.camera.position.set(t.x+Math.sin(a)*Math.cos(e)*k,t.y+Math.sin(e)*k,t.z+Math.cos(a)*Math.cos(e)*k);
            this.camera.lookAt(t.x,t.y,t.z); this.applyFocus(t); return;
        }
        const fit = Math.max(1, 1.28 / this.camera.aspect) * this.roomScale;
        this.camera.position.set(Math.sin(a)*Math.cos(e)*d*fit,Math.sin(e)*d*fit,Math.cos(a)*Math.cos(e)*d*fit);
        this.camera.lookAt(0,0.7,0); this.applyFocus({x:0,y:0.7,z:0});
    }
    /**
     * shape — public camera API: ease the overview to centre and zoom on a world-space box (a proposed change) over
     * `ms`, keeping the orbit angle; `undefined` eases back to the plain overview. Drag/zoom still work on top.
     */
    frameFocus(box: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | undefined, ms = 500,
        view?: { azimuth: number; elevation: number; distance: number; target?: { x: number; y: number; z: number }; solid?: boolean }): void {
        const from = this.focusWeight, to = box || view ? 1 : 0;
        // A solid view (a wall seen face on) draws the kit's walls and ceiling: no dollhouse cut while framed.
        const solid = !!view?.solid; if (solid !== this.solidView) { this.solidView = solid; this.applyKitView(); this.setData('solidView', String(solid)); }
        if (view) {
            // promise-agent: a set view (a wall seen face on, a thing seen past what blocks it): the camera turns to it.
            const t = view.target ?? (box ? { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 } : { x: 0, y: 0.7, z: 0 });
            const dir = new THREE.Vector3(Math.sin(view.azimuth) * Math.cos(view.elevation), Math.sin(view.elevation), Math.cos(view.azimuth) * Math.cos(view.elevation));
            const next = { target: new THREE.Vector3(t.x, t.y, t.z), distance: view.distance, dir };
            // From the current view direction (a framed change is already eased in): the turn glides too.
            const prev = this.focus && from > 0 ? { target: this.focus.target.clone(), distance: this.focus.distance, dir: this.camera.position.clone().sub(this.focus.target).normalize() } : undefined;
            this.focus = { target: (prev?.target ?? next.target).clone(), distance: prev?.distance ?? next.distance, dir: (prev?.dir ?? dir).clone() };
            this.focusGlide = prev ? { from: prev, to: next } : undefined;
        } else if (box) {
            const c = { x: (box.min.x + box.max.x) / 2, y: Math.max(0.3, (box.min.y + box.max.y) / 2 * 0.6), z: (box.min.z + box.max.z) / 2 };
            const radius = Math.max(1.2, Math.hypot(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z) / 2);
            // Fit the change to ~45% of the view height (and width), never closer than 2.8 m or farther than the overview.
            const half = THREE.MathUtils.degToRad(this.camera.fov / 2), fit = radius / Math.sin(Math.min(half, Math.atan(Math.tan(half) * this.camera.aspect))) / 0.45;
            const next = { target: new THREE.Vector3(c.x, c.y, c.z), distance: Math.max(2.8, fit) };
            // Already framed (a refinement): glide from the old frame to the new one.
            const prev = this.focus && from > 0 ? { target: this.focus.target.clone(), distance: this.focus.distance } : undefined;
            this.focus = { target: (prev?.target ?? next.target).clone(), distance: prev?.distance ?? next.distance };
            this.focusGlide = prev ? { from: prev, to: next } : undefined;
        } else this.focusGlide = undefined;
        cancelAnimationFrame(this.focusFrame);
        const start = performance.now(), span = Math.max(1, ms);
        const step = (): void => {
            if (this.disposed) return;
            const u = Math.min(1, (performance.now() - start) / span), ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
            const g = this.focusGlide;
            if (g && this.focus) { this.focus.target.lerpVectors(g.from.target, g.to.target, ease); this.focus.distance = THREE.MathUtils.lerp(g.from.distance, g.to.distance, ease); if (g.from.dir && g.to.dir) this.focus.dir = g.from.dir.clone().lerp(g.to.dir, ease).normalize(); }
            this.focusWeight = from + (to - from) * ease; this.positionCamera();
            if (u < 1) this.focusFrame = requestAnimationFrame(step); else if (!to) this.focus = undefined;
        };
        step();
    }
    /** How far the overview has eased to the focus (0 = plain overview, 1 = framed on the change). */
    get focusAmount(): number { return this.focusWeight; }
    private focus?: { target: THREE.Vector3; distance: number; dir?: THREE.Vector3 };
    private solidView = false;
    private focusWeight = 0;
    private focusFrame = 0;
    private focusGlide?: { from: { target: THREE.Vector3; distance: number; dir?: THREE.Vector3 }; to: { target: THREE.Vector3; distance: number; dir?: THREE.Vector3 } };
    private applyFocus(t: { x: number; y: number; z: number }): void {
        const f = this.focus, w = this.focusWeight;
        if (!f || w <= 0 || this.navigation === 'walk') return;
        const base = new THREE.Vector3(t.x, t.y, t.z), off = this.camera.position.clone().sub(base), dist = off.length() || 1;
        const target = base.lerp(f.target, w), d = THREE.MathUtils.lerp(dist, f.dir ? f.distance : Math.min(dist, f.distance), w);
        const dir = off.normalize(); if (f.dir) dir.lerp(f.dir, w).normalize();
        this.camera.position.copy(target).addScaledVector(dir, d);
        this.camera.lookAt(target);
    }
    private viewInset = 0; /** Public camera API: keep the overview centred in the area left of a right-side panel (px; 0 = full view). */ setViewInset(px: number): void { const v = Math.max(0, Math.round(px)); if (v !== this.viewInset) { this.viewInset = v; this.positionCamera(); } } private applyViewInset(): void { const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return; const vis = this.navigation === 'overview' && this.viewInset > 0 && this.viewInset < w * 0.7 ? w - this.viewInset : w; if (vis < w) this.camera.setViewOffset(vis, h, 0, 0, w, h); else this.camera.clearViewOffset(); this.camera.aspect = vis / h; this.camera.updateProjectionMatrix(); this.lastView[0] = NaN; } // world-ui
    private resize():void {
        const w=this.host.clientWidth,h=this.host.clientHeight;if(!w||!h)return;
        this.renderer.setSize(w,h);this.syncResolution();/* sky:render; autores: canvas + chain follow the plan (DPR may have changed with the resize) */this.camera.aspect=w/h;this.camera.updateProjectionMatrix();this.lastView[0]=NaN;this.positionCamera();
    }
    /** Device pixel ratio for the drawing buffer: capped, then scaled by the dynamic-resolution step. */
    private pixelRatio(): number { return this.resolution().chain; }
    /** autores: canvas vs post-chain ratio (world-resolution.ts). With the skyline chain the canvas never changes size mid-walk. */
    private resolution(): { canvas: number; chain: number } {
        const base = Math.min(window.devicePixelRatio || 1, this.hallActive ? this.quality().maxPixelRatio : MAX_PIXEL_RATIO); // look-dev: the tier caps the hall's pixel ratio
        return resolutionPlan(base, SCALE_STEPS[this.scaleStep], MIN_PIXEL_RATIO, !!this.skyFx);
    }
    /**
     * Track consecutive rendered frame intervals while moving. Missed vsyncs step the resolution down;
     * a long clean run steps it back up one notch at a time. Only continuous motion counts (no idle gaps).
     */
    private governResolution(now: number, continuous: boolean): void {
        if (!this.dynamicResolution) return;
        const interval = now - this.lastRenderAt; this.lastRenderAt = now;
        const d = nextScaleStep({ step: this.scaleStep, steps: SCALE_STEPS.length, now, interval, continuous, motionAt: this.motionAt, changedAt: this.scaleChangedAt, frames: this.frameCount, slow: this.slowFrames });
        this.motionAt = d.motionAt; this.frameCount = d.frames; this.slowFrames = d.slow;
        if (d.step === this.scaleStep) return;
        this.scaleChangedAt = now;
        this.applyScale(d.step);
    }
    private applyScale(step: number): void {
        this.scaleStep = step; this.syncResolution();
        this.setData('renderScale', String(SCALE_STEPS[step]));
    }
    /**
     * autores: bring the canvas and the post chain to the current plan. The canvas drawing buffer is reallocated only
     * when its own ratio changes (tier, hall on/off, chain on/off), never for a dynamic-resolution step under the chain:
     * that realloc cost 82-92 ms per step on the Intel Mac while the GPU was busy. The chain's targets resize cheaply.
     */
    private syncResolution(): void {
        if (!this.renderer) return;
        if (applyResolution(this.renderer, this.skyFx, this.resolution(), this.host.clientWidth, this.host.clientHeight)) this.lastView[0] = NaN; /* sky:render */
    }
    /**
     * The only animation loop. Each tick advances the walker, the view smoothing and any ambient modules
     * (agent avatars), then renders only when something visible changed. It reschedules itself while the
     * player moves, the view is still settling, or an ambient module still animates. Otherwise it stops;
     * input, resize and content updates restart it. No allocations on the steady walking path.
     */
    private draw=():void=>{
        if(this.scheduled){cancelAnimationFrame(this.frame);this.scheduled=false;}
        this.frame=0;
        if(this.disposed||!this.renderer||this.contextLost)return; // agent-devs fix 1: nothing to draw into
        const now=performance.now();
        const wasIdle=this.idle;
        // After an idle gap the elapsed time is not motion time: advance one nominal frame.
        const delta=this.idle?1/60:Math.min((now-this.lastFrame)/1000,0.1);this.lastFrame=now;this.idle=false;
        const w=this.host.clientWidth,h=this.host.clientHeight;
        if(!w||!h){this.idle=true;return;}
        let moving=false,coasting=false;
        if(this.navigation==='walk'&&this.walker){
            const before=this.walker.pose;const bx=before.x,bz=before.z,byaw=before.yaw,bpitch=before.pitch;
            this.walker.step(delta);
            const pose=this.walker.pose;
            moving=pose.x!==bx||pose.z!==bz||pose.yaw!==byaw||pose.pitch!==bpitch;
            // Keys held against a wall: keep ticking (velocity may change) but nothing to draw.
            if(this.walker.coasting)coasting=true;
            if(this.walker.cameraOwned){
                // Focus mode drives the camera (eased flight to/from a screen); keep drawing while it flies.
                this.smoother.snap(pose);
                if(this.walker.flying)moving=true;
                if(this.walker.cameraOwned!==this.focusDrawn){this.focusDrawn=this.walker.cameraOwned;moving=true;}
            }else{
                if(this.focusDrawn){this.focusDrawn=false;moving=true;}
                const view=this.smoother.step(pose,delta);
                this.camera.position.set(view.x,this.walker.eye??1.75,view.z);this.camera.rotation.set(view.pitch,view.yaw,0,'YXZ');
            }
            if(!this.smoother.settled(pose))moving=true;
            this.emitPose(pose,now,moving);
            if(moving)this.walked(pose); // w3:render — shadow box follows the player; near screens resume (checked per metre walked)
        }
        if(moving){
            if(this.sharpTimer!==undefined){window.clearTimeout(this.sharpTimer);this.sharpTimer=undefined;}
            if(this.sharpStep){if(this.scaleStep===0){this.applyScale(this.sharpStep);this.scaleChangedAt=now;}this.sharpStep=0;}
        }
        let animating=false;
        if(this.ambientTicks.size){const t=now/1000;for(const tick of this.ambientTicks)if(tick(t))animating=true;}
        const ambientFrame=animating&&now-this.lastAmbientRender>=AMBIENT_FRAME_MS;
        if(moving||this.needsRender||ambientFrame){
            this.needsRender=false;
            if(ambientFrame||!moving)this.lastAmbientRender=now;
            this.uploadDirty();
            /* space:rooms C: test hook, triangles of every pass of one frame (the composer's last pass alone is a 1-triangle quad) */ const tri=(this.renders&15)===0,ar=this.renderer.info.autoReset;if(tri){this.renderer.info.autoReset=false;this.renderer.info.reset();}if(this.skyFx)this.skyFx.render();else this.renderer.render(this.scene,this.camera);if(tri){this.renderer.domElement.dataset.frameTriangles=String(this.renderer.info.render.triangles);this.renderer.info.autoReset=ar;}this.renders++;this.lastDrawnAt=now;this.fpsTick(); // w3:fps; sky:render
            this.updateOverlays(w,h,now,moving);
            this.governResolution(now,moving&&!wasIdle);
        }
        if(moving||animating||coasting)this.invalidate(false);
        else{
            this.idle=true;
            // Settled: flush throttled inspection data and give the resolution back.
            if(this.dataPending)this.updateOverlays(w,h,now,false);
            // A still view is redrawn at full resolution after a short pause. The step is remembered for the next walk.
            if(this.scaleStep&&this.sharpTimer===undefined)this.sharpTimer=window.setTimeout(()=>{
                this.sharpTimer=undefined;if(this.disposed||!this.idle||!this.scaleStep)return;
                this.sharpStep=this.scaleStep;this.applyScale(0);this.invalidate();
            },SHARPEN_DELAY_MS);
        }
    };
    /** Tell the host about the pose: throttled while walking, always once when it stops. No allocation. */
    private emitPose(pose:PlayerPose,now:number,moving:boolean):void{
        const l=this.lastPose;
        if(pose.x!==l.x||pose.z!==l.z||pose.yaw!==l.yaw||pose.pitch!==l.pitch){l.x=pose.x;l.z=pose.z;l.yaw=pose.yaw;l.pitch=pose.pitch;l.pending=true;}
        if(l.pending&&(!moving||now-l.at>=POSE_INTERVAL_MS)){l.pending=false;l.at=now;this.setData('playerPose',`${pose.x.toFixed(2)},${pose.z.toFixed(2)},${pose.yaw.toFixed(2)}`);this.options.onPose?.(pose);}
    }
    /**
     * Screen-space labels follow the view every rendered frame (transform only: no layout). Test/inspection
     * data (dataset JSON) is throttled while moving and written once more when the view settles.
     */
    private updateOverlays(w:number,h:number,now:number,moving:boolean):void{
        this.updateAim(); // world-ui r4: a few screen planes per drawn frame (screens can appear while the view is still)
        const e=this.camera.matrixWorld.elements,v=this.lastView;
        let same=v[16]===w&&v[17]===h&&v[18]===this.peerVersion;
        for(let i=0;i<16&&same;i++)if(v[i]!==e[i])same=false;
        if(same&&!this.dataPending)return;
        if(!same){
            for(let i=0;i<16;i++)v[i]=e[i];v[16]=w;v[17]=h;v[18]=this.peerVersion;
            this.placeLabels(w,h);
        }
        if(moving&&now-this.lastData<DATA_INTERVAL_MS){this.dataPending=true;return;}
        this.dataPending=false;this.lastData=now;
        this.publishView(w,h);
    }
    /** world-ui (r4/1): is the crosshair (view centre) on a screen? The crosshair hint hides then (the monitor card says what to do). */
    private aimRay = new THREE.Raycaster(); private aimCentre = new THREE.Vector2(0, 0);
    private updateAim():void{
        let aim='';
        if(this.navigation==='walk'&&this.screens.size){
            this.aimRay.setFromCamera(this.aimCentre,this.camera);
            const hit=this.aimRay.intersectObjects([...this.screens.values()],false)[0];
            if(hit&&hit.distance < AIM_REACH_M)aim=String(hit.object.userData.screenOf??'screen');
        }
        const d=this.renderer.domElement.dataset;
        if((d.aimScreen??'')!==aim){if(aim)d.aimScreen=aim;else delete d.aimScreen;}
    }
    private placeLabels(w:number,h:number):void{
        const {a,b}=this.tmp;
        // t3:polish2 — project every label, then lay the visible ones out in screen space so they never pile up.
        // w3:look — open-world overview: short chips anchored just above their object; overlapping ones hide (no stacking).
        const chips=this.chipLabels();
        const items:Array<{label:HTMLButtonElement;x:number;y:number;w:number;h:number;priority:number}>=[];
        for(const label of this.labels){
            const action = label.dataset.workstation as string;
            const root = this.rootFor(action);
            if (!root) continue;
            const kind = this.entities.get(action)?.entity.kind;
            // world-ui r4/3: walking, a desk's name is on its own monitor. While the idle card shows it the floating label hides;
            // otherwise the label sits just above the monitor bezel (not in the sky).
            const walkDesk = this.navigation==='walk' && kind==='station' && !chips && this.idleDeskLabelHides;
            if (walkDesk && !(this.terminalFrames[action]?.lines.length)) { if(this.labelPos.get(label)!==-1){this.labelPos.set(label,-1);label.style.visibility='hidden';} continue; }
            const bezel = walkDesk ? this.screens.get(action) : undefined;
            const lift = chips ? (kind==='station' ? 2.25 : (root.userData.labelHeight ?? 2.9) * 0.9) : root.userData.labelHeight ?? (this.navigation==='walk'?2.55:2.9);
            const p=bezel ? bezel.localToWorld(a.set(0,(bezel.geometry as THREE.PlaneGeometry).parameters.height/2+0.07,0)).project(this.camera)
                : a.copy(root.position).add(b.set(0,lift,chips&&kind==='station'?-.36:-.3).applyAxisAngle(THREE.Object3D.DEFAULT_UP,root.rotation.y)).project(this.camera);
            const mesh = this.screens.get(action);
            const distance = mesh ? this.camera.position.distanceTo(mesh.getWorldPosition(b)) : undefined;
            const x=Math.round((p.x*0.5+0.5)*w*2)/2,y=Math.round((-p.y*0.5+0.5)*h*2)/2;
            if(!workstationLabelVisible(this.navigation, p.z, distance)){ if(this.labelPos.get(label)!==-1){this.labelPos.set(label,-1);label.style.visibility='hidden';} continue; }
            let size=this.labelSize.get(label);
            if(!size||!size.w){size={w:label.offsetWidth||100,h:label.offsetHeight||26};this.labelSize.set(label,size);}
            items.push({label,x,y,w:size.w,h:size.h,priority:kind==='station'?1:2});
        }
        if(chips){
            // promise:onboarding (6) — a desk marker never sits on a room's doorway sign: it moves up just clear of it.
            const signs=this.signRects().map(s=>s.rect).filter((r):r is NonNullable<typeof r>=>!!r);
            if(signs.length)for(const item of items)avoidRects(item,signs,6);
            for(const item of declutterLabels(items)){
                if(!item.hidden){this.applyLabel(item.label,item.x,item.y);continue;}
                if(this.labelPos.get(item.label)!==-1){this.labelPos.set(item.label,-1);item.label.style.visibility='hidden';}
            }
            return;
        }
        for(const item of layoutLabels(items))this.applyLabel(item.label,item.x,item.y);
    }
    private applyLabel(label:HTMLButtonElement,x:number,y:number):void{
        const placed=x*65536+y;
        // Only touch the style when it changed. left/top stay fixed; the move is a compositor-only transform.
        if(this.labelPos.get(label)!==placed){
            this.labelPos.set(label,placed);
            label.style.left='0px';label.style.top='0px';label.style.transform=`translate(${x}px, ${y}px) translate(-50%, -50%)`;label.style.visibility='visible';
        }
    }
    private rootFor(action:string):THREE.Object3D|undefined{return this.entities.get(action)?.built.root;}
    private publishView(w:number,h:number):void{
        const {a}=this.tmp;
        const toScreen=(v:THREE.Vector3):{x:number;y:number}=>({x:(v.x*.5+.5)*w,y:(-v.y*.5+.5)*h});
        this.setData('peerPositions',JSON.stringify(Object.fromEntries([...this.peerAvatars].map(([id,avatar])=>{
            const p=avatar.root.localToWorld(a.set(0,1.55,0)).project(this.camera);
            return [id,{name:avatar.member.name,...avatar.member.pose,drawnX:avatar.root.position.x,drawnZ:avatar.root.position.z,screenX:(p.x*.5+.5)*w,screenY:(-p.y*.5+.5)*h,visible:p.z>=-1&&p.z<=1&&Math.abs(p.x)<1&&Math.abs(p.y)<1}];
        }))));
        const targets: Record<string, { x: number; y: number; visible: boolean }> = {};
        const sightRay = new THREE.Raycaster(); // r3
        for(const label of this.labels){
            const action = label.dataset.workstation as string;
            const mesh = this.screens.get(action);
            if (!mesh || !this.rootFor(action)) continue;
            const world = mesh.getWorldPosition(new THREE.Vector3()), projected = mesh.getWorldPosition(a).project(this.camera);
            const inFrame = projected.z >= -1 && projected.z <= 1 && Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1;
            // r3: 'visible' means in real sight, not only inside the view frustum: a monitor behind the shell's walls or ceiling
            // (Kyoto desk 2, lighthouse desks 1-4) was reported visible, so probes and testers clicked a ceiling pixel.
            let sight = inFrame;
            if (inFrame && this.navigation === 'walk' && this.shellRoot) {
                const dir = world.clone().sub(this.camera.position), dist = dir.length(); sightRay.set(this.camera.position, dir.normalize()); sightRay.far = dist;
                // ...and no other workstation (a web wall in front of a desk, Kyoto w1/desk 4) is the first thing on that line
                sight = !this.behindShell(dist, sightRay) && ((): boolean => {
                    for (const h of sightRay.intersectObjects(this.roots, true)) {
                        let n: THREE.Object3D | null = h.object; while (n && !n.userData.workstation) n = n.parent;
                        if (n?.userData.workstation) return n.userData.workstation === action;
                    }
                    return false; // the screen itself was not hit: you see its back (Kyoto desk 4 from the spawn)
                })();
            }
            targets[action] = { ...toScreen(projected), visible: sight };
        }
        // Old keys: terminalX/Y follow 'terminal', else the world's first station.
        const first=targets.terminal??targets[[...this.stationNumbers.keys()][0]??''];
        if(first){this.setData('terminalX',String(first.x));this.setData('terminalY',String(first.y));}
        this.setData('stationTargets',JSON.stringify(targets));
        const quad=(mesh:THREE.Mesh,x:number,y:number)=>[[-x,y],[x,y],[x,-y],[-x,-y]].map(([qx,qy])=>toScreen(mesh.localToWorld(a.set(qx,qy,0)).project(this.camera)));
        const half=(mesh:THREE.Mesh)=>{const g=(mesh.geometry as THREE.PlaneGeometry).parameters;return [g.width/2,g.height/2] as const;};
        const of=(kind:WorldEntity['kind'])=>[...this.entities.values()].filter(item=>item.entity.kind===kind&&item.built.screen);
        this.setData('terminalQuads',JSON.stringify(Object.fromEntries(of('station').map(item=>[item.entity.id,quad(item.built.screen!,...half(item.built.screen!))]))));
        const code=this.screens.get('code')??of('review-screen')[0]?.built.screen;if(code)this.setData('codeReviewQuad',JSON.stringify(quad(code,...half(code))));
        const web=this.screens.get('web')??of('web-wall')[0]?.built.screen;if(web)this.setData('webQuad',JSON.stringify(quad(web,...half(web))));
        // promise:share (L7) — data boards: the note each board prints and where it is on screen (inspection for the real-browser check).
        const boards:Array<{id:string;note:string;box:number[];visible:boolean}>=[];
        for(const item of this.entities.values()){if(item.entity.kind!=='decor')continue;let board:THREE.Mesh|undefined;item.built.root.traverse(n=>{if(!board&&(n as THREE.Mesh).isMesh&&typeof n.userData.note==='string')board=n as THREE.Mesh;});if(!board)continue;
            const [bx,by]=half(board);const front=Math.max(...[[-bx,by],[bx,by],[bx,-by],[-bx,-by]].map(([qx,qy])=>Math.abs(board!.localToWorld(a.set(qx,qy,0)).project(this.camera).z)));const pts=quad(board,bx,by); /* space:arrange: visible only when EVERY corner is in front of the camera (a board straddling the camera projects to a huge, meaningless box) */const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y);const box=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)].map(Math.round);
            boards.push({id:item.entity.id,note:board.userData.note as string,box,visible:front<=1&&box[2]>0&&box[0]<w&&box[3]>0&&box[1]<h});}
        this.setData('boardNotes',JSON.stringify(boards));
        this.setData('webQuads',JSON.stringify(Object.fromEntries(of('web-wall').map(item=>[item.entity.id,quad(item.built.screen!,...half(item.built.screen!))])))); // promise-agent: every web wall's screen on the page
    }
    resetCamera():void{if(this.navigation==='walk'){this.walker?.reset();this.invalidate();return;}cancelAnimationFrame(this.focusFrame);this.focus=undefined;this.focusWeight=0;this.state={azimuth:0.56,elevation:0.61,distance:24};this.positionCamera();this.options.onCameraChange({...this.state});}
    dispose():void{
        if(this.renderer?.domElement.dataset.glassUi)clearGlassUi(); // glass: no world = the old overlay styles (review 4)
        this.setPeers([]);
        this.pointerView?.dispose();this.pointerView=undefined; // promise:share
        this.disposed=true;cancelAnimationFrame(this.focusFrame);for(const s of [...this.terminalSurfaces.values(),...this.linkedSurfaces.values()])s.source?.dispose();this.walker?.dispose();cancelAnimationFrame(this.frame);if(this.sharpTimer!==undefined)window.clearTimeout(this.sharpTimer);this.scheduled=false;this.observer?.disconnect();this.cleanup.forEach(fn=>fn());this.labels.forEach(label=>label.remove());
        this.scene.traverse(node=>{if(node instanceof THREE.Mesh){node.geometry.dispose();const ms=Array.isArray(node.material)?node.material:[node.material];ms.forEach(m=>{(m as THREE.MeshStandardMaterial).map?.dispose();m.dispose();});}});
        this.skyFx?.dispose();this.skyFx=undefined; // sky:render
        this.lookEnv?.dispose();this.lookEnv=undefined; // beauty:foundation
        this.neutralSky?.dispose();this.neutralSky=undefined; // promise:onboarding
        for(const k of this.kitShells.values()){if(k.root.parent!==this.worldRoot)disposeTree(k.root);k.env.dispose();}this.kitShells.clear(); // sky:merge M1
        this.rail?.dispose(); // HQ floors
        if(this.renderer){this.renderer.dispose();this.renderer.domElement.remove();}
    }
}
