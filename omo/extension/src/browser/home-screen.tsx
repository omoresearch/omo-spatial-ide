/**
 * ide-home — the home screen: what an IDE shows when it has no project yet. Open a folder, clone a repo, try a
 * sample, or pick one of your projects (found on this computer). "Just explore the world" is the small way out.
 * Full window, calm dark glass over the city, one mint accent. Keyboard: Ctrl/Cmd+O opens a folder, Enter on a row.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import type { HomeInfo } from '../common/home-protocol';
import { validCloneUrl } from '../common/home-protocol';
import { shortPath } from './home-logic';
import '../../src/browser/home.css';

export interface HomeScreenProps {
    info?: HomeInfo;
    busy: string;
    error: string;
    onOpenFolder(): void;
    onClone(url: string): void;
    onSample(): void;
    /** look2: an empty project ~/Omo/<name>. */
    onNewProject(name: string): void;
    /** look2: home opened from this project (File > Open Project): Esc / "Back to …" returns to it. */
    backTo?: string;
    onBack?(): void;
    onOpenProject(path: string): void;
    onExplore(): void;
}

export function HomeScreen(props: HomeScreenProps): React.ReactElement {
    const [cloning, setCloning] = React.useState(false);
    const [url, setUrl] = React.useState('');
    const [tried, setTried] = React.useState(false); // look7: a wrong address gets an answer
    const said = React.useRef<HTMLParagraphElement>(null);
    React.useEffect(() => { said.current?.scrollIntoView({ block: 'nearest' }); }, [props.error, props.busy]); // look7: it was below the window
    const [naming, setNaming] = React.useState(false); // look2: New project
    const [name, setName] = React.useState('');
    const nameBox = React.useRef<HTMLInputElement>(null);
    const first = React.useRef<HTMLButtonElement>(null);
    const urlBox = React.useRef<HTMLInputElement>(null);
    const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
    React.useEffect(() => { const id = window.setTimeout(() => (naming ? nameBox.current : cloning ? urlBox.current : first.current)?.focus(), 50); return () => window.clearTimeout(id); }, [cloning, naming]);
    // The home screen is the whole window: the workbench behind it is hidden and inert (no stray focus, no reading it).
    React.useEffect(() => {
        document.body.classList.add('omo-home-open');
        const shell = document.getElementById('theia-app-shell'); shell?.setAttribute('inert', '');
        return () => { document.body.classList.remove('omo-home-open'); shell?.removeAttribute('inert'); };
    }, []);
    React.useEffect(() => {
        const key = (e: KeyboardEvent): void => {
            if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'o') { e.preventDefault(); e.stopImmediatePropagation(); props.onOpenFolder(); }
            else if (e.key === 'Escape' && props.backTo && props.onBack && !props.busy && (e.target as Element | null)?.closest?.('[data-testid="omo-home"]') && !(e.target instanceof HTMLInputElement && e.target.value)) { e.preventDefault(); e.stopImmediatePropagation(); props.onBack(); }
        };
        window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true);
    }, [props.onOpenFolder, props.backTo, props.onBack, props.busy]);
    const busy = !!props.busy;
    const projects = props.info?.projects ?? [];
    const okUrl = validCloneUrl(url);
    const layer = <section className="omo-home" data-testid="omo-home" role="dialog" aria-modal="true" aria-label="Open a project" onKeyDown={e => e.stopPropagation()}>
        <div className="omo-home-card">
            <div className="omo-home-brand"><i aria-hidden="true" /><b>omo</b><span>Spatial IDE</span></div>
            {props.backTo && props.onBack && <button type="button" className="omo-home-link omo-home-back" data-testid="home-back" disabled={busy} onClick={props.onBack}>‹ Back to {props.backTo} <kbd>Esc</kbd></button>}
            <h1>Open a project to start</h1>
            <p className="omo-home-sub">Your files, editor, terminal and Claude open at your desk, with your world all around.</p>
            {/* look7: above the buttons, where the eye is */}
            {props.busy && <p ref={said} className="omo-home-status" role="status" data-testid="home-status">{props.busy}</p>}
            {props.error && !props.busy && <p ref={said} className="omo-home-error" role="alert" data-testid="home-error">{props.error}</p>}
            <div className="omo-home-actions">
                <button ref={first} type="button" className="omo-home-action is-primary" data-testid="home-open-folder" disabled={busy} onClick={props.onOpenFolder}>
                    <span className="omo-home-ico codicon codicon-folder-opened" aria-hidden="true" /><span><strong>Open folder…</strong><small>A project already on this computer</small></span><kbd>{mac ? '⌘O' : 'Ctrl+O'}</kbd>
                </button>
                <button type="button" className="omo-home-action" data-testid="home-new-project" disabled={busy} aria-expanded={naming} onClick={() => { setNaming(n => !n); setCloning(false); }}>
                    <span className="omo-home-ico codicon codicon-new-folder" aria-hidden="true" /><span><strong>New project</strong><small>An empty project in ~/Omo, ready for your first file</small></span>
                </button>
                {naming && <form className="omo-home-clone" onSubmit={e => { e.preventDefault(); if (name.trim() && !busy) props.onNewProject(name.trim()); }}>
                    <input ref={nameBox} data-testid="home-new-name" type="text" spellCheck={false} autoComplete="off" placeholder="Project name, e.g. my-app" value={name} maxLength={80}
                        onChange={e => setName(e.target.value)} aria-label="Project name" />
                    <button type="submit" data-testid="home-new-go" disabled={!name.trim() || busy}>Create</button>
                </form>}
                <button type="button" className="omo-home-action" data-testid="home-clone" disabled={busy} aria-expanded={cloning} onClick={() => { setCloning(c => !c); setNaming(false); }}>
                    <span className="omo-home-ico codicon codicon-repo-clone" aria-hidden="true" /><span><strong>Clone a repository</strong><small>From GitHub or any Git address</small></span>
                </button>
                {cloning && <form className="omo-home-clone" onSubmit={e => { e.preventDefault(); if (busy) return; setTried(!okUrl); if (okUrl) props.onClone(url.trim()); }}>
                    <input ref={urlBox} data-testid="home-clone-url" type="text" spellCheck={false} autoComplete="off" placeholder="https://github.com/owner/repo" value={url}
                        onChange={e => setUrl(e.target.value)} aria-label="Repository address" />
                    <button type="submit" data-testid="home-clone-go" disabled={!url.trim() || busy}>Clone</button>
                </form>}
                {cloning && tried && !okUrl && <p className="omo-home-error" role="alert" data-testid="home-clone-hint">That is not a Git address. Paste one like https://github.com/owner/repo</p>}
                <button type="button" className="omo-home-action" data-testid="home-sample" disabled={busy} onClick={props.onSample}>
                    <span className="omo-home-ico codicon codicon-beaker" aria-hidden="true" /><span><strong>Try a sample project</strong><small>Creates ~/Omo/hello-omo — a tiny Python app (hello.py) to try your first edit</small></span>
                </button>
            </div>
            {/* r5 (Kaviru, for the real developers invited to try the IDE): what to do in the first 5 minutes, in the app. */}
            <div className="omo-home-try" data-testid="home-what-to-try">
                <h2>Try in your first 5 minutes</h2>
                <ol>
                    <li>Open the sample (or your folder) and make a small edit, then save — <kbd>{mac ? '⌘S' : 'Ctrl+S'}</kbd></li>
                    <li>Run it in the terminal at the bottom, and ask Claude (panel on the right) to explain or change it</li>
                    {/* look2: the real keys. You land with the keys in your code, so Space types a space; Esc stays with the program. */}
                    <li><b>Stand up</b> (bottom left, or <kbd>{mac ? '⌥⇧D' : 'Alt+Shift+D'}</kbd>) to walk your 3D office, click a screen to use it, <kbd>{mac ? '⌃⇧L' : 'Ctrl+Shift+L'}</kbd> to step back</li>
                </ol>
                <p>Help → Send Feedback opens an email to us with the app version filled in.</p>
            </div>
            {projects.length > 0 && <div className="omo-home-recent" data-testid="home-projects">
                <h2>Projects on this computer</h2>
                <ul>{projects.map(p => <li key={p.path}>
                    <button type="button" data-testid="home-project" data-path={p.path} disabled={busy} onClick={() => props.onOpenProject(p.path)} title={p.path}>
                        <strong>{p.name}</strong><span>{shortPath(p.path, props.info?.home)}</span>{p.branch && <em>{p.branch}</em>}
                    </button></li>)}</ul>
            </div>}
            <div className="omo-home-foot"><button type="button" className="omo-home-link" data-testid="home-explore" disabled={busy} onClick={props.onExplore}>Explore the world without a project</button></div>
        </div>
    </section>;
    return createPortal(layer, document.body);
}
