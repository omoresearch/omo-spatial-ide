import type { PlayerPose } from '../common/player-state';

/**
 * Frame-rate independent smoothing for the first-person view.
 *
 * The walker's pose stays the authority (collision, saved position, presence). The camera follows it
 * with a short critically-damped lag, so key-repeat turns and start/stop steps ease in instead of
 * snapping, at any refresh rate. `damp` is exact for any frame time, so 60 Hz and 144 Hz look the same.
 */
export function damp(current: number, target: number, tau: number, seconds: number): number {
    if (tau <= 0 || seconds <= 0) return seconds <= 0 ? current : target;
    return target + (current - target) * Math.exp(-seconds / tau);
}

/** Shortest signed angle from a to b, so smoothing never spins the long way round. */
export function angleDelta(a: number, b: number): number {
    const d = (b - a) % (Math.PI * 2);
    return d > Math.PI ? d - Math.PI * 2 : d < -Math.PI ? d + Math.PI * 2 : d;
}

export interface SmoothingTimes {
    /** Position lag in seconds. ~70 ms reads as acceleration without feeling floaty. */
    move: number;
    /** View lag in seconds. Short, so mouse look stays direct. */
    look: number;
}

/** Position lag is short: WalkVelocity already eases starts and stops, so a long lag here would feel floaty. */
export const DEFAULT_SMOOTHING: SmoothingTimes = { move: 0.04, look: 0.035 };

/**
 * WASD acceleration. The input direction is a target velocity; the actual velocity approaches it
 * exponentially (frame-rate independent), faster when stopping than when starting. Values are in
 * the player's local frame (forward/right), as a fraction of full walking speed.
 */
export interface WalkAcceleration {
    /** Seconds to close ~63% of the gap when a key is held. */
    accelerate: number;
    /** Seconds to close ~63% of the gap when keys are released. */
    decelerate: number;
}
export const DEFAULT_WALK_ACCELERATION: WalkAcceleration = { accelerate: 0.09, decelerate: 0.065 };
const STOP_SPEED = 0.02;

export class WalkVelocity {
    forward = 0;
    right = 0;
    constructor(private readonly times: WalkAcceleration = DEFAULT_WALK_ACCELERATION) {}
    /**
     * Advance toward the input direction. Returns the AVERAGE speed over this step (0..1); 0 means at rest.
     * look2 (Kaviru: "the movement"): the average is the exact integral of the eased speed, so the distance walked is the
     * same at 30, 60 or 120 fps (end-of-step speed walked ~4 % further per second at 30 fps). Allocation-free.
     */
    step(inputForward: number, inputRight: number, seconds: number): number {
        const length = Math.hypot(inputForward, inputRight);
        const tf = length ? inputForward / length : 0, tr = length ? inputRight / length : 0;
        const dt = Math.min(Math.max(seconds, 0), 0.1);
        const tau = length ? this.times.accelerate : this.times.decelerate;
        const f0 = this.forward, r0 = this.right;
        this.forward = damp(f0, tf, tau, dt);
        this.right = damp(r0, tr, tau, dt);
        const speed = Math.hypot(this.forward, this.right);
        if (!length && speed < STOP_SPEED) { this.forward = 0; this.right = 0; return 0; }
        if (dt <= 0 || tau <= 0) return speed;
        // ∫ damp dt / dt per axis: target + (start - target) * tau * (1 - e^(-dt/tau)) / dt
        const k = tau * (1 - Math.exp(-dt / tau)) / dt;
        return Math.hypot(tf + (f0 - tf) * k, tr + (r0 - tr) * k);
    }
    stop(): void { this.forward = 0; this.right = 0; }
    get moving(): boolean { return this.forward !== 0 || this.right !== 0; }
}
/** Below these the view is treated as arrived; the render loop may go idle. */
const SETTLE_DISTANCE = 0.0005, SETTLE_ANGLE = 0.0002;

export class PoseSmoother {
    private current?: PlayerPose;
    constructor(private times: SmoothingTimes = DEFAULT_SMOOTHING) {}
    /** look-dev: switch the follow times (a calmer camera in the hall); undefined restores the defaults. */
    setTimes(times: SmoothingTimes | undefined): void { this.times = times ?? DEFAULT_SMOOTHING; }
    /** Jump to a pose (teleport, reset, layout change). */
    snap(pose: PlayerPose): PlayerPose { this.current = { ...pose }; return this.current; }
    /** Advance toward the target pose by `seconds`. Returns the pose to draw. */
    step(target: PlayerPose, seconds: number): PlayerPose {
        const c = this.current;
        // Large jumps are teleports (reset, saved position), not movement: do not glide across the room.
        if (!c || Math.hypot(target.x - c.x, target.z - c.z) > 1.5) return this.snap(target);
        const dt = Math.min(Math.max(seconds, 0), 0.1);
        c.x = damp(c.x, target.x, this.times.move, dt);
        c.z = damp(c.z, target.z, this.times.move, dt);
        c.yaw = target.yaw - damp(angleDelta(c.yaw, target.yaw), 0, this.times.look, dt);
        c.pitch = damp(c.pitch, target.pitch, this.times.look, dt);
        return c;
    }
    /** True when the drawn pose has reached the target: no more frames are needed for motion. */
    settled(target: PlayerPose): boolean {
        const c = this.current;
        return !!c && Math.abs(c.x - target.x) < SETTLE_DISTANCE && Math.abs(c.z - target.z) < SETTLE_DISTANCE
            && Math.abs(angleDelta(c.yaw, target.yaw)) < SETTLE_ANGLE && Math.abs(c.pitch - target.pitch) < SETTLE_ANGLE;
    }
}

/**
 * Everybody arrives on the same spot of a shared room, so the second person stood INSIDE the first and saw only colour.
 * A free place beside, behind or in front (first one `free` accepts) when someone stands within 0.9 m; else undefined.
 */
export function stepAside(me: PlayerPose, others: ReadonlyArray<{ x: number; z: number }>, free: (p: PlayerPose) => boolean): PlayerPose | undefined {
    const near = (p: { x: number; z: number }, m: number): boolean => others.some(o => Math.hypot(o.x - p.x, o.z - p.z) < m);
    if (!near(me, 0.9)) return undefined;
    const rx = Math.cos(me.yaw), rz = -Math.sin(me.yaw), bx = Math.sin(me.yaw), bz = Math.cos(me.yaw); // right, back
    for (const [r, b] of [[1.4, 0], [-1.4, 0], [1.2, 1.2], [-1.2, 1.2], [0, 1.6], [2.8, 0], [-2.8, 0], [0, -1.6]]) {
        const p = { ...me, x: me.x + rx * r + bx * b, z: me.z + rz * r + bz * b };
        if (!near(p, 1) && free(p)) return p;
    }
    return undefined;
}

/**
 * Another person's avatar between network updates. Poses arrive 5 to 10 times a second, unevenly on a long link; drawing
 * them as they come makes people jump. Each new pose starts a straight glide from where the avatar is drawn NOW, timed
 * to the measured gap between updates plus a little, so a steady walk is drawn at a steady speed and a late burst is
 * caught up smoothly. Only drawing uses this: distances, voice and follow keep the real pose.
 */
export class PeerGlide {
    x: number; z: number; yaw: number;
    private from: { x: number; z: number; yaw: number };
    private to: { x: number; z: number; yaw: number };
    private startedAt = 0; private ms = 0; private lastAt?: number; private gap = 200;
    constructor(pose: { x: number; z: number; yaw: number }) {
        this.x = pose.x; this.z = pose.z; this.yaw = pose.yaw;
        this.from = { x: pose.x, z: pose.z, yaw: pose.yaw }; this.to = { ...this.from };
    }
    /** A received pose. True when it starts a glide (the same pose again changes nothing). */
    target(pose: { x: number; z: number; yaw: number }, now: number): boolean {
        if (pose.x === this.to.x && pose.z === this.to.z && pose.yaw === this.to.yaw) return false;
        this.step(now);
        const since = this.lastAt === undefined ? Infinity : now - this.lastAt; this.lastAt = now;
        if (since < 1200) this.gap += (since - this.gap) * 0.3; // a longer pause means they stood still, not a slow link
        this.to = { x: pose.x, z: pose.z, yaw: pose.yaw };
        // a teleport, another floor or a long outage: do not slide across the building
        if (Math.hypot(pose.x - this.x, pose.z - this.z) > 8) { this.x = pose.x; this.z = pose.z; this.yaw = pose.yaw; this.ms = 0; return true; }
        this.from = { x: this.x, z: this.z, yaw: this.yaw }; this.startedAt = now;
        this.ms = Math.min(700, Math.max(120, this.gap * 1.25));
        return true;
    }
    /** Move to where the avatar is drawn at `now`. True while it still glides. */
    step(now: number): boolean {
        if (!this.ms) return false;
        const k = Math.min(1, Math.max(0, (now - this.startedAt) / this.ms));
        this.x = this.from.x + (this.to.x - this.from.x) * k; this.z = this.from.z + (this.to.z - this.from.z) * k;
        this.yaw = k === 1 ? this.to.yaw : this.from.yaw + angleDelta(this.from.yaw, this.to.yaw) * k;
        if (k === 1) this.ms = 0;
        return k < 1;
    }
}

/**
 * Pointer-lock mouse look, used by FirstPersonControls.
 * Call `request()` from a user gesture; `onLook(dx, dy)` then receives raw movement deltas with no cursor
 * edge limits. Esc or `exit()` releases it. While locked, clicks act at the crosshair (canvas centre).
 */
export class PointerLockLook {
    private readonly listeners: Array<() => void> = [];
    constructor(private readonly element: HTMLElement, onLook: (dx: number, dy: number) => void, onChange?: (locked: boolean) => void) {
        const move = (event: MouseEvent): void => { if (this.locked) onLook(event.movementX, event.movementY); };
        const change = (): void => onChange?.(this.locked);
        // No document (server render, unit rig): pointer lock is simply unavailable.
        if (typeof document === 'undefined') return;
        document.addEventListener('mousemove', move);
        document.addEventListener('pointerlockchange', change);
        this.listeners.push(() => document.removeEventListener('mousemove', move), () => document.removeEventListener('pointerlockchange', change));
    }
    get locked(): boolean { return typeof document !== 'undefined' && document.pointerLockElement === this.element; }
    request(): void { if (!this.locked) void Promise.resolve(this.element.requestPointerLock?.()).catch(() => undefined); }
    exit(): void { if (this.locked) document.exitPointerLock(); }
    dispose(): void { this.exit(); this.listeners.forEach(off => off()); }
}
