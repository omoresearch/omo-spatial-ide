import * as React from 'react';
import type { DeskWatchController } from './desk-watch-controller';
import type { RoomRole } from '../common/room-wire-protocol';

/**
 * presence v1 — the desk-watching section of the remote room panel, and the read-only watch window.
 * Glass rules: it lives inside the existing floating room panel; the watch window is one floating card.
 */
const ENDED: Record<string, string> = {
    unshared: 'stopped sharing this desk', removed: 'stopped you watching this desk', left: 'left the room', role: 'can no longer share (role changed)'
};

export function DeskWatchSection(props: { controller: DeskWatchController; role?: RoomRole; myDesks: Array<{ id: string; name: string }> }): React.ReactElement {
    const { controller, role } = props;
    const { view, error } = controller.state;
    const canShare = role === 'member' || role === 'builder' || role === 'owner';
    const shared = new Map(view.mine.map(m => [m.desk, m]));
    const watching = new Set(view.watching.filter(w => !w.ended).map(w => `${w.member}:${w.desk}`));
    return <div className="omo-deskwatch" data-testid="desk-watch">
        <strong className="omo-remote-or">Desks</strong>
        {canShare ? <div data-testid="desk-share-list">
            {props.myDesks.map(d => {
                const m = shared.get(d.id);
                return <div key={d.id} className="omo-deskwatch-row" data-desk={d.id} data-shared={m ? 'true' : 'false'}>
                    <span>{d.name}{m ? <small> · shared read-only · {m.state}</small> : null}</span>
                    <button type="button" data-testid={`desk-share-${d.id}`} aria-pressed={!!m} title={m ? 'Stop sharing this desk now' : 'Let room members watch this desk. They cannot type.'}
                        onClick={() => void controller.share(d.id, !m)}>{m ? 'Stop sharing' : 'Share read-only'}</button>
                    {m && <div className="omo-deskwatch-watchers" data-testid={`desk-watchers-${d.id}`} data-count={m.watchers.length}>
                        {m.watchers.length ? <>Watched by {m.watchers.map(w => <span key={w.id} className="omo-deskwatch-who" data-member-id={w.id}>{w.name}
                            <button type="button" data-testid={`desk-remove-watcher-${d.id}-${w.id}`} aria-label={`Stop ${w.name} watching`} title={`Stop ${w.name} watching this desk`} onClick={() => void controller.removeWatcher(d.id, w.id)}>×</button></span>)}</>
                            : 'Nobody is watching.'}
                    </div>}
                </div>;
            })}
            {view.mine.length > 0 && <button type="button" className="omo-deskwatch-stop" data-testid="desk-share-stop-all" onClick={() => void controller.stopAll()}>Stop sharing all desks</button>}
            <small className="omo-deskwatch-warning" data-testid="desk-share-warning">Watchers see everything on a shared desk screen, read-only. Omo hides text that looks like a key or token, but not plain passwords or names. They can never type.</small>
        </div> : <small data-testid="desk-share-viewer">Your role is viewer: you can watch shared desks, but not share your own.</small>}
        <div className="omo-deskwatch-others" data-testid="desk-shared-list">
            {view.shares.length ? view.shares.map(s => {
                const key = `${s.member}:${s.desk}`, on = watching.has(key);
                return <div key={key} className="omo-deskwatch-row" data-testid="desk-shared-item" data-member-id={s.member} data-desk={s.desk} data-state={s.state}>
                    <span>{s.memberName} · {s.desk} <small>· {s.state}</small></span>
                    <button type="button" data-testid={`desk-watch-${s.member}-${s.desk}`} aria-pressed={on} onClick={() => void (on ? controller.unwatch(s.member, s.desk) : controller.watch(s.member, s.desk))}>{on ? 'Stop watching' : 'Watch'}</button>
                </div>;
            }) : <small>No one else in this room is sharing a desk.</small>}
        </div>
        {error && <p role="alert" className="omo-error" data-testid="desk-watch-error">{error}</p>}
    </div>;
}

/** look7: follows the newest output, unless the watcher scrolled up to read. */
function WatchScreen(props: { lines: string[]; cols: number; frames: number }): React.ReactElement {
    const box = React.useRef<HTMLPreElement>(null), follow = React.useRef(true);
    React.useLayoutEffect(() => { const el = box.current; if (el && follow.current) el.scrollTop = el.scrollHeight; }, [props.frames]);
    let end = props.lines.length; while (end > 1 && !props.lines[end - 1].trim()) end--;
    return <pre ref={box} data-testid="desk-watch-screen" style={{ ['--cols' as string]: String(props.cols) }}
        onScroll={e => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}>{props.lines.slice(0, end).join('\n')}</pre>;
}
/** The read-only copy of someone else's desk. Plain text, no input element, no key handler. */
/** look7 K145: where a dragged window goes: always whole inside the World, below the top bar. */
export function watchWindowSpot(x: number, y: number, size: { width: number; height: number }, area: { width: number; height: number }, top = 48): { left: number; top: number } {
    return { left: Math.round(Math.max(0, Math.min(x, area.width - size.width))), top: Math.round(Math.max(top, Math.min(y, area.height - size.height))) };
}
/** Hold the window by its top left corner, so that it can be moved, and resized from the bottom right corner. */
function pinWindow(el: HTMLElement): { left: number; top: number } {
    const left = el.offsetLeft, top = el.offsetTop;
    Object.assign(el.style, { left: `${left}px`, top: `${top}px`, right: 'auto', bottom: 'auto', width: `${el.offsetWidth}px`, maxWidth: `calc(100% - ${left}px)`, maxHeight: `calc(100% - ${top}px)` });
    return { left, top };
}
export function DeskWatchWindow(props: { controller: DeskWatchController; /** look7: give the walking keys back after a click here. */ refocus?: () => void }): React.ReactElement | null {
    const { controller } = props;
    const { view, open } = controller.state;
    const box = React.useRef<HTMLElement>(null), drag = React.useRef<{ dx: number; dy: number } | undefined>(undefined), [small, setSmall] = React.useState(false);
    const onDown = (event: React.PointerEvent<HTMLElement>): void => {
        const el = box.current; if (!el || event.button !== 0 || (event.target as Element).closest('button')) return;
        const at = pinWindow(el); drag.current = { dx: event.clientX - at.left, dy: event.clientY - at.top };
        event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault();
    };
    const onMove = (event: React.PointerEvent<HTMLElement>): void => {
        const el = box.current, d = drag.current, area = el?.offsetParent; if (!el || !d || !area) return;
        const to = watchWindowSpot(event.clientX - d.dx, event.clientY - d.dy, { width: el.offsetWidth, height: el.offsetHeight }, { width: area.clientWidth, height: area.clientHeight });
        Object.assign(el.style, { left: `${to.left}px`, top: `${to.top}px`, maxWidth: `calc(100% - ${to.left}px)`, maxHeight: `calc(100% - ${to.top}px)` });
    };
    const fold = (): void => { const el = box.current; if (el) el.style.height = ''; setSmall(!small); };
    const w = view.watching.find(x => `${x.member}:${x.desk}` === open) ?? view.watching.find(x => !x.ended);
    const which = w ? `${w.member}:${w.desk}` : '', folded = small && !w?.ended; // “stopped sharing” is always shown
    React.useEffect(() => { setSmall(false); }, [which]);
    React.useLayoutEffect(() => {
        const el = box.current, area = el?.offsetParent; if (!el || !area) return undefined;
        const keepIn = (): void => { // review 21 S4: a smaller World must not leave the buttons outside
            if (!el.style.left || drag.current) return;
            Object.assign(el.style, { maxWidth: '100%', maxHeight: '100%' });
            const to = watchWindowSpot(el.offsetLeft, el.offsetTop, { width: el.offsetWidth, height: el.offsetHeight }, { width: area.clientWidth, height: area.clientHeight });
            Object.assign(el.style, { left: `${to.left}px`, top: `${to.top}px`, maxWidth: `calc(100% - ${to.left}px)`, maxHeight: `calc(100% - ${to.top}px)` });
        };
        keepIn(); const watch = new ResizeObserver(keepIn); watch.observe(area); return () => watch.disconnect();
    }, [which, folded]);
    /** Only a resize from the corner holds the window; a click in the text does not. */
    const onCorner = (event: React.PointerEvent<HTMLElement>): void => { const el = box.current; if (!el || folded) return; const r = el.getBoundingClientRect(); if (event.clientX > r.right - 20 && event.clientY > r.bottom - 20) pinWindow(el); };
    if (!w) return null;
    return <section ref={box} className={`omo-deskwatch-window${folded ? ' is-small' : ''}`} onPointerDownCapture={onCorner} onMouseUp={() => { if (!window.getSelection()?.toString()) props.refocus?.(); }} data-testid="desk-watch-window" data-member-id={w.member} data-desk={w.desk} data-frames={w.frames} data-ended={w.ended ?? ''} aria-label={`${w.memberName}'s desk, read-only`}>
        <header title="Drag to move" data-testid="desk-watch-title" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => { drag.current = undefined; }} onPointerCancel={() => { drag.current = undefined; }}><strong>{w.memberName} · {w.desk}</strong><span className="omo-deskwatch-ro">Read-only</span>
            <button type="button" aria-label={folded ? 'Show the screen' : 'Hide the screen, keep watching'} title={folded ? 'Show the screen' : 'Hide the screen, keep watching'} aria-expanded={!folded} data-testid="desk-watch-fold" onClick={fold}>{folded ? '▢' : '–'}</button>
            <button type="button" aria-label="Stop watching" data-testid="desk-watch-close" onClick={() => void controller.unwatch(w.member, w.desk)}>×</button></header>
        {w.ended ? <p role="status" data-testid="desk-watch-ended">{w.memberName} {ENDED[w.ended] ?? 'stopped sharing'}. Nothing more is shown.</p>
            : !w.lines.some(l => l.trim()) ? <p role="status" data-testid="desk-watch-empty">Nothing to see yet. {w.memberName} has to open this desk first.</p>
            : <WatchScreen key={`${w.member}:${w.desk}`} lines={w.lines} cols={w.cols} frames={w.frames} />}
    </section>;
}
