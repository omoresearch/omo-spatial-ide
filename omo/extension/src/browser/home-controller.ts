/**
 * ide-home — the glue between the World widget and "feel like home". The widget calls three marked hooks:
 *   start()        after its first initialize(): decide home / reopen / seat / legacy (home-logic.ts decideHome)
 *   roomReady()    whenever a room exists for a real project: seat the person (if they did not stand up before)
 *   render bits    homeShown / homeProps for the home screen overlay
 * Opening a project = Theia's own workspace open (same window), so Theia's file tree, editor, terminal, git and
 * recent-workspaces all follow. A project with no room gets the starter penthouse straight away (no world wizard):
 * the world is the background of work, not a setup step.
 */
import { WindowService } from '@theia/core/lib/browser/window/window-service'; // look7
import { StopReason } from '@theia/core/lib/common/frontend-application-state'; // look7
import URI from '@theia/core/lib/common/uri';
import type { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import type { FileDialogService } from '@theia/filesystem/lib/browser/file-dialog/file-dialog-service';
import type { FileService } from '@theia/filesystem/lib/browser/file-service';
import type { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import type { HomeInfo, OmoHomeService } from '../common/home-protocol';
import type { WorldSpec } from '../common/world-model';
import { decideHome, homeEnabled, LAST_PROJECT_KEY, pickCodeFile, pickStartFile, seatPose, SKIP_REOPEN_KEY } from './home-logic';
import type { HomeScreenProps } from './home-screen';
import type { OmoSeatService } from './seat-service';
import type { OmoClaudePanel } from './claude-panel';
import { worldLoadGate } from './world-load-gate'; // r6: editor first, world after

export interface HomeHost {
    project(): URI | undefined;
    hasRoom(): boolean;
    /** Create the room with the starter world (no wizard). */
    createStarterRoom(): Promise<void>;
    world(): WorldSpec | undefined;
    /** Put the walker at a standing pose (instant) — the seat at desk 1. */
    placeAt(pose: { x: number; z: number; yaw: number; pitch: number }): void;
    /** look7 K105: standing after a start, give the world the keys when nothing else has them. */
    focusWorld?(): void;
    /** Leave the old first-run screens alone (legacy) or hide them (home handles the first run). */
    update(): void;
}
export interface HomeDeps {
    service?: OmoHomeService;
    workspace: WorkspaceService;
    /** look7: asks about unsaved files before a project switch. */
    windows?: WindowService;
    dialogs: FileDialogService;
    files: FileService;
    editors: EditorManager;
    seat: OmoSeatService;
    claude?: OmoClaudePanel;
}

function local(): Storage | undefined { try { return window.localStorage; } catch { return undefined; } }
function session(): Storage | undefined { try { return window.sessionStorage; } catch { return undefined; } }

/**
 * For the first seconds after seating, keys belong to the code you landed in: when focus falls to <body> (Theia's
 * one-time trust dialog closing, a panel re-attaching), give it back to that editor. A person's own click always lands
 * on a real element, never <body>, so it is never overridden. Stops after 15 s or once the person typed anywhere.
 */
function keepKeysIn(editor: { activate?: () => void; editor?: { focus(): void }; isDisposed?: boolean }): void {
    const focus = (): void => { try { if (!editor.isDisposed) editor.editor?.focus(); } catch { /* gone */ } };
    focus();
    let typed = false;
    const onKey = (): void => { typed = true; };
    const timer = window.setInterval(() => {
        if (typed) return;
        const a = document.activeElement;
        if (!a || a === document.body) focus();
    }, 150);
    document.addEventListener('keydown', onKey, true);
    window.setTimeout(() => { window.clearInterval(timer); document.removeEventListener('keydown', onKey, true); }, 15000);
}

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
        if (!this.enabled) { this.phase = 'legacy'; worldLoadGate.open('legacy'); this.host.update(); return; }
        const project = this.host.project();
        try {
            this.info = await this.deps.service!.describe({ root: project?.path.fsPath() });
        } catch { this.phase = 'legacy'; worldLoadGate.open('legacy'); this.host.update(); return; }
        const last = local()?.getItem(LAST_PROJECT_KEY) ?? undefined;
        const decision = decideHome({ enabled: true, isHome: this.info.isHome, hasRoom: this.host.hasRoom(), lastProject: last, currentProject: project?.path.fsPath(),
            skipReopen: session()?.getItem(SKIP_REOPEN_KEY) === '1' });
        if (decision === 'reopen' && last && await this.exists(last)) {
            const why = await this.openNow(last); if (!why) return;
            this.phase = 'home'; worldLoadGate.open('home'); this.host.update(); return; // look7: it could not open: show the home screen with the reason
        }
        if (decision === 'reopen' || decision === 'home') { if (decision === 'reopen' && last) this.error = `Your last project, “${last.split('/').pop() || last}”, is not there any more. It was moved, renamed or deleted.`; /* look7 */ this.phase = 'home'; worldLoadGate.open('home'); this.host.update(); return; }
        if (decision === 'legacy') { this.phase = 'legacy'; worldLoadGate.open('legacy'); this.host.update(); return; }
        this.phase = 'seat';
        try { local()?.setItem(LAST_PROJECT_KEY, project!.path.fsPath()); } catch { /* private mode */ }
        this.host.update();
        // look2 (persona C): a project opened for the first time (no room yet) always starts seated at its code, even when
        // the person stood up in another project before; "keep standing" is for coming back to a project.
        const fresh = !this.host.hasRoom();
        if (fresh) await this.host.createStarterRoom();
        this.roomReady(fresh);
    }

    /** A room exists for a real project. Seat the person once per load (unless they prefer standing), open a file. */
    roomReady(fresh = false): void {
        if (this.phase !== 'seat' || !this.host.hasRoom()) return;
        this.deps.seat.setAvailable(true);
        if (this.seatedOnce) return;
        this.seatedOnce = true;
        const pose = seatPose(this.host.world());
        if (pose) this.host.placeAt(pose);
        if (fresh || this.deps.seat.preferSeated) { this.deps.seat.sit(false); void this.openStartFile(); }
        else { this.deps.seat.startStanding(); worldLoadGate.open('standing'); this.host.focusWorld?.(); void this.deps.claude?.reveal(false); } // r6: standing = the world is the view
    }

    private async openStartFile(): Promise<void> {
        const root = this.host.project();
        if (!root) return;
        await this.deps.seat.deskReady.catch(() => undefined); // files / terminal / Claude first, then the keys go to the code
        try {
            if (this.deps.editors.all.length) return;
            const stat = await this.deps.files.resolve(root);
            const names = (stat.children ?? []).filter(c => c.isFile).map(c => c.name);
            const pick = pickStartFile(names);
            const code = pickCodeFile(names);
            // README as context in a second tab; you land in the code with the cursor in it (first-5-minutes: every
            // newcomer's first job was finding and opening the code file).
            if (pick && pick !== code) await this.deps.editors.open(root.resolve(pick), { mode: 'open' });
            const landed = code ? await this.deps.editors.open(root.resolve(code), { mode: 'activate' })
                : pick ? await this.deps.editors.open(root.resolve(pick), { mode: 'activate' }) : undefined;
            if (landed) keepKeysIn(landed);
        } catch { /* nothing to open */ }
        finally { worldLoadGate.open('editor-ready'); } // r6: the code is open with the keys in it; now load the room
    }

    private async exists(path: string): Promise<boolean> { try { return !!(await this.deps.files.exists(URI.fromFilePath(path))); } catch { return false; } }

    /** look7: open a room from the list. A folder that was moved or deleted is said plainly, and never becomes the last project. */
    async openRoom(path: string): Promise<string | undefined> {
        if (!await this.exists(path)) return `The folder for “${path.split('/').pop() || path}” is not there any more. It was moved, renamed or deleted. Put it back, or use Open project… to pick its new place.`;
        return this.openNow(path);
    }
    /** Open a folder as THE project (same window, Theia reloads onto it). */
    open(path: string): void { void this.openNow(path); }
    /**
     * look7: ask about unsaved files first. Theia changed the page address before it asked, so after Cancel the next load
     * opened the other project, and this screen stayed on "Opening…" with every button off.
     */
    private async openNow(path: string): Promise<string | undefined> {
        const name = path.split('/').pop() || 'project', windows = this.deps.windows, uri = URI.fromFilePath(path);
        const stop = (text: string): string => { this.busy = ''; this.error = text; this.host.update(); return text; };
        this.busy = `Opening ${name}…`; this.host.update();
        // Everything slow or able to fail comes first. After the "yes" nothing waits: the page reloads at once, so the
        // unsaved-files warning is never left off in a window that stays open (review 2, R1).
        const folder = await this.deps.files.resolve(uri).then(s => s.isDirectory, () => false);
        if (!folder) return stop(`The folder for “${name}” is not there any more. It was moved, renamed or deleted.`);
        if (!windows) { this.deps.workspace.open(uri, { preserveWindow: true }); return undefined; }
        if (!await windows.isSafeToShutDown(StopReason.Reload)) return stop(`“${name}” was not opened, because you have unsaved changes. Save them, then open it again.`);
        try { session()?.removeItem(SKIP_REOPEN_KEY); local()?.setItem(LAST_PROJECT_KEY, path); } catch { /* private mode */ }
        window.location.hash = encodeURI(uri.path.toString()); // the same address Theia's WorkspaceService sets
        windows.setSafeToShutDown(); windows.reload();
        return undefined;
    }
    readonly openFolder = (): void => { void (async () => {
        const start = this.info?.home ? await this.deps.files.resolve(URI.fromFilePath(this.info.home)).catch(() => undefined) : undefined;
        const picked = await this.deps.dialogs.showOpenDialog({ title: 'Open a project folder', openLabel: 'Open', canSelectFiles: false, canSelectFolders: true }, start);
        if (picked) this.open(picked.path.fsPath());
    })(); };
    readonly clone = (url: string): void => { void this.run(`Cloning ${url}…`, async () => { const r = await this.deps.service!.clone({ url }); this.open(r.path); }); };
    readonly newProject = (name: string): void => { void this.run(`Making ${name.trim()}…`, async () => { const r = await this.deps.service!.createProject({ name }); this.open(r.path); }); };
    readonly sample = (): void => { void this.run('Making the sample project…', async () => { const r = await this.deps.service!.createSample(); this.open(r.path); }); };
    readonly explore = (): void => { try { session()?.setItem(SKIP_REOPEN_KEY, '1'); } catch { /* private mode */ } this.phase = 'legacy'; worldLoadGate.open('explore'); this.host.update(); };
    /** "Open project…" from the palette / File menu while working: back to the home screen. */
    /** look2 (persona E): home opened from a project (File > Open Project) can go back to it: Esc or "Back to <project>". */
    private returnTo?: { phase: HomeController['phase']; name: string };
    showHome(): void {
        try { session()?.setItem(SKIP_REOPEN_KEY, '1'); } catch { /* private mode */ }
        const project = this.host.project();
        this.returnTo = this.phase === 'seat' && project && this.host.hasRoom() ? { phase: this.phase, name: project.path.base } : undefined;
        this.phase = 'home'; this.error = ''; this.busy = '';
        void this.deps.service?.describe({ root: this.host.project()?.path.fsPath() }).then(i => { this.info = { ...i, isHome: true }; this.host.update(); });
        this.host.update();
    }
    /** Back to the project home was opened from (nothing reloads: the room and the desk are still there). */
    readonly back = (): void => {
        const r = this.returnTo; if (!r) return;
        this.returnTo = undefined; this.phase = r.phase; this.error = ''; this.busy = '';
        try { session()?.removeItem(SKIP_REOPEN_KEY); } catch { /* private mode */ }
        this.deps.seat.setAvailable(true); this.deps.seat.sit(false); this.host.update();
    };
    private async run(label: string, action: () => Promise<void>): Promise<void> {
        if (this.busy) return;
        this.busy = label; this.error = ''; this.host.update();
        try { await action(); } catch (e) { this.busy = ''; this.error = e instanceof Error ? e.message.replace(/^Request '\w+' failed\s*/, '') : String(e); this.host.update(); }
    }
    homeProps(): HomeScreenProps {
        return { info: this.info, busy: this.busy, error: this.error, onOpenFolder: this.openFolder, onClone: this.clone, onSample: this.sample, onNewProject: this.newProject,
            backTo: this.returnTo?.name, onBack: this.back,

            onOpenProject: path => this.open(path), onExplore: this.explore };
    }
}
