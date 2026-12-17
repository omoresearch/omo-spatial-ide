/**
 * Omo Room for VS Code (IDE reset spike, Dec 2026).
 *
 * The editor is VS Code itself: File > Open Folder, Open Recent, New Folder, Cmd shortcuts, native menus, updates.
 * Omo adds ONE thing: the project's 3D room as an editor-area view (Cmd+Alt+R, or the globe button on any editor).
 *   - Each desk in the room is bound to a real VS Code integrated terminal ("Desk one", "Desk two", ...).
 *   - The desk monitors mirror that terminal's output live (VS Code shell integration stream, read only).
 *   - Clicking a desk in the room focuses its terminal in the normal terminal panel: you type there, as in VS Code.
 * Nothing starts on its own: a desk's terminal is created only when you click that desk (or run "Omo: New Desk").
 * The room renderer is the SAME RoomScene the Theia app draws (../extension/src/browser/room-scene.ts), bundled for a webview.
 */
import * as vscode from 'vscode';
import * as path from 'node:path';
import * as fs from 'node:fs';

const MONITOR_LINES = 40;

interface Desk { id: string; label: string; terminal?: vscode.Terminal; lines: string[]; partial: string; status: string }

class DeskHub {
    readonly desks = new Map<string, Desk>();
    private readonly changed = new vscode.EventEmitter<string>();
    readonly onDidChange = this.changed.event;

    define(list: Array<{ id: string; label: string }>): void {
        for (const d of list) if (!this.desks.has(d.id)) this.desks.set(d.id, { id: d.id, label: d.label, lines: [], partial: '', status: 'idle · click to open' });
    }
    /** Open (or reveal) the desk's terminal. Creates a plain shell in the workspace folder only on this explicit request. */
    open(id: string): void {
        const desk = this.desks.get(id); if (!desk) return;
        if (!desk.terminal || desk.terminal.exitStatus) {
            const cwd = vscode.workspace.workspaceFolders?.[0]?.uri;
            desk.terminal = vscode.window.createTerminal({ name: desk.label, cwd, iconPath: new vscode.ThemeIcon('device-desktop') });
            desk.status = 'live';
            this.changed.fire(id);
        }
        desk.terminal.show(false); // false = take focus: keys go to this terminal, exactly like clicking a terminal tab
    }
    deskFor(terminal: vscode.Terminal): Desk | undefined { for (const d of this.desks.values()) if (d.terminal === terminal) return d; return undefined; }
    /** Append raw terminal output (ANSI stripped) to the desk's monitor buffer. */
    feed(desk: Desk, data: string): void {
        const text = desk.partial + stripAnsi(data).replace(/\r\n/g, '\n');
        const parts = text.split('\n');
        desk.partial = (parts.pop() ?? '').replace(/^.*\r(?!$)/, '');
        for (const p of parts) desk.lines.push(p.replace(/^.*\r(?!$)/, '').replace(/\r$/, ''));
        if (desk.lines.length > MONITOR_LINES) desk.lines.splice(0, desk.lines.length - MONITOR_LINES);
        this.changed.fire(desk.id);
    }
    frame(desk: Desk): { lines: string[]; title: string; status: string } {
        return { lines: [...desk.lines, desk.partial].slice(-22), title: desk.label, status: desk.status };
    }
    closed(terminal: vscode.Terminal): void {
        const d = this.deskFor(terminal); if (!d) return;
        d.terminal = undefined; d.status = 'closed · click to reopen'; this.changed.fire(d.id);
    }
}

function stripAnsi(s: string): string {
    // CSI, OSC (incl. shell-integration 633 marks), and lone escapes.
    return s.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\x1b[@-Z\\-_]/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
}

class RoomPanel {
    static current?: RoomPanel;
    private readonly disposables: vscode.Disposable[] = [];
    private constructor(private readonly panel: vscode.WebviewPanel, private readonly ctx: vscode.ExtensionContext, private readonly hub: DeskHub, private readonly kits: string | undefined) {
        panel.webview.html = this.html();
        panel.onDidDispose(() => { RoomPanel.current = undefined; this.disposables.forEach(d => d.dispose()); }, null, this.disposables);
        panel.webview.onDidReceiveMessage(m => this.onMessage(m), null, this.disposables);
        hub.onDidChange(id => this.postFrame(id), null, this.disposables);
        vscode.window.onDidChangeActiveTerminal(t => { const d = t && hub.deskFor(t); if (d) void panel.webview.postMessage({ type: 'focus', id: d.id }); }, null, this.disposables);
    }
    static show(ctx: vscode.ExtensionContext, hub: DeskHub): void {
        if (RoomPanel.current) { RoomPanel.current.panel.reveal(undefined, true); return; }
        const kits = kitsFolder(ctx);
        const roots = [vscode.Uri.joinPath(ctx.extensionUri, 'out'), vscode.Uri.joinPath(ctx.extensionUri, 'media'), ...(kits ? [vscode.Uri.file(kits)] : [])];
        const panel = vscode.window.createWebviewPanel('omo.room', 'Room', { viewColumn: vscode.window.activeTextEditor ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active, preserveFocus: true },
            { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: roots });
        RoomPanel.current = new RoomPanel(panel, ctx, hub, kits);
    }
    private onMessage(m: { type: string; id?: string; desks?: Array<{ id: string; label: string }>; text?: string }): void {
        if (m.type === 'ready' && m.desks) { this.hub.define(m.desks); for (const id of this.hub.desks.keys()) this.postFrame(id); }
        else if (m.type === 'select' && m.id && this.hub.desks.has(m.id)) this.hub.open(m.id);
        else if (m.type === 'refocus' && m.id) { const t = this.hub.desks.get(m.id)?.terminal; if (t && vscode.window.activeTerminal === t) t.show(false); }
        else if (m.type === 'message' && m.text) vscode.window.setStatusBarMessage(`Omo: ${m.text}`, 4000);
    }
    private postFrame(id: string): void {
        const d = this.hub.desks.get(id); if (!d) return;
        void this.panel.webview.postMessage({ type: 'frame', id, frame: this.hub.frame(d) });
    }
    private html(): string {
        const w = this.panel.webview, nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
        const script = w.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, 'out', 'webview.js'));
        const css = w.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, 'media', 'room.css'));
        const kitsBase = this.kits ? w.asWebviewUri(vscode.Uri.file(this.kits)).toString() : '';
        const csp = [`default-src 'none'`, `img-src ${w.cspSource} blob: data:`, `style-src ${w.cspSource} 'unsafe-inline'`, `script-src 'nonce-${nonce}' 'wasm-unsafe-eval'`,
            `connect-src ${w.cspSource} blob: data:`, `font-src ${w.cspSource}`, `worker-src blob:`].join('; ');
        return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">
<link rel="stylesheet" href="${css}"></head><body>
<div id="room" class="omo-scene" data-testid="omo-scene"></div><div id="hint" class="omo-hint">Click a desk to open its terminal · WASD walk · drag to look</div>
<script nonce="${nonce}">window.OMO_KITS_BASE=${JSON.stringify(kitsBase)};</script>
<script nonce="${nonce}" src="${script}"></script></body></html>`;
    }
}

function kitsFolder(ctx: vscode.ExtensionContext): string | undefined {
    const configured = vscode.workspace.getConfiguration('omo.room').get<string>('kitsPath') || process.env.OMO_SPATIAL_KITS || '';
    const candidates = [configured, path.join(ctx.extensionPath, 'kits')].filter(Boolean);
    return candidates.find(c => fs.existsSync(path.join(c, 'skyline-penthouse')));
}

export function activate(ctx: vscode.ExtensionContext): void {
    const hub = new DeskHub();
    ctx.subscriptions.push(
        vscode.commands.registerCommand('omo.room.open', () => RoomPanel.show(ctx, hub)),
        vscode.commands.registerCommand('omo.room.newDesk', () => { const next = [...hub.desks.keys()].find(id => !hub.desks.get(id)!.terminal); if (next) hub.open(next); else vscode.window.showInformationMessage('Every desk in this room already has a terminal.'); }),
        vscode.window.onDidCloseTerminal(t => hub.closed(t)),
        // Mirror desk terminals onto their monitors: VS Code's shell-integration execution stream (stable API, read only).
        vscode.window.onDidStartTerminalShellExecution(async e => {
            const desk = hub.deskFor(e.terminal); if (!desk) return;
            hub.feed(desk, `$ ${e.execution.commandLine.value}\n`);
            for await (const data of e.execution.read()) hub.feed(desk, data);
        })
    );
    if (vscode.workspace.getConfiguration('omo.room').get<boolean>('openOnStartup')) RoomPanel.show(ctx, hub);
}

export function deactivate(): void { /* terminals belong to VS Code; nothing to stop */ }
