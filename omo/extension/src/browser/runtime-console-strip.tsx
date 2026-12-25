import * as React from 'react';
import { AgentTaskDrawer } from './agent-task-drawer';
import { AgentGlyph } from './agent-glyphs';
import { hostDeskPlace } from '../common/host-desk';
import { DeskWhereChip, HostDeskNotice, type DeskWhere } from './host-desk-notice';
import { Icon } from './icons';
import type { GitReviewSnapshot } from '../common/git-review-protocol';
import type { MachineDesksInfo, SessionTab } from '../common/runtime-protocol';
import { terminalLinks } from '../common/terminal-links';
import { dshWebUrl } from './dsh-web'; // w2:agents
import { AGENT_LABELS, PASTE_LIMIT_BYTES, RuntimeConsoleController, RuntimeConsoleState, TAB_NAME_MAX, WORKSPACE_NAME_MAX, launcherOptions, launchersLastFirst, readLastTabKind } from './runtime-console-controller';

const STATE_LABEL: Record<SessionTab['state'], string> = { running: 'running', exited: 'exited', interrupted: 'interrupted', sleeping: 'asleep', unknown: 'unknown' };

const DRAWER_STYLE: React.CSSProperties = { maxHeight: 220, overflowY: 'auto', borderTop: '1px solid #ffffff14', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 6 };
const FIELD_STYLE: React.CSSProperties = { background: '#17232c', color: '#cfdeda', border: '1px solid #ffffff1a', borderRadius: 4, fontSize: 10, padding: '2px 4px' };

/**
 * Bounded "Manage" drawer: workspace board, find/scrollback, copy/paste, profile and keep-awake.
 * Copy hands text to the browser only on an explicit click (navigator clipboard WRITE). Paste takes
 * text the user typed or dropped into the box; this file never reads a device clipboard.
 */
function ManageDrawer(props: { state: RuntimeConsoleState; controller?: RuntimeConsoleController; locked: boolean; onOpenLink?: (url: string) => void }): React.ReactElement {
    const { state, controller, locked } = props;
    const ws = state.workspace!;
    const [query, setQuery] = React.useState(state.find?.query ?? '');
    const [paste, setPaste] = React.useState('');
    const [wsName, setWsName] = React.useState<string>();
    const [copied, setCopied] = React.useState('');
    const pasteBytes = new TextEncoder().encode(paste).length;
    const multiLine = paste.replace(/\r\n?/g, '\n').replace(/\n+$/, '').includes('\n');
    const pasteBlocked = !paste || pasteBytes > PASTE_LIMIT_BYTES || (multiLine && state.bracketedPaste !== true);
    const copyScreen = async (): Promise<void> => {
        const text = await controller?.copyScreen() ?? '';
        if (!text) return;
        try { await navigator.clipboard.writeText(text); setCopied(`Copied ${text.length} characters.`); } catch { setCopied('The browser refused clipboard access. Select the text below and copy it yourself.'); }
    };
    const agentTabs = ws.tabs.filter(t => t.kind !== 'shell' && t.kind !== 'dsh'); // w2:agents: dsh has no session to resume
    const links = terminalLinks(state.lines,state.cells);
    return <div data-testid="runtime-manage" role="region" aria-label="Manage terminal" style={DRAWER_STYLE}>
        {props.onOpenLink && links.length > 0 && <section data-testid="terminal-links" aria-label="Links visible on this monitor">
            <span className="omo-console-label">Links on this screen · nothing opens until you click</span>
            {links.map(link => <div key={link.url} className="omo-console-row">
                <code style={{ overflowWrap: 'anywhere', flex: '1 1 180px' }}>{link.url}</code>
                <button type="button" data-testid="terminal-link" data-destination={link.url} disabled={locked} title={link.url} onClick={() => props.onOpenLink?.(link.url)}>Open in web wall</button>
            </div>)}
        </section>}
        <form className="omo-console-row" onSubmit={e => { e.preventDefault(); void controller?.find(query, 0); }}>
            <span className="omo-console-label">Find</span>
            <input data-testid="runtime-find-input" aria-label="Find in history" style={FIELD_STYLE} maxLength={200} value={query} onChange={e => setQuery(e.target.value)} />
            <button type="button" data-testid="runtime-find-older" disabled={!query} onClick={() => void controller?.find(query, 1)} title="Older match" aria-label="Older match"><Icon name="chevron-up" size={13} /></button>
            <button type="button" data-testid="runtime-find-newer" disabled={!query} onClick={() => void controller?.find(query, -1)} title="Newer match" aria-label="Newer match"><Icon name="chevron-down" size={13} /></button>
            {state.find && <span className="omo-console-hint">{state.find.count ? `${state.find.index} of ${state.find.count}` : 'no match'}</span>}
            {state.find && <button type="button" onClick={() => { setQuery(''); void controller?.find('', 0); }}>Clear find</button>}
        </form>
        <div className="omo-console-row">
            <span className="omo-console-label">Scroll</span>
            <button data-testid="runtime-scroll-up" onClick={() => void controller?.scroll(10)} title="Ten lines older"><Icon name="chevron-up" size={13} />10</button>
            <button data-testid="runtime-scroll-down" onClick={() => void controller?.scroll(-10)} title="Ten lines newer"><Icon name="chevron-down" size={13} />10</button>
            <button data-testid="runtime-scroll-live" disabled={!state.scrollOffset} onClick={() => void controller?.scroll(-100000)}>Back to live</button>
            <span className="omo-console-hint">{state.scrollOffset ? `${state.scrollOffset} lines back` : 'live'}{state.history !== undefined ? ` · ${state.history} lines of history` : ''}</span>
            <button data-testid="runtime-clear-history" disabled={locked} onClick={() => controller?.requestClearHistory()}>Clear scrollback…</button>
        </div>
        <div className="omo-console-row">
            <span className="omo-console-label">Copy</span>
            <button data-testid="runtime-copy-screen" onClick={() => void copyScreen()} title="Copy the visible screen to this browser's clipboard">Copy screen</button>
            {copied && <span className="omo-console-hint">{copied}</span>}
        </div>
        <form className="omo-console-row" onSubmit={e => { e.preventDefault(); void controller?.paste(paste).then(ok => { if (ok) setPaste(''); }); }}>
            <span className="omo-console-label">Paste</span>
            <textarea data-testid="runtime-paste-input" aria-label="Text to paste" rows={2} style={{ ...FIELD_STYLE, flex: '1 1 160px', resize: 'vertical' }} value={paste} onChange={e => setPaste(e.target.value)} placeholder="Type or drop text here, then Send" />
            <button data-testid="runtime-paste-send" disabled={pasteBlocked}>Send</button>
            <span className="omo-console-hint">{pasteBytes > PASTE_LIMIT_BYTES ? `Too large (limit ${PASTE_LIMIT_BYTES / 1024} KiB).`
                : state.bracketedPaste === true ? 'Multi-line text arrives as one block and waits for Enter.'
                    : 'This program has not turned on bracketed paste: paste one line at a time.'}</span>
        </form>
        <div className="omo-console-row">
            {!!state.host?.profiles.length && <label className="omo-console-profile">Workspace profile (new tabs)
                <select data-testid="runtime-ws-profile" value={ws.profile} disabled={locked} onChange={e => void controller?.setWorkspaceProfile(e.target.value)}>
                    {state.host.profiles.map(p => <option key={p} value={p}>{p}</option>)}
                </select></label>}
            <label className="omo-console-profile"><input type="checkbox" data-testid="runtime-keep-awake" checked={!!ws.keepAwake} disabled={locked} onChange={e => void controller?.setKeepAwake(e.target.checked)} /> Keep awake (auto-sleep is off)</label>
        </div>
        {!!agentTabs.length && <div className="omo-console-row">
            <span className="omo-console-label">Resume</span>
            {agentTabs.map(t => <button key={t.id} data-testid={`runtime-resume-${t.id}`} disabled={locked || t.busy || t.state !== 'running'}
                title={t.busy ? 'Working right now' : t.state !== 'running' ? 'Not running: revive it first' : `Start ${AGENT_LABELS[t.kind]} again in its idle shell`}
                onClick={() => controller?.requestResume(t.id)}>{t.name}</button>)}
        </div>}
        <div className="omo-console-row">
            <span className="omo-console-label">Workspace</span>
            {wsName === undefined
                ? <button data-testid="runtime-ws-rename" disabled={locked} onClick={() => setWsName(ws.name)}>Rename “{ws.name}”</button>
                : <form className="omo-console-row" onSubmit={e => { e.preventDefault(); void controller?.renameWorkspace(ws.id, wsName).then(ok => { if (ok) setWsName(undefined); }); }}>
                    <input data-testid="runtime-ws-name" aria-label="Workspace name" style={FIELD_STYLE} maxLength={WORKSPACE_NAME_MAX} value={wsName} onChange={e => setWsName(e.target.value)} />
                    <button disabled={locked || !wsName.trim()}>Save</button><button type="button" onClick={() => setWsName(undefined)}>Cancel</button>
                </form>}
            <button data-testid="runtime-board-refresh" onClick={() => void controller?.refreshBoard()}>{state.board ? 'Refresh list' : 'All workspaces'}</button>
        </div>
        {state.board && <ul data-testid="runtime-board" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {state.board.map(b => <li key={b.id} className="omo-console-row" data-testid="runtime-board-entry">
                <span>{b.name}{b.id === ws.id ? ' (here)' : ''}</span>
                <span className="omo-console-hint">{b.state} · {b.tabs.length} tab{b.tabs.length === 1 ? '' : 's'}{b.tabs.some(t => t.busy) ? ' · Process active' : ''}{b.stations.length ? ' · linked station' : ''}</span>
                {b.id !== ws.id && b.projectUri === ws.projectUri && <button data-testid="runtime-board-bind" aria-label={`Show workspace ${b.name} here`} disabled={locked} onClick={() => void controller?.bindToWorkspace(b.id)}>Show here</button>}
                {b.id !== ws.id && <button data-testid="runtime-board-delete" aria-label={`Delete workspace ${b.name}`} disabled={locked} onClick={() => controller?.requestDeleteWorkspace(b.id)}>Delete…</button>}
            </li>)}
            <li className="omo-console-row"><button data-testid="runtime-board-delete-current" disabled={locked} onClick={() => controller?.requestDeleteWorkspace(ws.id)}>Delete this workspace…</button></li>
        </ul>}
    </div>;
}

/**
 * The desk's pending confirmation, error and notice, without the rest of the strip.
 * Focus mode hides the strip, so it shows this instead: a confirmation must never be hidden.
 */
export function ConsoleAlerts(props: { state: RuntimeConsoleState; controller?: RuntimeConsoleController; onDone?: () => void }): React.ReactElement | null {
    const { state, controller } = props;
    if (!state.pending && !state.error && !state.notice && !state.lost) return null;
    return <div className="omo-console-alerts" data-testid="focus-console-alerts">
        {state.pending && <div className="omo-console-confirm" role="alertdialog" aria-label="Confirm" data-testid="focus-confirm">
            <p>{state.pending.message}</p>
            <button className="omo-console-go" data-testid="focus-confirm-yes" onClick={() => { void controller?.confirmPending(); props.onDone?.(); }}>{state.pending.confirmLabel}</button>
            <button data-testid="focus-confirm-no" onClick={() => { controller?.cancelPending(); props.onDone?.(); }}>Cancel</button>
        </div>}
        {state.lost && <div className="omo-console-error" role="alert" data-testid="focus-lost-text">{state.lost}</div>}
        {state.error && <div className="omo-console-error" role="alert">{state.error}</div>}
        {!state.error && state.notice && <div className="omo-console-hint">{state.notice}</div>}
    </div>;
}

/**
 * Tabs strip for the attached / full-screen work area: the desk's tmux tabs from live console state.
 * Switching uses the explicit selectTab action. "+ Shell" is the same action as the new-shell shortcut.
 * Agent buttons only ask: requestNewTab puts up the usual confirmation, so nothing starts on a click.
 */
export function FocusTabs(props: { state: RuntimeConsoleState; controller?: RuntimeConsoleController; onPicked?: () => void; agents?: boolean }): React.ReactElement | null {
    const { state, controller } = props;
    const ws = state.workspace;
    if (!ws) return null;
    const locked = state.acting || !!state.pending;
    const launchers = launcherOptions(state.host);
    const shell = launchers.find(o => o.kind === 'shell');
    const done = (): void => props.onPicked?.();
    // '+' repeats the last-used kind. Agents still go through requestNewTab's confirmation.
    const last = launchers.find(o => o.kind === readLastTabKind());
    const repeat = last && (last.kind === 'shell' || props.agents !== false) ? last : undefined;
    return <div className="omo-focus-tabs" role="tablist" aria-label="Desk tabs" data-testid="focus-tabs">
        {ws.tabs.map(tab => <button key={tab.id} type="button" role="tab" aria-selected={tab.id === state.activeTabId} data-testid={`focus-tab-${tab.id}`}
            className={`omo-focus-tab kind-${tab.kind} state-${tab.state} ${tab.id === state.activeTabId ? 'is-active' : ''}`} disabled={state.acting}
            title={`${AGENT_LABELS[tab.kind]} · ${STATE_LABEL[tab.state]}${tab.detail ? ` · ${tab.detail}` : ''}`}
            onClick={() => { void controller?.selectTab(tab.id); done(); }}>
            {tab.kind === 'shell' ? <Icon name="terminal" size={13} className="omo-tab-shell" /> : <AgentGlyph kind={tab.kind} />}{/* parity: per-kind tab glyph */}
            <span className="omo-focus-tab-name">{tab.name}</span>
            {tab.busy && <i className="omo-focus-tab-busy" aria-label="Process active" />}
            {tab.state !== 'running' && <small>{STATE_LABEL[tab.state]}</small>}
        </button>)}
        {/* r3 quit reason 2: an agent tab stopped by an app restart comes back in one click (the start is still confirmed). */}
        {ws.tabs.filter(t => t.kind !== 'shell' && (t.state === 'interrupted' || t.state === 'exited')).sort((a, b) => Number(b.id === state.activeTabId) - Number(a.id === state.activeTabId)).slice(0, 2).map(/* look7: the tab you selected always gets its button */t => <button key={`revive-${t.id}`} type="button"
            className="omo-focus-tab-new is-agent is-revive" data-testid={`focus-revive-${t.id}`} disabled={locked}
            title={`Start ${t.name} again${t.kind === 'claude' ? ' with its conversation history' : ''} (asks first)`}
            onClick={() => controller?.requestRevive(t.id)}><Icon name="refresh" size={13} /><span className="omo-focus-tab-label">Resume {t.name}</span></button>)}
        {/* r5 (persona p1): a shell desk whose loop died in a restart re-runs its last command in one click. */}
        {ws.tabs.filter(t => t.kind === 'shell' && t.lastCommand && !t.busy && t.state === 'running').slice(0, 2).map(t => <button key={`rerun-${t.id}`} type="button"
            className="omo-focus-tab-new is-agent is-revive" data-testid={`focus-rerun-${t.id}`} disabled={locked}
            title={`Re-run in ${t.name}: ${t.lastCommand}`}
            onClick={() => { void controller?.rerunTab(t.id); }}><Icon name="refresh" size={13} /><span className="omo-focus-tab-label">Re-run {t.name}</span></button>)}
        {repeat && <button type="button" className="omo-focus-tab-new is-repeat" data-testid="focus-new-last" data-kind={repeat.kind} disabled={locked || !repeat.available}
            title={repeat.available ? `New ${repeat.label} tab, like the last one${repeat.kind === 'shell' ? '' : ' (asks first)'}` : repeat.reason}
            onClick={() => { void controller?.requestNewTab(repeat.kind); if (repeat.kind === 'shell') done(); }}><Icon name="plus" size={13} className="omo-tab-plus" />{repeat.kind === 'shell' ? <Icon name="terminal" size={13} className="omo-tab-shell" /> : <AgentGlyph kind={repeat.kind} size={13} />}<span className="omo-focus-tab-label">{repeat.label}</span></button>}
        <button type="button" className="omo-focus-tab-new" data-testid="focus-new-shell" disabled={locked || !shell?.available}
            title={shell?.available ? 'New shell tab (Ctrl+Shift+T)' : shell?.reason} aria-label="New shell tab" onClick={() => { void controller?.requestNewTab('shell'); done(); }}><Icon name="plus" size={13} className="omo-tab-plus" /><Icon name="terminal" size={13} className="omo-tab-shell" /><span className="omo-focus-tab-label">Shell</span></button>
        {props.agents !== false && launchers.filter(o => o.kind !== 'shell').map(o => <button key={o.kind} type="button" className="omo-focus-tab-new is-agent" data-testid={`focus-new-${o.kind}`}
            disabled={locked || !o.available} title={o.available ? `Start ${o.label} in a new tab (asks first)` : o.reason} aria-label={`New ${o.label} tab (asks first)`}
            onClick={() => void controller?.requestNewTab(o.kind)}><Icon name="plus" size={13} className="omo-tab-plus" /><AgentGlyph kind={o.kind} size={13} /><span className="omo-focus-tab-label">{o.label}</span></button>)}
    </div>;
}

/** ssh-desks: where this desk's terminal runs. "This computer" is the default; keys stay in ssh-agent / the Keychain. */
function MachinePanel(props: { state: RuntimeConsoleState; controller?: RuntimeConsoleController; locked: boolean }): React.ReactElement {
    const { state, controller, locked } = props;
    const [target, setTarget] = React.useState('');
    const [label, setLabel] = React.useState('');
    const machines = state.machines ?? [];
    const current = machines.find(m => m.id === state.deskMachine);
    const shown = state.machineTest;
    const testing = !!shown?.testing;
    const result = shown?.result;
    React.useEffect(() => { void controller?.loadMachineDesks(); }, [controller]); // follow-you: check every machine when the panel opens
    return <section className="omo-machine" data-testid="runtime-machine" role="region" aria-label="Where this desk runs">
        <div className="omo-machine-wide"><YourMachines state={state} controller={controller} locked={locked} /></div>
        <span className="omo-machine-label">Runs on</span>
        <div className="omo-machine-row">
            <select className="omo-machine-field" data-testid="runtime-machine-select" aria-label="Machine for this desk" value={state.deskMachine ?? ''} disabled={locked}
                onChange={e => void controller?.setDeskMachine(e.target.value)}>
                <option value="">This computer</option>
                {machines.map(m => <option key={m.id} value={m.id}>{m.label} · {m.target}</option>)}
            </select>
            {current && <button type="button" className="omo-machine-btn" data-testid="runtime-machine-retest" disabled={testing}
                onClick={() => void controller?.testMachine(current.target, current.label)}>{testing && shown?.target === current.target ? 'Testing…' : 'Test connection'}</button>}
        </div>
        <span className="omo-machine-label">Add a machine</span>
        <form className="omo-machine-row" data-testid="runtime-machine-add" onSubmit={e => { e.preventDefault(); void controller?.saveMachine(target.trim(), label.trim()).then(m => { if (m) { setTarget(''); setLabel(''); void controller?.setDeskMachine(m.id); } }); }}>
            <input className="omo-machine-field is-target" data-testid="runtime-machine-target" aria-label="SSH host" placeholder="SSH host (alias or user@host)" maxLength={255}
                value={target} onChange={e => setTarget(e.target.value)} spellCheck={false} autoCapitalize="off" />
            <input className="omo-machine-field is-name" data-testid="runtime-machine-label" aria-label="Display name" placeholder="Display name" maxLength={40}
                value={label} onChange={e => setLabel(e.target.value)} />
            <button type="button" className="omo-machine-btn" data-testid="runtime-machine-test" disabled={!target.trim() || testing} onClick={() => void controller?.testMachine(target.trim(), label.trim())}>
                {testing && shown?.target === target.trim() ? 'Testing…' : 'Test connection'}</button>
            <button className="omo-machine-btn is-primary" data-testid="runtime-machine-save" disabled={!target.trim() || locked}>Save and use here</button>
        </form>
        {result && <p className={`omo-machine-result ${result.ok ? 'is-ok' : 'is-bad'}`} role="status" data-testid="runtime-machine-result" data-kind={result.kind}>
            <Icon name={result.ok ? 'check' : 'alert'} size={14} />{result.ok ? <span><b>{result.message.split('. ')[0]}.</b>
                <small>tmux{result.tmux ? ` (${result.tmux.replace(/^tmux /, '')})` : ''} ✓ · Python {result.python} ✓{result.agents?.length ? ` · Agents: ${result.agents.join(', ')}` : ''}</small></span>
                : <span>{result.message}</span>}</p>}
        <p className="omo-machine-note">Uses your own SSH: the key comes from ssh-agent (on a Mac, the Keychain). Omo never asks for or stores a password or key. The other machine needs tmux, Python 3.11+ and bash.</p>
    </section>;
}

/** follow-you: how long ago, in plain words. */
function ago(ms: number): string {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
}

const MACHINE_STATE: Record<MachineDesksInfo['state'], string> = { awake: 'awake', asleep: 'asleep', offline: 'offline', error: 'needs a fix' };

/**
 * follow-you desks: "Your machines". This computer first (its desks are the local ones), then every saved machine with
 * its state (awake / asleep, from a live check), its desk helper version, the desks it shares with every Omo window,
 * and the opt-in autostart. "Use here" points this desk at a shared desk; nothing starts on its own.
 */
export function YourMachines(props: { state: RuntimeConsoleState; controller?: RuntimeConsoleController; locked: boolean }): React.ReactElement {
    const { state, controller, locked } = props;
    const list = state.machineDesks;
    const mine = state.workspace;
    return <section className="omo-machines" data-testid="your-machines" role="region" aria-label="Your machines">
        <div className="omo-machines-head"><span className="omo-machine-label">Your machines</span>
            <button type="button" className="omo-machine-btn" data-testid="your-machines-refresh" disabled={!!state.machineDesksLoading}
                onClick={() => void controller?.loadMachineDesks()}>{state.machineDesksLoading ? 'Checking…' : 'Check again'}</button></div>
        <ul className="omo-machines-list">
            <li className="omo-machines-item" data-testid="your-machine-local" data-state="awake">
                <div className="omo-machines-row"><i className="omo-machines-dot is-awake" aria-hidden="true" /><b>This computer</b>
                    <small>{state.deskMachine ? 'not used by this desk' : `this desk runs here${mine ? ` · ${mine.tabs.filter(t => t.state === 'running').length} running` : ''}`}</small></div>
            </li>
            {(list ?? []).map(m => <li key={m.machineId} className="omo-machines-item" data-testid={`your-machine-${m.machineId}`} data-state={m.state}>
                <div className="omo-machines-row"><i className={`omo-machines-dot is-${m.state}`} aria-hidden="true" /><b>{m.label}</b>
                    <small data-testid="your-machine-state">{MACHINE_STATE[m.state]}{m.state === 'awake' ? ` · ${(m.ms / 1000).toFixed(1)} s` : m.lastSeen ? ` · last seen ${ago(m.lastSeen)}` : ''}
                        {m.helper ? ` · desk helper up ${Math.round((m.upSeconds ?? 0) / 60)} min` : ''}{state.deskMachine === m.machineId ? ' · this desk runs here' : ''}</small></div>
                {m.state !== 'awake' && <p className="omo-machines-msg" data-testid="your-machine-message">{m.message}</p>}
                {m.state === 'awake' && !m.versionOk && <p className="omo-machines-msg is-bad" data-testid="your-machine-version">
                    {m.label} runs desks for another Omo version. Opening a desk there updates it when no other Omo window uses it; otherwise update Omo on that computer first.</p>}
                {m.desks.length > 0 && <ul className="omo-machines-desks">{m.desks.map(d => {
                    const running = d.tabs.filter(t => t.state === 'running').length, busy = d.tabs.filter(t => t.busy).length;
                    const here = state.deskMachine === m.machineId && mine?.id === d.workspaceId;
                    return <li key={d.workspaceId} data-testid={`shared-desk-${d.workspaceId}`}>
                        <span><b>{d.name || 'Desk'}</b><small>{running} running{busy ? ` · ${busy} busy` : ''} · {d.tabs.map(t => t.name).slice(0, 3).join(', ')}</small></span>
                        {here ? <em>on this desk</em> : <button type="button" className="omo-machine-btn" data-testid="shared-desk-use" disabled={locked || m.state !== 'awake'}
                            onClick={() => void controller?.useSharedDesk(m.machineId, d.workspaceId)}>Use here</button>}
                    </li>;
                })}</ul>}
                {m.state === 'awake' && !!m.oldDesks && <p className="omo-machines-msg" data-testid="your-machine-old-desks">
                    {m.oldDesks} desk folder(s) on {m.label} come from an Omo version before shared desks. Their shells may still run there in their own tmux; open them with that version, or end them on {m.label} with: tmux -L omo-desk-&lt;id&gt; kill-server (the id is the folder name after data-).</p>}
                {m.state === 'awake' && m.desks.length === 0 && <p className="omo-machines-msg">No desks there yet. Pick {m.label} above to start one.</p>}
                {(m.state === 'awake' || m.autostart) && <label className="omo-machines-auto" title="Opt-in. Uses launchd on a Mac and a systemd user service on Linux. Never asks for an admin password.">
                    <input type="checkbox" data-testid="your-machine-autostart" checked={m.autostart} disabled={m.state !== 'awake'}
                        onChange={e => void controller?.setMachineAutostart(m.machineId, e.target.checked)} />
                    Keep desks ready after a restart of {m.label}</label>}
                {state.machineNote?.machineId === m.machineId && <p className={`omo-machines-msg ${state.machineNote.ok ? '' : 'is-bad'}`} role="status" data-testid="your-machine-note">{state.machineNote.message}</p>}
            </li>)}
        </ul>
        {list && list.length === 0 && <p className="omo-machine-note">No other machines yet. Add one below (any computer you reach over SSH or Tailscale).</p>}
        <p className="omo-machine-note">A desk keeps running on the machine that runs it. When that machine sleeps or its lid closes, its desks pause, and it shows as asleep here. Desks on an always-on machine keep running while this computer sleeps.</p>
    </section>;
}

/** Compact world overlay for the terminal station. It manages tabs; the monitor itself stays the terminal. */
export function RuntimeConsoleStrip(props: { state: RuntimeConsoleState; controller?: RuntimeConsoleController; initialDrawer?: boolean; onOpenLink?: (url: string) => void; onReview?: () => Promise<GitReviewSnapshot | undefined>; onNewAgentTask?: () => void; where?: DeskWhere }): React.ReactElement {
    const { state, controller } = props;
    const ws = state.workspace;
    const [drawer, setDrawer] = React.useState(!!props.initialDrawer);
    const [task, setTask] = React.useState(false);
    const [machine, setMachine] = React.useState(false); // ssh-desks
    const [editing, setEditing] = React.useState<{ tabId: string; name: string }>();
    React.useEffect(() => setEditing(undefined), [ws?.id]);
    const launchers = launcherOptions(state.host);
    const locked = !ws || state.acting || !!state.pending;
    const copyPending = async (): Promise<void> => {
        if (!state.pendingClipboard) return;
        try { await navigator.clipboard.writeText(state.pendingClipboard.text); controller?.acknowledgePendingClipboard(`Copied ${state.pendingClipboard.chars} characters from a terminal OSC 52 write. Nothing was read or sent to the terminal.`); }
        catch { controller?.acknowledgePendingClipboard('Clipboard permission was denied. Nothing was read or sent to the terminal.'); }
    };
    const hint = launchers.filter(o => !o.available && o.installHint).map(o => `${o.label}: ${o.installHint}`).join(' · ');
    return <div className="omo-console-strip" data-testid="runtime-console" data-phase={state.phase} aria-label="Terminal station tabs">
        <div className="omo-console-row">
            <span className={`omo-console-dot is-${state.phase}`} aria-hidden="true" />
            <span className="omo-console-status" role="status" data-testid="runtime-status">{state.statusText}</span>
            {state.phase === 'unavailable' && state.host?.blocked && <button type="button" className="omo-console-fix" data-testid="runtime-fix" disabled={state.acting}
                onClick={() => void controller?.fixHost()} title="Open this desk again. An Omo nobody uses is closed first; your desks keep running.">Try again</button>}
            {ws && <span className="omo-console-ws" title={state.hostDesk ? hostDeskPlace(state.hostDesk) : ws.projectUri}>{ws.name}</span>}
            <DeskWhereChip where={props.where} place={state.hostDesk && hostDeskPlace(state.hostDesk)} />
            {state.pendingClipboard && <button type="button" data-testid="runtime-copy-osc52" onClick={() => void copyPending()} title="Write the pending terminal copy to this browser clipboard">Copy pending terminal text ({state.pendingClipboard.chars})</button>}
            {state.unreadBells > 0 && <button data-testid="runtime-bell-ack" className="omo-bell-alert" onClick={() => controller?.acknowledgeBells()} title="Clear this desk's visual bell signal only; no command is sent">Acknowledge bell ({state.unreadBells})</button>}
        </div>
        <HostDeskNotice state={state} controller={controller} where={props.where} />
        {ws && <div className="omo-console-tabs" role="tablist" aria-label="Workspace tabs">
            {ws.tabs.map(tab => <span key={tab.id} className={`omo-console-tab kind-${tab.kind} state-${tab.state} ${tab.id === state.activeTabId ? 'active' : ''}`}>
                <button role="tab" aria-selected={tab.id === state.activeTabId} data-testid={`runtime-tab-${tab.id}`} disabled={state.acting}
                    title={`${AGENT_LABELS[tab.kind]} · ${STATE_LABEL[tab.state]}${tab.detail ? ` · ${tab.detail}` : ''}`}
                    onClick={() => void controller?.selectTab(tab.id)}>
                    <AgentGlyph kind={tab.kind} />{/* parity: per-kind tab glyph */}
                    {tab.name}{tab.busy && <i className="omo-console-busy" aria-label="Process active"> ●</i>}
                    {tab.state !== 'running' && <small> {STATE_LABEL[tab.state]}</small>}
                </button>
                {(tab.kind === 'shell' && tab.lastCommand && !tab.busy && tab.state === 'running') && <button className="omo-console-mini" disabled={locked} data-testid={`runtime-rerun-${tab.id}`} onClick={() => void controller?.rerunTab(tab.id)} title={`Re-run last command in ${tab.name}: ${tab.lastCommand}`} aria-label={`Re-run ${tab.lastCommand} in ${tab.name}`}><Icon name="refresh" size={13} /></button>}
                {(tab.state === 'interrupted' || tab.state === 'exited') && <button className="omo-console-mini" disabled={locked} data-testid={`runtime-revive-${tab.id}`} onClick={() => controller?.requestRevive(tab.id)} title="Start this tab again" aria-label={`Start ${tab.name} again`}><Icon name="refresh" size={13} /></button>}
                <button className="omo-console-mini" aria-label={`Rename ${tab.name}`} disabled={locked} data-testid={`runtime-rename-${tab.id}`} onClick={() => setEditing({ tabId: tab.id, name: tab.name })} title="Rename tab"><Icon name="pencil" size={13} /></button>
                <button className="omo-console-mini" aria-label={`Close ${tab.name}`} disabled={locked || !!state.stationLocked} data-testid={`runtime-close-${tab.id}`} onClick={() => controller?.requestClose(tab.id)} title={state.stationLocked ? 'Desk is locked: unlock it in Station recipes to close tabs' : 'Close tab'}><Icon name="x" size={13} /></button>
            </span>)}
        </div>}
        {/* w2:agents: a dsh tab runs dsh web on loopback; open it on the web wall (nothing opens until clicked) */}
        {ws && props.onOpenLink && (() => { const active = ws.tabs.find(t => t.id === state.activeTabId); const url = dshWebUrl(active, state.lines);
            return url && active?.state === 'running' ? <div className="omo-console-row" data-testid="dsh-web-row"><span className="omo-console-hint">dsh web · {active.webUrl}</span>
                <button type="button" data-testid="dsh-open-web" data-destination={active.webUrl} onClick={() => props.onOpenLink?.(url)}>Open on web wall</button></div> : null; })()}
        {ws && state.stationLocked && <p className="omo-console-hint" data-testid="runtime-station-locked" role="note"><Icon name="lock" size={13} /> This desk is locked: tabs cannot be closed and its recipe and room layout cannot change. Unlock in Station recipes.</p>}
        {ws && editing && <form className="omo-console-row" data-testid="runtime-rename-form" onSubmit={event => { event.preventDefault(); void controller?.renameTab(editing.tabId, editing.name).then(saved => { if (saved) setEditing(undefined); }); }}>
            <label>Tab name <input autoFocus aria-label="Tab name" data-testid="runtime-rename-name" maxLength={TAB_NAME_MAX} value={editing.name} onChange={event => setEditing({ ...editing, name: event.target.value })} /></label>
            <button data-testid="runtime-rename-save" disabled={locked || !editing.name.trim()}>Save name</button>
            <button type="button" onClick={() => setEditing(undefined)}>Cancel</button>
        </form>}
        {ws && <div className="omo-console-row omo-console-new">
            <span className="omo-console-label">New</span>
            {launchersLastFirst(launchers).map((o, i) => <button key={o.kind} data-testid={`runtime-new-${o.kind}`} disabled={locked || !o.available}
                className={i === 0 && o.kind === readLastTabKind() ? 'is-last-kind' : undefined} data-last-kind={i === 0 && o.kind === readLastTabKind() ? 'true' : undefined}
                title={o.available ? `Open a new ${o.label} tab${i === 0 && o.kind === readLastTabKind() ? ' (last used)' : ''}${o.kind === 'shell' ? '' : ' — asks first'}` : `${o.reason}${o.installHint ? ` — install: ${o.installHint}` : ''}`}
                onClick={() => void controller?.requestNewTab(o.kind)}><Icon name="plus" size={12} className="omo-tab-plus" /><AgentGlyph kind={o.kind} size={12} />{o.label}</button>)}
            {!!state.host?.profiles.length && <label className="omo-console-profile">Profile
                <select data-testid="runtime-profile" value={state.profile} disabled={locked} onChange={event => controller?.setProfile(event.target.value)}>
                    {state.host.profiles.map(p => <option key={p} value={p}>{p}</option>)}
                </select></label>}
            <button type="button" data-testid="runtime-task-toggle" aria-expanded={task} onClick={() => { setTask(!task); setDrawer(false); setMachine(false); }}>Task<Icon name={task ? 'chevron-up' : 'chevron-down'} size={12} /></button>
            {props.onNewAgentTask && <button type="button" data-testid="agent-workflow-toggle" onClick={props.onNewAgentTask}>New agent task</button>}
            {!state.hostDesk && typeof controller?.loadMachines === 'function' && <button type="button" data-testid="runtime-machine-toggle" aria-expanded={machine}
                title="Run this desk's terminal on another machine over SSH" onClick={() => { if (!machine) void controller?.loadMachines(); setMachine(!machine); setTask(false); setDrawer(false); }}>
                {ws.machine?.remote ? ws.machine.label : 'This computer'}<Icon name={machine ? 'chevron-up' : 'chevron-down'} size={12} /></button>}
            <button data-testid="runtime-manage-toggle" aria-expanded={drawer} onClick={() => { setDrawer(!drawer); setTask(false); setMachine(false); }} title="Find, scrollback, copy, paste and workspaces">Manage<Icon name={drawer ? 'chevron-up' : 'chevron-down'} size={12} /></button>
        </div>}
        {ws && task && <AgentTaskDrawer state={state} controller={controller} onReview={props.onReview} />}
        {ws && machine && !state.hostDesk && <MachinePanel state={state} controller={controller} locked={locked} />}
        {ws && drawer && <ManageDrawer state={state} controller={controller} locked={locked} onOpenLink={props.onOpenLink} />}
        {ws && hint && <div className="omo-console-hint" data-testid="runtime-install-hint">Not available — {hint}</div>} {/* t2:agents: dsh can be installed but blocked by an old Node */}
        {state.pending && <div className="omo-console-confirm" role="alertdialog" aria-label="Confirm" data-testid="runtime-confirm">
            <p>{state.pending.message}</p>
            <button className="omo-console-go" data-testid="runtime-confirm-yes" onClick={() => void controller?.confirmPending()}>{state.pending.confirmLabel}</button>
            <button data-testid="runtime-confirm-no" onClick={() => controller?.cancelPending()}>Cancel</button>
        </div>}
        {state.acting && <div className="omo-console-hint">Working…</div>}
        {state.lost && <div className="omo-console-error" role="alert" data-testid="runtime-lost-text">{state.lost}</div>}
        {state.error && <div className="omo-console-error" role="alert" data-testid="runtime-error">{state.error}</div>}
        {!state.error && state.notice && <div className="omo-console-hint" data-testid="runtime-notice">{state.notice}</div>}
    </div>;
}
