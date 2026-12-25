/**
 * r6 (IDE reset round 2) — the page side of the Omo desktop app (packaging/desktop). Active only when the sandboxed
 * preload exposed `window.omoDesktop`; the browser build is unchanged.
 *
 *   - Native open/save dialogs: FileDialogService is rebound to NativeFileDialogService, so Theia's own File > Open
 *     Folder / Open File / Save As, the home screen and "Choose your project folder" all use the macOS/Windows dialog.
 *   - Menu bar clicks arrive as Theia command ids (`onCommand`) and run through the CommandRegistry.
 *   - Open Recent: the workspace server's recent list is sent to the shell, which builds the native submenu and the
 *     dock's recent items.
 *   - Two commands the browser build never needed: New File (untitled, Cmd+N) and New Project (native dialog → an empty
 *     folder with a README → opened as the project, where the person lands seated in the world).
 */
import { injectable, inject } from '@theia/core/shared/inversify';
import URI from '@theia/core/lib/common/uri';
import { StopReason } from '@theia/core/lib/common/frontend-application-state'; // look7
import { CommandContribution, CommandRegistry } from '@theia/core/lib/common/command';
import { FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { MessageService } from '@theia/core/lib/common/message-service';
import { MaybeArray } from '@theia/core/lib/common/types';
import { FileUri } from '@theia/core/lib/common/file-uri';
import type { FileStat } from '@theia/filesystem/lib/common/files';
import { FileDialogService } from '@theia/filesystem/lib/browser/file-dialog/file-dialog-service';
import type { OpenFileDialogProps, SaveFileDialogProps } from '@theia/filesystem/lib/browser/file-dialog/file-dialog';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';

export interface OmoDesktopBridge {
    platform: string;
    openDialog(options: Record<string, unknown>): Promise<string[] | undefined>;
    saveDialog(options: Record<string, unknown>): Promise<string | undefined>;
    newProject(): Promise<string | undefined>;
    setRecent(list: string[]): Promise<boolean>;
    info(): Promise<Record<string, string>>;
    revealLog(): Promise<unknown>;
    onCommand(listener: (id: string) => void): () => void;
}

/** The desktop shell's bridge, or undefined in a normal browser tab. */
export function desktopBridge(): OmoDesktopBridge | undefined {
    try {
        const b = (window as unknown as { omoDesktop?: OmoDesktopBridge }).omoDesktop;
        return b && typeof b.openDialog === 'function' ? b : undefined;
    } catch { return undefined; }
}

/**
 * host-lock: Cmd+Q hung with a false "You have unsaved changes" sheet. The page is Theia's BROWSER build, but inside the
 * desktop app its user agent says Electron, so Theia's WorkspaceService takes its Electron path: onWillStop returns a
 * veto ("set workspace root as most recently used") instead of saving in onStop. The browser build cannot run veto
 * actions, so it blocks the unload, Electron fires will-prevent-unload and the app waits on that sheet, its server
 * already stopping, the next launch blocked behind it. Save the recent folder in onStop (the browser path) and never veto.
 * Real unsaved editors still ask (that veto is CommonFrontendContribution's, untouched).
 */
@injectable()
export class OmoWorkspaceService extends WorkspaceService {
    override onStop(): void { this.setMostRecentlyUsedWorkspace(); }
    override onWillStop(): undefined { return undefined; }
    /** look7: Theia set the address first and asked about unsaved files second, so after Cancel a reload opened the other project. */
    protected override reloadWindow(workspacePath: string): void {
        void (async () => {
            if (!await this.windowService.isSafeToShutDown(StopReason.Reload)) return;
            this.setURLFragment(workspacePath); this.windowService.setSafeToShutDown(); this.windowService.reload();
        })();
    }
}

export const DESKTOP_NEW_FILE = { id: 'omo.desktop.newFile', label: 'File: New File' };
export const DESKTOP_NEW_PROJECT = { id: 'omo.desktop.newProject', label: 'File: New Project…' };
export const DESKTOP_CLEAR_RECENT = { id: 'omo.desktop.clearRecent' };

/** Native dialogs (desktop app only). Filters: Theia's { label: [ext] } map becomes Electron's [{ name, extensions }]. */
@injectable()
export class NativeFileDialogService implements FileDialogService {
    async showOpenDialog(props: OpenFileDialogProps & { canSelectMany: true }, folder?: FileStat): Promise<MaybeArray<URI> | undefined>;
    async showOpenDialog(props: OpenFileDialogProps, folder?: FileStat): Promise<URI | undefined>;
    async showOpenDialog(props: OpenFileDialogProps, folder?: FileStat): Promise<MaybeArray<URI> | undefined> {
        const bridge = desktopBridge(); if (!bridge) return undefined;
        const filters = props.filters ? Object.entries(props.filters).map(([name, extensions]) => ({ name, extensions })) : undefined;
        const paths = await bridge.openDialog({ title: props.title, openLabel: props.openLabel, canSelectFiles: props.canSelectFiles ?? true,
            canSelectFolders: props.canSelectFolders ?? false, canSelectMany: props.canSelectMany ?? false, filters,
            defaultPath: folder ? FileUri.fsPath(folder.resource) : undefined });
        if (!paths?.length) return undefined;
        const uris = paths.map(p => FileUri.create(p));
        return props.canSelectMany ? uris : uris[0];
    }
    async showSaveDialog(props: SaveFileDialogProps, folder?: FileStat): Promise<URI | undefined> {
        const bridge = desktopBridge(); if (!bridge) return undefined;
        const base = folder ? FileUri.fsPath(folder.resource) : undefined;
        const p = await bridge.saveDialog({ title: props.title, saveLabel: props.saveLabel, defaultPath: base && props.inputValue ? `${base}/${props.inputValue}` : base });
        return p ? FileUri.create(p) : undefined;
    }
}

@injectable()
export class OmoDesktopContribution implements FrontendApplicationContribution, CommandContribution {
    @inject(CommandRegistry) protected readonly commands!: CommandRegistry;
    @inject(WorkspaceService) protected readonly workspace!: WorkspaceService;
    @inject(MessageService) protected readonly messages!: MessageService;

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(DESKTOP_NEW_FILE, { execute: () => this.run('workbench.action.files.newUntitledFile') });
        registry.registerCommand(DESKTOP_NEW_PROJECT, { isEnabled: () => !!desktopBridge(), execute: () => this.newProject() });
        registry.registerCommand(DESKTOP_CLEAR_RECENT, { isEnabled: () => !!desktopBridge(), execute: () => this.clearRecent() });
    }

    onStart(): void {
        const bridge = desktopBridge(); if (!bridge) return;
        document.documentElement.dataset.omoDesktop = bridge.platform || 'desktop';
        document.body.classList.add('omo-desktop');
        bridge.onCommand(id => { void this.run(id); });
        void this.syncRecent();
        this.workspace.onWorkspaceChanged(() => { void this.syncRecent(); });
    }

    private async run(id: string): Promise<void> {
        if (!this.commands.getCommand(id)) { console.warn(`[omo] menu command not available: ${id}`); return; }
        try { await this.commands.executeCommand(id); } catch (error) { this.messages.error(error instanceof Error ? error.message : String(error)); }
    }

    private async syncRecent(): Promise<void> {
        const bridge = desktopBridge(); if (!bridge) return;
        try {
            const list = (await this.workspace.recentWorkspaces()).map(u => { try { return FileUri.fsPath(new URI(u)); } catch { return ''; } }).filter(Boolean);
            await bridge.setRecent(list);
        } catch { /* the menu keeps its last list */ }
    }

    private async clearRecent(): Promise<void> {
        for (const u of await this.workspace.recentWorkspaces()) await this.workspace.removeRecentWorkspace(u);
        await this.syncRecent();
    }

    private async newProject(): Promise<void> {
        const bridge = desktopBridge(); if (!bridge) return;
        try {
            const dir = await bridge.newProject();
            if (dir) this.workspace.open(FileUri.create(dir), { preserveWindow: true });
        } catch (error) { this.messages.error(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error)); }
    }
}
