/**
 * shape — the tiny shared state of Shape mode, so the top-bar button (world-topbar.tsx) and the
 * in-world experience (shape-mode.tsx) agree without passing props through the widget.
 * Nothing here touches the world: it only says whether Shape is open, and asks to toggle it.
 */
import { inTypingBurst } from './key-burst'; // agent-devs fix 2 (first import: its recorder sees keys first)
export const SHAPE_TOGGLE_EVENT = 'omo:shape-toggle';

type Listener = (open: boolean) => void;
let open = false;
const listeners = new Set<Listener>();

export const shapeStore = {
    get open(): boolean { return open; },
    set(next: boolean): void {
        if (next === open) return;
        open = next;
        if (typeof document !== 'undefined') document.body.classList.toggle('omo-shaping', open);
        for (const l of [...listeners]) { try { l(open); } catch { /* UI listener */ } }
    },
    subscribe(listener: Listener): () => void { listeners.add(listener); return () => listeners.delete(listener); },
    /** Ask the mounted Shape experience to open or close (the top-bar button uses this). */
    requestToggle(): void { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SHAPE_TOGGLE_EVENT)); }
};

/**
 * The walking controls take every canvas key at window capture and stop it, so Shape's Space has to be
 * registered before any room exists: at module load (this file is imported by the widget), like the admin's H.
 * The mounted Shape experience sets `keyHandler`; it returns true when it took the key.
 */
let keyHandler: ((event: KeyboardEvent) => boolean) | undefined;
export function setShapeKeyHandler(handler: ((event: KeyboardEvent) => boolean) | undefined): void { keyHandler = handler; }
if (typeof window !== 'undefined') {
    window.addEventListener('keydown', event => {
        if (!keyHandler) return;
        if (!open && inTypingBurst(event)) return; // agent-devs fix 2: a Space inside typed text never opens Shape
        try { if (keyHandler(event)) { event.preventDefault(); event.stopImmediatePropagation(); } } catch { /* never break typing */ }
    }, true);
}

/**
 * look2 (persona D; review fix): after Shape closes, put the person back where they stood. Walk mode re-creates the scene,
 * which first stands you at the kit's arrival point, and a late kit load can re-home you once more. Each tick: a jump of
 * more than 2 m since the last look is a re-home, so stand back there; any smaller change is the person walking or
 * turning, so stop for good (never pull them back). Bounded (about 3 s) and cancellable (Shape reopened or unmounted).
 */
export interface PoseLike { x: number; z: number; yaw: number; pitch: number }
export interface PoseScene { getPlayerPose(): PoseLike; standAt(p: PoseLike): void }
export function restorePose(scene: () => PoseScene | undefined, back: PoseLike,
    schedule: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms), tries = 15): () => void {
    let done = false, last: PoseLike | undefined, n = 0;
    const tick = (): void => {
        if (done) return;
        const sc = scene(), p = sc?.getPlayerPose();
        if (sc && p) {
            if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 2) { if (Math.hypot(p.x - back.x, p.z - back.z) > 0.05) sc.standAt(back); last = { ...back }; }
            else if (Math.hypot(p.x - last.x, p.z - last.z) > 0.02 || Math.abs(p.yaw - last.yaw) > 0.01) { done = true; return; }
        }
        if (++n < tries) schedule(tick, 200); else done = true;
    };
    schedule(tick, 50);
    return () => { done = true; };
}
