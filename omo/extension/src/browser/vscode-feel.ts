/**
 * r6 M3 (IDE reset round 2) — "at the desk it feels like the editor you know". Kaviru: "it does not align with what a
 * dev is used to". These are the places where Theia's browser build differs from VS Code, measured key by key in a
 * real seated session (scripts/vscode-feel-real.cjs, 10/14 before):
 *   - Ctrl/Cmd+B toggles the side bar in VS Code; Theia has no key for it.
 *   - Ctrl/Cmd+Shift+E shows and FOCUSES the Explorer in VS Code; Theia's view toggle hides it when it is open.
 *   - Ctrl+Shift+G likewise shows Source Control (never hides it).
 *   - Ctrl/Cmd+K Ctrl/Cmd+O (VS Code's Open Folder chord) and Ctrl/Cmd+R (Open Recent) work too.
 * The colours are VS Code's default (Dark Modern) via browser-app/package.json; the World tab is hidden while seated
 * (seated.css): the world is behind the desk, and "Stand up" (status bar, Alt+Shift+D) is the one way into it.
 */
import { injectable } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry } from '@theia/core/lib/common/command';
import { KeybindingContribution, KeybindingRegistry } from '@theia/core/lib/browser/keybinding';

export const SHOW_VIEW_COMMANDS = {
    explorer: { id: 'omo.vscode.showExplorer', label: 'View: Show Explorer', target: 'workbench.files.action.focusFilesExplorer' },
    scm: { id: 'omo.vscode.showScm', label: 'View: Show Source Control', target: 'workbench.view.scm' }
} as const;

/** VS Code's keys for the same actions (the world canvas handles its own keys while walking, before these). */
export const VSCODE_KEYS: ReadonlyArray<{ command: string; keybinding: string; replaces?: string }> = [
    { command: 'core.toggle.left.panel', keybinding: 'ctrlcmd+b' },
    { command: SHOW_VIEW_COMMANDS.explorer.id, keybinding: 'ctrlcmd+shift+e', replaces: 'ctrlcmd+shift+e' },
    { command: SHOW_VIEW_COMMANDS.scm.id, keybinding: 'ctrl+shift+g', replaces: 'ctrlcmd+shift+g' },
    { command: 'workspace:openFolder', keybinding: 'ctrlcmd+k ctrlcmd+o' },
    { command: 'workspace:openRecent', keybinding: 'ctrl+r' }
];

@injectable()
export class OmoVscodeFeelContribution implements CommandContribution, KeybindingContribution {
    registerCommands(commands: CommandRegistry): void {
        for (const c of Object.values(SHOW_VIEW_COMMANDS)) {
            commands.registerCommand({ id: c.id, label: c.label }, {
                isEnabled: () => !!commands.getCommand(c.target),
                execute: () => commands.executeCommand(c.target)
            });
        }
    }
    registerKeybindings(keybindings: KeybindingRegistry): void {
        for (const k of VSCODE_KEYS) {
            if (k.replaces) keybindings.unregisterKeybinding(k.replaces);
            keybindings.registerKeybinding({ command: k.command, keybinding: k.keybinding });
        }
    }
}
