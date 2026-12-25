import * as React from 'react';
import { hostDeskPlace } from '../common/host-desk';
import { Icon } from './icons';
import type { RuntimeConsoleController, RuntimeConsoleState } from './runtime-console-controller';

/** host desks: "on my Mac" / "on my computer", for desks of a shared room that run here. */
export function hereWords(platform = typeof navigator === 'undefined' ? '' : navigator.platform): string { return /Mac/.test(platform) ? 'on my Mac' : 'on my computer'; }

/** Where a desk of a shared room runs, and the one click that moves it. Undefined outside a shared room. */
export interface DeskWhere { text: string; remote: boolean; /** absent = this room has no host computer for you */ other?: string; onSwitch?: () => void }
export function DeskWhereChip(props: { where?: DeskWhere; place?: string }): React.ReactElement | null {
    const w = props.where; if (!w) return null;
    const text = `${w.text}${props.place ? ` · ${props.place}` : ''}`;
    if (!w.onSwitch) return <span className="omo-desk-where" data-testid="desk-where" data-remote={String(w.remote)}>{text}</span>;
    return <button type="button" className="omo-desk-where" data-testid="desk-where" data-remote={String(w.remote)} onMouseDown={e => e.preventDefault()} onClick={w.onSwitch}
        title={`This desk runs ${text}. Click to use it ${w.other} instead. Tabs that run now keep running where they are.`} aria-label={`Runs ${text}. Use it ${w.other} instead`}>{text}<Icon name="refresh" size={12} /></button>;
}

/** Why a host desk is not open, and what the person can do. Omo never opens it on this computer unless they press the button. */
export function HostDeskNotice(props: { state: RuntimeConsoleState; controller?: RuntimeConsoleController; where?: DeskWhere }): React.ReactElement | null {
    const { state, controller, where } = props, failure = state.hostFailure, host = state.hostDesk;
    const [user, setUser] = React.useState('');
    const login = failure?.kind === 'login';
    React.useEffect(() => { let on = true; if (login) void controller?.hostLogin().then(u => { if (on && u) setUser(old => old || u); }); return () => { on = false; }; }, [login, controller]);
    if (!failure || !host) return null;
    const stop = (e: React.SyntheticEvent): void => e.stopPropagation(); // the pane gives the keys back to the terminal on a click
    return <div className="omo-host-desk" role="alert" data-testid="host-desk-notice" data-kind={failure.kind} onPointerUp={stop} onKeyDown={stop}>
        <strong>Not open on {host.label}</strong>
        <p>{failure.message}</p>
        {login ? <form onSubmit={e => { e.preventDefault(); if (user.trim()) void controller?.useHostLogin(user); }}>
            <input data-testid="host-desk-login" aria-label={`Your login name on ${host.label}`} placeholder="login name" maxLength={32} value={user} spellCheck={false} autoCapitalize="off" autoComplete="off" onChange={e => setUser(e.target.value)} />
            <button type="submit" data-testid="host-desk-connect" disabled={!user.trim()}>Connect</button></form>
            : <button type="button" data-testid="host-desk-retry" onClick={() => void controller?.retryHost()}>Try again</button>}
        {where?.onSwitch && <button type="button" className="is-quiet" data-testid="host-desk-here" onClick={where.onSwitch}>Open it {where.other} instead</button>}
        <small>{login ? 'Your SSH key stays in your own SSH. Omo never asks for a password or key.' : `Folder: ${hostDeskPlace(host)}`}</small>
    </div>;
}
