/**
 * The room webview: the Theia app's RoomScene, unchanged, drawn inside a VS Code webview panel.
 * Kit assets (/omo-kits/...) are re-pointed at the webview resource URI of the local kits folder.
 * Desks are announced to the extension host; clicks on a desk go back as 'select' (the host focuses its terminal).
 */
import * as THREE from 'three';
import { RoomScene } from '../../extension/src/browser/room-scene';
import type { MonitorFrame, TerminalWorkstation } from '../../extension/src/browser/room-scene';
import { instantiateTemplate } from '../../extension/src/common/world-templates';
import type { WorldSpec } from '../../extension/src/common/world-model';
import { sceneControls, stationScreen } from '../../extension/src/browser/focus-screen';

declare const acquireVsCodeApi: () => { postMessage(m: unknown): void; getState(): unknown; setState(s: unknown): void };
const vscode = acquireVsCodeApi();
const base = ((window as unknown as { OMO_KITS_BASE?: string }).OMO_KITS_BASE || '').replace(/\/$/, '');

// Every /omo-kits/<path> request (three.js loaders and plain fetch) goes to the local kits folder.
const toKit = (url: string): string => base && url.startsWith('/omo-kits/') ? `${base}/${url.slice('/omo-kits/'.length)}` : url;
THREE.DefaultLoadingManager.setURLModifier(toKit);
const nativeFetch = window.fetch.bind(window);
window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => nativeFetch(typeof input === 'string' ? toKit(input) : input, init)) as typeof fetch;

const NAMES = ['Desk one', 'Desk two', 'Desk three', 'Desk four', 'Desk five', 'Desk six'];
function startWorld(): WorldSpec {
    const world = instantiateTemplate('nyc-skyscraper', { name: 'Project room' }) ?? instantiateTemplate('classic-pair')!;
    let n = 0;
    for (const e of world.entities) if (e.kind === 'station') { const name = NAMES[n++] ?? `Desk ${n}`; e.label = name; e.station = { ...e.station, name } as typeof e.station; }
    return world;
}

const host = document.getElementById('room')!;
const world = startWorld();
const desks = world.entities.filter(e => e.kind === 'station').map(e => ({ id: e.id, label: e.label ?? e.id }));
const hint = document.getElementById('hint')!;
let scene: RoomScene | undefined;
scene = new RoomScene(host, {
    theme: world.shell.theme, world, camera: { azimuth: 0.56, elevation: 0.61, distance: 24 }, walk: true,
    // Deferred: the room's own click handler focuses its canvas right after onSelect; VS Code's terminal must get the keys last.
    onSelect: id => { if (desks.some(d => d.id === id)) window.setTimeout(() => { goTo(id); vscode.postMessage({ type: 'select', id }); }, 0); },
    onTextSelect: () => undefined, onCameraChange: () => undefined,
    onReady: () => { host.dataset.ready = 'true'; vscode.postMessage({ type: 'ready', desks }); },
    onInput: () => undefined, onMessage: () => undefined, // the app's in-room typing hints do not apply: keys live in VS Code
    onError: message => { hint.textContent = message; }
});
(window as unknown as { __room?: RoomScene }).__room = scene;

/** Frame the desk's monitor (the Theia app's own eased "attach" flight), so its screen is readable. Keys stay in VS Code. */
let wanted: string | undefined; // the desk the person chose; kept framed until they press Esc
function goTo(id: string, automatic = false): void {
    if (!scene) return;
    wanted = id;
    const canvas = host.querySelector('canvas') as HTMLCanvasElement | null;
    const screen = stationScreen(scene, canvas ?? undefined, id as TerminalWorkstation), controls = sceneControls(scene);
    if (screen && controls?.attach(screen)) { host.dataset.deskView = id; framedAt = { ...screen.center }; }
    // The keyboard stays in VS Code's terminal panel: the monitor is a live, read-only mirror of it.
    controls?.releaseTyping(); (document.activeElement as HTMLElement | null)?.blur();
    hint.textContent = `${desks.find(d => d.id === id)?.label ?? 'Desk'} · mirrors its terminal below · Esc steps back`;
    // attach() focuses the room's canvas; an automatic re-frame must hand the keyboard straight back to the terminal.
    if (automatic) vscode.postMessage({ type: 'refocus', id });
}
window.addEventListener('message', (e: MessageEvent<{ type: string; id: string; frame?: MonitorFrame }>) => {
    if (e.data?.type === 'frame' && e.data.frame && scene) scene.setStationFrames({ [e.data.id]: e.data.frame });
    else if (e.data?.type === 'focus') goTo(e.data.id); // the person switched terminals in VS Code: the room follows
});
// The baked kit streams in a few seconds after the room opens and re-homes the walker, which drops a desk view:
// put the chosen desk back in frame. Esc (or Ctrl+Shift+L) steps back and forgets it.
window.addEventListener('keydown', e => { if (e.key === 'Escape' || (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'l')) wanted = undefined; }, true);
let focusHooked = false;
let framedAt: { x: number; y: number; z: number } | undefined; // the screen centre we last framed
window.setInterval(() => {
    const c = sceneControls(scene); host.dataset.attached = String(!!c?.attached);
    const r = c?.attached ? c.screenRect() : undefined; host.dataset.screenWidthFrac = r ? (r.width / Math.max(1, host.clientWidth)).toFixed(2) : '0';
    // The room renders on demand and can go idle on the last frame of the camera flight: draw once more when it lands.
    // The room renders on demand; after the eased flight lands it can sit on a stale frame. Redraw on every focus
    // phase change, and once more after the flight's 260 ms (subscribed once).
    if (c && !focusHooked) { focusHooked = true; c.onFocusChange(() => { scene?.invalidate(); window.setTimeout(() => scene?.invalidate(), 320); }); }
    if (!wanted || !c || c.flying) return;
    // Re-frame ONCE when the view was dropped or the desk's screen really moved (the kit swaps the procedural desk for
    // its baked one a few seconds after the room opens). Compare with the centre we framed, not the controls' copy.
    const now = stationScreen(scene, host.querySelector('canvas') ?? undefined, wanted as TerminalWorkstation);
    const moved = !!now && !!framedAt && Math.hypot(now.center.x - framedAt.x, now.center.y - framedAt.y, now.center.z - framedAt.z) > 0.05;
    if (c.attached && !moved) return;
    if (moved) c.detach();
    goTo(wanted, true);
}, 400);
// When the terminal takes focus the webview loses it: stop any walking key that was held.
window.addEventListener('blur', () => scene?.releaseTyping());
