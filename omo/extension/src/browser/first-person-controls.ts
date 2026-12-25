import { BURST_MS, commandJustFired, inTypingBurst, isTypedCharacter as isTypedLetter, noteKeyCommand } from './key-burst'; // agent-devs fix 2; look2: BURST_MS for F
import * as THREE from 'three';
import { advancePlayer, PLAYER_HOME, PlayerPose } from '../common/player-state';
import type { RoomLayoutId } from '../common/player-state';
import type { SelectionUnit } from '../common/monitor-selection';
import { PointerLockLook, WalkVelocity } from './movement-smoothing';
import { IMMERSIVE_TOGGLE_EVENT } from './immersive-mode';

export interface SelectionGestures {
    start(x: number, y: number, unit?: SelectionUnit): boolean;
    move(x: number, y: number): void;
    end(): void;
    clear(): void;
    copy(): void;
}
export type MonitorShortcut = 'new-shell' | 'select-tab-2' | 'workspace-picker';
// --- omo keys6 lane: desk keys (mod pack meanings). Ctrl+Shift+letter, or Alt+Shift+letter where Chrome keeps the Ctrl chord. ---
export type DeskShortcut = 'close-tab' | 'rename-workspace' | 'rename-tab' | 'reconnect';
const DESK_KEYS: Record<string, DeskShortcut> = { KeyW: 'close-tab', KeyN: 'rename-workspace', KeyE: 'rename-tab', KeyR: 'reconnect' };
/** Ctrl+Shift+W/N/E/R or Alt+Shift+W/N/E/R (not both, never Cmd). Physical key, so layouts agree. */
export function deskShortcutFor(e: { ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean; code: string }): DeskShortcut | undefined {
    if (!e.shiftKey || e.metaKey || e.ctrlKey === e.altKey) return undefined;
    return DESK_KEYS[e.code];
}
/** Detail of the 'omo:desk-shortcut' window event. The listener (shortcuts-lane.tsx) sets handled. */
export interface DeskShortcutDetail { action: DeskShortcut; chord: 'ctrl' | 'alt'; handled: boolean }
// --- end omo keys6 lane ---

/** Attach-to-screen focus. 'attaching'/'returning' are the eased camera flights. */
export type FocusPhase = 'walk' | 'attaching' | 'attached' | 'returning';
/** A flat, upright screen. normal is the horizontal direction the screen faces. */
export interface FocusScreen { id: string; center: { x: number; y: number; z: number }; normal: { x: number; z: number }; width: number; height: number }
export interface FocusState { phase: FocusPhase; full: boolean; screen?: FocusScreen }
export interface ScreenRect { left: number; top: number; width: number; height: number }
interface View { x: number; y: number; z: number; yaw: number; pitch: number }
const EYE_Y = 1.75, EASE_MS = 260, FILL = 0.9;
const ease = (t: number): number => t < .5 ? 4*t*t*t : 1 - Math.pow(-2*t + 2, 3)/2;
const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const LOOK_SPEED = 0.004, LOCKED_LOOK_SPEED = 0.0024;
/** w4:big — Shift+WASD runs at this multiple of walking speed (2.7 m/s -> ~8 m/s). */
/** r4: held-arrow turn rate, rad/s (90° in about 0.9 s, like a game's keyboard turn). */
export const TURN_RATE = 1.75;
const SPRINT = 3;
const POINTER_LOOK_KEY = 'omo.pointerLook';
const WALK_HINT = 'Walking · WASD to move (hold Shift to run). Drag to look. Click a monitor to use it.';
/** look2 (Kaviru: "click on a monitor … all the time when walking"): the how-to shows once per device, then never. */
const WALK_TIP_SEEN_KEY = 'omo.walkTipSeen';
/** r3 quit reason 1: the key that leaves a desk. Esc goes to the program on the screen. */
export const LEAVE_KEY_LABEL = 'Ctrl+Shift+L';
export const FOCUS_MENU_CLOSE_EVENT = 'omo:focus-menu-close';
/** Ctrl+Shift+L or Alt+Shift+L (physical key; never Cmd, never both). */
export function isLeaveKey(e: { ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean; code: string }): boolean {
    return e.code === 'KeyL' && e.shiftKey && !e.metaKey && e.ctrlKey !== e.altKey;
}
/** Opt-out (old behaviour, Esc walks away): localStorage omo.escLeaves = '1'. */
const escLeaves = (): boolean => { try { return typeof localStorage !== 'undefined' && localStorage.getItem('omo.escLeaves') === '1'; } catch { return false; } };
const CTRL_PUNCT: Record<string, string> = { '[': '\x1b', '\\': '\x1c', ']': '\x1d' };
const readPointerLook = (): boolean => { try { return typeof localStorage !== 'undefined' && localStorage.getItem(POINTER_LOOK_KEY) === '1'; } catch { return false; } };

export class FirstPersonControls {
    enabled = false;
    typing = false;
    pose: PlayerPose = { ...PLAYER_HOME };
    private sprint = false; // w4:big
    // w2:render — walking rules and reset spot of the current WorldSpec (RoomScene sets them). Unset = v1 layout rules.
    mover?: (player: PlayerPose, input: { forward: number; right: number }, seconds: number) => PlayerPose;
    home?: PlayerPose;
    /** world-ui r4/2: eye height of the current world (a style kit sets its own); unset = EYE_Y. */
    eye?: number;
    private keys = new Set<string>();
    private selecting = false;
    private selectionOrigin?: { x: number; y: number };
    private selectionDragged = false;
    private pointer?: { x: number; y: number; startX: number; startY: number; dragged: boolean };
    private listeners: Array<() => void> = [];
    private focusState: FocusState = { phase: 'walk', full: false };
    private flight?: { from: View; start: number; ms?: number };
    private focusListeners = new Set<(state: FocusState) => void>();
    /** Eased WASD velocity (fraction of walking speed, local frame). */
    private readonly velocity = new WalkVelocity();
    /** Reused per frame: the camera target view (no allocation in the hot path). */
    private readonly view: View = { x: 0, y: EYE_Y, z: 0, yaw: 0, pitch: 0 };
    /** Last values written to the canvas dataset (test/inspection data). Written only on change. */
    private written = { x: NaN, z: NaN, eye: NaN, typing: '' };
    /** Pointer-lock mouse look: opt-in (L while walking), remembered per browser. */
    private look?: PointerLockLook;
    private lookEnabled = readPointerLook();
    private crosshair?: HTMLDivElement;
    private readonly corner = new THREE.Vector3();
    /** Full-screen view copies its own (DOM) selection. Returns true when it handled the copy. */
    copyOverride?: () => boolean;
    /** Plain F while walking: ask focus mode to attach to the nearest monitor in full screen. */
    fullRequest?: () => void;
    /** A plain click chose a desk monitor: focus mode frames it. Returns true when it attached. */
    attachRequest?: () => boolean;
    /** omo focus lane: Ctrl+1..4 (or Tab when not typing) while attached asks focus mode to switch desk. */
    deskRequest?: (slot: number | 'next' | 'previous') => void;
    /** Alt+1..9 / Ctrl+Tab while attached or typing: pick a tab of the active desk. True when it handled the key. */
    tabRequest?: (slot: number | 'next' | 'previous') => boolean;
    /** Ctrl+Shift+= / Ctrl+Shift+- while attached: text size. True when it handled the key. */
    comfortRequest?: (direction: 1 | -1) => boolean;
    // w2:build — build mode (build-mode.ts) owns plain clicks while it is on, and B / its keys while walking (not typing, not attached).
    /** A plain (not dragged) click at client x/y. True = build mode handled it; the monitor is not used. */
    buildClick?: (x: number, y: number) => boolean;
    /** A key while walking. True = build mode handled it (B toggles build mode). */
    buildKey?: (event: KeyboardEvent) => boolean;
    /** True while build mode is open: its own tool keys are then not treated as stray typing (agent-devs fix 2). */
    buildActive?: () => boolean;
    private burstWarned = false;
    // w2:build end
    constructor(private canvas: HTMLCanvasElement, private camera: THREE.PerspectiveCamera,
        private interact: (x: number, y: number, modifiers?: { ctrlKey: boolean; metaKey: boolean }) => 'terminal' | 'code' | undefined,
        private input: (text: string) => void, private message: (text: string) => void, private pasteText?: (text: string) => void,
        private selection?: SelectionGestures, private layout: RoomLayoutId = 'classic', private shortcut?: (shortcut: MonitorShortcut) => void) {
        const on = <K extends keyof HTMLElementEventMap>(name: K, fn: (event: HTMLElementEventMap[K]) => void): void => {
            const globalInput = name === 'keydown' || name === 'keyup' || name === 'paste';
            const target: EventTarget = globalInput ? window : canvas;
            const listener = (event: Event): void => {
                if (globalInput && event.target !== canvas && !(typeof document !== 'undefined' && document.activeElement === canvas)) {
                    // review r3: Ctrl+Shift+L still leaves when a desk-bar button (tab, full screen) took the focus; never from a text field.
                    const t = event.target as HTMLElement | null, field = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
                    if (!(name === 'keydown' && this.enabled && this.focusState.phase !== 'walk' && !field && isLeaveKey(event as KeyboardEvent))) return;
                }
                fn(event as HTMLElementEventMap[K]);
            };
            // Theia handles document-capture shortcuts. Own only this canvas, but intercept
            // its input at window capture so Ctrl+C reaches the terminal before IDE Copy.
            target.addEventListener(name, listener, true); this.listeners.push(() => target.removeEventListener(name, listener, true));
        };
        this.look = new PointerLockLook(canvas, (dx, dy) => {
            // A locked click that turns the view noticeably is a look, not a monitor click.
            if (this.pointer && !this.pointer.dragged) { this.pointer.x += Math.abs(dx); this.pointer.y += Math.abs(dy); if (this.pointer.x - this.pointer.startX + this.pointer.y - this.pointer.startY > 6) this.pointer.dragged = true; }
            this.lookBy(dx, dy, LOCKED_LOOK_SPEED);
        }, locked => this.lockChanged(locked));
        canvas.dataset.pointerLook = String(this.lookEnabled);
        this.listeners.push(() => { this.look?.dispose(); this.look = undefined; this.crosshair?.remove(); this.crosshair = undefined; });
        on('pointerdown', event => {
            if (!this.enabled || event.button !== 0) return; event.stopImmediatePropagation(); canvas.focus();
            if (this.locked) {
                // Locked: the cursor is hidden; a click acts at the crosshair (canvas centre).
                const c = this.centre(); this.pointer = { x: c.x, y: c.y, startX: c.x, startY: c.y, dragged: false }; return;
            }
            if (event.shiftKey) {
                event.preventDefault();
                this.selectionOrigin = { x:event.clientX,y:event.clientY }; this.selectionDragged = false;
                this.pointer = undefined; this.keys.clear(); this.selecting = this.selection?.start(event.clientX, event.clientY) ?? false;
                if (this.selecting) { this.typing = true; this.apply(); canvas.setPointerCapture(event.pointerId); }
                return;
            }
            this.selection?.clear();
            this.pointer = { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, dragged: false };
            canvas.setPointerCapture(event.pointerId);
        });
        on('pointermove', event => {
            if (!this.enabled) return; event.stopImmediatePropagation();
            if (this.selecting) {
                if (this.selectionOrigin && Math.hypot(event.clientX-this.selectionOrigin.x,event.clientY-this.selectionOrigin.y)>4) this.selectionDragged = true;
                this.selection?.move(event.clientX, event.clientY); return;
            }
            if (!this.pointer || this.locked || this.typing || this.focusState.phase !== 'walk') return;
            if (Math.hypot(event.clientX-this.pointer.startX,event.clientY-this.pointer.startY)>4) this.pointer.dragged=true;
            if (this.pointer.dragged) this.lookBy(event.clientX-this.pointer.x, event.clientY-this.pointer.y, LOOK_SPEED);
            this.pointer.x=event.clientX;this.pointer.y=event.clientY;
        });
        on('pointerup', event => {
            if (!this.enabled) return; event.stopImmediatePropagation();
            if (this.selecting) { this.selecting = false; this.selection?.end(); return; }
            if (!this.pointer) return; const {dragged,startX,startY}=this.pointer;this.pointer=undefined;
            if (!dragged) {
                const locked=this.locked, x=locked?startX:event.clientX, y=locked?startY:event.clientY;
                if(this.buildClick?.(x,y)){this.dropHeldKeys();return;} // w2:build
                const holds=this.holds;
                const hit=this.interact(x,y,{ctrlKey:event.ctrlKey,metaKey:event.metaKey});
                // A plain click frames the desk screen; Ctrl/Cmd-click stays a link click.
                if(hit==='terminal'&&!event.ctrlKey&&!event.metaKey&&this.attachRequest?.()){this.sendHeldKeys(canvas.dataset.clickHit??'');return;}
                if(hit==='terminal'){this.focusTerminal();this.sendHeldKeys(canvas.dataset.clickHit??'');return;}
                if(holds===this.holds){if(!hit&&this.waiting&&this.walkGoesOn?.())return;this.dropHeldKeys();} // this click ended the walk to the desk
                // Pointer look on: a click on open space captures the mouse (Esc releases it).
                if(!hit&&!locked&&this.lookEnabled&&!this.typing&&this.focusState.phase==='walk')this.look?.request();
            }
        });
        // Native click detail distinguishes the two explicit selection gestures.
        on('click', event => {
            if (!this.enabled || event.button !== 0 || !event.shiftKey || event.detail < 2 || this.selectionDragged) return;
            event.preventDefault(); event.stopImmediatePropagation(); this.keys.clear();
            if (this.selection?.start(event.clientX,event.clientY,event.detail === 2 ? 'word' : 'line')) {
                this.typing = true; this.canvas.focus(); this.apply(); this.selection.end();
            }
        });
        on('keydown', event => {
            if (!this.enabled) return;
            event.stopImmediatePropagation();
            if (this.keepKey(event)) return;
            if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'c') {
                event.preventDefault(); if (!this.copyOverride?.()) this.selection?.copy(); return;
            }
            const attached = this.attached;
            if (this.pendingFull !== undefined && !(event.key.toLowerCase() === 'f' && !event.repeat) && (isTypedLetter(event) || event.key === 'Enter')) this.cancelFull(); // look2: typing, not F
            // agent-devs fix 2: typing with no screen or text box focused. Drop command keys (B, G, L, F, ...) and say so once,
            // instead of letting the letters of a command or chat line open build mode, immersive view or mouse look.
            if (!this.typing && !attached && inTypingBurst(event) && !['w', 'a', 's', 'd'].includes(event.key.toLowerCase()) && !this.buildActive?.()) { // a b typed as the burst's first letter is undone by noteKeyCommand, so build mode is closed again here
                event.preventDefault(); this.keys.clear();
                if (!this.burstWarned) { this.burstWarned = true; this.message('Not typed anywhere: no screen is selected. Click a desk monitor (or press Enter for chat) first.'); }
                return;
            }
            if (!inTypingBurst(event)) this.burstWarned = false;
            if (!this.typing && !attached && ['w', 'a', 's', 'd'].includes(event.key.toLowerCase()) && !event.repeat) this.walkTip(); // look2 review: the one-time tip on the first walk
            // A letter right after a one-key command (the r of "brew" after b opened build mode) is held back: it is
            // either the start of typing (and the command gets undone) or a second deliberate key after a pause.
            if (!this.typing && !attached && isTypedLetter(event) && !['w', 'a', 's', 'd', 'b'].includes(event.key.toLowerCase()) && commandJustFired(event.timeStamp)) { event.preventDefault(); return; }
            if (!this.typing && !attached && this.buildKey?.(event)) { event.preventDefault(); this.keys.delete(event.key.toLowerCase()); return; } // w2:build
            // omo keys6 lane: Ctrl+Shift+W / N / E / R (or Alt+Shift+…) on the desk in use. Each only opens the desk's
            // existing explicit action: close asks first (Station Lock refuses), rename opens a prompt, reconnect re-attaches.
            // Walking (no desk in use): Ctrl+Shift+R stays the browser's reload; Alt+Shift+… only explains.
            const deskKey = deskShortcutFor(event);
            if (deskKey && (attached || this.typing)) { event.preventDefault(); if (!event.repeat) this.deskShortcut(deskKey, event.ctrlKey ? 'ctrl' : 'alt'); return; }
            if (deskKey && event.altKey) { event.preventDefault(); this.message('Click a desk monitor first. Desk keys act on the screen you are using. Nothing was changed.'); return; }
            // omo keys6 lane: F1 anywhere, ? when not typing: the key sheet. Nothing reaches the shell.
            if (!event.ctrlKey && !event.altKey && !event.metaKey && (event.key === 'F1' || (event.key === '?' && !this.typing))) {
                event.preventDefault(); if (!event.repeat) window.dispatchEvent(new CustomEvent('omo:keys-help')); return;
            }
            // omo immersive lane: Alt+Shift+G anywhere on the world (also while typing or attached) toggles the
            // immersive world. Nothing reaches the shell.
            if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyG') {
                event.preventDefault(); if (!event.repeat) window.dispatchEvent(new CustomEvent(IMMERSIVE_TOGGLE_EVENT)); return;
            }
            // Ctrl+Shift+M: room chat over the work area; the chat box takes the keys (r2: never type a chat line into the shell).
            if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && event.code === 'KeyM') {
                event.preventDefault(); if (attached && this.focusState.full) this.setFull(false);
                window.dispatchEvent(new CustomEvent('omo:chat-toggle', { detail: { attached } })); return;
            }
            // Ctrl+Shift+= / Ctrl+Shift+-: text size of the attached view. Sends nothing to the shell.
            if (attached && this.comfortRequest && event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey
                && ['Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract'].includes(event.code)) {
                event.preventDefault(); this.comfortRequest(event.code === 'Equal' || event.code === 'NumpadAdd' ? 1 : -1); return;
            }
            // Ctrl+Tab / Ctrl+Shift+Tab and Alt+1..9: tabs of this desk, through the explicit select-tab action. No key is sent.
            if ((attached || this.typing) && this.tabRequest && event.ctrlKey && !event.altKey && !event.metaKey && event.key === 'Tab') {
                event.preventDefault(); this.tabRequest(event.shiftKey ? 'previous' : 'next'); return;
            }
            if ((attached || this.typing) && this.tabRequest && event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey && /^Digit[1-9]$/.test(event.code)
                && this.tabRequest(Number(event.code.slice(5)))) { event.preventDefault(); return; }
            // omo focus lane: Ctrl+1..9 while attached switches desks (w2:runtime: N stations). Ctrl+digit sends nothing to a shell, so no input is lost.
            if (attached && this.deskRequest && event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && /^[1-9]$/.test(event.key)) { event.preventDefault(); this.deskRequest(Number(event.key)); return; }
            if (attached && (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'f') {
                event.preventDefault(); this.setFull(!this.focusState.full); return;
            }
            if ((event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 't') || (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyT')) { // omo keys6 lane: Alt+Shift+T too
                event.preventDefault(); this.releaseTyping(); this.shortcut?.('new-shell'); return;
            }
            if (event.altKey && event.key === '2') {
                event.preventDefault(); this.releaseTyping(); this.shortcut?.('select-tab-2'); return;
            }
            if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'p') {
                event.preventDefault(); this.releaseTyping(); this.shortcut?.('workspace-picker'); return;
            }
            // r3 quit reason 1: Ctrl+Shift+L (or Alt+Shift+L) leaves the desk, one step at a time. Nothing reaches the shell.
            if (isLeaveKey(event)) { event.preventDefault(); if (!event.repeat) this.leaveStep(); return; }
            if(event.key==='Escape'){
                event.preventDefault();
                // r3: an open desk menu closes first and keeps the keys on the desk.
                if (typeof document !== 'undefined' && document.querySelector?.('[data-testid="focus-more-menu"]')) { window.dispatchEvent(new CustomEvent(FOCUS_MENU_CLOSE_EVENT)); return; }
                // r3 quit reason 1: while typing on a desk, Esc belongs to the program (vi, Claude Code, less, any TUI).
                if (this.typing && !escLeaves()) { this.selection?.clear(); this.input('\x1b'); return; }
                this.leaveStep(); return;
            }
            if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
            if(this.typing){
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') return;
                event.preventDefault();
                this.selection?.clear();
                const special:Record<string,string>={Enter:'\r',Backspace:'\x7f',Tab:'\t',ArrowUp:'\x1b[A',ArrowDown:'\x1b[B',ArrowRight:'\x1b[C',ArrowLeft:'\x1b[D',Home:'\x1b[H',End:'\x1b[F',Delete:'\x1b[3~',PageUp:'\x1b[5~',PageDown:'\x1b[6~'}; // omo webscroll lane: PageUp/PageDown
                if(event.ctrlKey&&event.key.length===1){const c=event.key.toLowerCase().charCodeAt(0);if(c>=97&&c<=122)this.input(String.fromCharCode(c-96));else if(CTRL_PUNCT[event.key])this.input(CTRL_PUNCT[event.key]);} // r3: Ctrl+[ is ESC
                else if(event.key==='Tab'&&event.shiftKey)this.input('\x1b[Z'); // look7 K109: Claude Code changes its permission mode with Shift+Tab
                else if(special[event.key])this.input(special[event.key]);
                else if(event.key.length===1&&!event.metaKey&&!event.altKey)this.input(event.key);
                return;
            }
            const key=event.key.toLowerCase();
            // Attached: the body is locked. F is the only free key (full screen).
            if(attached){if(key==='f'&&!event.ctrlKey&&!event.metaKey&&!event.altKey){event.preventDefault();this.setFull(!this.focusState.full);}
                else if(key==='tab'&&this.deskRequest&&!event.ctrlKey&&!event.metaKey&&!event.altKey){event.preventDefault();this.deskRequest(event.shiftKey?'previous':'next');} // omo focus lane
                return;}
            // look2 (persona D, blocker): F attached the nearest desk AT ONCE, so the rest of a typed line ("fecho …" + Enter)
            // ran in that shell. F now waits BURST_MS; any typed character in that window means typing, and nothing attaches.
            if(key==='f'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&this.fullRequest){event.preventDefault();this.keys.clear();if(!event.repeat)this.armFull();return;}
            // omo immersive lane: G while walking. Esc never leaves immersive, so walking away from a screen keeps it.
            if(key==='g'&&!event.ctrlKey&&!event.metaKey&&!event.altKey){event.preventDefault();this.keys.clear();if(!event.repeat){window.dispatchEvent(new CustomEvent(IMMERSIVE_TOGGLE_EVENT));noteKeyCommand(event,()=>window.dispatchEvent(new CustomEvent(IMMERSIVE_TOGGLE_EVENT)));}return;} // agent-devs: undone if "git…" was typed
            if(key==='l'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.repeat){event.preventDefault();const was=this.lookEnabled;this.setPointerLook(!was);noteKeyCommand(event,()=>this.setPointerLook(was));return;}
            if(['w','a','s','d'].includes(key)){event.preventDefault();this.keys.add(key);}
            this.sprint=event.shiftKey; // w4:big — hold Shift to run (big worlds)
            // r4 (persona l1, 3 min lost): a held arrow turned only 0.07 rad per key repeat (~40 s of holds for 90° on a
            // laptop). The first press still turns 0.07 rad at once; while held, step() turns at TURN_RATE rad/s.
            if(event.key==='ArrowLeft'){event.preventDefault();if(!event.repeat)this.pose.yaw+=0.07;this.keys.add('arrowleft');}
            if(event.key==='ArrowRight'){event.preventDefault();if(!event.repeat)this.pose.yaw-=0.07;this.keys.add('arrowright');}
            if(event.key==='ArrowUp'){event.preventDefault();this.pose.pitch=Math.min(1.2,this.pose.pitch+0.05);}
            if(event.key==='ArrowDown'){event.preventDefault();this.pose.pitch=Math.max(-1.2,this.pose.pitch-0.05);}
        });
        on('keyup',event=>{if(this.enabled)event.stopImmediatePropagation();this.keys.delete(event.key.toLowerCase());this.sprint=event.shiftKey;});
        on('paste',event=>{
            if(this.enabled&&this.waiting&&!this.typing){ // on the way to a desk
                event.preventDefault();event.stopImmediatePropagation();const text=event.clipboardData?.getData('text/plain')??'';
                if(/[\u0000-\u001f\u007f]/.test(text))this.waiting.lost=true;else if(text)this.keepText(text);
                return;
            }
            if(this.enabled&&this.typing){
            event.preventDefault();event.stopImmediatePropagation();const text=event.clipboardData?.getData('text/plain');
            if (!text) return;
            if (this.pasteText) { this.pasteText(text); return; }
            if (new TextEncoder().encode(text).length > 262144 || /[\u0000-\u001f\u007f]/.test(text)) { this.message('Paste one line at a time, without control characters (maximum 256 KiB). Press Enter yourself to run it.'); return; }
            this.input(text);
        }});
        const release=()=>{this.dropHeldKeys();this.keys.clear();this.pointer=undefined;this.selecting=false;this.selection?.clear();this.look?.exit();};
        on('pointercancel', release);
        window.addEventListener('blur',release);canvas.addEventListener('blur',release);
        this.listeners.push(()=>{window.removeEventListener('blur',release);canvas.removeEventListener('blur',release);});
    }
    /** omo keys6 lane: hand a desk key to the shortcuts lane. Only while a desk screen is in use. */
    private deskShortcut(action: DeskShortcut, chord: 'ctrl' | 'alt'): void {
        const detail: DeskShortcutDetail = { action, chord, handled: false };
        window.dispatchEvent(new CustomEvent<DeskShortcutDetail>('omo:desk-shortcut', { detail }));
        if (!detail.handled) this.message('Desk keys are not ready yet. Nothing was changed.');
    }
    /** r3: one step back: full screen -> desk view -> walking; typing on a monitor -> walking; mouse look -> released. */
    leaveStep(): void {
        const attached = this.attached;
        if (attached && this.focusState.full) { this.setFull(false); return; }
        this.selection?.clear(); this.typing = false; this.keys.clear();
        if (attached) { this.detach(); return; }
        if (this.locked) { this.look?.exit(); return; }
        this.apply(); this.walkTip();
    }
    releaseTyping():void{this.selecting=false;this.selection?.clear();if(!this.typing)return;this.typing=false;this.keys.clear();this.apply();}
    focusTerminal():void {this.look?.exit();this.typing=true;this.keys.clear();this.velocity.stop();this.canvas.focus({preventScroll:true});this.apply();this.message(this.attached?'Attached · Typing on this screen · Esc goes to the program · Ctrl+Shift+L to walk away.':'Typing on the in-world monitor · Esc goes to the program · Ctrl+Shift+L to walk away.');}
    setEnabled(enabled:boolean):void{this.dropHeldKeys();this.cancelFull();this.enabled=enabled;this.keys.clear();this.velocity.stop();this.typing=false;this.selecting=false;this.selection?.clear();this.look?.exit();this.dropFocus();if(enabled)this.apply();}
    /** Pointer-lock mouse look option. On: click open space to capture the mouse; Esc releases it. */
    get pointerLook(): boolean { return this.lookEnabled; }
    setPointerLook(on: boolean): void {
        this.lookEnabled = on;
        try { localStorage.setItem(POINTER_LOOK_KEY, on ? '1' : '0'); } catch { /* storage blocked: session only */ }
        this.canvas.dataset.pointerLook = String(on);
        if (!on) this.look?.exit();
        this.message(on ? 'Mouse look on · Click open space to look with the mouse · Esc releases it · L to turn off.' : 'Mouse look off · Drag to look · L to turn on.');
    }
    /** True while the mouse is captured for look. */
    get locked(): boolean { return !!this.look?.locked; }
    /** look2: the walking how-to, once per device (first stand-up). Afterwards the world speaks for itself: the screen
     *  hint appears only while you aim at a screen in reach. */
    private walkTip(): void {
        try { if (typeof localStorage !== 'undefined') { if (localStorage.getItem(WALK_TIP_SEEN_KEY) === '1') return; localStorage.setItem(WALK_TIP_SEEN_KEY, '1'); } } catch { /* storage blocked: show it */ }
        const hint = this.walkHint(); this.message(hint);
    }
    private walkHint(): string { return this.lookEnabled ? 'Walking · WASD to move. Click open space for mouse look. Click a monitor to use it.' : WALK_HINT; }
    private centre(): { x: number; y: number } { const r = this.canvas.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 }; }
    private lookBy(dx: number, dy: number, speed: number): void {
        if (!this.enabled || this.typing || this.focusState.phase !== 'walk') return;
        this.pose.yaw -= dx*speed;
        this.pose.pitch = Math.max(-1.2, Math.min(1.2, this.pose.pitch - dy*speed));
    }
    private lockChanged(locked: boolean): void {
        this.pointer = undefined;
        this.canvas.dataset.pointerLocked = String(locked);
        if (locked && !this.crosshair && this.canvas.parentElement) {
            const dot = document.createElement('div');
            dot.className = 'omo-crosshair'; dot.setAttribute('aria-hidden', 'true');
            Object.assign(dot.style, { position: 'absolute', left: '50%', top: '50%', width: '6px', height: '6px', margin: '-3px 0 0 -3px', borderRadius: '50%',
                background: '#f4efe3', boxShadow: '0 0 0 1px #0d141e99', pointerEvents: 'none', zIndex: '3' });
            this.canvas.parentElement.appendChild(dot); this.crosshair = dot;
        }
        if (this.crosshair) this.crosshair.style.display = locked ? 'block' : 'none';
        if (this.enabled && locked) this.message('Mouse look · Esc releases the mouse.');
    }
    get focus(): FocusState { return this.focusState; }
    get element(): HTMLCanvasElement { return this.canvas; }
    /**
     * look7 K153: text typed while you walk to a desk you clicked waits for that desk. Review 23: a line arrives whole at
     * the desk you chose, or not at all and Omo says so. A cut line must never run.
     */
    private waiting?: { desk: string; text: string; lost: boolean };
    private holds = 0;
    /** Set by the scene: the walk to the clicked desk still runs (the last click hit nothing). */
    walkGoesOn?: () => boolean;
    private skipSince = 0;
    holdKeys(desk: string): void {
        this.holds++;
        if (this.waiting?.desk === desk) return; // clicked the same desk again: keep what was typed
        this.dropHeldKeys(); this.waiting = { desk, text: '', lost: false }; this.skipSince = 0;
    }
    /** The walk ended somewhere else. */
    dropHeldKeys(): void {
        const held = this.waiting; this.waiting = undefined;
        if (held && (held.text || held.lost)) this.sayNotSent();
    }
    /** The desk has the keys now. */
    sendHeldKeys(desk: string): void {
        const held = this.waiting; if (!held) return;
        if (held.desk !== desk || !this.typing) { this.dropHeldKeys(); return; }
        this.waiting = undefined;
        if (held.lost) { this.sayNotSent(); return; }
        if (held.text) this.input(held.text);
    }
    private sayNotSent(): void { this.skipSince = Date.now(); this.message('What you typed on the way to the desk was not sent. Please type it again.'); }
    /** The rest of a line whose start was not sent: dropped up to Enter, Ctrl+C or a pause of a second. */
    private skipKey(event: KeyboardEvent): boolean {
        if (!this.skipSince) return false;
        if (Date.now() - this.skipSince > 1000 || event.ctrlKey || event.metaKey || event.altKey) { if (event.key !== 'Control' && event.key !== 'Alt' && event.key !== 'Meta') this.skipSince = 0; return false; }
        if (event.key.length !== 1 && !['Enter', 'Backspace', 'Tab'].includes(event.key)) return false;
        event.preventDefault(); this.skipSince = event.key === 'Enter' ? 0 : Date.now(); return true;
    }
    private keepKey(event: KeyboardEvent): boolean {
        const held = this.waiting;
        if (!held) return this.skipKey(event);
        if (this.typing) { this.dropHeldKeys(); return this.skipKey(event); } // another desk took the keys
        const key = event.key, plain = !event.ctrlKey && !event.metaKey && !event.altKey || !!event.getModifierState?.('AltGraph');
        if (!plain) {
            if (event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && /^[cu]$/i.test(key)) { // start this line again
                event.preventDefault(); held.text = held.text.slice(0, held.text.lastIndexOf('\r') + 1); held.lost = false; return true;
            }
            if (isLeaveKey(event)) { this.waiting = undefined; return false; }
            if (!event.shiftKey && !event.metaKey && /^[a-z]$/i.test(key) && !/^[kv]$/i.test(key)) { event.preventDefault(); held.lost = true; return true; }
            return false; // Ctrl+K, Ctrl+V (the paste event follows) and other app keys
        }
        if (key === 'Escape' || key.startsWith('Arrow') || event.repeat && ['w', 'a', 's', 'd'].includes(key.toLowerCase())) { this.dropHeldKeys(); return false; } // walking away
        const text = key === 'Enter' ? '\r' : key === 'Backspace' ? '\x7f' : key === 'Tab' ? '\t' : key.length === 1 ? key : '';
        if (!text) { if (['Home', 'End', 'Delete', 'Insert', 'Dead', 'Process'].includes(key)) held.lost = true; return false; }
        event.preventDefault(); this.keepText(text); return true;
    }
    private keepText(text: string): void { const held = this.waiting!; if (held.text.length + text.length > 4096) held.lost = true; else held.text += text; }
    /** True while focus mode owns the camera (flying to, attached to, or returning from a screen). */
    get cameraOwned(): boolean { return !!this.flight || this.focusState.phase !== 'walk'; }
    /** True while WASD velocity is non-zero (keys held, or easing to a stop), so the loop keeps ticking. */
    get coasting(): boolean { return this.velocity.moving; }
    /** True while an eased camera flight is still running, so the render loop keeps drawing. */
    get flying(): boolean { return !!this.flight; }
    get attached(): boolean { return this.focusState.phase === 'attaching' || this.focusState.phase === 'attached'; }
    onFocusChange(listener: (state: FocusState) => void): () => void { this.focusListeners.add(listener); return () => this.focusListeners.delete(listener); }
    /** Fly the camera to frame a screen and lock the body. The walking pose is kept untouched for the way back. */
    attach(screen: FocusScreen, full = false): boolean {
        if (!this.enabled) return false;
        if (this.attached && this.focusState.screen?.id === screen.id) { if (full) this.setFull(true); this.focusTerminal(); return true; }
        this.keys.clear(); this.pointer = undefined;
        this.flight = { from: this.currentView(), start: performance.now() - (reducedMotion() ? EASE_MS : 0) };
        this.setFocus({ phase: 'attaching', full, screen });
        this.focusTerminal();
        return true;
    }
    /**
     * promise-agent — "take me to …" / "where was I": ease the walking camera to a new standing pose (a soft
     * walk, not a jump). Stays in walk mode; keys held during the glide are dropped.
     */
    walkTo(pose: PlayerPose, ms = 900): boolean {
        if (!this.enabled || this.focusState.phase !== 'walk') return false;
        this.keys.clear(); this.pointer = undefined; this.velocity.stop(); this.typing = false;
        this.flight = { from: this.currentView(), start: performance.now() - (reducedMotion() ? ms : 0), ms };
        this.pose = { ...pose };
        this.canvas.dataset.walkTo = `${pose.x.toFixed(2)},${pose.z.toFixed(2)}`;
        this.apply();
        return true;
    }
    /**
     * r2 (round-2 bug hunt, personas A/C/E: "clicking a desk screen from the start spot does nothing"): can the player walk
     * the straight line from here to `pose` under the world's own collision (mover), with no sliding? No mover (classic v1
     * room) = the old free walk = reachable.
     */
    canWalkTo(pose: PlayerPose, maxM = 14): boolean {
        if (!this.mover) return true;
        const p0 = this.pose, dx = pose.x - p0.x, dz = pose.z - p0.z, d = Math.hypot(dx, dz);
        if (d > maxM) return false;
        if (d < 0.3) return true;
        // walkTo glides the camera in a straight line, so the straight line itself must be walkable: every 0.1 m step along
        // it moves the full step under the world's mover (a slide along furniture = blocked; review r2: a sliding path passed
        // while the glide went through a desk).
        const yaw = Math.atan2(-dx, -dz), n = Math.ceil(d / 0.1), step = d / n;
        let p: PlayerPose = { ...p0, yaw };
        for (let i = 0; i < n; i++) {
            const want = { x: p0.x + dx * (i + 1) / n, z: p0.z + dz * (i + 1) / n };
            const q = this.mover(p, { forward: 1, right: 0 }, step / 2.7);
            if (Math.hypot(q.x - want.x, q.z - want.z) > 0.02) return false;
            p = { ...q, yaw };
        }
        return true;
    }
    /** look2: a pending F (full screen on the nearest desk), fired only if no typing follows within BURST_MS. */
    private pendingFull?: ReturnType<typeof setTimeout>;
    private armFull(): void {
        this.cancelFull();
        this.pendingFull = setTimeout(() => { this.pendingFull = undefined;
            // review fix: only if nothing changed meanwhile (sat down, Shape opened, focus left the world)
            const doc = typeof document !== 'undefined' ? document : undefined, cl = doc?.body?.classList;
            if (this.enabled && !this.attached && !this.typing && this.focusState.phase === 'walk' && doc?.activeElement === this.canvas
                && !cl?.contains?.('omo-seated') && !cl?.contains?.('omo-shaping')) this.fullRequest?.(); }, BURST_MS);
    }
    private cancelFull(): void { if (this.pendingFull !== undefined) { clearTimeout(this.pendingFull); this.pendingFull = undefined; } }
    /** Ease back to the exact walking pose. */
    detach(): void {
        if (!this.attached) return;
        this.typing = false; this.keys.clear(); this.selection?.clear();
        this.flight = { from: this.currentView(), start: performance.now() - (reducedMotion() ? EASE_MS : 0) };
        this.setFocus({ ...this.focusState, phase: 'returning', full: false });
        this.apply();
        this.walkTip();
    }
    setFull(full: boolean): void { if (this.attached && this.focusState.full !== full) this.setFocus({ ...this.focusState, full }); }
    /** The attached screen's on-canvas rectangle, in canvas CSS pixels. */
    screenRect(): ScreenRect | undefined {
        const screen = this.focusState.screen; if (!screen) return undefined;
        const { clientWidth: w, clientHeight: h } = this.canvas; if (!w || !h) return undefined;
        this.camera.updateMatrixWorld();
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        const p = this.corner;
        // Right vector of a screen facing n is (n.z, 0, -n.x). Corners: (-1,1) (1,1) (1,-1) (-1,-1).
        for (let i = 0; i < 4; i++) {
            const dx = i === 0 || i === 3 ? -1 : 1, dy = i < 2 ? 1 : -1;
            p.set(screen.center.x + dx*screen.width/2*screen.normal.z, screen.center.y + dy*screen.height/2, screen.center.z - dx*screen.width/2*screen.normal.x).project(this.camera);
            const x = (p.x*.5 + .5)*w, y = (-p.y*.5 + .5)*h;
            if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
        }
        return { left, top, width: right - left, height: bottom - top };
    }
    private setFocus(state: FocusState): void {
        if (state.phase !== 'walk') this.look?.exit();
        this.focusState = state;
        this.canvas.dataset.focus = state.phase; this.canvas.dataset.focusFull = String(state.full); this.canvas.dataset.focusScreen = state.screen?.id ?? '';
        this.focusListeners.forEach(listener => listener(state));
    }
    private dropFocus(): void { this.flight = undefined; if (this.focusState.phase !== 'walk') this.setFocus({ phase: 'walk', full: false }); }
    private walkView(out: View = this.view): View { out.x = this.pose.x; out.y = this.eye ?? EYE_Y; out.z = this.pose.z; out.yaw = this.pose.yaw; out.pitch = this.pose.pitch; return out; }
    private currentView(): View { const p = this.camera.position, r = this.camera.rotation; return { x: p.x, y: p.y, z: p.z, yaw: r.y, pitch: r.x }; }
    /** Square-on, distance fitted to the live aspect so the screen fills ~90% of the view. */
    private screenView(screen: FocusScreen, out: View = this.view): View {
        const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov)/2);
        const distance = Math.max(screen.height/2/tan, screen.width/2/(tan*(this.camera.aspect || 1)))/FILL;
        // Looking along -normal; keep the turn short from the walking yaw.
        const facing = Math.atan2(screen.normal.x, screen.normal.z);
        out.x = screen.center.x + screen.normal.x*distance; out.y = screen.center.y; out.z = screen.center.z + screen.normal.z*distance;
        out.yaw = this.pose.yaw + wrapAngle(facing - this.pose.yaw); out.pitch = 0;
        return out;
    }
    step(seconds:number):void{
        if(!this.enabled)return;
        if(!this.typing&&this.focusState.phase==='walk'){
            const k=this.keys;
            const turn=Number(k.has('arrowleft'))-Number(k.has('arrowright')); if(turn)this.pose.yaw+=turn*TURN_RATE*Math.min(seconds,0.1); // r4
            const speed=this.velocity.step(Number(k.has('w'))-Number(k.has('s')),Number(k.has('d'))-Number(k.has('a')),seconds);
            // advancePlayer moves at full speed along the input direction; eased speed scales the time step.
            if(speed>0){const input={forward:this.velocity.forward,right:this.velocity.right},time=seconds*Math.min(1,speed);for(let i=0;i<(this.sprint?SPRINT:1);i++)this.pose=this.mover?this.mover(this.pose,input,time):advancePlayer(this.pose,input,time,this.layout); /* w4:big: running = several normal steps, so thin walls still block */} // w2:render
        }else this.velocity.stop();
        this.apply();
    }
    private apply():void{
        const { phase, screen } = this.focusState;
        const view = (phase === 'attaching' || phase === 'attached') && screen ? this.screenView(screen) : this.walkView();
        if (this.flight) {
            const t = Math.min(1, (performance.now() - this.flight.start)/(this.flight.ms ?? EASE_MS)), e = ease(t), a = this.flight.from;
            view.x = a.x + (view.x - a.x)*e; view.y = a.y + (view.y - a.y)*e; view.z = a.z + (view.z - a.z)*e;
            view.yaw = a.yaw + (this.flight.ms ? wrapAngle(view.yaw - a.yaw) : view.yaw - a.yaw)*e; /* promise-agent: a walk turns the short way */ view.pitch = a.pitch + (view.pitch - a.pitch)*e;
            if (t >= 1) { this.flight = undefined; if (phase === 'attaching') this.setFocus({ ...this.focusState, phase: 'attached' }); else if (phase === 'returning') this.setFocus({ phase: 'walk', full: false }); }
        }
        this.camera.position.set(view.x,view.y,view.z);
        this.camera.rotation.set(view.pitch,view.yaw,0,'YXZ');
        this.publish(view.y);
    }
    /** Test/inspection data on the canvas. Each attribute is written only when its shown value changes. */
    private publish(eyeY: number): void {
        const w = this.written, d = this.canvas.dataset;
        const x = Math.round(this.pose.x*1000), z = Math.round(this.pose.z*1000), eye = Math.round(eyeY*1000);
        if (x !== w.x) { w.x = x; d.playerX = (x/1000).toFixed(3); }
        if (z !== w.z) { w.z = z; d.playerZ = (z/1000).toFixed(3); }
        if (eye !== w.eye) { w.eye = eye; d.eyeY = String(eye/1000); }
        const typing = this.typing ? 'true' : 'false';
        if (typing !== w.typing) { w.typing = typing; d.typing = typing; }
    }
    reset():void{this.dropHeldKeys();this.selection?.clear();this.selecting=false;this.dropFocus();this.pose={...(this.home??PLAYER_HOME)}; /* w2:render */this.typing=false;this.keys.clear();this.velocity.stop();this.apply();}
    dispose():void{this.cancelFull();this.listeners.forEach(dispose=>dispose());this.keys.clear();this.focusListeners.clear();}
}
