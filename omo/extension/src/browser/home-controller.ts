/**
 * ide-home — the glue between the World widget and "feel like home". The widget calls three marked hooks:
 *   start()        after its first initialize(): decide home / reopen / seat / legacy (home-logic.ts decideHome)
 *   roomReady()    whenever a room exists for a real project: seat the person (if they did not stand up before)
 *   render bits    homeShown / homeProps for the home screen overlay
 * Opening a project = Theia's own workspace open (same window), so Theia's file tree, editor, terminal, git and
 * recent-workspaces all follow. A project with no room gets the starter penthouse straight away (no world wizard):
 * the world is the background of work, not a setup step.
 */
import URI from '@theia/core/lib/common/uri';
import type { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import type { FileDialogService } from '@theia/filesystem/lib/browser/file-dialog/file-dialog-service';
import type { FileService } from '@theia/filesystem/lib/browser/file-service';
import type { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import type { HomeInfo, OmoHomeService } from '../common/home-protocol';
import type { WorldSpec } from '../common/world-model';
import { decideHome, homeEnabled, LAST_PROJECT_KEY, pickStartFile, seatPose, SKIP_REOPEN_KEY } from './home-logic';
import type { HomeScreenProps } from './home-screen';
import type { OmoSeatService } from './seat-service';
import type { OmoClaudePanel } from './claude-panel';

export interface HomeHost {
    project(): URI | undefined;
    hasRoom(): boolean;
    /** Create the room with the starter world (no wizard). */
    createStarterRoom(): Promise<void>;
    world(): WorldSpec | undefined;
    /** Put the walker at a standing pose (instant) — the seat at desk 1. */
    placeAt(pose: { x: number; z: number; yaw: number; pitch: number }): void;
    /** Leave the old first-run screens alone (legacy) or hide them (home handles the first run). */
    update(): void;
}
export interface HomeDeps {
    service?: OmoHomeService;
    workspace: WorkspaceService;
    dialogs: FileDialogService;
    files: FileService;
    editors: EditorManager;
    seat: OmoSeatService;
    claude?: OmoClaudePanel;
}

function local(): Storage | undefined { try { return window.localStorage; } catch { return undefined; } }
function session(): Storage | undefined { try { return window.sessionStorage; } catch { return undefined; } }

export class HomeController {
    /** 'pending' until start() decided; then the decision. */
    phase: 'pending' | 'home' | 'seat' | 'legacy' = 'pending';
    info?: HomeInfo;
    busy = '';
    error = '';
    private seatedOnce = false;
    constructor(private readonly host: HomeHost, private readonly deps: HomeDeps) {}

    get enabled(): boolean { return !!this.deps.service && homeEnabled(local()); }
    /** The home screen covers the window (and the old first-run screens stay hidden). */
    get homeShown(): boolean { return this.phase === 'home'; }
    /** The old onboarding (first minute / 3-step flow) must not show: home or seat decided. */
    get suppressOnboarding(): boolean { return this.phase === 'home' || this.phase === 'seat' || this.phase === 'pending' && this.enabled; }

    async start(): Promise<void> {
        if (!this.enabled) { this.phase = 'legacy'; this.host.update(); return; }
        const project = this.host.project();
        try {
            this.info = await this.deps.service!.describe({ root: project?.path.fsPath() });
        } catch { this.phase = 'legacy'; this.host.update(); return; }
        const last = local()?.getItem(LAST_PROJECT_KEY) ?? undefined;
        const decision = decideHome({ enabled: true, isHome: this.info.isHome, hasRoom: this.host.hasRoom(), lastProject: last, currentProject: project?.path.fsPath(),
            skipReopen: session()?.getItem(SKIP_REOPEN_KEY) === '1' });
        if (decision === 'reopen' && last && await this.exists(last)) { this.open(last); return; }
        if (decision === 'reopen' || decision === 'home') { this.phase = 'home'; this.host.update(); return; }
        if (decision === 'legacy') { this.phase = 'legacy'; this.host.update(); return; }
        this.phase = 'seat';
        try { local()?.setItem(LAST_PROJECT_KEY, project!.path.fsPath()); } catch { /* private mode */ }
        this.host.update();
        if (!this.host.hasRoom()) await this.host.createStarterRoom();
        this.roomReady();
    }

    /** A room exists for a real project. Seat the person once per load (unless they prefer standing), open a file. */
    roomReady(): void {
        if (this.phase !== 'seat' || !this.host.hasRoom()) return;
        this.deps.seat.setAvailable(true);
        if (this.seatedOnce) return;
        this.seatedOnce = true;
        const pose = seatPose(this.host.world());
        if (pose) this.host.placeAt(pose);
        if (this.deps.seat.preferSeated) { this.deps.seat.sit(false); void this.openStartFile(); }
        void this.deps.claude?.reveal(false);
    }

    private async openStartFile(): Promise<void> {
        const root = this.host.project();
        if (!root) return;
        try {
            if (this.deps.editors.all.length) return;
            const stat = await this.deps.files.resolve(root);
            const names = (stat.children ?? []).filter(c => c.isFile).map(c => c.name);
            const pick = pickStartFile(names);
            if (pick) await this.deps.editors.open(root.resolve(pick), { mode: 'activate' });
        } catch { /* nothing to open */ }
    }

    private async exists(path: string): Promise<boolean> { try { return !!(await this.deps.files.exists(URI.fromFilePath(path))); } catch { return false; } }

    /** Open a folder as THE project (same window, Theia reloads onto it). */
    open(path: string): void {
        try { session()?.removeItem(SKIP_REOPEN_KEY); local()?.setItem(LAST_PROJECT_KEY, path); } catch { /* private mode */ }
        this.busy = `Opening ${path.split('/').pop() ?? 'project'}…`; this.host.update();
        this.deps.workspace.open(URI.fromFilePath(path), { preserveWindow: true });
    }
    readonly openFolder = (): void => { void (async () => {
        const start = this.info?.home ? await this.deps.files.resolve(URI.fromFilePath(this.info.home)).catch(() => undefined) : undefined;
        const picked = await this.deps.dialogs.showOpenDialog({ title: 'Open a project folder', openLabel: 'Open', canSelectFiles: false, canSelectFolders: true }, start);
        if (picked) this.open(picked.path.fsPath());
    })(); };
    readonly clone = (url: string): void => { void this.run(`Cloning ${url}…`, async () => { const r = await this.deps.service!.clone({ url }); this.open(r.path); }); };
    readonly sample = (): void => { void this.run('Making the sample project…', async () => { const r = await this.deps.service!.createSample(); this.open(r.path); }); };
    readonly explore = (): void => { try { session()?.setItem(SKIP_REOPEN_KEY, '1'); } catch { /* private mode */ } this.phase = 'legacy'; this.host.update(); };
    /** "Open project…" from the palette / File menu while working: back to the home screen. */
    showHome(): void {
        try { session()?.setItem(SKIP_REOPEN_KEY, '1'); } catch { /* private mode */ }
        this.phase = 'home'; this.error = ''; this.busy = '';
        void this.deps.service?.describe({ root: this.host.project()?.path.fsPath() }).then(i => { this.info = { ...i, isHome: true }; this.host.update(); });
        this.host.update();
    }
    private async run(label: string, action: () => Promise<void>): Promise<void> {
        if (this.busy) return;
        this.busy = label; this.error = ''; this.host.update();
        try { await action(); } catch (e) { this.busy = ''; this.error = e instanceof Error ? e.message.replace(/^Request '\w+' failed\s*/, '') : String(e); this.host.update(); }
    }
    homeProps(): HomeScreenProps {
        return { info: this.info, busy: this.busy, error: this.error, onOpenFolder: this.openFolder, onClone: this.clone, onSample: this.sample,
            onOpenProject: path => this.open(path), onExplore: this.explore };
    }
}
