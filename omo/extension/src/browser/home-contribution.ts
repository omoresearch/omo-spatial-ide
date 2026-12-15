/**
 * ide-home — commands, keys, menus and status for "feel like home".
 *   Omo: Sit at desk / Stand up (Alt+Shift+D toggles; status bar item; clicking the World tab while seated stands up)
 *   Claude: Ask Claude about this project (Ctrl+Alt+I / Cmd+Alt+I, as VS Code's chat) — opens the Claude panel, starts nothing
 *   File: Open Folder… (Theia hides it from the browser palette and File menu; newcomers searched for exactly that)
 *   Omo: Open project… — back to the home screen (open / clone / sample / your projects)
 */
import { injectable, inject } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry } from '@theia/core/lib/common/command';
import { MenuContribution, MenuModelRegistry } from '@theia/core/lib/common/menu';
import { KeybindingContribution, KeybindingRegistry } from '@theia/core/lib/browser/keybinding';
import { CommonMenus } from '@theia/core/lib/browser/common-menus';
import { FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { ApplicationShell } from '@theia/core/lib/browser/shell/application-shell';
import { OmoSeatService, SIT_COMMAND, STAND_COMMAND, TOGGLE_SEAT_COMMAND, ASK_CLAUDE_COMMAND } from './seat-service';
import { OmoClaudePanel } from './claude-panel';
import { OmoHomeService } from '../common/home-protocol'; // r5: Send feedback version/platform facts
import { feedbackMailto } from './home-logic'; // r5

export const OPEN_FOLDER_COMMAND = { id: 'omo.openFolder', label: 'File: Open Folder…' };
export const OPEN_PROJECT_COMMAND = { id: 'omo.openProject', label: 'Omo: Open project… (home screen)' };
/** r5: Help > Send feedback — opens the person's mail app with a prefilled email; the app itself sends nothing. */
export const SEND_FEEDBACK_COMMAND = { id: 'omo.sendFeedback', label: 'Help: Send feedback…' };
export const CLAUDE_REVEAL_COMMAND = { id: 'omo.claude.reveal' };
export const HOME_SHOW_EVENT = 'omo:home-show';
/** Theia's "Go to Symbol in Workspace…" (monaco workspace-symbol-command). */
export const WORKSPACE_SYMBOLS_COMMAND_ID = 'languages.workspace.symbol';

@injectable()
export class OmoHomeContribution implements CommandContribution, KeybindingContribution, MenuContribution, FrontendApplicationContribution {
    @inject(OmoSeatService) protected readonly seat!: OmoSeatService;
    @inject(OmoClaudePanel) protected readonly claude!: OmoClaudePanel;
    @inject(OmoHomeService) protected readonly home!: OmoHomeService; // r5
    @inject(ApplicationShell) protected readonly shell!: ApplicationShell;

    onStart(): void {
        // r5 (persona l1, Retina): moving between screens (or a scale change) can change devicePixelRatio
        // without a CSS-size resize; terminals then keep a grid fitted for the old scale and draw clipped
        // at 2x. Re-watch the new ratio and turn the change into a resize, which refits every terminal.
        const watchDpr = (): void => {
            const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
            const onChange = (): void => { window.dispatchEvent(new Event('resize')); watchDpr(); };
            if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange, { once: true });
            else if (typeof mq.addListener === 'function') { const once = (): void => { mq.removeListener?.(once); onChange(); }; mq.addListener(once); }
        };
        watchDpr();
        // Alt+Shift+D anywhere (also on the world canvas, which keeps most keys for itself): sit / stand.
        window.addEventListener('keydown', event => {
            if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.code !== 'KeyD' || !this.seat.available) return;
            event.preventDefault(); event.stopImmediatePropagation();
            if (!event.repeat) this.toggle();
        }, true);
        // While seated, the World tab is the way to stand up; the world itself never takes focus (it is the background).
        document.addEventListener('pointerdown', event => {
            if (this.seat.seated && (event.target as Element | null)?.closest?.('#shell-tab-omo-world')) { event.preventDefault(); this.stand(); }
        }, true);
        document.addEventListener('focusin', event => {
            const t = event.target as HTMLElement | null;
            if (this.seat.seated && t?.closest?.('.omo-world-widget') && !t.closest('.omo-home')) t.blur();
        }, true);
    }

    private stand(): void {
        this.seat.stand();
        void this.shell.activateWidget('omo-world').then(() => {
            window.setTimeout(() => document.querySelector<HTMLCanvasElement>('canvas[data-testid="omo-world-canvas"]')?.focus({ preventScroll: true }), 120);
        });
    }
    private sit(): void { this.seat.sit(); }
    private toggle(): void { if (this.seat.seated) this.stand(); else this.sit(); }

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(SIT_COMMAND, { isEnabled: () => this.seat.available, isVisible: () => this.seat.available && !this.seat.seated, execute: () => this.sit() });
        commands.registerCommand(STAND_COMMAND, { isEnabled: () => this.seat.available, isVisible: () => this.seat.available && this.seat.seated, execute: () => this.stand() });
        commands.registerCommand(TOGGLE_SEAT_COMMAND, { isEnabled: () => this.seat.available, execute: () => this.toggle() });
        commands.registerCommand(ASK_CLAUDE_COMMAND, { execute: () => this.claude.reveal(true) });
        commands.registerCommand(CLAUDE_REVEAL_COMMAND, { execute: () => this.claude.reveal(false) });
        commands.registerCommand(OPEN_FOLDER_COMMAND, { execute: () => commands.executeCommand('workspace:openFolder') });
        commands.registerCommand(OPEN_PROJECT_COMMAND, { execute: () => { if (this.seat.seated) this.seat.stand(false); window.dispatchEvent(new CustomEvent(HOME_SHOW_EVENT)); } });
        commands.registerCommand(SEND_FEEDBACK_COMMAND, { execute: () => { void this.sendFeedback(); } });
    }
    /** r5: prefilled email to support@omo.space (version + OS) in the person's own mail app. Nothing is sent automatically. */
    private async sendFeedback(): Promise<void> {
        let version = 'unknown', platform = 'unknown';
        try { const info = await this.home.describe({}); version = info.appVersion; platform = info.appPlatform; } catch { /* unknown facts, still open the email */ }
        window.open(feedbackMailto(version, platform));
    }
    registerKeybindings(keybindings: KeybindingRegistry): void {
        keybindings.registerKeybinding({ command: ASK_CLAUDE_COMMAND.id, keybinding: 'ctrlcmd+alt+i' });
        // r4 (persona n1, 1.5 min lost): the home screen says Ctrl/Cmd+O opens a folder, as in VS Code, but in the browser build
        // Theia gives Ctrl+O to "Go to symbol in workspace" (a '#' picker). Ctrl/Cmd+O opens a folder; symbols move to
        // Ctrl/Cmd+T (VS Code's key for it). Runs after Theia's own contributions, so the unregister finds them.
        keybindings.unregisterKeybinding('ctrlcmd+o');
        keybindings.registerKeybinding({ command: OPEN_FOLDER_COMMAND.id, keybinding: 'ctrlcmd+o' });
        keybindings.registerKeybinding({ command: WORKSPACE_SYMBOLS_COMMAND_ID, keybinding: 'ctrlcmd+t' });
    }
    registerMenus(menus: MenuModelRegistry): void {
        menus.registerMenuAction(CommonMenus.FILE_OPEN, { commandId: OPEN_FOLDER_COMMAND.id, label: 'Open Folder…', order: 'a0' });
        menus.registerMenuAction(CommonMenus.FILE_OPEN, { commandId: OPEN_PROJECT_COMMAND.id, label: 'Open Project (Omo home)…', order: 'a00' });
        menus.registerMenuAction(CommonMenus.VIEW_LAYOUT, { commandId: TOGGLE_SEAT_COMMAND.id, label: 'Sit at Desk / Stand Up' });
        menus.registerMenuAction(CommonMenus.HELP, { commandId: SEND_FEEDBACK_COMMAND.id, label: 'Send Feedback…', order: 'a0' }); // r5
    }
}
