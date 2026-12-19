/**
 * look2b (Kaviru: "the 1-second freeze on the first step in the bright hall").
 *
 * Measured on the Intel MacBook (Radeon Pro 5500M + UHD 630, ANGLE Metal), packaged app, Bright hall:
 *   - the freeze is not about the first step. ANY move after the world canvas has issued no GPU work for >= ~5 s
 *     costs one ~1 s frame (idle 1-5 s: worst frame 22-60 ms; idle 6-12 s: 996-1103 ms), every time;
 *   - shaders, textures and render targets are already warm (a GL probe on that frame: no compiles, links, uploads
 *     or allocations, ~5 ms of script); the main thread waits on the GPU process;
 *   - redrawing the scene every 2 s, a 1x1 clear + flush on the same context every 2 s, or a second context doing
 *     the same all remove it (worst 19-34 ms). So it is the GPU/driver powering down after ~5 s of no work.
 * The render-on-demand loop draws nothing while you stand still, which is exactly that idle gap.
 *
 * Fix: while the world is on screen and nothing was drawn for KEEP_AWAKE_MS, clear a 1x1 offscreen renderbuffer
 * and flush. That is one tiny GPU command every 2 s, never a scene draw. It pauses when the page is hidden, the canvas is not displayed, the context is lost, or nobody touched a key/mouse for KEEP_AWAKE_INPUT_MS
 * (battery: after that the next move may pay the wake-up once). Opt out with localStorage 'omo.gpuKeepAwake' = '0'.
 */

/** Idle time before a keep-awake tick (the driver powered down after ~5 s; 2 s leaves margin). */
export const KEEP_AWAKE_MS = 2000;
/** Stop keeping the GPU awake after this long with no key, mouse or wheel input (battery). */
export const KEEP_AWAKE_INPUT_MS = 3 * 60 * 1000;

export interface KeepAwakeHost {
    /** ms since the scene last rendered a frame (performance.now() based). */
    sinceLastFrame(): number;
    /** The world canvas is on screen: page visible, canvas displayed, context alive. (Not window focus: a world
     *  visible behind another app still freezes on the next step, and the input window below bounds the cost.) */
    active(): boolean;
    /** ms since the last key/mouse/wheel input anywhere in the window. */
    sinceInput(): number;
}

/** Pure decision, unit-tested: tick only when active and the GPU has been quiet for KEEP_AWAKE_MS. */
export function shouldTick(host: KeepAwakeHost, interval = KEEP_AWAKE_MS): boolean {
    return host.active() && host.sinceInput() < KEEP_AWAKE_INPUT_MS && host.sinceLastFrame() >= interval * 0.9;
}

export function keepAwakeEnabled(): boolean {
    try { return typeof localStorage === 'undefined' || localStorage.getItem('omo.gpuKeepAwake') !== '0'; } catch { return true; }
}

/**
 * One 1x1 RGBA8 renderbuffer framebuffer on the given context. `poke()` clears it and flushes, restoring every bit of
 * GL state it touches (framebuffer binding, clear colour, scissor, colour mask), so three.js's state cache stays true.
 */
export class GpuKeepAwake {
    private fb: WebGLFramebuffer | null = null;
    private rb: WebGLRenderbuffer | null = null;
    private timer: ReturnType<typeof setInterval> | undefined;
    pokes = 0;
    /** Called after each poke with the running count (test/inspection data). */
    onPoke?: (count: number) => void;
    constructor(private readonly gl: WebGL2RenderingContext, private readonly host: KeepAwakeHost, private readonly interval = KEEP_AWAKE_MS) {}

    start(): void {
        if (this.timer !== undefined) return;
        this.timer = setInterval(() => { if (shouldTick(this.host, this.interval)) this.poke(); }, this.interval);
    }

    poke(): void {
        const gl = this.gl;
        if (gl.isContextLost()) { this.fb = this.rb = null; return; }
        if (!this.fb) {
            const prevRb = gl.getParameter(gl.RENDERBUFFER_BINDING) as WebGLRenderbuffer | null;
            const prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
            this.rb = gl.createRenderbuffer(); this.fb = gl.createFramebuffer();
            gl.bindRenderbuffer(gl.RENDERBUFFER, this.rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 1, 1);
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.rb);
            gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb); gl.bindRenderbuffer(gl.RENDERBUFFER, prevRb);
        }
        const prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        const cc = gl.getParameter(gl.COLOR_CLEAR_VALUE) as Float32Array;
        const mask = gl.getParameter(gl.COLOR_WRITEMASK) as boolean[];
        const scissor = gl.isEnabled(gl.SCISSOR_TEST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
        if (scissor) gl.disable(gl.SCISSOR_TEST);
        gl.colorMask(true, true, true, true);
        gl.clearColor((this.pokes++ & 1) ? 0 : 1, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.flush();
        gl.clearColor(cc[0], cc[1], cc[2], cc[3]);
        gl.colorMask(mask[0], mask[1], mask[2], mask[3]);
        if (scissor) gl.enable(gl.SCISSOR_TEST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb);
        this.onPoke?.(this.pokes);
    }

    dispose(): void {
        if (this.timer !== undefined) clearInterval(this.timer);
        this.timer = undefined;
        const gl = this.gl;
        if (!gl.isContextLost()) { if (this.fb) gl.deleteFramebuffer(this.fb); if (this.rb) gl.deleteRenderbuffer(this.rb); }
        this.fb = this.rb = null;
    }
}
