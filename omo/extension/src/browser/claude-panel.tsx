/**
 * ide-home — Claude where an IDE puts its AI: a panel on the right whenever you sit at a project.
 *
 * The panel is a small launcher: "Ask Claude about this project" + a box. Nothing starts by itself (no agent auto-start):
 * the person's Enter / Ask starts Claude Code (the CLI they already use) in a terminal at the project folder, in the
 * same right panel, with the typed question as its first prompt. Without Claude Code the panel says how to install it.
 * Desks in the world keep their own agent tabs; this panel is the IDE's.
 */
import * as React from 'react';
import type { Message } from '@lumino/messaging';
import { injectable, inject, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { ApplicationShell } from '@theia/core/lib/browser/shell/application-shell';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import type { TerminalWidget } from '@theia/terminal/lib/browser/base/terminal-widget';
import type { ClaudeCommand } from '../common/home-protocol';
import { OmoHomeService } from '../common/home-protocol';
import { claudePanelWidth } from './home-logic';

export const CLAUDE_LAUNCHER_ID = 'omo-claude';
export const CLAUDE_TERMINAL_ID = 'omo-claude-session';

@injectable()
export class OmoClaudeLauncher extends ReactWidget {
    static readonly ID = CLAUDE_LAUNCHER_ID;
    @inject(OmoHomeService) protected readonly home!: OmoHomeService;
    @inject(WorkspaceService) protected readonly workspace!: WorkspaceService;
    onAsk: (question: string) => void = () => undefined;
    private claude?: ClaudeCommand;
    private text = '';
    private starting = false;
    private empty = false;
    private readonly box = React.createRef<HTMLTextAreaElement>();

    @postConstruct()
    protected init(): void {
        this.id = CLAUDE_LAUNCHER_ID;
        this.title.label = 'Claude'; this.title.caption = 'Ask Claude about this project'; this.title.iconClass = 'codicon codicon-sparkle';
        this.title.closable = true;
        this.addClass('omo-claude-launcher'); this.node.tabIndex = -1;
        void this.home.claude().then(c => { this.claude = c; this.update(); }).catch(() => undefined);
        void this.workspace.roots.then(() => this.update());
        this.toDispose.push(this.workspace.onWorkspaceChanged(() => this.update()));
        this.update();
    }
    protected override onActivateRequest(msg: Message): void { super.onActivateRequest(msg); this.box.current?.focus(); }
    setStarting(on: boolean): void { this.starting = on; this.update(); }
    setEmpty(on: boolean): void { this.empty = on; this.update(); }

    protected render(): React.ReactNode {
        const missing = this.claude && !this.claude.path;
        const project = this.workspace.tryGetRoots()[0]?.resource.path.base ?? 'this project';
        const send = (): void => { const q = this.text.trim(); if (missing || this.starting) return; if (!q) { this.box.current?.focus(); this.setEmpty(true); return; } this.onAsk(q); };
        return <div className="omo-claude" data-testid="claude-launcher" data-installed={this.claude ? String(!missing) : undefined}>
            <p className="omo-claude-head">Claude Code, working in <b>{project}</b></p>
            {missing
                ? <p className="omo-claude-missing" data-testid="claude-missing">{this.claude!.hint}</p>
                : <>
                    <label className="omo-claude-label" htmlFor="omo-claude-ask">Ask anything about this project, or what to change</label>
                    <textarea id="omo-claude-ask" ref={this.box} data-testid="claude-ask" rows={4} placeholder="What does this project do?"
                        value={this.text} disabled={this.starting} aria-invalid={this.empty || undefined}
                        onChange={e => { this.text = e.target.value; this.empty = false; this.update(); }}
                        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
                    {this.empty && <p className="omo-claude-empty" data-testid="claude-empty" role="status">Type your question here first, then press Enter.</p>}
                    <div className="omo-claude-row">
                        <button type="button" className="theia-button main" data-testid="claude-ask-go" disabled={this.starting} onClick={send}>Ask Claude</button>
                        <span>Enter to ask</span>
                    </div>
                    <div className="omo-claude-chips">{['Explain this project', 'Find a bug', 'Write a test'].map(q => <button type="button" key={q} data-testid="claude-chip" disabled={this.starting} onClick={() => { this.text = q; this.update(); window.setTimeout(() => this.box.current?.focus(), 0); }}>{q}</button>)}</div>
                    <p className="omo-claude-note">Claude Code starts here, in your project folder, only when you ask. It uses your own Claude account.</p>
                </>}
        </div>;
    }
}

@injectable()
export class OmoClaudePanel {
    @inject(ApplicationShell) protected readonly shell!: ApplicationShell;
    @inject(WorkspaceService) protected readonly workspace!: WorkspaceService;
    @inject(TerminalService) protected readonly terminals!: TerminalService;
    @inject(OmoHomeService) protected readonly home!: OmoHomeService;
    @inject(OmoClaudeLauncher) protected readonly launcher!: OmoClaudeLauncher;
    private session?: TerminalWidget;

    @postConstruct()
    protected init(): void { this.launcher.onAsk = question => { void this.start(question); }; }

    /** Show Claude in the right panel: the running session if there is one, else the launcher. Starts nothing. */
    async reveal(activate = false): Promise<void> {
        const target = this.session && !this.session.isDisposed ? this.session : this.launcher;
        if (!target.isAttached) this.shell.addWidget(target, { area: 'right', rank: 100 });
        if (!this.shell.isExpanded('right')) this.shell.expandPanel('right');
        if (activate) await this.shell.activateWidget(target.id); else await this.shell.revealWidget(target.id);
    }

    /** The person asked (Enter / Ask / palette): start Claude Code at the project with the question as its first prompt. */
    async start(question: string): Promise<void> {
        if (this.session && !this.session.isDisposed) {
            await this.shell.activateWidget(this.session.id);
            if (question) this.session.sendText(question); // typed, not sent: the person presses Enter in Claude
            return;
        }
        const root = (await this.workspace.roots)[0]?.resource;
        const claude = await this.home.claude();
        if (!root || !claude.path) { await this.reveal(true); return; }
        this.launcher.setStarting(true);
        try {
            const widget = await this.terminals.newTerminal({
                id: CLAUDE_TERMINAL_ID, title: 'Claude', cwd: root.toString(), destroyTermOnClose: true, useServerTitle: false,
                iconClass: 'codicon codicon-sparkle', shellPath: claude.path, shellArgs: [...(claude.args ?? []), ...(question ? [question] : [])]
            });
            widget.title.caption = 'Claude Code in this project';
            await widget.start();
            this.session = widget;
            widget.onDidDispose(() => { if (this.session === widget) { this.session = undefined; if (this.workspace.tryGetRoots().length) void this.reveal(false); } });
            this.shell.addWidget(widget, { area: 'right', rank: 100 });
            if (this.launcher.isAttached) this.launcher.close();
            await this.shell.activateWidget(widget.id);
            this.shell.resize(claudePanelWidth(window.innerWidth), 'right');
        } finally { this.launcher.setStarting(false); }
    }
}
