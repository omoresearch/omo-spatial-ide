/**
 * agent-devs fix 1 — the 3D view dies silently.
 *
 * In the user test the browser's GPU process crashed 14 times (4 of 4 testers). Each time the world went black, the
 * page showed nothing, and keys typed afterwards went nowhere. Desk terminals (tmux) kept running, but nobody could
 * tell. This guard listens for WebGL context loss on the world canvas:
 *   - lost: it tells the scene (stop drawing, stop taking keys) and the page shows a clear banner;
 *   - restored by the browser on its own: the scene is rebuilt;
 *   - the user can always press "Reload 3D view" to rebuild the scene right away.
 * Nothing here touches terminals, agents or the saved world.
 */
export interface ContextLossHandlers {
    /** The GPU context is gone. `restorable` is false when the browser will not give it back. */
    lost(info: { restorable: boolean }): void;
    /** The browser restored the context; the scene should be rebuilt. */
    restored(): void;
}

/** Watch one canvas. Returns a function that stops watching. `preventDefault` on loss asks the browser to restore. */
export function watchContextLoss(canvas: EventTarget, handlers: ContextLossHandlers): () => void {
    const lost = (event: Event): void => {
        event.preventDefault(); // without this the browser never fires webglcontextrestored
        handlers.lost({ restorable: true });
    };
    const restored = (): void => handlers.restored();
    canvas.addEventListener('webglcontextlost', lost, false);
    canvas.addEventListener('webglcontextrestored', restored, false);
    return () => { canvas.removeEventListener('webglcontextlost', lost, false); canvas.removeEventListener('webglcontextrestored', restored, false); };
}

export const CONTEXT_LOST_MESSAGE = 'The browser lost its graphics context. Your desks and terminals are still running. Keys are not sent anywhere until the view is back.';
