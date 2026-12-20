/**
 * autores (Kaviru's go "1", 20 Dec 2026) — which buffers the dynamic-resolution step resizes.
 *
 * Intel MacBook (UHD 630, ANGLE Metal), bright hall, GPU busy: resizing the canvas drawing buffer
 * (`renderer.setSize`) took 82-92 ms per step and made the 83-185 ms frames, while resizing the post chain's
 * render targets took 0.2 ms plus ~3 ms on the next render. So when a post chain draws the frame, the canvas
 * stays at the tier's full ratio and only the chain's targets scale (its last pass stretches the smaller image
 * over the full canvas). Without a post chain the canvas itself is the only thing to scale.
 */
/** Ratio of drawing-buffer pixels per CSS pixel for the canvas and for the post chain's targets. */
export interface ResolutionPlan { canvas: number; chain: number }

/**
 * @param base the tier/device ratio cap (full resolution)
 * @param scale the dynamic-resolution step (1 = full)
 * @param min never below this ratio (unless base itself is lower)
 * @param postChain a post chain (composer) draws the frame
 */
export function resolutionPlan(base: number, scale: number, min: number, postChain: boolean): ResolutionPlan {
    const scaled = Math.max(Math.min(base, min), base * scale);
    return { canvas: postChain ? base : scaled, chain: scaled };
}

/** The two sizable things syncResolution touches (WebGLRenderer and SkylineFx shapes). */
export interface ResolutionCanvas { getPixelRatio(): number; setPixelRatio(r: number): void; setSize(w: number, h: number): void }
export interface ResolutionChain { setSize(ratio: number): boolean }

/**
 * Bring the canvas and the post chain to `plan`. The canvas drawing buffer is reallocated only when its own ratio
 * changes; the chain resizes itself only when its size key changes. Returns whether anything was resized.
 */
export function applyResolution(canvas: ResolutionCanvas, chain: ResolutionChain | undefined, plan: ResolutionPlan, w: number, h: number): boolean {
    let changed = false;
    if (plan.canvas !== canvas.getPixelRatio()) { canvas.setPixelRatio(plan.canvas); canvas.setSize(w, h); changed = true; }
    if (chain?.setSize(plan.chain)) changed = true;
    return changed;
}

/** Remembers the last size key so a repeated resize request reallocates nothing. */
export class SizeKey {
    private last = '';
    /** True when (w, h, ratio) differs from the last call (and records it). */
    changed(w: number, h: number, ratio: number): boolean { const k = `${w}x${h}@${ratio}`; if (k === this.last) return false; this.last = k; return true; }
}
