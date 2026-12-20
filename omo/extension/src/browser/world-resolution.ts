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

/** A rendered interval above SLOW_FRAME_MS missed a 60 Hz vsync. SLOW_LIMIT misses in a window step down. */
export const SLOW_FRAME_MS = 25, SLOW_LIMIT = 2, SCALE_WINDOW = 30, SCALE_DOWN_COOLDOWN_MS = 500, SCALE_UP_COOLDOWN_MS = 4000;
/**
 * autores: the first frames of every walk start are slow on their own (input, view smoother, GPU wake-up). A step there
 * made the next frame 100-117 ms on the PC (6 of 6 runs) and fixed nothing. Frame times count only after this much
 * continuous motion.
 */
export const MOTION_SETTLE_MS = 500;

export interface ScaleState { step: number; steps: number; now: number; interval: number; continuous: boolean; motionAt: number; changedAt: number; frames: number; slow: number }
/**
 * The dynamic-resolution governor for one rendered frame. Missed vsyncs step the resolution down; a long clean run
 * steps it back up one notch at a time. Only continuous motion counts, and not its first MOTION_SETTLE_MS.
 */
export function nextScaleStep(s: ScaleState): { step: number; motionAt: number; frames: number; slow: number } {
    if (!s.continuous || s.interval > 100) return { step: s.step, motionAt: s.now, frames: 0, slow: 0 };
    if (s.now - s.motionAt < MOTION_SETTLE_MS) return { step: s.step, motionAt: s.motionAt, frames: 0, slow: 0 };
    let frames = s.frames + 1, slow = s.slow + (s.interval > SLOW_FRAME_MS ? 1 : 0);
    const since = s.now - s.changedAt;
    let step = s.step;
    if (slow >= SLOW_LIMIT && since >= SCALE_DOWN_COOLDOWN_MS && step < s.steps - 1) step++;
    else if (frames >= SCALE_WINDOW) {
        if (slow === 0 && since >= SCALE_UP_COOLDOWN_MS && step > 0) step--;
        frames = 0; slow = 0;
    }
    if (step !== s.step) { frames = 0; slow = 0; }
    return { step, motionAt: s.motionAt, frames, slow };
}
