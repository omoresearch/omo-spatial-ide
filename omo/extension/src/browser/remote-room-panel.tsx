import * as React from 'react';
import { createPortal } from 'react-dom';
import type { RemoteRoomController, RemoteRoomView } from './remote-room-controller';
import type { SavedRemoteRoom } from '../common/remote-room-protocol';
import type { RoomInviteRole } from '../common/room-wire-protocol'; // t3:mp2
import '../../src/browser/world-share.css'; // promise:share
import { DEFAULT_DISPLAY_NAME, nameForRoom, readDisplayName } from './display-name'; // r3

/** promise:share (L7) — the world actions under the room panel. `canEdit` = false for a viewer or member in a shared room. */
export interface WorldShareActions { onShareWorld(): void; onOpenWorld(): void; onBuildFromData(): void; canEdit: boolean }
function WorldShareRow(props: { actions?: WorldShareActions }): React.ReactElement | null {
    const a = props.actions; if (!a) return null;
    const why = a.canEdit ? undefined : 'Your role in this room cannot change the world. Ask the host for builder.';
    return <div className="omo-world-share-row" data-testid="world-share-row">
        <button type="button" data-testid="world-share" title="Download this world as a .omo-world.json file (layout only: no terminals, tokens or paths)" onClick={a.onShareWorld}>Share this world</button>
        <button type="button" data-testid="world-open" disabled={!a.canEdit} title={why ?? 'Open a .omo-world.json file as a new world (you see it first; Apply keeps it)'} onClick={a.onOpenWorld}>Open a world file</button>
        <button type="button" data-testid="world-from-data" disabled={!a.canEdit} title={why ?? 'A CSV file or a repo folder becomes rooms with note boards'} onClick={a.onBuildFromData}>Build a world from data</button>
    </div>;
}

/**
 * Remote room panel (w2 mp-client lane): connection chip, "Join a remote room" (paste invite link),
 * "Host a room" (server URL + the owner key from `omo-room-server create-room`), saved rooms, reconnect,
 * invite links with a role, role changes (owner), leave. t3:mp2
 * Secrets typed here go to the IDE backend once; the panel never stores them.
 */
const PHASE_LABEL: Record<RemoteRoomView['status']['phase'], string> = {
    idle: 'Local', connecting: 'Connecting…', joined: 'Remote · live', reconnecting: 'Reconnecting…', failed: 'Not connected'
};

export function RemoteRoomChip(props: { view: RemoteRoomView; open: boolean; onToggle(): void }): React.ReactElement {
    const s = props.view.status;
    const label = s.phase === 'joined' ? `${s.roomName ?? s.roomId} · ${s.members.length} here`
        : s.phase === 'reconnecting' ? `Reconnecting${props.view.retryIn !== undefined ? ` in ${props.view.retryIn}s` : '…'}`
            : PHASE_LABEL[s.phase];
    return <button type="button" className="omo-remote-chip" data-testid="remote-room-chip" data-phase={s.phase} aria-expanded={props.open}
        title={s.server ? `${s.server} · room ${s.roomId}` : 'Join or host a remote room'} onClick={props.onToggle}>
        <i aria-hidden="true" className="omo-remote-dot" />{s.phase === 'idle' ? 'Remote room' : label}
    </button>;
}

/** What a measured connection means in plain words. */
export function linkWord(l: { rtt: number; jitter: number }): string { return l.rtt <= 150 && l.jitter <= 40 ? ' · good' : l.rtt <= 300 && l.jitter <= 80 ? ' · fine for walking, chat and voice' : ' · slow: you will notice the delay in voice'; }

/** Floating layer on document.body under the chip, so no dock or HUD layer can cover it. */
export function RemoteRoomPopover(props: { anchor: HTMLElement | null; children: React.ReactNode }): React.ReactElement | null {
    const [pos, setPos] = React.useState<{ top: number; left: number }>();
    React.useLayoutEffect(() => {
        const place = (): void => { const r = props.anchor?.getBoundingClientRect(); if (r) setPos({ top: Math.max(8, Math.min(r.bottom + 6, window.innerHeight - 540)) /* look7: its lower half was below the window */, left: Math.max(8, Math.min(r.left, window.innerWidth - 436)) }); };
        place(); window.addEventListener('resize', place); const t = window.setInterval(place, 500);
        return () => { window.removeEventListener('resize', place); window.clearInterval(t); };
    }, [props.anchor]);
    if (!pos || typeof document === 'undefined') return null;
    return createPortal(<div className="omo-remote-layer" style={{ top: pos.top, left: pos.left, ['--omo-remote-max' as string]: `calc(100vh - ${Math.round(pos.top) + 12}px)` }}>{props.children}</div>, document.body);
}

export function RemoteRoomPanel(props: { controller: RemoteRoomController; view: RemoteRoomView; onClose(): void; world?: WorldShareActions; /** presence v1 */ desks?: React.ReactNode }): React.ReactElement {
    const { controller, view } = props;
    const s = view.status;
    const [tab, setTab] = React.useState<'join' | 'host'>('join');
    const [name, setName] = React.useState(readDisplayName); // r3 quit reason 4: the last name used on this device
    const [link, setLink] = React.useState('');
    const [code, setCode] = React.useState(''); // promise:share
    const [codeServer, setCodeServer] = React.useState(() => { try { return window.localStorage.getItem('omo.roomServer') ?? ''; } catch { return ''; } });
    const [server, setServer] = React.useState('');
    const [ownerToken, setOwnerToken] = React.useState('');
    const [roomId, setRoomId] = React.useState('');
    const [seed, setSeed] = React.useState(true);
    const [inviteRole, setInviteRole] = React.useState<RoomInviteRole>('member'); // t3:mp2
    const live = s.phase === 'joined' || s.phase === 'reconnecting' || s.phase === 'connecting';
    const ROLE_TEXT: Record<string, string> = { viewer: 'viewer · looks only', member: 'member · chat, voice, agent status', builder: 'builder · also edits the room', owner: 'owner' };
    const busy = view.busy || s.phase === 'connecting';
    const problem = view.error || (s.phase === 'failed' ? s.error : undefined), problemRef = React.useRef<HTMLParagraphElement>(null);
    React.useEffect(() => { if (problem) problemRef.current?.scrollIntoView({ block: 'nearest' }); }, [problem, busy]);

    return <section className="omo-remote-panel" data-testid="remote-room-panel" aria-label="Remote room">
        <header><strong>Remote room</strong><button type="button" aria-label="Close" onClick={props.onClose}>×</button></header>
        {problem && <p ref={problemRef} role="alert" className="omo-error" data-testid="remote-room-error">{problem}</p>}{/* look7 K130: it lay on top of the saved rooms */}
        {live ? <div className="omo-remote-live">
            <p data-testid="remote-room-status" role="status">
                {s.phase === 'joined' ? <>Connected to <b>{s.roomName ?? s.roomId}</b> on {s.server}{s.role === 'owner' ? ' · you host this room' : <> · your role: <b data-testid="remote-room-role">{s.role}</b></>}.</>
                    : s.phase === 'reconnecting' ? <>Connection lost. {view.retryIn !== undefined ? `Trying again in ${view.retryIn}s.` : 'Trying again…'} {s.error}</>
                        : 'Connecting…'}
            </p>
            {s.phase === 'joined' && <p className="omo-room-link" data-testid="remote-room-link-quality">
                {s.link ? <>Connection: <b>{s.link.rtt} ms</b> round trip · jitter {s.link.jitter} ms · slowest {s.link.max} ms{linkWord(s.link)}</> : 'Connection: not measured yet'}{' '}
                <button type="button" data-testid="remote-room-check" disabled={view.checking} onClick={() => void controller.checkLink()}>{view.checking ? 'Checking…' : 'Check connection'}</button></p>}
            {s.phase === 'joined' && <ul className="omo-remote-members" data-testid="remote-room-members">{s.members.map(m => <li key={m.id} data-member-id={m.id} data-role={m.role}>
                {m.name}{m.id === s.selfId ? ' (you)' : ''}{m.role === 'owner' ? ' · host' : ` · ${m.role}`}
                {s.role === 'owner' && m.role !== 'owner' && <select aria-label={`Role for ${m.name}`} data-testid="remote-room-member-role" value={m.role}
                    onChange={e => void controller.setMemberRole(m.id, e.target.value as RoomInviteRole)}>
                    {(['viewer', 'member', 'builder'] as const).map(r => <option key={r} value={r}>{ROLE_TEXT[r]}</option>)}</select>}
                {m.agents?.length ? <small data-testid="remote-room-agents"> · {m.agents.map(a => `${a.label} ${a.activity}`).join(', ')}</small> : null}
            </li>)}</ul>}
            <div className="omo-remote-actions">
                {s.phase === 'reconnecting' && <button type="button" data-testid="remote-room-retry" onClick={() => void controller.reconnectNow()}>Try now</button>}
                {s.role === 'owner' && s.phase === 'joined' && <>
                    <select aria-label="Role for the invited person" data-testid="remote-room-invite-role" value={inviteRole} onChange={e => setInviteRole(e.target.value as RoomInviteRole)}>
                        {(['viewer', 'member', 'builder'] as const).map(r => <option key={r} value={r}>{ROLE_TEXT[r]}</option>)}</select>
                    <button type="button" data-testid="remote-room-invite" onClick={() => void controller.createInvite(inviteRole)}>Create invite link</button></>}
                <button type="button" data-testid="remote-room-leave" onClick={() => controller.leave()}>Leave room</button>
            </div>
            {view.invite?.code && <p className="omo-room-code" data-testid="remote-room-code-out">Room code <b data-testid="remote-room-code-value">{view.invite.code}</b> · works once · same expiry as the link. Others type it under “Join with a code” with this server: <code>{s.server}</code></p>}
            {view.invite && <label className="omo-field">Invite link{view.invite.role ? ` for a ${view.invite.role}` : ''} · works once · valid until {new Date(view.invite.expiresAt).toLocaleString()}
                <input readOnly data-testid="remote-room-invite-link" value={view.invite.link} onFocus={e => e.currentTarget.select()} /></label>}
            {(s.phase === 'joined' || s.phase === 'reconnecting') && props.desks}{/* presence v1: read-only desk watching */}
            <small>Shared: the room, avatars, chat, voice and the world layout. {s.host ? `Desks and agents run on ${s.host.label} with your own login, unless a desk says it is on your computer; a desk` : 'Your terminals and agents stay on this computer; a desk'} is shown to others only while you share it read-only.</small>
        </div> : <>
            <nav className="omo-remote-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={tab === 'join'} data-testid="remote-tab-join" onClick={() => setTab('join')}>Join a remote room</button>
                <button type="button" role="tab" aria-selected={tab === 'host'} data-testid="remote-tab-host" onClick={() => setTab('host')}>Host a room</button>
            </nav>
            <label className="omo-field">Your name<input data-testid="remote-room-name" maxLength={32} value={name} onChange={e => setName(e.target.value)} /></label>
            {tab === 'join' ? <form onSubmit={e => { e.preventDefault(); void controller.joinInvite(link, name); }}>
                <label className="omo-field">Invite link<input data-testid="remote-room-link" placeholder="https://rooms.example.com/omo-room/join/our-room#invite=…" value={link} onChange={e => setLink(e.target.value)} autoComplete="off" spellCheck={false} /></label>
                <button type="submit" className="omo-primary" data-testid="remote-room-join" disabled={busy || !link.trim() || !name.trim()}>{busy ? 'Connecting…' : 'Join room'}</button>
            </form> : null}
            {tab === 'join' && <form data-testid="remote-room-code-form" onSubmit={e => { e.preventDefault(); try { window.localStorage.setItem('omo.roomServer', codeServer.trim()); } catch { /* private mode */ } void controller.joinCode(codeServer, code, name); }}>
                <strong className="omo-remote-or">Join with a code</strong>
                <label className="omo-field">Room code<input data-testid="remote-room-code-input" placeholder="MARS-4827" maxLength={12} value={code} onChange={e => setCode(e.target.value.toUpperCase())} autoComplete="off" spellCheck={false} /></label>
                <label className="omo-field">Room server<input data-testid="remote-room-code-server" placeholder="https://rooms.example.com" value={codeServer} onChange={e => setCodeServer(e.target.value)} spellCheck={false} /></label>
                <button type="submit" className="omo-primary" data-testid="remote-room-code-join" disabled={busy || !code.trim() || !name.trim()}>{busy ? 'Connecting…' : 'Join with code'}</button>
            </form>}
            {tab === 'host' && <form onSubmit={e => { e.preventDefault(); try { window.localStorage.setItem('omo.roomServer', server.trim()); } catch { /* private mode */ } void controller.hostRoom({ server, ownerToken, roomId, seedCurrent: seed }, name).then(() => setOwnerToken('')); }}>
                <label className="omo-field">Room server<input data-testid="remote-room-server" placeholder="https://rooms.example.com" value={server} onChange={e => setServer(e.target.value)} spellCheck={false} /></label>
                <label className="omo-field">Owner key<input type="password" data-testid="remote-room-owner-token" placeholder="omo1.…" value={ownerToken} onChange={e => setOwnerToken(e.target.value)} autoComplete="off" /></label>
                <label className="omo-field">Room code (optional · read from the key)<input data-testid="remote-room-code" placeholder="our-room" maxLength={32} value={roomId} onChange={e => setRoomId(e.target.value.toLowerCase())} /></label>
                {/* t3:mp2: the room name comes from `create-room --name`; the server seeds the layout only while the room was never edited. */}
                <label className="omo-check"><input type="checkbox" data-testid="remote-room-seed" checked={seed} onChange={e => setSeed(e.target.checked)} /> If the room is still empty, start it from my current room layout</label>
                <button type="submit" className="omo-primary" data-testid="remote-room-host" disabled={busy || !server.trim() || !ownerToken.trim() || !name.trim()}>{busy ? 'Connecting…' : 'Host room'}</button>
                <small data-testid="remote-room-host-help">Create the room on the server first: <code>omo-room-server create-room --id our-room</code>. It prints the owner key once. This computer keeps the key in a private file (not in the browser) so it can reconnect.</small>
            </form>}
            {view.saved.length > 0 && <div className="omo-remote-saved" data-testid="remote-room-saved"><span>Rooms you joined before</span>
                {view.saved.map((room: SavedRemoteRoom) => <div key={`${room.server}|${room.roomId}`}>
                    <button type="button" disabled={busy || !name.trim()} onClick={() => void controller.rejoin(room, name)} title={`Rejoin as ${name.trim() && name.trim() !== DEFAULT_DISPLAY_NAME ? name.trim() : nameForRoom(room.server, room.roomId)}`}>{room.roomName} <small>{room.server.replace(/^https?:\/\//, '')}</small></button>
                    <button type="button" aria-label={`Forget ${room.roomName}`} title="Forget this room on this computer" onClick={() => void controller.forget(room)}>Forget</button>
                </div>)}
            </div>}
        </>}
        <WorldShareRow actions={props.world} />{/* promise:share */}
    </section>;
}
