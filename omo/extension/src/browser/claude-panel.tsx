/**
 * ide-home — Claude where an IDE puts its AI: a panel on the right whenever you sit at a project.
 *
 * The panel is a small launcher: "Ask Claude about this project" + a box. Nothing starts by itself (no agent auto-start):
 * the person's Enter / Ask starts Claude Code (the CLI they already use) in a terminal at the project folder, in the
 * same right panel, with the typed question as its first prompt. Without Claude Code the panel says how to install it.
 * Desks in the world keep their own agent tabs; this panel is the IDE's.
 */
import { keepTyped, readTyped } from './typed-draft';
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
import { FrontendApplicationStateService } from '@theia/core/lib/browser/frontend-application-state';
import { looksLikeApproval } from './notifications-hub'; // look7

// r4 (personas n1 + s1, ~5 min lost): after quitting and reopening the app the Claude panel came back as a blank launcher and
// the conversation was gone. The panel now starts Claude with its OWN session id (`--session-id <uuid>`, like the desks) and
// remembers that id per project; after a restart the launcher offers "Continue it" = `claude --resume <uuid>`. Review r4:
// `--continue` (newest conversation in the folder) could pick a desk agent's live conversation instead. Only the project
// path and the session id are stored; nothing starts by itself.
const LAST_KEY = 'omo.claude.last:';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function markLastConversation(root: string, sessionId: string, store: Pick<Storage, 'setItem'> | undefined = safeLocal()): void {
    if (!UUID_RE.test(sessionId)) return;
    try { store?.setItem(LAST_KEY + root, sessionId); } catch { /* storage full or blocked: no Continue offer */ }
}
/** The panel's last Claude session id for this project, or undefined. */
export function lastConversation(root: string | undefined, store: Pick<Storage, 'getItem'> | undefined = safeLocal()): string | undefined {
    if (!root) return undefined;
    try { const v = store?.getItem(LAST_KEY + root) ?? ''; return UUID_RE.test(v) ? v : undefined; } catch { return undefined; }
}
export function hasLastConversation(root: string | undefined, store: Pick<Storage, 'getItem'> | undefined = safeLocal()): boolean { return !!lastConversation(root, store); }
/**
 * A new conversation: the mode, its own session id, then the first question. A resume: `--resume <id>` only; it keeps the
 * conversation's own mode (as claude_session.sh does for desks) and never carries a question.
 */
export function claudeArgs(mode: string[] | undefined, question: string, session: { id: string; resume: boolean }): string[] {
    if (session.resume) return ['--resume', session.id];
    return [...(mode ?? []), '--session-id', session.id, ...(question ? [question] : [])];
}
function safeLocal(): Storage | undefined { try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return undefined; } }

export const CLAUDE_LAUNCHER_ID = 'omo-claude';
export const CLAUDE_TERMINAL_ID = 'omo-claude-session';
/** Not 'user': Theia never starts a NEW process when re-attaching this terminal fails (r4 review). */
export const CLAUDE_TERMINAL_KIND = 'omo-claude';
function newSessionId(): string { return crypto.randomUUID(); }

@injectable()
export class OmoClaudeLauncher extends ReactWidget {
    static readonly ID = CLAUDE_LAUNCHER_ID;
    @inject(OmoHomeService) protected readonly home!: OmoHomeService;
    @inject(WorkspaceService) protected readonly workspace!: WorkspaceService;
    onAsk: (question: string) => void = () => undefined;
    /** r4: continue this project's last conversation (`claude --continue`). Only on the person's click. */
    onContinue: () => void = () => undefined;
    private claude?: ClaudeCommand;
    private text = '';
    private setText(text: string): void { this.text = text; keepTyped('claude', text); this.update(); }
    /** The question is with Claude now. */
    asked(): void { this.setText(''); }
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
        void this.workspace.roots.then(() => { this.text ||= readTyped('claude'); this.update(); });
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
                        onChange={e => { this.empty = false; this.setText(e.target.value); }}
                        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
                    {this.empty && <p className="omo-claude-empty" data-testid="claude-empty" role="status">Type your question here first, then press Enter.</p>}
                    <div className="omo-claude-row">
                        <button type="button" className="theia-button main" data-testid="claude-ask-go" disabled={this.starting} onClick={send}>Ask Claude</button>
                        <span>Enter to ask</span>
                    </div>
                    {hasLastConversation(this.workspace.tryGetRoots()[0]?.resource.toString()) && <div className="omo-claude-continue" data-testid="claude-continue-row">
                        <span>Your last Claude conversation in this project is saved.</span>
                        <button type="button" className="theia-button secondary" data-testid="claude-continue" disabled={this.starting} onClick={() => this.onContinue()}>Continue it</button>
                    </div>}
                    <div className="omo-claude-chips">{['Explain this project', 'Find a bug', 'Write a test'].map(q => <button type="button" key={q} data-testid="claude-chip" disabled={this.starting} onClick={() => { this.setText(q); window.setTimeout(() => this.box.current?.focus(), 0); }}>{q}</button>)}</div>
                    <p className="omo-claude-note">Claude Code starts here, in your project folder, only when you ask. It runs under your own Claude account and may use your plan subscription or API credits.</p>
                </>}
        </div>;
    }
}

/** look7 K120: true when a restored terminal is on its live process; false when that failed or gave no answer in time. */
export function reattached(t: Pick<TerminalWidget, 'terminalId' | 'onDidOpen' | 'onDidOpenFailure' | 'onDidDispose'>, wait = 8000): Promise<boolean> {
    if (typeof t.terminalId === 'number' && t.terminalId >= 0) return Promise.resolve(true);
    return new Promise(resolve => {
        const subs: Array<{ dispose(): void }> = [];
        const done = (ok: boolean): void => { clearTimeout(timer); subs.forEach(s => s.dispose()); resolve(ok); };
        const timer = setTimeout(() => done(typeof t.terminalId === 'number' && t.terminalId >= 0), wait);
        subs.push(t.onDidOpen(() => done(true)), t.onDidOpenFailure(() => done(false)), t.onDidDispose(() => done(false)));
    });
}
@injectable()
export class OmoClaudePanel {
    @inject(FrontendApplicationStateService) protected readonly appState!: FrontendApplicationStateService;
    @inject(ApplicationShell) protected readonly shell!: ApplicationShell;
    @inject(WorkspaceService) protected readonly workspace!: WorkspaceService;
    @inject(TerminalService) protected readonly terminals!: TerminalService;
    @inject(OmoHomeService) protected readonly home!: OmoHomeService;
    @inject(OmoClaudeLauncher) protected readonly launcher!: OmoClaudeLauncher;
    private session?: TerminalWidget;

    @postConstruct()
    protected init(): void {
        this.terminals.onDidCreateTerminal(t => { if (t.id === CLAUDE_TERMINAL_ID) t.onDidOpenFailure(() => this.attachFailed.add(t)); }); // it can fail before anyone asks
        this.launcher.onAsk = question => { void this.start(question); }; this.launcher.onContinue = () => { void this.start('', true); }; }

    /** Show Claude in the right panel: the running session if there is one, else the launcher. Starts nothing. */
    async reveal(activate = false): Promise<void> {
        await this.adoptRestored();
        const target = this.session && !this.session.isDisposed ? this.session : this.launcher;
        if (!target.isAttached) this.shell.addWidget(target, { area: 'right', rank: 100 });
        if (!this.shell.isExpanded('right')) this.shell.expandPanel('right');
        if (activate) await this.shell.activateWidget(target.id); else await this.shell.revealWidget(target.id);
    }

    /** The person asked (Enter / Ask / palette): start Claude Code at the project with the question as its first prompt. */
    /** r4 review: after a page reload Theia restores the Claude terminal by itself; use it (it re-attached to the live Claude). */
    private adoptRestored(): Promise<void> { return this.adopting ??= this.adoptOnce().finally(() => { this.adopting = undefined; }); }
    private adopting?: Promise<void>;
    private readonly attachFailed = new WeakSet<TerminalWidget>();
    private async adoptOnce(): Promise<void> {
        if (this.session && !this.session.isDisposed) return;
        // look7 K120: standing up asked before the layout was back, so the live Claude (and its waiting approval) was dropped
        await this.appState.reachedState('initialized_layout').catch(() => undefined);
        if (this.session && !this.session.isDisposed) return;
        const restored = this.terminals.getById(CLAUDE_TERMINAL_ID);
        if (!restored || restored.isDisposed) return;
        // After a backend restart the old process is gone: the re-attach fails, so drop the widget and the launcher offers
        // "Continue it". The id is also -1 WHILE it re-attaches, so wait for the answer first.
        if (this.attachFailed.has(restored) || !await reattached(restored)) { if (!restored.isDisposed) restored.dispose(); return; }
        if (restored.isDisposed || this.session && !this.session.isDisposed) return;
        this.adopt(restored);
        restored.onDidOpenFailure(() => { if (!restored.isDisposed) restored.dispose(); }); // the server restarted later: offer “Continue it”
        if (this.launcher.isAttached) this.launcher.close();
    }
    private adopt(widget: TerminalWidget): void {
        this.session = widget;
        widget.onDidDispose(() => { if (this.session === widget) { this.session = undefined; if (this.workspace.tryGetRoots().length) void this.reveal(false); } });
    }

    /** look7: true while the side panel's Claude shows an approval question. Reads its last screen lines only. */
    waiting(): boolean {
        const s = this.session; if (!s || s.isDisposed) return false;
        try { const n = s.buffer.length, lines = s.buffer.getLines(Math.max(0, n - 200), 200, true).filter(l => l.trim()); return looksLikeApproval(lines); } catch { return false; }
    }

    async start(question: string, resume = false): Promise<void> {
        await this.adoptRestored();
        if (this.session && !this.session.isDisposed) {
            await this.shell.activateWidget(this.session.id);
            if (question) this.session.sendText(question); // typed, not sent: the person presses Enter in Claude
            return;
        }
        const root = (await this.workspace.roots)[0]?.resource;
        const claude = await this.home.claude();
        if (!root || !claude.path) { await this.reveal(true); return; }
        const last = resume ? lastConversation(root.toString()) : undefined;
        if (resume && !last) { await this.reveal(true); return; }
        const session = { id: last ?? newSessionId(), resume: !!last };
        this.launcher.setStarting(true);
        try {
            const widget = await this.terminals.newTerminal({
                // r4 review: NOT transient and not kind 'user'. A page reload (F5, or opening a folder) re-attaches this widget to
                // the live Claude; after a backend restart the re-attach fails (no new process: 'user' would start one and re-run
                // the question) and the launcher offers "Continue it" instead.
                id: CLAUDE_TERMINAL_ID, title: 'Claude', cwd: root.toString(), destroyTermOnClose: true, useServerTitle: false, kind: CLAUDE_TERMINAL_KIND,
                iconClass: 'codicon codicon-sparkle', shellPath: claude.path, shellArgs: claudeArgs(claude.args, question, session)
            });
            widget.title.caption = 'Claude Code in this project';
            try { await widget.start(); } catch (error) { widget.dispose(); throw error; }
            markLastConversation(root.toString(), session.id); // r4: after a restart the launcher offers Continue
            this.adopt(widget); if (question) this.launcher.asked();
            this.shell.addWidget(widget, { area: 'right', rank: 100 });
            if (this.launcher.isAttached) this.launcher.close();
            await this.shell.activateWidget(widget.id);
            this.shell.resize(claudePanelWidth(window.innerWidth), 'right');
        } finally { this.launcher.setStarting(false); }
    }
}
