/**
 * ide-home — "seated at your desk": the familiar IDE layout with the world around it.
 *
 * Seated (the default whenever a real project is open):
 *   - Theia's own workbench is the desk: Explorer (files) left, editor centre, Terminal bottom, Claude right,
 *     command palette and status bar as in VS Code. No floating 3D screens are needed to work.
 *   - The 3D world keeps drawing BEHIND the workbench (fixed, full window) at the person's desk; the workbench is
 *     translucent glass so the room and the city show through around the code. Nothing in the world takes keys.
 *   - "Stand up" (status bar, ⌘K / palette "Omo: Stand up and walk", Alt+Shift+D) leaves the desk: the world comes
 *     to the front (immersive) and walking works as before. "Sit at desk" (same places, Alt+Shift+D) sits again.
 * The choice is remembered per device (omo.seated = 0 after a stand-up, so a person who prefers the world keeps it).
 */
import { injectable, inject, postConstruct } from '@theia/core/shared/inversify';
import { ApplicationShell } from '@theia/core/lib/browser/shell/application-shell';
import { CommandRegistry } from '@theia/core/lib/common/command';
import { StatusBar, StatusBarAlignment } from '@theia/core/lib/browser/status-bar/status-bar';
import { Emitter } from '@theia/core/lib/common/event';
import { SEATED_BODY_CLASS } from './home-logic';
import { OmoImmersiveService } from './immersive-service';
import '../../src/browser/seated.css';

export const SEATED_PREF = 'omo.seated';
export const SIT_COMMAND = { id: 'omo.sitAtDesk', label: 'Omo: Sit at desk (IDE layout)' };
export const STAND_COMMAND = { id: 'omo.standUp', label: 'Omo: Stand up and walk the world' };
export const TOGGLE_SEAT_COMMAND = { id: 'omo.toggleSeat', label: 'Omo: Sit / stand' };
export const ASK_CLAUDE_COMMAND = { id: 'omo.askClaude', label: 'Claude: Ask Claude about this project' };

function store(): Storage | undefined { try { return window.localStorage; } catch { return undefined; } }

@injectable()
export class OmoSeatService {
    @inject(ApplicationShell) protected readonly shell!: ApplicationShell;
    @inject(OmoImmersiveService) protected readonly immersive!: OmoImmersiveService;
    @inject(CommandRegistry) protected readonly commands!: CommandRegistry;
    @inject(StatusBar) protected readonly statusBar!: StatusBar;
    private _seated = false;
    private _available = false;
    private readonly changed = new Emitter<boolean>();
    readonly onDidChange = this.changed.event;

    @postConstruct()
    protected init(): void {
        this.paintStatus();
        // Seated, a click anywhere in a terminal or editor panel gives that panel the keys, as in VS Code (also on the
        // panel's padding, and for clicks that do not reach xterm's own textarea). Without it, a click on the terminal
        // could leave the keys in the editor, and a shell command was typed into source code (first-5-minutes, 6 of 9 runs).
        document.addEventListener('click', e => {
            if (!this._seated || !(e.target instanceof Element)) return;
            const panel = e.target.closest('#theia-bottom-content-panel, #theia-main-content-panel');
            if (!panel) return;
            const area = panel.id === 'theia-bottom-content-panel' ? 'bottom' : 'main';
            const widget = this.shell.getWidgets(area).find(w => w.isVisible && w.node.contains(e.target as Node));
            if (widget && !widget.node.contains(document.activeElement)) void this.shell.activateWidget(widget.id);
        });
    }

    get seated(): boolean { return this._seated; }
    /** A real project is open and its room exists (set by the World widget). */
    get available(): boolean { return this._available; }
    /** The person stood up on this device before: keep them standing on the next launch. */
    get preferSeated(): boolean { try { return store()?.getItem(SEATED_PREF) !== '0'; } catch { return true; } }

    setAvailable(on: boolean): void {
        if (this._available === on) return;
        this._available = on;
        if (!on && this._seated) this.apply(false, false);
        this.paintStatus();
    }

    /** Settles when the desk layout (files, terminal, Claude) from the last sit is in place. */
    deskReady: Promise<void> = Promise.resolve();

    sit(remember = true): void {
        if (!this._available) return;
        if (remember) { try { store()?.setItem(SEATED_PREF, '1'); } catch { /* this session only */ } }
        this.apply(true, true);
    }
    stand(remember = true): void {
        if (remember) { try { store()?.setItem(SEATED_PREF, '0'); } catch { /* this session only */ } }
        this.apply(false, true);
    }
    toggle(): void { if (this._seated) this.stand(); else this.sit(); }

    private apply(on: boolean, layout: boolean): void {
        if (this._seated === on && document.body.classList.contains(SEATED_BODY_CLASS) === on) { this.paintStatus(); return; }
        this._seated = on;
        document.body.classList.toggle(SEATED_BODY_CLASS, on);
        document.documentElement.dataset.omoSeated = String(on);
        if (on) {
            // The workbench is the desk: leave the full-window world, and show files / terminal / Claude.
            if (this.immersive.mode.enabled) this.immersive.mode.setEnabled(false);
            if (layout) this.deskReady = this.openDesk();
        } else {
            this.immersive.mode.setEnabled(true);
        }
        this.relayout();
        this.paintStatus();
        this.changed.fire(on);
    }

    /** Files left, a terminal below, Claude right: what an IDE shows on a project. Idempotent. */
    async openDesk(): Promise<void> {
        const run = async (id: string): Promise<void> => { try { if (this.commands.getCommand(id)) await this.commands.executeCommand(id); } catch { /* best effort */ } };
        await run('workbench.files.action.focusFilesExplorer');
        if (!this.shell.isExpanded('left')) this.shell.expandPanel('left');
        if (!this.shell.getWidgets('bottom').length) await run('terminal:new');
        if (!this.shell.isExpanded('bottom')) this.shell.expandPanel('bottom');
        await run('omo.claude.reveal');
    }

    private relayout(): void {
        const run = (): void => { try { this.shell.update(); } catch { /* best effort */ } window.dispatchEvent(new Event('resize')); };
        window.requestAnimationFrame(() => { run(); window.setTimeout(run, 150); });
    }

    private paintStatus(): void {
        if (!this._available) { void this.statusBar.removeElement('omo.seat'); return; }
        void this.statusBar.setElement('omo.seat', this._seated
            ? { text: '$(person) Stand up', tooltip: 'Stand up and walk the world (Alt+Shift+D)', alignment: StatusBarAlignment.LEFT, priority: 1000, command: STAND_COMMAND.id }
            : { text: '$(desktop-download) Sit at desk', tooltip: 'Sit at your desk: files, editor, terminal, Claude (Alt+Shift+D)', alignment: StatusBarAlignment.LEFT, priority: 1000, command: SIT_COMMAND.id });
    }
}
