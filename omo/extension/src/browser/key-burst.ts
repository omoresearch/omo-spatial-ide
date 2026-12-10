/**
 * agent-devs fix 2 — "typed text goes to the wrong place".
 *
 * The world has one-key commands while walking (Space = Shape, H = admin planner, B = build mode, G = immersive,
 * L = mouse look, F = full screen, T/M/V = voice, Enter = chat). In the user test, people typed a shell command or a
 * chat line while no screen or text box had the keys (a desk still opening, a monitor click that missed), and the
 * letters fired those commands: "vmstat 1" ended in Shape, a chat line opened the admin planner.
 *
 * Rule: a key that follows two ordinary typed characters, each less than BURST_MS apart, is typing, not a command.
 * World commands ignore it, and the walking controls say once that nothing was sent. A single key press (or a quick
 * walk-tap followed by a command key) still works exactly as before. Held keys (auto-repeat) never count.
 *
 * The recorder is a window capture listener registered when this module loads; `inTypingBurst` also records, so the
 * answer is the same whichever listener runs first.
 */
export const BURST_MS = 900;

let times: number[] = [];
let lastEvent: Event | undefined;
let burstAt: number | undefined;

/** An ordinary typed character: one printable key without Ctrl/Meta/Alt. Shift is allowed (capitals). */
export function isTypedCharacter(event: KeyboardEvent): boolean {
    return typeof event.key === 'string' && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
}

function record(event: KeyboardEvent): void {
    if (event === lastEvent) return;
    lastEvent = event;
    // The verdict for this event uses the keys BEFORE it.
    const [a, b] = times.slice(-2);
    burstAt = a !== undefined && b !== undefined && event.timeStamp - b < BURST_MS && b - a < BURST_MS ? event.timeStamp : undefined;
    if (event.repeat) return;
    if (isTypedCharacter(event) && 'wasd'.includes(event.key.toLowerCase())) return; // walking taps neither start nor break a burst
    if (isTypedCharacter(event)) times = [...times.slice(-1), event.timeStamp];
    else if (!['Enter', 'Backspace', 'Shift', 'CapsLock'].includes(event.key)) times = [];
}

/** True when this key (a typed character, Enter or Backspace) arrives inside a typing burst. */
export function inTypingBurst(event: KeyboardEvent): boolean {
    record(event);
    if (!(isTypedCharacter(event) || event.key === 'Enter' || event.key === 'Backspace')) return false;
    return burstAt === event.timeStamp;
}

/** Tests only: forget earlier keys. */
export function resetKeyBurst(): void { times = []; lastEvent = undefined; burstAt = undefined; }

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('keydown', event => record(event as KeyboardEvent), true);
}
