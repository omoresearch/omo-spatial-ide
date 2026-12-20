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
